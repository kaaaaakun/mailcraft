// NOTE: mailcraft now ships this client as `createHttpMediaAdapter({ baseUrl, headers, onUnauthorized })` (README
// "Your own storage over HTTP"); use that. This file stays as a readable walkthrough of the flow and of the bucket setup.
//
// Example MediaAdapter for S3 (or R2 / MinIO) with presigned uploads, following the HTTP protocol v1 of
// docs/requirements/image-storage.md (section 4). DOCS ONLY: there are no credentials here and none belong in the browser.
// Your server signs uploads for the signed-in user's tenant, verifies them and lists / deletes; the browser only talks to
// your API and to the presigned URL it gets back.
//
//   browser                              your API (authorize -> tenant)                 S3
//   upload(file) ── POST /presign {name,type,size} ─▶ policy: key, size range, type, 5 min
//                ◀── {id, token, upload:{method:'POST',url,fields} | {method:'PUT',url,headers}}
//                ── POST/PUT bytes (XHR: progress + abort) ───────────────────────────────▶ incoming/{tenant}/…
//                ── POST /complete {id, token} ─▶ magic-byte check, copy to public/, index key
//                ◀── MediaAsset {id, url (public, permanent https), name, width?, height?, size, type}
//   list({cursor, query}) ── GET /?cursor=&q=&limit= ──▶ {items, nextCursor}
//   delete(id) ── DELETE /{id} ──▶ 204 (soft delete by default: sent emails keep working)
//
// Storage housekeeping: an upload that is aborted (or whose tab closes) after the bytes reached S3 but before /complete
// leaves an object under incoming/. Add a bucket lifecycle rule that expires that prefix, e.g. (S3 / R2 / MinIO):
//   { "Rules": [{ "ID": "expire-incoming", "Status": "Enabled", "Filter": { "Prefix": "incoming/" },
//                 "Expiration": { "Days": 1 }, "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 } }] }
// /complete copies the verified object to public/ and deletes the incoming/ one, so nothing users rely on expires.
//
// Usage:
//   import { createEditor, MediaError } from 'mailcraft';
//   import { createPresignedMediaAdapter } from './media-s3-presigned.js';
//   createEditor(el, { media: createPresignedMediaAdapter({ baseUrl: '/api/media', headers: async () => ({ Authorization: `Bearer ${await getToken()}` }), MediaError }) });

/**
 * @param {{ baseUrl: string, headers?: () => (Record<string,string> | Promise<Record<string,string>>), MediaError: new (code: string, message?: string) => Error, onUnauthorized?: () => Promise<void> }} opts
 * @returns {import('mailcraft').MediaAdapter}
 */
export function createPresignedMediaAdapter(opts) {
  const { baseUrl, MediaError } = opts;
  const base = baseUrl.replace(/\/+$/, '');
  const CODES = ['unsupported_type', 'too_large', 'unauthorized', 'forbidden', 'not_found', 'rate_limited', 'aborted', 'network', 'failed'];

  /** Server error body `{error:{code}}` -> MediaError (the server's message is never shown to users). */
  async function toError(res) {
    let code = res.status === 401 ? 'unauthorized' : res.status === 403 ? 'forbidden' : res.status === 404 ? 'not_found' : res.status === 413 ? 'too_large' : res.status === 429 ? 'rate_limited' : 'failed';
    try { const body = await res.json(); if (CODES.includes(body?.error?.code)) code = body.error.code; } catch { /* not JSON */ }
    return new MediaError(code);
  }

  /** fetch to your API with fresh headers each time; one retry after onUnauthorized() on 401. */
  async function api(path, init = {}, retried = false) {
    let res;
    try {
      // Content-Type only when there is a JSON body (not on GET / DELETE: no body, and it would make the request
      // "non-simple", i.e. an extra CORS preflight when the API is on another origin).
      const json = init.body !== undefined ? { 'Content-Type': 'application/json' } : {};
      res = await fetch(base + path, { ...init, credentials: 'same-origin', headers: { ...json, ...(await opts.headers?.()), ...(init.headers ?? {}) } });
    } catch (e) {
      throw new MediaError(init.signal?.aborted ? 'aborted' : 'network');
    }
    if (res.status === 401 && !retried && opts.onUnauthorized) { await opts.onUnauthorized(); return api(path, init, true); }
    if (!res.ok) throw await toError(res);
    return res.status === 204 ? null : res.json();
  }

  /** Send the bytes to the presigned URL with XHR (fetch has no upload progress). Never send your API headers to S3. */
  function sendToStorage(upload, file, onProgress, signal) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(upload.method, upload.url);
      let body = file;
      if (upload.method === 'POST') {
        body = new FormData();
        for (const [k, v] of Object.entries(upload.fields ?? {})) body.append(k, v);
        body.append('file', file); // must be the last field for S3 POST policies
      } else {
        for (const [k, v] of Object.entries(upload.headers ?? {})) xhr.setRequestHeader(k, v);
      }
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded, e.total); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) { resolve(); return; }
        // S3 answers in XML (EntityTooLarge, AccessDenied, RequestTimeTooSkewed …)
        reject(new MediaError(/EntityTooLarge/.test(xhr.responseText) ? 'too_large' : /AccessDenied|SignatureDoesNotMatch|Expired/.test(xhr.responseText) ? 'forbidden' : 'failed'));
      };
      xhr.onerror = () => reject(new MediaError('network'));
      xhr.onabort = () => reject(new MediaError('aborted'));
      if (signal?.aborted) { reject(new MediaError('aborted')); return; }
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.send(body);
    });
  }

  return {
    async list({ cursor, query, limit = 30, signal }) {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (cursor) qs.set('cursor', cursor);
      if (query) qs.set('q', query);
      return api(`/?${qs}`, { method: 'GET', signal }); // { items, nextCursor }
    },
    async upload(file, { onProgress, signal } = {}) {
      const pre = await api('/presign', { method: 'POST', body: JSON.stringify({ name: file.name, contentType: file.type, size: file.size }), signal });
      if (pre?.protocol !== 1) throw new MediaError('failed');
      await sendToStorage(pre.upload, file, onProgress, signal);
      return api('/complete', { method: 'POST', body: JSON.stringify({ id: pre.id, token: pre.token }), signal }); // ImageAsset
    },
    async delete(id) {
      await api(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
  };
}

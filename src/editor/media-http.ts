/**
 * `createHttpMediaAdapter`: a `MediaAdapter` speaking the HTTP protocol v1 of docs/requirements/image-storage.md §4
 * (presigned uploads to S3 / R2 / MinIO behind your own API). No dependencies; the browser never holds storage keys.
 *
 *   upload(file)
 *     1. POST {baseUrl}/presign  {name, contentType, size}       ─▶ your API (auth → tenant, policy, 5 min)
 *        ◀── {protocol:1, id, token, upload:{method:'POST', url, fields} | {method:'PUT', url, headers}, expiresAt}
 *     2. POST (multipart, `file` last) / PUT (raw bytes) to upload.url  ─▶ storage (XHR: progress + abort; no API
 *        headers and no cookies are sent there)
 *     3. POST {baseUrl}/complete {id, token}                     ─▶ your API (verify, publish)  ◀── MediaAsset
 *   list({cursor, query, limit})  GET {baseUrl}/?limit=&cursor=&q=   ◀── {items, nextCursor?}
 *   delete(id)                    DELETE {baseUrl}/{encodeURIComponent(id)}  ◀── 204
 *
 * Errors: `{error:{code,message}}` bodies become a `MediaError` with the code (the server's message is never shown);
 * statuses without a known code map by status; S3's XML errors (EntityTooLarge, AccessDenied …) map too. A 401 calls
 * `onUnauthorized()` (e.g. refresh a token) and retries once; `headers` is evaluated for every request.
 */
import { MediaError, sanitizeAsset, sanitizeList, type MediaAdapter, type MediaAsset, type MediaErrorCode } from './media.js';

/** Protocol version this client speaks (`presign` answers carry `protocol: 1`). */
export const MEDIA_PROTOCOL = 1;

export interface HttpMediaOptions {
  /** Your media API, absolute or relative to the page, e.g. `/api/media`. */
  baseUrl: string;
  /** Headers for your API (not for the storage upload), e.g. `async () => ({ Authorization: 'Bearer …' })`. Evaluated per request. */
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /** Called once on a 401 before the request is retried (refresh the token there). If it throws, the call fails with `unauthorized`. */
  onUnauthorized?: () => void | Promise<void>;
  /** `fetch` for your API (default: the global one). */
  fetch?: typeof fetch;
  /** Credentials mode for your API (default `'same-origin'`). The storage upload never sends credentials. */
  credentials?: RequestCredentials;
  /** Creates the XHR for the storage upload (upload progress). Default: `new XMLHttpRequest()` when available, else `fetch` without progress. */
  xhr?: () => XMLHttpRequest;
  /**
   * Accept `http:` upload URLs on an `https:` page (default `false`: such a presign fails early with a clear message,
   * since the browser would block the mixed-content upload anyway). Loopback hosts (`localhost`, `127.0.0.1`, `[::1]`)
   * are always allowed, so local MinIO works without this.
   */
  allowInsecure?: boolean;
}

const KNOWN: Record<string, MediaErrorCode> = {
  unsupported_type: 'unsupported_type', too_large: 'too_large', unauthorized: 'unauthorized', forbidden: 'forbidden',
  not_found: 'not_found', rate_limited: 'rate_limited', expired: 'failed', bad_request: 'failed', internal: 'failed',
};
const BY_STATUS: Record<number, MediaErrorCode> = { 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 413: 'too_large', 415: 'unsupported_type', 429: 'rate_limited' };

/** Error code of an API response that is not ok. */
async function apiError(res: Response): Promise<MediaErrorCode> {
  let code: string | undefined;
  try {
    const body = await res.json() as { error?: { code?: unknown } } | null;
    if (typeof body?.error?.code === 'string') code = body.error.code;
  } catch { /* not JSON */ }
  if (code !== undefined && Object.prototype.hasOwnProperty.call(KNOWN, code)) return KNOWN[code];
  return Object.prototype.hasOwnProperty.call(BY_STATUS, res.status) ? BY_STATUS[res.status] : 'failed';
}

/** Error code of a failed storage upload (S3 / R2 / MinIO answer in XML). */
export function storageError(status: number, body: string): MediaErrorCode {
  const code = /<Code>\s*([A-Za-z]{1,64})\s*<\/Code>/.exec(body.slice(0, 4096))?.[1] ?? '';
  if (code === 'EntityTooLarge' || status === 413) return 'too_large';
  if (code === 'SlowDown' || status === 429 || status === 503) return 'rate_limited';
  if (/^(AccessDenied|SignatureDoesNotMatch|ExpiredToken|InvalidAccessKeyId|RequestExpired|InvalidToken)$/.test(code) || status === 403) return 'forbidden';
  return 'failed';
}

const isAbort = (e: unknown, signal?: AbortSignal) => !!signal?.aborted || (e as { name?: string } | null)?.name === 'AbortError';

interface Presign { id: string; token: string; upload: { method: 'POST'; url: string; fields: Record<string, string> } | { method: 'PUT'; url: string; headers: Record<string, string> } }

const strMap = (v: unknown): Record<string, string> | null => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v)) { if (typeof x !== 'string') return null; out[k] = x; }
  return out;
};

export function createHttpMediaAdapter(opts: HttpMediaOptions): MediaAdapter {
  const baseUrl: unknown = (opts as Partial<HttpMediaOptions> | undefined)?.baseUrl; // plain-JS callers
  if (typeof baseUrl !== 'string' || !baseUrl) throw new TypeError('createHttpMediaAdapter: baseUrl required');
  const base = baseUrl.replace(/\/+$/, '');
  const doFetch: typeof fetch = (...a) => (opts.fetch ?? globalThis.fetch)(...a);
  const pageUrl = () => (typeof location !== 'undefined' ? location.href : undefined);

  /** Resolve an upload URL from the server: http(s) only, and no `http:` on an `https:` page (except loopback / `allowInsecure`). */
  function httpUrl(u: string): string {
    let url: URL;
    try { url = new URL(u, pageUrl() ?? new URL(base, 'http://invalid/').href); } catch { throw new MediaError('failed'); }
    if (url.protocol === 'https:') return url.href;
    if (url.protocol !== 'http:') throw new MediaError('failed');
    const page = pageUrl();
    if (page && new URL(page).protocol === 'https:' && !opts.allowInsecure && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname)) {
      throw new MediaError('failed', 'mailcraft media: the presign answered an http: upload URL on an https: page (mixed content); use https storage, or allowInsecure for development');
    }
    return url.href;
  }

  /** Wait `ms`, or reject with `aborted` as soon as the signal aborts. */
  function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new MediaError('aborted')); return; }
      const onAbort = () => { clearTimeout(timer); reject(new MediaError('aborted')); };
      const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * `busyRetries`: a 503 (the server is at its concurrency cap) is retried that many times, after its `Retry-After`
   * (seconds, at most 5; 1 when absent) plus up to 250 ms of jitter. Only for idempotent calls (`complete` is).
   */
  async function api<T>(path: string, init: { method: string; body?: unknown; signal?: AbortSignal; busyRetries?: number }, retried = false): Promise<T | null> {
    const headers: Record<string, string> = { Accept: 'application/json', ...(typeof opts.headers === 'function' ? await opts.headers() : opts.headers ?? {}) };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json'; // GET / DELETE stay simple requests (no preflight for this)
    let res: Response;
    try {
      // redirect: 'error': a protocol-v1 endpoint never redirects, and following one would re-send custom auth headers
      // (X-Api-Key …; browsers only drop Authorization) to another origin and trust its answer as the presign.
      res = await doFetch(base + path, { method: init.method, headers, credentials: opts.credentials ?? 'same-origin', redirect: 'error', signal: init.signal, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
    } catch (e) {
      throw new MediaError(isAbort(e, init.signal) ? 'aborted' : 'network');
    }
    // a custom `fetch` that followed a redirect anyway: do not trust the answer
    if (res.redirected || res.type === 'opaqueredirect') throw new MediaError('failed', 'mailcraft media: the media API redirected; redirects are refused');
    if (res.status === 401 && !retried && opts.onUnauthorized) {
      try { await opts.onUnauthorized(); } catch { throw new MediaError('unauthorized'); }
      if (init.signal?.aborted) throw new MediaError('aborted');
      return api<T>(path, init, true);
    }
    if (res.status === 503 && (init.busyRetries ?? 0) > 0) {
      const raw = res.headers.get('retry-after')?.trim();
      const after = raw ? Number(raw) : NaN; // absent / empty: the documented 1 s (Number(null) would be 0)
      const wait = (Number.isFinite(after) && after >= 0 ? Math.min(after, 5) : 1) * 1000 + Math.random() * 250;
      await res.body?.cancel().catch(() => undefined);
      await pause(wait, init.signal);
      return api<T>(path, { ...init, busyRetries: (init.busyRetries ?? 0) - 1 }, retried);
    }
    if (!res.ok) throw new MediaError(await apiError(res));
    if (res.status === 204) return null;
    try { return await res.json() as T; } catch (e) { throw new MediaError(isAbort(e, init.signal) ? 'aborted' : 'failed'); }
  }

  function parsePresign(v: unknown): Presign {
    const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
    const up = (typeof o.upload === 'object' && o.upload !== null ? o.upload : {}) as Record<string, unknown>;
    if (o.protocol !== MEDIA_PROTOCOL || typeof o.id !== 'string' || !o.id || typeof o.token !== 'string' || typeof up.url !== 'string') throw new MediaError('failed');
    const url = httpUrl(up.url);
    if (up.method === 'POST') { const fields = strMap(up.fields ?? {}); if (fields) return { id: o.id, token: o.token, upload: { method: 'POST', url, fields } }; }
    if (up.method === 'PUT') { const headers = strMap(up.headers ?? {}); if (headers) return { id: o.id, token: o.token, upload: { method: 'PUT', url, headers } }; }
    throw new MediaError('failed');
  }

  /** Send the bytes to storage. Never with the API's headers or cookies. Progress is reported monotonically. */
  function sendToStorage(p: Presign, file: File, onProgress: ((loaded: number, total: number) => void) | undefined, signal: AbortSignal | undefined): Promise<void> {
    let last = -1;
    const progress = (loaded: number, total: number) => {
      if (!onProgress || !(total > 0)) return;
      const l = Math.min(total, Math.max(0, loaded));
      if (l <= last) return;
      last = l;
      onProgress(l, total);
    };
    const body = (): Blob | FormData => {
      if (p.upload.method === 'PUT') return file;
      const fd = new FormData();
      for (const [k, v] of Object.entries(p.upload.fields)) fd.append(k, v);
      fd.append('file', file); // must be the last field for S3 POST policies
      return fd;
    };
    const headers = p.upload.method === 'PUT' ? p.upload.headers : {};
    if (signal?.aborted) return Promise.reject(new MediaError('aborted'));
    const makeXhr = opts.xhr ?? (typeof XMLHttpRequest === 'function' ? () => new XMLHttpRequest() : undefined);
    if (!makeXhr) {
      progress(0, file.size);
      return doFetch(p.upload.url, { method: p.upload.method, headers, body: body(), credentials: 'omit', signal }).then(async (res) => {
        if (!res.ok) throw new MediaError(storageError(res.status, await res.text().catch(() => '')));
        progress(file.size, file.size);
      }, (e: unknown) => { throw new MediaError(isAbort(e, signal) ? 'aborted' : 'network'); });
    }
    return new Promise<void>((resolve, reject) => {
      const xhr = makeXhr();
      const onAbort = () => xhr.abort();
      const done = (err?: MediaError) => { signal?.removeEventListener('abort', onAbort); if (err) reject(err); else resolve(); };
      xhr.open(p.upload.method, p.upload.url);
      xhr.withCredentials = false;
      for (const [k, v] of Object.entries(headers)) { try { xhr.setRequestHeader(k, v); } catch { /* forbidden header names (Content-Length …): the browser sets them */ } }
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) progress(e.loaded, e.total); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) { progress(file.size, file.size); done(); return; }
        done(new MediaError(storageError(xhr.status, typeof xhr.responseText === 'string' ? xhr.responseText : '')));
      };
      xhr.onerror = () => done(new MediaError('network'));
      xhr.onabort = () => done(new MediaError('aborted'));
      xhr.ontimeout = () => done(new MediaError('network'));
      signal?.addEventListener('abort', onAbort, { once: true });
      xhr.send(body());
    });
  }

  return {
    async list({ cursor, query, limit = 30, signal } = {}) {
      const qs = new URLSearchParams({ limit: String(Math.max(1, Math.min(100, Math.round(limit) || 30))) });
      if (cursor) qs.set('cursor', cursor);
      if (query) qs.set('q', query);
      return sanitizeList(await api('/?' + qs.toString(), { method: 'GET', signal }));
    },
    async upload(file, { onProgress, signal } = {}): Promise<MediaAsset> {
      const pre = parsePresign(await api('/presign', { method: 'POST', body: { name: file.name, contentType: file.type, size: file.size }, signal }));
      await sendToStorage(pre, file, onProgress, signal);
      // complete is idempotent (a retry answers the same asset): retry it when the server is busy
      const asset = sanitizeAsset(await api('/complete', { method: 'POST', body: { id: pre.id, token: pre.token }, signal, busyRetries: 3 }));
      if (!asset) throw new MediaError('failed');
      return asset;
    },
    async delete(id) {
      await api('/' + encodeURIComponent(id), { method: 'DELETE' });
    },
  };
}

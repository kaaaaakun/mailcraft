/**
 * The few S3 calls the reference server needs, signed with SigV4 (sigv4.js) over global fetch. Works with AWS S3,
 * MinIO and R2. Path-style (`{endpoint}/{bucket}/{key}`, MinIO) or virtual-hosted style (`{bucket}.{endpoint-host}`).
 */
import { presignPost, presignUrl, sha256hex, signHeaders, uriEncode } from './sigv4.js';

/** @typedef {{ endpoint: string, bucket: string, region: string, accessKeyId: string, secretAccessKey: string, sessionToken?: string, forcePathStyle?: boolean, fetch?: typeof fetch }} S3Config */

export class S3Error extends Error {
  constructor(status, code, message = code) { super(message); this.name = 'S3Error'; this.status = status; this.code = code; }
}

const xmlDecode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml); return m ? xmlDecode(m[1]) : undefined; };
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** @param {S3Config} cfg */
export function createS3(cfg) {
  const ep = new URL(cfg.endpoint);
  const doFetch = cfg.fetch ?? globalThis.fetch;
  const cred = { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, sessionToken: cfg.sessionToken, region: cfg.region };
  const host = cfg.forcePathStyle ? ep.host : `${cfg.bucket}.${ep.host}`;
  const basePath = (ep.pathname.replace(/\/+$/, '')) + (cfg.forcePathStyle ? `/${cfg.bucket}` : '');
  /** URL path (unencoded) of an object key. */
  const pathOf = (key = '') => `${basePath}/${key}`;
  /** Public-ish URL of the bucket (for presigned POST / PUT). */
  const urlOf = (key = '') => `${ep.protocol}//${host}${uriEncode(pathOf(key), true)}`;

  async function request(method, key, { query = {}, headers = {}, body } = {}) {
    const payload = body === undefined ? '' : body;
    const signed = signHeaders(cred, { method, path: pathOf(key), query, headers: { host, ...headers }, payloadHash: sha256hex(payload) });
    const qs = Object.entries(query).map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`).join('&');
    const url = `${ep.protocol}//${host}${uriEncode(pathOf(key), true)}${qs ? `?${qs}` : ''}`;
    delete signed.host;
    const res = await doFetch(url, { method, headers: signed, body: body === undefined ? undefined : body });
    return res;
  }
  async function fail(res) {
    const text = await res.text().catch(() => '');
    throw new S3Error(res.status, tag(text, 'Code') ?? `HTTP${res.status}`, tag(text, 'Message') ?? '');
  }

  return {
    bucket: cfg.bucket,
    urlOf,
    /** First `bytes` bytes, the total size and the ETag; `null` when the object does not exist. */
    async head(key, bytes = 16) {
      const res = await request('GET', key, { headers: { range: `bytes=0-${bytes - 1}` } });
      if (res.status === 404) { await res.arrayBuffer(); return null; }
      if (res.status === 416) { await res.arrayBuffer(); return { bytes: Buffer.alloc(0), size: 0, etag: res.headers.get('etag') ?? '' }; }
      if (!res.ok) await fail(res);
      const buf = Buffer.from(await res.arrayBuffer());
      const total = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1];
      return { bytes: buf, size: total !== undefined ? Number(total) : buf.length, etag: res.headers.get('etag') ?? '' };
    },
    /**
     * The whole object, only if its ETag is still `ifMatch` (the bytes that were checked are the bytes that get published);
     * `null` when missing. Refuses objects over `max` bytes.
     */
    async getBytes(key, { ifMatch, max = Infinity } = {}) {
      const res = await request('GET', key, { headers: ifMatch ? { 'if-match': ifMatch } : {} });
      if (res.status === 404) { await res.arrayBuffer(); return null; }
      if (!res.ok) await fail(res);
      const len = Number(res.headers.get('content-length') ?? NaN);
      if (len > max) { await res.body?.cancel(); throw new S3Error(413, 'EntityTooLarge'); }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > max) throw new S3Error(413, 'EntityTooLarge');
      return buf;
    },
    /** PUT; pass `'if-none-match': '*'` in `headers` to create only (412 PreconditionFailed when the key exists). */
    async put(key, body, headers = {}) {
      const res = await request('PUT', key, { body, headers });
      if (!res.ok) await fail(res);
      await res.arrayBuffer();
    },
    async getText(key) {
      const res = await request('GET', key);
      if (res.status === 404) { await res.arrayBuffer(); return null; }
      if (!res.ok) await fail(res);
      return res.text();
    },
    /** Server-side copy; `ifMatch` = the ETag that was verified (TOCTOU). */
    async copy(from, to, { ifMatch, headers = {} } = {}) {
      const res = await request('PUT', to, { headers: { 'x-amz-copy-source': uriEncode(`/${cfg.bucket}/${from}`, true), ...(ifMatch ? { 'x-amz-copy-source-if-match': ifMatch } : {}), ...headers } });
      const text = await res.text();
      if (!res.ok || /<Error>/.test(text)) throw new S3Error(res.status, tag(text, 'Code') ?? `HTTP${res.status}`);
    },
    async del(key) {
      const res = await request('DELETE', key);
      if (!res.ok && res.status !== 404) await fail(res);
      await res.arrayBuffer();
    },
    async tag(key, tags) {
      const xml = `<Tagging><TagSet>${Object.entries(tags).map(([k, v]) => `<Tag><Key>${xmlEsc(k)}</Key><Value>${xmlEsc(v)}</Value></Tag>`).join('')}</TagSet></Tagging>`;
      const md5 = (await import('node:crypto')).createHash('md5').update(xml).digest('base64');
      const res = await request('PUT', key, { query: { tagging: '' }, body: xml, headers: { 'content-md5': md5, 'content-type': 'application/xml' } });
      if (!res.ok) await fail(res);
      await res.arrayBuffer();
    },
    /** ListObjectsV2: keys (with size / lastModified) under `prefix`, in key order. */
    async list(prefix, { token, startAfter, max = 1000 } = {}) {
      const query = { 'list-type': '2', prefix, 'max-keys': String(max), ...(token ? { 'continuation-token': token } : {}), ...(startAfter ? { 'start-after': startAfter } : {}) };
      const res = await request('GET', '', { query });
      if (!res.ok) await fail(res);
      const xml = await res.text();
      const items = [];
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) items.push({ key: tag(m[1], 'Key'), size: Number(tag(m[1], 'Size') ?? 0), lastModified: tag(m[1], 'LastModified') });
      return { items, next: tag(xml, 'IsTruncated') === 'true' ? tag(xml, 'NextContinuationToken') : undefined };
    },
    presignPost: (key, opts) => ({ url: urlOf(''), fields: presignPost(cred, { bucket: cfg.bucket, key, ...opts }) }),
    presignPut: (key, opts) => presignUrl(cred, { method: 'PUT', url: urlOf(key), ...opts }),
    presignGet: (key, opts) => presignUrl(cred, { method: 'GET', url: urlOf(key), ...opts }),
  };
}

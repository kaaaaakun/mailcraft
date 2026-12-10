/** In-memory stand-in for createS3() (same methods), for unit tests. `upload(key, bytes)` plays the browser's part. */
import { createHash } from 'node:crypto';

export function fakeS3() {
  /** @type {Map<string, { body: Buffer, headers: Record<string, string>, tags?: Record<string, string>, etag: string }>} */
  const objects = new Map();
  const put = (key, body, headers = {}) => {
    const b = Buffer.isBuffer(body) ? body : Buffer.from(body);
    objects.set(key, { body: b, headers, etag: `"${createHash('md5').update(b).digest('hex')}"` });
  };
  const calls = [];
  return {
    objects, calls, bucket: 'test',
    urlOf: (key = '') => `https://s3.test/test/${key}`,
    upload: (key, bytes) => put(key, bytes),
    async head(key, bytes = 16) { calls.push(['head', key]); const o = objects.get(key); return o ? { bytes: o.body.subarray(0, bytes), size: o.body.length, etag: o.etag } : null; },
    async put(key, body, headers = {}) {
      calls.push(['put', key]);
      if (headers['if-none-match'] === '*' && objects.has(key) && !this.ignoreIfNoneMatch) { const e = new Error('PreconditionFailed'); e.code = 'PreconditionFailed'; e.status = 412; throw e; }
      put(key, body, headers);
    },
    async getBytes(key, { ifMatch, max = Infinity } = {}) {
      calls.push(['getBytes', key]);
      const o = objects.get(key);
      if (!o) return null;
      if (ifMatch && ifMatch !== o.etag) { const e = new Error('PreconditionFailed'); e.code = 'PreconditionFailed'; e.status = 412; throw e; }
      if (o.body.length > max) { const e = new Error('EntityTooLarge'); e.code = 'EntityTooLarge'; throw e; }
      return Buffer.from(o.body);
    },
    async getText(key) { const o = objects.get(key); return o ? o.body.toString('utf8') : null; },
    async copy(from, to, { ifMatch, headers = {} } = {}) {
      calls.push(['copy', from, to]);
      const o = objects.get(from);
      if (!o) { const e = new Error('NoSuchKey'); e.code = 'NoSuchKey'; throw e; }
      if (ifMatch && ifMatch !== o.etag) { const e = new Error('PreconditionFailed'); e.code = 'PreconditionFailed'; throw e; }
      objects.set(to, { body: o.body, headers: { ...o.headers, ...headers }, etag: o.etag });
    },
    async del(key) { calls.push(['del', key]); objects.delete(key); },
    async tag(key, tags) { calls.push(['tag', key]); const o = objects.get(key); if (!o) throw new Error('NoSuchKey'); o.tags = tags; },
    async list(prefix, { startAfter, token, max = 1000 } = {}) {
      calls.push(['list', prefix]);
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && (!startAfter || k > startAfter) && (!token || k > token)).sort();
      const page = keys.slice(0, max);
      return { items: page.map((key) => ({ key, size: objects.get(key).body.length })), next: keys.length > max ? page[page.length - 1] : undefined };
    },
    presignPost: (key, opts) => ({ url: 'https://s3.test/test', fields: { key, ...opts.fields, Policy: Buffer.from(JSON.stringify({ conditions: opts.conditions, expiresIn: opts.expiresIn })).toString('base64'), 'X-Amz-Signature': 'sig' } }),
    presignPut: (key, opts) => `https://s3.test/test/${key}?signed=${encodeURIComponent(Object.keys(opts.headers).sort().join(';'))}&exp=${opts.expiresIn}`,
  };
}

export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
export const JPEG = Buffer.from('ffd8ffe000104a464946000101000001', 'hex');
export const GIF = Buffer.from('474946383961010001000000002c0000', 'hex');
export const pad = (head, size) => Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length))]).subarray(0, size);

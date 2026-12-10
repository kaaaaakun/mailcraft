/**
 * Protocol v1 operations (docs/requirements/image-storage.md §3.5 / §4) on one S3 bucket, for one tenant at a time.
 * Pure of HTTP: server.js maps requests to these functions; tests run them against an in-memory S3.
 *
 *   incoming/{tenant}/{id}.{ext}            private, written by the browser (presigned POST / PUT), lifecycle 1 day
 *   public/{tenant}/{id}.{ext}              the published file (anonymous GET, immutable cache)
 *   index/{tenant}/{id}.{ext}.{size}~{b64n} private, 0 byte-ish: list / search / delete without a database
 *   trash/{tenant}/…                        soft-deleted index keys (DELETE_MODE=soft), or a nameless tombstone
 *                                           `{id}.{ext}.0~` (DELETE_MODE=hard): complete never revives a trashed id
 *
 * id = `{9999999999999 - Date.now() (13 digits)}-{64-bit CSPRNG, base64url}`: listing index/ in key order is newest first.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export class ApiError extends Error {
  /** @param {number} status @param {'unsupported_type'|'too_large'|'unauthorized'|'forbidden'|'not_found'|'rate_limited'|'expired'|'bad_request'|'internal'} code */
  constructor(status, code, message = code) { super(message); this.status = status; this.code = code; }
}

export const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const EXT_TYPE = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
/** Magic numbers (first bytes). WebP: RIFF....WEBP. SVG is never accepted. */
export function sniff(b) {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b.subarray(0, 6).toString('latin1').match(/^GIF8[79]a$/)) return 'image/gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export const TENANT_RE = /^[a-z0-9-]{1,64}$/;
export const ID_RE = /^\d{13}-[A-Za-z0-9_-]{11,22}$/;
const INDEX_RE = /^(\d{13}-[A-Za-z0-9_-]{11,22})\.(png|jpg|gif|webp)\.(\d{1,12})~([A-Za-z0-9_-]*)$/;
const MAX_TS = 9_999_999_999_999;
/** `complete` is accepted until this long after the presign expired (the upload itself may take a while). */
export const COMPLETE_GRACE_MS = 15 * 60_000;

const b64u = (b) => Buffer.from(b).toString('base64url');
/** NFC, control / bidi characters removed, at most 300 bytes of UTF-8 (whole code points). */
export function cleanName(name) {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  let s = String(name).normalize('NFC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  while (Buffer.byteLength(s, 'utf8') > 300) s = Array.from(s).slice(0, -1).join('');
  return s || 'image';
}

/** HMAC token binding a presign to its tenant, key, size, type, name and expiry (checked on complete). */
export function makeToken(secret, p) {
  const body = b64u(JSON.stringify(p));
  return `${body}.${b64u(createHmac('sha256', secret).update(body).digest())}`;
}
export function readToken(secret, token) {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = createHmac('sha256', secret).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}

/**
 * @param {{ s3: ReturnType<import('./s3.js').createS3>, secret: string, publicBaseUrl: string, maxBytes: number,
 *   types: string[], uploadMethod: 'POST'|'PUT', presignSeconds: number, deleteMode: 'soft'|'hard', audit?: (e: object) => void,
 *   now?: () => number }} o
 */
export function createMediaStore(o) {
  const now = o.now ?? Date.now;
  const audit = o.audit ?? (() => undefined);
  const pub = o.publicBaseUrl.replace(/\/+$/, '');
  const urlOf = (tenant, file) => `${pub}/${tenant}/${file}`;

  function asset(tenant, id, ext, size, name) {
    const ts = MAX_TS - Number(id.slice(0, 13));
    return { id, url: urlOf(tenant, `${id}.${ext}`), name, size, type: EXT_TYPE[ext], createdAt: new Date(ts).toISOString() };
  }
  const indexKey = (tenant, id, ext, size, name) => `index/${tenant}/${id}.${ext}.${size}~${b64u(Buffer.from(name, 'utf8'))}`;
  function parseIndex(tenant, key) {
    const m = INDEX_RE.exec(key.slice(`index/${tenant}/`.length));
    if (!m) return null;
    let name = '';
    try { name = Buffer.from(m[4], 'base64url').toString('utf8'); } catch { /* keep empty */ }
    return asset(tenant, m[1], m[2], Number(m[3]), name || 'image');
  }

  async function findIndex(tenant, id, prefix = 'index') {
    if (!ID_RE.test(id)) return null;
    const { items } = await o.s3.list(`${prefix}/${tenant}/${id}.`, { max: 2 });
    return items[0]?.key ?? null;
  }

  return {
    /** POST /presign */
    async presign(tenant, body, ip) {
      const name = typeof body?.name === 'string' && body.name.length <= 1000 ? cleanName(body.name) : null;
      const type = typeof body?.contentType === 'string' ? body.contentType.toLowerCase() : '';
      const size = body?.size;
      if (name === null || !Number.isSafeInteger(size)) throw new ApiError(400, 'bad_request');
      if (!o.types.includes(type)) { audit({ event: 'presign', tenant, size, ip, result: 'unsupported_type' }); throw new ApiError(415, 'unsupported_type'); }
      if (size < 1 || size > o.maxBytes) { audit({ event: 'presign', tenant, size, ip, result: 'too_large' }); throw new ApiError(413, 'too_large'); }
      const ext = TYPES[type];
      const t = now();
      const id = `${String(MAX_TS - t).padStart(13, '0')}-${b64u(randomBytes(8))}`;
      const key = `incoming/${tenant}/${id}.${ext}`;
      const exp = t + o.presignSeconds * 1000;
      const token = makeToken(o.secret, { v: 1, t: tenant, i: id, e: ext, s: size, c: type, n: name, x: exp });
      const at = new Date(t);
      const upload = o.uploadMethod === 'PUT'
        // R2 has no POST policies: sign Content-Type and Content-Length (the browser sends the real length; complete re-checks)
        ? { method: 'PUT', url: o.s3.presignPut(key, { headers: { 'content-type': type, 'content-length': String(size) }, expiresIn: o.presignSeconds, now: at }), headers: { 'Content-Type': type } }
        : { method: 'POST', ...o.s3.presignPost(key, { fields: { 'Content-Type': type }, conditions: [['content-length-range', size, size]], expiresIn: o.presignSeconds, now: at }) };
      audit({ event: 'presign', tenant, key, size, ip, result: 'ok' });
      return { protocol: 1, id, token, upload, expiresAt: new Date(exp).toISOString() };
    },

    /**
     * POST /complete: verify the bytes, publish once, index. Retrying after a partial failure finishes the job and answers
     * the same asset; nothing ever overwrites a published object (its URL is `immutable` and may already be in sent
     * emails): a second upload with the still-valid presign is discarded. Deleted ids never come back.
     */
    async complete(tenant, body, ip) {
      const p = readToken(o.secret, body?.token);
      if (!p || p.v !== 1 || p.t !== tenant || p.i !== body?.id || !ID_RE.test(p.i) || !EXT_TYPE[p.e]) { audit({ event: 'complete', tenant, ip, result: 'forbidden' }); throw new ApiError(403, 'forbidden'); }
      // the upload may finish after the presign expired (slow connections): complete is allowed a grace period, no more
      if (now() > p.x + COMPLETE_GRACE_MS) { audit({ event: 'complete', tenant, ip, result: 'expired' }); throw new ApiError(400, 'expired'); }
      const file = `${p.i}.${p.e}`;
      const incoming = `incoming/${tenant}/${file}`, published = `public/${tenant}/${file}`;
      const idx = indexKey(tenant, p.i, p.e, p.s, p.n);
      const record = () => asset(tenant, p.i, p.e, p.s, p.n);
      const meta = JSON.stringify({ name: p.n, type: p.c, size: p.s });
      // deleted (soft: the index in trash/; hard: its tombstone): never revive it, whatever was uploaded again
      if (await findIndex(tenant, p.i, 'trash')) {
        await o.s3.del(incoming);
        audit({ event: 'complete', tenant, key: published, ip, result: 'deleted' });
        throw new ApiError(404, 'not_found');
      }
      /** Already published (a retry, or a replay with a re-used presign): discard any new upload, finish the index. */
      const replay = async () => {
        await o.s3.del(incoming);
        if (!(await findIndex(tenant, p.i))) await o.s3.put(idx, meta, { 'content-type': 'application/json' });
        audit({ event: 'complete', tenant, key: published, size: p.s, ip, result: 'already-published' });
        return record();
      };
      if (await o.s3.head(published, 1)) return replay();
      /**
       * The upload vanished or changed under us. A concurrent complete for the same id publishes and then deletes it
       * (issue #102): answer as that one did. Otherwise the client really changed / removed it: 409, retry.
       */
      const gone = async (status, message) => {
        if (await o.s3.head(published, 1)) return replay();
        throw new ApiError(status, 'bad_request', message);
      };
      const head = await o.s3.head(incoming, 16);
      if (!head) return gone(400, 'nothing uploaded');
      const reject = async (status, code, event = 'complete') => {
        await o.s3.del(incoming);
        audit({ event, tenant, key: incoming, size: head.size, ip, result: code });
        throw new ApiError(status, code);
      };
      if (head.size !== p.s) return reject(413, 'too_large');
      if (sniff(head.bytes) !== p.c) return reject(415, 'unsupported_type', 'verify-failed');
      // the exact bytes that were checked (If-Match on the ETag), re-checked in full, then written create-only
      let bytes;
      try { bytes = await o.s3.getBytes(incoming, { ifMatch: head.etag, max: p.s }); } catch (e) {
        if (e?.code === 'PreconditionFailed') return gone(409, 'upload changed during verification; retry');
        throw e;
      }
      if (!bytes) return gone(409, 'upload changed during verification; retry');
      if (bytes.length !== p.s) return reject(413, 'too_large');
      if (sniff(bytes) !== p.c) return reject(415, 'unsupported_type', 'verify-failed');
      try {
        await o.s3.put(published, bytes, { 'content-type': p.c, 'cache-control': 'public, max-age=31536000, immutable', 'content-disposition': 'inline', 'if-none-match': '*' });
      } catch (e) {
        if (e?.code === 'PreconditionFailed') return replay(); // published by a concurrent complete in between
        throw e;
      }
      await o.s3.put(idx, meta, { 'content-type': 'application/json' });
      await o.s3.del(incoming);
      audit({ event: 'complete', tenant, key: published, size: p.s, ip, result: 'ok' });
      return record();
    },

    /**
     * GET / : newest first. `q` searches the names (decoded from the index keys): at most 10 S3 pages are scanned per
     * request, then a cursor continues the scan. The cursor is the last index key looked at (opaque to the client,
     * checked to stay inside the tenant).
     */
    async list(tenant, { cursor, limit = 30, q = '' }) {
      const want = Math.max(1, Math.min(100, Number.isFinite(+limit) ? Math.round(+limit) : 30));
      const query = String(q ?? '').normalize('NFC').toLowerCase().slice(0, 200);
      const prefix = `index/${tenant}/`;
      let after;
      if (typeof cursor === 'string' && cursor) {
        if (cursor.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new ApiError(400, 'bad_request');
        after = Buffer.from(cursor, 'base64url').toString('utf8');
        if (!after.startsWith(prefix)) throw new ApiError(400, 'bad_request');
      }
      const items = [];
      let last = after;
      let more = false;
      for (let pages = 0; pages < 10; pages++) {
        const r = await o.s3.list(prefix, { startAfter: last, max: query ? 1000 : want });
        more = !!r.next;
        for (const it of r.items) {
          last = it.key;
          const a = parseIndex(tenant, it.key);
          if (a && (!query || a.name.toLowerCase().includes(query))) items.push(a);
          if (items.length === want) { more = more || it !== r.items[r.items.length - 1]; break; }
        }
        if (items.length === want || !more || !query) break;
      }
      return { items, ...(more && last ? { nextCursor: Buffer.from(last, 'utf8').toString('base64url') } : {}) };
    },

    /** DELETE /{id}: soft (index → trash, object tagged deleted=true, keeps sent emails working) or hard. */
    async remove(tenant, id, ip, mode = o.deleteMode) {
      const key = await findIndex(tenant, id);
      if (!key) throw new ApiError(404, 'not_found');
      const a = parseIndex(tenant, key);
      const file = `${id}.${Object.keys(EXT_TYPE).find((e) => a?.type === EXT_TYPE[e])}`;
      if (mode === 'hard') {
        // tombstone first (no name: erasure): a still-valid presign must not publish this id again (review m5).
        // It may expire after PRESIGN_SECONDS + COMPLETE_GRACE_MS (at most 30 minutes); keeping it is cheap.
        await o.s3.put(`trash/${tenant}/${file}.0~`, '', { 'content-type': 'application/octet-stream' });
        await o.s3.del(`public/${tenant}/${file}`);
        await o.s3.del(key);
      } else {
        await o.s3.copy(key, `trash/${key.slice('index/'.length)}`);
        await o.s3.del(key);
        await o.s3.tag(`public/${tenant}/${file}`, { deleted: 'true' }).catch(() => { /* tagging is best effort (lifecycle cleanup) */ });
      }
      audit({ event: 'delete', tenant, key, ip, result: mode });
    },

    /** Remove everything of a tenant (GDPR erasure / tenant leaving). Not exposed over HTTP. */
    async purgeTenant(tenant) {
      if (!TENANT_RE.test(tenant)) throw new ApiError(400, 'bad_request');
      let n = 0;
      for (const prefix of ['incoming', 'public', 'index', 'trash']) {
        let token;
        do {
          const r = await o.s3.list(`${prefix}/${tenant}/`, { token });
          for (const it of r.items) { await o.s3.del(it.key); n++; }
          token = r.next;
        } while (token);
      }
      audit({ event: 'purge-tenant', tenant, result: 'ok', size: n });
      return n;
    },
  };
}

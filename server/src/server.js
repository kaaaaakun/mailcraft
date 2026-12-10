/**
 * HTTP layer of the reference media server (protocol v1). node:http only.
 *
 *   POST   {basePath}/presign   {name, contentType, size}  → {protocol:1, id, token, upload, expiresAt}
 *   POST   {basePath}/complete  {id, token}                → MediaAsset
 *   GET    {basePath}/?cursor&limit&q                      → {items, nextCursor?}
 *   DELETE {basePath}/{id}                                 → 204
 *
 * Every request goes through `authorize(req)` first (your session / JWT check) → `{ tenant }`; everything a tenant
 * does stays under its own prefix. Errors are `{error:{code,message}}` with a generic message.
 */
import { ApiError, TENANT_RE } from './media.js';

const JSON_LIMIT = 16 * 1024;

/**
 * Client address for the audit log. Behind `hops` trusted proxies that each append to X-Forwarded-For, the client is
 * the `hops`-th entry from the right: everything left of it was sent by the client and can be forged.
 */
export function clientIp(req, hops) {
  const socket = req.socket?.remoteAddress ?? '';
  if (!(hops > 0)) return socket;
  const raw = req.headers['x-forwarded-for'];
  const list = (Array.isArray(raw) ? raw.join(',') : String(raw ?? '')).split(',').map((s) => s.trim()).filter(Boolean);
  const ip = list[list.length - hops];
  return ip && /^[0-9a-fA-F:.[\]]{2,64}$/.test(ip) ? ip : socket;
}

/**
 * Fixed-window rate limit per tenant and operation (in memory; replace with `rateLimit` for several instances).
 * At most `maxKeys` keys are kept: finished windows go first, then the least recently used keys that are not blocked
 * (so spraying fresh keys cannot reset a blocked one), and only when every kept key is blocked, the least recently
 * used blocked key. A newcomer is never refused because of other keys: a table full of blocked keys must not lock out
 * every other tenant. `onEvictBlocked(key)` reports that last case (log it: someone is spraying). With many tenants
 * and several instances, use a shared limiter (Redis, your gateway) instead.
 */
export function memoryRateLimit({ perMinute = 60, now = Date.now, maxKeys = 10_000, onEvictBlocked = undefined } = {}) {
  const hits = new Map(); // insertion order = least recently used first
  return (key) => {
    const w = Math.floor(now() / 60_000);
    let h = hits.get(key);
    hits.delete(key);
    if (!h || h.w !== w) h = { w, n: 0 };
    h.n++;
    hits.set(key, h);
    if (hits.size > maxKeys) {
      for (const [k, v] of hits) { if (hits.size <= maxKeys) break; if (v.w !== w) hits.delete(k); }
      for (const [k, v] of hits) { if (hits.size <= maxKeys) break; if (k !== key && v.n <= perMinute) hits.delete(k); }
      for (const k of hits.keys()) { if (hits.size <= maxKeys) break; if (k !== key) { hits.delete(k); onEvictBlocked?.(k); } }
    }
    return h.n <= perMinute;
  };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') { req.resume(); reject(new ApiError(415, 'bad_request', 'expected application/json')); return; }
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 64 * JSON_LIMIT) { req.destroy(); return; } // a flood: drop the connection
      if (size <= JSON_LIMIT) chunks.push(c); // over the limit: drain, then answer 413
    });
    req.on('end', () => {
      if (size > JSON_LIMIT) { reject(new ApiError(413, 'bad_request', 'body too large')); return; }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new ApiError(400, 'bad_request', 'invalid JSON')); }
    });
    req.on('error', reject);
  });
}

/**
 * @param {{ authorize: (req: import('node:http').IncomingMessage) => Promise<{tenant: string} | null> | {tenant: string} | null,
 *   store: ReturnType<typeof import('./media.js').createMediaStore>, basePath?: string, corsOrigins?: string[], rateLimit?: (key: string) => boolean,
 *   onError?: (e: unknown) => void, trustProxy?: number, maxConcurrentComplete?: number, completeQueueMs?: number }} o
 *   trustProxy = number of trusted proxies in front (0: none). maxConcurrentComplete (default 4): `complete` holds the
 *   upload in memory (the bytes read back, then the same buffer written out: about 2 × MAX_BYTES each at the peak), so
 *   at most this many run at once; more wait up to completeQueueMs (default 2000) for a slot, then get 503 +
 *   Retry-After (code `rate_limited`), without using the tenant's rate limit. Peak ≈ 2 × MAX_BYTES × this.
 */
export function createHandler(o) {
  const base = (o.basePath ?? '/api/media').replace(/\/+$/, '');
  const origins = new Set(o.corsOrigins ?? []);
  const limit = o.rateLimit ?? memoryRateLimit();
  const maxComplete = o.maxConcurrentComplete ?? 4;
  const queueMs = o.completeQueueMs ?? 2000;
  let completing = 0;
  /** @type {{ go: (ok: boolean) => void, timer: ReturnType<typeof setTimeout> }[]} */
  const waiting = [];
  /** A `complete` slot: now, or within `queueMs` (FIFO), else false. */
  const acquire = () => new Promise((resolve) => {
    if (completing < maxComplete) { completing++; resolve(true); return; }
    if (waiting.length >= 64 * maxComplete) { resolve(false); return; }
    const w = { go: resolve, timer: setTimeout(() => { waiting.splice(waiting.indexOf(w), 1); resolve(false); }, queueMs) };
    waiting.push(w);
  });
  const release = () => {
    const w = waiting.shift();
    if (w) { clearTimeout(w.timer); w.go(true); } else completing--;
  };
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const fail = (res, e) => {
    const err = e instanceof ApiError ? e : new ApiError(500, 'internal');
    if (!(e instanceof ApiError)) o.onError?.(e);
    if (err.status === 503) res.setHeader('retry-after', '1');
    send(res, err.status, { error: { code: err.code, message: err.code } }); // generic: never echo internals
  };

  return async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const origin = req.headers.origin;
    if (origin && origins.has(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-credentials', 'true');
      res.setHeader('vary', 'Origin');
    }
    if (url.pathname !== base && !url.pathname.startsWith(base + '/')) return send(res, 404, { error: { code: 'not_found', message: 'not_found' } });
    if (req.method === 'OPTIONS') {
      if (!origin || !origins.has(origin)) { res.writeHead(403); res.end(); return; }
      res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, DELETE', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '600' });
      res.end();
      return;
    }
    const ip = clientIp(req, o.trustProxy ?? 0);
    try {
      const who = await o.authorize(req);
      if (!who) throw new ApiError(401, 'unauthorized');
      const tenant = who.tenant;
      if (typeof tenant !== 'string' || !TENANT_RE.test(tenant)) throw new ApiError(403, 'forbidden');
      const sub = url.pathname.slice(base.length) || '/';
      if (req.method === 'POST' && sub === '/presign') {
        if (!limit(`${tenant}:presign`)) throw new ApiError(429, 'rate_limited');
        return send(res, 200, await o.store.presign(tenant, await readJson(req), ip));
      }
      if (req.method === 'POST' && sub === '/complete') {
        const body = await readJson(req);
        // memory cap (review m6): wait briefly for a slot, else 503 + Retry-After. Checked before the tenant's quota,
        // so a busy server does not use up the tenant's requests (the client retries complete, it is idempotent)
        if (!(await acquire())) throw new ApiError(503, 'rate_limited', 'busy');
        try {
          if (!limit(`${tenant}:complete`)) throw new ApiError(429, 'rate_limited');
          return send(res, 200, await o.store.complete(tenant, body, ip));
        } finally { release(); }
      }
      if (req.method === 'GET' && sub === '/') {
        if (!limit(`${tenant}:list`)) throw new ApiError(429, 'rate_limited');
        const p = url.searchParams;
        return send(res, 200, await o.store.list(tenant, { cursor: p.get('cursor') ?? undefined, limit: p.get('limit') ?? 30, q: p.get('q') ?? '' }));
      }
      if (req.method === 'DELETE' && /^\/[^/]+$/.test(sub)) {
        if (!limit(`${tenant}:delete`)) throw new ApiError(429, 'rate_limited');
        let id;
        try { id = decodeURIComponent(sub.slice(1)); } catch { throw new ApiError(404, 'not_found'); }
        await o.store.remove(tenant, id, ip); // ids are checked against ID_RE: `..`, `/`, encodings → 404
        res.writeHead(204, { 'cache-control': 'no-store' }); res.end();
        return;
      }
      throw new ApiError(404, 'not_found');
    } catch (e) {
      fail(res, e);
    }
  };
}

/**
 * A mock of the media API (HTTP protocol v1, docs/requirements/image-storage.md §4) plus a fake "storage" endpoint
 * standing in for S3's presigned POST / PUT, on a real local HTTP server. In memory; for tests only (not the
 * reference server: no tenants, no S3, no CORS).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';

export interface MockRequest { method: string; path: string; headers: Record<string, string | string[] | undefined>; body?: string }
export interface MockAsset { id: string; url: string; name: string; size: number; type: string; createdAt: string; bytes: Buffer }

export interface MockMediaServer {
  origin: string;
  /** API base URL (`${origin}/api/media`). */
  baseUrl: string;
  requests: MockRequest[];
  assets: MockAsset[];
  /** Accepted bearer token (`Authorization: Bearer <token>`); `null` = no auth. */
  token: string | null;
  /** `'POST'` (S3 presigned POST with fields) or `'PUT'` (R2-style presigned PUT). */
  uploadMethod: 'POST' | 'PUT';
  maxBytes: number;
  /** Answer the next request to `path` with this status / body instead (once). */
  failNext(path: string, status: number, body: unknown, contentType?: string): void;
  close(): Promise<void>;
}

const MAGIC: [string, number[]][] = [['image/png', [0x89, 0x50, 0x4e, 0x47]], ['image/jpeg', [0xff, 0xd8, 0xff]], ['image/gif', [0x47, 0x49, 0x46, 0x38]]];

function read(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function startMockMediaServer(): Promise<MockMediaServer> {
  const pending = new Map<string, { key: string; name: string; type: string; size: number; token: string }>();
  const stored = new Map<string, Buffer>();
  const fails = new Map<string, { status: number; body: unknown; contentType: string }>();
  let server!: Server;
  const m: MockMediaServer = {
    origin: '', baseUrl: '', requests: [], assets: [], token: null, uploadMethod: 'POST', maxBytes: 1_000_000,
    failNext(path, status, body, contentType = 'application/json') { fails.set(path, { status, body, contentType }); },
    close: () => new Promise((r) => server.close(() => r())),
  };
  const json = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const apiErr = (res: ServerResponse, status: number, code: string) => json(res, status, { error: { code, message: `server says: ${code} <b>raw</b>` } });
  const xmlErr = (res: ServerResponse, status: number, code: string) => { res.writeHead(status, { 'Content-Type': 'application/xml' }); res.end(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>x</Message></Error>`); };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', m.origin);
    const raw = await read(req);
    const path = url.pathname;
    m.requests.push({ method: req.method ?? '', path: path + url.search, headers: req.headers, body: path.startsWith('/storage/') ? undefined : raw.toString('utf8') });
    const f = fails.get(path);
    if (f) {
      fails.delete(path);
      res.writeHead(f.status, { 'Content-Type': f.contentType });
      res.end(typeof f.body === 'string' ? f.body : JSON.stringify(f.body));
      return;
    }

    // ---- storage (presigned target): no auth header, no cookies expected
    if (path.startsWith('/storage/')) {
      const key = decodeURIComponent(path.slice('/storage/'.length));
      const p = Array.from(pending.values()).find((x) => x.key === key);
      if (!p) return xmlErr(res, 403, 'AccessDenied');
      let bytes: Buffer;
      if (req.method === 'POST') {
        const fd = await new Request('http://x/', { method: 'POST', headers: { 'content-type': String(req.headers['content-type']) }, body: raw }).formData();
        const names = Array.from(fd.keys());
        if (names[names.length - 1] !== 'file' || fd.get('key') !== key || fd.get('Content-Type') !== p.type) return xmlErr(res, 403, 'AccessDenied');
        const file = fd.get('file') as Blob;
        bytes = Buffer.from(await file.arrayBuffer());
      } else if (req.method === 'PUT') {
        if (req.headers['content-type'] !== p.type || req.headers['x-amz-meta-test'] !== 'yes') return xmlErr(res, 403, 'SignatureDoesNotMatch');
        bytes = raw;
      } else return xmlErr(res, 405, 'MethodNotAllowed');
      if (bytes.length > m.maxBytes || bytes.length !== p.size) return xmlErr(res, 400, 'EntityTooLarge');
      stored.set(key, bytes);
      res.writeHead(204); res.end();
      return;
    }

    if (!path.startsWith('/api/media')) return json(res, 404, { error: { code: 'not_found', message: '' } });
    if (m.token !== null && req.headers.authorization !== `Bearer ${m.token}`) return apiErr(res, 401, 'unauthorized');
    const sub = path.slice('/api/media'.length) || '/';
    let body: Record<string, unknown> = {};
    if (raw.length) { try { body = JSON.parse(raw.toString('utf8')); } catch { return apiErr(res, 400, 'bad_request'); } }

    if (req.method === 'POST' && sub === '/presign') {
      const name = String(body.name ?? ''), type = String(body.contentType ?? ''), size = Number(body.size);
      if (!MAGIC.some(([t]) => t === type)) return apiErr(res, 415, 'unsupported_type');
      if (!(size > 0) || size > m.maxBytes) return apiErr(res, 413, 'too_large');
      const id = `${String(9_999_999_999_999 - Date.now()).padStart(13, '0')}-${randomBytes(8).toString('base64url')}`;
      const token = randomBytes(16).toString('hex');
      const key = `incoming/t1/${id}`;
      pending.set(id, { key, name, type, size, token });
      const url = `${m.origin}/storage/${encodeURIComponent(key)}`;
      const upload = m.uploadMethod === 'POST'
        ? { method: 'POST', url, fields: { key, 'Content-Type': type, policy: 'p', 'x-amz-signature': 's' } }
        : { method: 'PUT', url, headers: { 'Content-Type': type, 'x-amz-meta-test': 'yes' } };
      return json(res, 200, { protocol: 1, id, token, upload, expiresAt: new Date(Date.now() + 300_000).toISOString() });
    }
    if (req.method === 'POST' && sub === '/complete') {
      const p = pending.get(String(body.id));
      if (!p || p.token !== body.token) return apiErr(res, 403, 'forbidden');
      const bytes = stored.get(p.key);
      if (!bytes) return apiErr(res, 400, 'bad_request');
      const magic = MAGIC.find(([t]) => t === p.type)![1];
      if (!magic.every((b, i) => bytes[i] === b)) { stored.delete(p.key); return apiErr(res, 415, 'unsupported_type'); }
      pending.delete(String(body.id));
      const id = String(body.id);
      const a: MockAsset = { id, url: `${m.origin}/public/${id}.${p.type.split('/')[1]}`, name: p.name, size: p.size, type: p.type, createdAt: new Date().toISOString(), bytes };
      m.assets.unshift(a);
      const { bytes: _b, ...out } = a;
      return json(res, 200, out);
    }
    if (req.method === 'GET' && sub === '/') {
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') ?? 30) || 30));
      const q = url.searchParams.get('q') ?? '';
      const start = Number(url.searchParams.get('cursor') ?? 0) || 0;
      const all = m.assets.filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase()));
      const items = all.slice(start, start + limit).map(({ bytes: _b, ...a }) => a);
      return json(res, 200, { items, ...(start + limit < all.length ? { nextCursor: String(start + limit) } : {}) });
    }
    if (req.method === 'DELETE' && sub.length > 1) {
      const id = decodeURIComponent(sub.slice(1));
      const i = m.assets.findIndex((a) => a.id === id);
      if (i < 0) return apiErr(res, 404, 'not_found');
      m.assets.splice(i, 1);
      return json(res, 204);
    }
    return apiErr(res, 400, 'bad_request');
  }

  server = createServer((req, res) => { handle(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  m.origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  m.baseUrl = `${m.origin}/api/media`;
  return m;
}

/** A tiny file whose bytes start with the magic number of `type` (or not, with `fake`). */
export function imageFile(name: string, type = 'image/png', size = 64, fake = false): File {
  const magic = fake ? [0x3c, 0x73, 0x76, 0x67] : MAGIC.find(([t]) => t === type)?.[1] ?? [];
  const bytes = new Uint8Array(size);
  bytes.set(magic.slice(0, size));
  return new File([bytes], name, { type });
}

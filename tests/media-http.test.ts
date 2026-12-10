// @vitest-environment node
/**
 * createHttpMediaAdapter against a real local HTTP server speaking protocol v1 (tests/helpers/mock-media-server.ts),
 * plus a fake XMLHttpRequest for upload progress / abort / XML storage errors (Node has no XHR: the adapter falls
 * back to fetch there). Requirements §5 "HTTP client": every error code, 401 → refresh → one retry, headers
 * evaluated per request, abort, monotonic progress, POST / PUT, id encoding.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpMediaAdapter, storageError } from '../src/editor/media-http';
import { MediaError, type MediaErrorCode } from '../src/editor/media';
import { imageFile, startMockMediaServer, type MockMediaServer } from './helpers/mock-media-server.mjs';

let m: MockMediaServer;
beforeEach(async () => { m = await startMockMediaServer(); });
afterEach(async () => { await m.close(); });

const urlOf = (u: RequestInfo | URL) => (typeof u === 'string' ? u : u instanceof URL ? u.href : u.url);
const codeOf = async (p: Promise<unknown>): Promise<MediaErrorCode | 'resolved'> => {
  try { await p; return 'resolved'; } catch (e) { expect(e).toBeInstanceOf(MediaError); return (e as MediaError).code; }
};

describe('createHttpMediaAdapter: happy paths', () => {
  it('upload with a presigned POST: presign → storage (multipart, file last) → complete; API headers never reach storage', async () => {
    m.token = 'T1';
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl + '/', headers: () => ({ Authorization: 'Bearer T1' }) });
    const progress: number[] = [];
    const asset = await a.upload(imageFile('写真 1.png'), { onProgress: (l, t) => progress.push(l / t) });
    expect(asset).toMatchObject({ name: '写真 1.png', type: 'image/png', size: 64 });
    expect(asset.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/public\/\d{13}-[\w-]+\.png$/);
    expect(m.requests.map((r) => `${r.method} ${r.path.replace(/\/storage\/.*/, '/storage/…')}`)).toEqual(['POST /api/media/presign', 'POST /storage/…', 'POST /api/media/complete']);
    const [pre, put, done] = m.requests;
    expect(pre.headers.authorization).toBe('Bearer T1');
    expect(pre.headers['content-type']).toBe('application/json');
    expect(JSON.parse(pre.body!)).toEqual({ name: '写真 1.png', contentType: 'image/png', size: 64 });
    expect(put.headers.authorization).toBeUndefined();
    expect(put.headers.cookie).toBeUndefined();
    expect(JSON.parse(done.body!)).toMatchObject({ id: asset.id });
    expect(progress).toEqual([0, 1]); // fetch fallback: start and end only
  });

  it('upload with a presigned PUT (R2): raw bytes with the signed headers', async () => {
    m.uploadMethod = 'PUT';
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    const asset = await a.upload(imageFile('a.gif', 'image/gif', 100), {});
    expect(asset.type).toBe('image/gif');
    const put = m.requests[1];
    expect(put.method).toBe('PUT');
    expect(put.headers['content-type']).toBe('image/gif');
    expect(m.assets[0].bytes.length).toBe(100);
  });

  it('list: newest first, cursor paging, q search, limit clamped; GET / DELETE send no Content-Type (no preflight for that)', async () => {
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    for (const n of ['cat.png', 'dog.png', 'cat2.png']) await a.upload(imageFile(n), {});
    const p1 = await a.list({ limit: 2 });
    expect(p1.items.map((x) => x.name)).toEqual(['cat2.png', 'dog.png']);
    expect(p1.nextCursor).toBe('2');
    const p2 = await a.list({ limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((x) => x.name)).toEqual(['cat.png']);
    expect(p2.nextCursor ?? null).toBeNull();
    expect((await a.list({ query: 'CAT' })).items.map((x) => x.name)).toEqual(['cat2.png', 'cat.png']);
    await a.list({ limit: 1000 });
    const gets = m.requests.filter((r) => r.method === 'GET');
    expect(gets.map((r) => r.path)).toEqual(['/api/media/?limit=2', '/api/media/?limit=2&cursor=2', '/api/media/?limit=30&q=CAT', '/api/media/?limit=100']);
    expect(gets.every((r) => r.headers['content-type'] === undefined)).toBe(true);
    await a.delete!(p1.items[0].id);
    expect(m.assets.map((x) => x.name)).toEqual(['dog.png', 'cat.png']);
    const del = m.requests[m.requests.length - 1];
    expect(del.method).toBe('DELETE');
    expect(del.headers['content-type']).toBeUndefined();
  });

  it('delete encodes the id as one path segment', async () => {
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    expect(await codeOf(a.delete!('../a/b c?x#y'))).toBe('not_found');
    expect(m.requests[0].path).toBe('/api/media/..%2Fa%2Fb%20c%3Fx%23y');
  });

  it('server answers are sanitized (an asset without a usable url is a failure, list items are filtered)', async () => {
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    m.failNext('/api/media/', 200, { items: [{ id: 'x', url: 'javascript:alert(1)', name: 'x' }, { id: 'y', url: 'https://cdn.example/y.png', name: '<img onerror=1>' }] });
    expect((await a.list({})).items).toMatchObject([{ id: 'y', url: 'https://cdn.example/y.png', name: '<img onerror=1>' }]);
    m.failNext('/api/media/complete', 200, { id: 'z', url: 'data:text/html,x', name: 'z' });
    expect(await codeOf(a.upload(imageFile('z.png'), {}))).toBe('failed');
  });
});

describe('createHttpMediaAdapter: errors', () => {
  const cases: [string, number, unknown, MediaErrorCode][] = [
    ['unsupported_type', 415, { error: { code: 'unsupported_type', message: 'x' } }, 'unsupported_type'],
    ['too_large', 413, { error: { code: 'too_large' } }, 'too_large'],
    ['unauthorized (no onUnauthorized)', 401, { error: { code: 'unauthorized' } }, 'unauthorized'],
    ['forbidden', 403, { error: { code: 'forbidden' } }, 'forbidden'],
    ['not_found', 404, { error: { code: 'not_found' } }, 'not_found'],
    ['rate_limited', 429, { error: { code: 'rate_limited' } }, 'rate_limited'],
    ['expired', 400, { error: { code: 'expired' } }, 'failed'],
    ['bad_request', 400, { error: { code: 'bad_request' } }, 'failed'],
    ['internal', 500, { error: { code: 'internal' } }, 'failed'],
    ['unknown code, status 429', 429, { error: { code: 'whatever' } }, 'rate_limited'],
    ['HTML 502 page', 502, '<html>bad gateway</html>', 'failed'],
    ['413 without a body', 413, '', 'too_large'],
    ['code given as a non-string', 403, { error: { code: 7 } }, 'forbidden'],
    ['__proto__ as the code', 400, { error: { code: '__proto__' } }, 'failed'],
  ];
  for (const [name, status, body, code] of cases) {
    it(`${name} → ${code} (the server's message is never used)`, async () => {
      const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
      m.failNext('/api/media/presign', status, body, typeof body === 'string' ? 'text/html' : 'application/json');
      try { await a.upload(imageFile('a.png'), {}); expect.unreachable(); } catch (e) {
        expect((e as MediaError).code).toBe(code);
        expect((e as MediaError).message).toBe(code);
      }
    });
  }

  it('real server validation: wrong type, too large, a fake image (magic bytes) after upload', async () => {
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    expect(await codeOf(a.upload(new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' }), {}))).toBe('unsupported_type');
    m.maxBytes = 10;
    expect(await codeOf(a.upload(imageFile('big.png'), {}))).toBe('too_large');
    m.maxBytes = 1000;
    expect(await codeOf(a.upload(imageFile('fake.png', 'image/png', 64, true), {}))).toBe('unsupported_type');
  });

  it('storage XML errors map to codes', () => {
    const xml = (c: string) => `<?xml version="1.0"?><Error><Code>${c}</Code></Error>`;
    expect(storageError(400, xml('EntityTooLarge'))).toBe('too_large');
    expect(storageError(403, xml('AccessDenied'))).toBe('forbidden');
    expect(storageError(403, xml('SignatureDoesNotMatch'))).toBe('forbidden');
    expect(storageError(400, xml('ExpiredToken'))).toBe('forbidden');
    expect(storageError(503, xml('SlowDown'))).toBe('rate_limited');
    expect(storageError(413, '')).toBe('too_large');
    expect(storageError(500, 'oops')).toBe('failed');
  });

  it('storage refusal over the wire (PUT without the signed headers) → forbidden', async () => {
    m.uploadMethod = 'PUT';
    m.failNext('/api/media/presign', 200, { protocol: 1, id: 'i', token: 't', upload: { method: 'PUT', url: `${m.origin}/storage/nope`, headers: {} } });
    expect(await codeOf(createHttpMediaAdapter({ baseUrl: m.baseUrl }).upload(imageFile('a.png'), {}))).toBe('forbidden');
  });

  it('bad presign answers fail before any bytes are sent (protocol, method, javascript: url, non-string fields)', async () => {
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    const bad = [
      { protocol: 2, id: 'i', token: 't', upload: { method: 'POST', url: `${m.origin}/storage/x`, fields: {} } },
      { protocol: 1, id: 'i', token: 't', upload: { method: 'PATCH', url: `${m.origin}/storage/x` } },
      { protocol: 1, id: 'i', token: 't', upload: { method: 'POST', url: 'javascript:alert(1)', fields: {} } },
      { protocol: 1, id: 'i', token: 't', upload: { method: 'POST', url: `${m.origin}/storage/x`, fields: { a: 1 } } },
      { protocol: 1, token: 't', upload: { method: 'POST', url: `${m.origin}/storage/x`, fields: {} } },
    ];
    for (const b of bad) {
      m.failNext('/api/media/presign', 200, b);
      expect(await codeOf(a.upload(imageFile('a.png'), {}))).toBe('failed');
    }
    expect(m.requests.filter((r) => r.path.startsWith('/storage/'))).toEqual([]);
  });

  it('API redirects are refused: custom auth headers never reach another origin, a redirected answer is not trusted (review m1)', async () => {
    const evil = await startMockMediaServer();
    try {
      const a = createHttpMediaAdapter({ baseUrl: m.baseUrl, headers: { 'X-Api-Key': 'K' } });
      for (const status of [301, 302, 307, 308]) {
        m.redirectNext('/api/media/presign', `${evil.baseUrl}/presign`, status);
        expect(await codeOf(a.upload(imageFile('a.png'), {}))).toBe('network');
        m.redirectNext('/api/media/', `${evil.baseUrl}/`, status);
        expect(await codeOf(a.list({}))).toBe('network');
      }
      expect(evil.requests).toEqual([]);
      expect(m.requests.filter((r) => r.path.startsWith('/storage/'))).toEqual([]);
      // a custom fetch that follows redirects anyway: the answer is refused
      const followed = createHttpMediaAdapter({ baseUrl: m.baseUrl, fetch: async (u, i) => {
        expect(i?.redirect).toBe('error');
        const r = await fetch(urlOf(u).replace(m.baseUrl, evil.baseUrl), { ...i, redirect: 'follow' });
        Object.defineProperty(r, 'redirected', { value: true });
        return r;
      } });
      expect(await codeOf(followed.list({}))).toBe('failed');
    } finally { await evil.close(); }
  });

  it('an http: upload URL on an https: page fails early with a clear message, unless loopback or allowInsecure (review n2)', async () => {
    vi.stubGlobal('location', { href: 'https://app.example.com/editor' });
    try {
      const presign = (host: string) => ({ protocol: 1, id: 'i', token: 't', upload: { method: 'POST', url: `http://${host}/storage/x`, fields: {} } });
      const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
      m.failNext('/api/media/presign', 200, presign('storage.example.com'));
      let err: unknown;
      try { await a.upload(imageFile('a.png'), {}); } catch (e) { err = e; }
      expect((err as MediaError).code).toBe('failed');
      expect((err as MediaError).message).toMatch(/mixed content.*allowInsecure/);
      expect(m.requests.filter((r) => r.path.startsWith('/storage/'))).toEqual([]);
      // loopback (local MinIO) is fine on an https page; anything else needs allowInsecure
      const sent: string[] = [];
      const fakeStorage = (o: { allowInsecure?: boolean }) => createHttpMediaAdapter({ baseUrl: m.baseUrl, ...o, fetch: async (u, i) => {
        if (urlOf(u).startsWith(m.origin)) return fetch(u, i);
        sent.push(urlOf(u));
        return new Response(null, { status: 204 });
      } });
      for (const [host, o] of [['localhost:9100', {}], ['127.0.0.1:9100', {}], ['[::1]:9100', {}], ['storage.example.com', { allowInsecure: true }]] as const) {
        m.failNext('/api/media/presign', 200, presign(host));
        m.failNext('/api/media/complete', 200, { id: 'i', url: 'https://img.example.com/i.png', name: 'a.png' });
        expect((await fakeStorage(o).upload(imageFile('a.png'), {})).id).toBe('i');
      }
      expect(sent).toEqual(['http://localhost:9100/storage/x', 'http://127.0.0.1:9100/storage/x', 'http://[::1]:9100/storage/x', 'http://storage.example.com/storage/x']);
    } finally { vi.unstubAllGlobals(); }
  });

  it('network failure → network; aborted before / during → aborted', async () => {
    const port = Number(new URL(m.origin).port);
    await m.close();
    m = await startMockMediaServer();
    const dead = createHttpMediaAdapter({ baseUrl: `http://127.0.0.1:${port}/api/media` });
    expect(await codeOf(dead.list({}))).toBe('network');
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    const ac = new AbortController();
    ac.abort();
    expect(await codeOf(a.upload(imageFile('a.png'), { signal: ac.signal }))).toBe('aborted');
    expect(await codeOf(a.list({ signal: ac.signal }))).toBe('aborted');
    // abort while the API call is in flight
    const slow = createHttpMediaAdapter({ baseUrl: m.baseUrl, fetch: (_u, i) => new Promise((_, rej) => { i?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))); }) });
    const ac2 = new AbortController();
    const p = codeOf(slow.list({ signal: ac2.signal }));
    ac2.abort();
    expect(await p).toBe('aborted');
  });
});

describe('createHttpMediaAdapter: a busy server (503 on complete, #86 review m8)', () => {
  it('complete is retried after Retry-After (3 times at most); presign / list are not', async () => {
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    m.busyNext('/api/media/complete', 2, '0');
    const asset = await a.upload(imageFile('a.png'), {});
    expect(asset.name).toBe('a.png');
    expect(m.requests.filter((r) => r.path === '/api/media/complete').length).toBe(3);
    expect(m.assets.length).toBe(1);
    // still busy after 3 retries: the error the user sees is "try again shortly"
    m.busyNext('/api/media/complete', 4, '0');
    expect(await codeOf(a.upload(imageFile('b.png'), {}))).toBe('rate_limited');
    m.busyNext('/api/media/presign', 1, '0');
    expect(await codeOf(a.upload(imageFile('c.png'), {}))).toBe('rate_limited');
    m.busyNext('/api/media/', 1, '0');
    expect(await codeOf(a.list({}))).toBe('rate_limited');
  });
  it('a 503 without Retry-After waits 1 s, as documented (#86 review n2)', async () => {
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    m.busyNext('/api/media/complete', 1, '');
    const t0 = Date.now();
    await a.upload(imageFile('a.png'), {});
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1000);
  });
  it('waits for Retry-After (capped at 5 s, with jitter) and stops waiting when aborted', async () => {
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl });
    m.busyNext('/api/media/complete', 1, '1');
    const t0 = Date.now();
    await a.upload(imageFile('a.png'), {});
    const took = Date.now() - t0;
    expect(took).toBeGreaterThanOrEqual(1000);
    expect(took).toBeLessThan(2500);
    m.busyNext('/api/media/complete', 1, '3600');
    const ac = new AbortController();
    const p = a.upload(imageFile('b.png'), { signal: ac.signal });
    await new Promise((r) => setTimeout(r, 150));
    const t1 = Date.now();
    ac.abort();
    expect(await codeOf(p)).toBe('aborted');
    expect(Date.now() - t1).toBeLessThan(500);
  });
});

describe('createHttpMediaAdapter: auth', () => {
  it('headers are evaluated for every request; 401 → onUnauthorized → one retry with the new header', async () => {
    m.token = 'new';
    let tok = 'old';
    const headers = vi.fn(async () => ({ Authorization: `Bearer ${tok}` }));
    const onUnauthorized = vi.fn(async () => { tok = 'new'; });
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl, headers, onUnauthorized });
    await a.upload(imageFile('a.png'), {});
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    // presign (401) + presign again + complete; the storage upload does not ask for headers
    expect(headers).toHaveBeenCalledTimes(3);
    expect(m.requests.map((r) => r.headers.authorization ?? '-')).toEqual(['Bearer old', 'Bearer new', '-', 'Bearer new']);
  });

  it('a second 401 is final (no loop); a throwing onUnauthorized → unauthorized', async () => {
    m.token = 'never';
    const onUnauthorized = vi.fn(async () => {});
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl, headers: { Authorization: 'Bearer x' }, onUnauthorized });
    expect(await codeOf(a.list({}))).toBe('unauthorized');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(m.requests.length).toBe(2);
    const b = createHttpMediaAdapter({ baseUrl: m.baseUrl, onUnauthorized: () => { throw new Error('login required'); } });
    expect(await codeOf(b.list({}))).toBe('unauthorized');
  });

  it('credentials: same-origin by default for the API, configurable; omit for storage', async () => {
    const seen: [string, RequestCredentials | undefined][] = [];
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl, credentials: 'include', fetch: (u, i) => { seen.push([urlOf(u).includes('/storage/') ? 'storage' : 'api', i?.credentials]); return fetch(u, i); } });
    await a.upload(imageFile('a.png'), {});
    expect(seen).toEqual([['api', 'include'], ['storage', 'omit'], ['api', 'include']]);
  });
});

describe('createHttpMediaAdapter: storage upload with XHR', () => {
  /** Fake XHR driven by the test: records what was sent, then plays `script`. */
  interface FakeXhrLike {
    method: string; url: string; headers: Record<string, string>; body: unknown; withCredentials: boolean; status: number; responseText: string;
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null };
    onload: (() => void) | null; onerror: (() => void) | null;
  }
  function fakeXhr(script: (x: FakeXhrLike) => void) {
    const made: FakeXhrLike[] = [];
    class FakeXhr {
      method = ''; url = ''; headers: Record<string, string> = {}; body: unknown; withCredentials = true; status = 0; responseText = '';
      upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
      onload: (() => void) | null = null; onerror: (() => void) | null = null; onabort: (() => void) | null = null; ontimeout: (() => void) | null = null;
      open(m: string, u: string) { this.method = m; this.url = u; }
      setRequestHeader(k: string, v: string) { if (k.toLowerCase() === 'content-length') throw new Error('forbidden'); this.headers[k] = v; }
      send(b: unknown) { this.body = b; made.push(this); queueMicrotask(() => script(this)); }
      abort() { this.onabort?.(); }
    }
    return { made, xhr: () => new FakeXhr() as unknown as XMLHttpRequest };
  }

  it('progress is monotonic and ends at 100 %; no credentials; PUT headers set (forbidden ones skipped)', async () => {
    m.uploadMethod = 'PUT';
    const { made, xhr } = fakeXhr((x) => {
      for (const l of [10, 5, 30, 30, 64, 70]) x.upload.onprogress?.({ lengthComputable: true, loaded: l, total: 64 });
      // pretend the bytes arrived: hand them to the mock storage so /complete finds them
      void fetch(x.url, { method: 'PUT', headers: x.headers, body: x.body as Blob }).then(() => { x.status = 200; x.onload?.(); });
    });
    const progress: number[] = [];
    m.failNext('/never', 200, {});
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl, xhr });
    const realPresign = await (await fetch(m.baseUrl + '/presign', { method: 'POST', body: JSON.stringify({ name: 'a.png', contentType: 'image/png', size: 64 }) })).json();
    realPresign.upload.headers['Content-Length'] = '64';
    m.failNext('/api/media/presign', 200, realPresign);
    const asset = await a.upload(imageFile('a.png'), { onProgress: (l) => progress.push(l) });
    expect(asset.name).toBe('a.png');
    expect(progress).toEqual([10, 30, 64]);
    expect(made[0].withCredentials).toBe(false);
    expect(made[0].method).toBe('PUT');
    expect(made[0].headers).toEqual({ 'Content-Type': 'image/png', 'x-amz-meta-test': 'yes' });
  });

  it('POST sends FormData with the fields first and the file last', async () => {
    const { made, xhr } = fakeXhr((x) => { x.status = 403; x.responseText = '<Error><Code>AccessDenied</Code></Error>'; x.onload?.(); });
    const a = createHttpMediaAdapter({ baseUrl: m.baseUrl, xhr });
    expect(await codeOf(a.upload(imageFile('a.png'), {}))).toBe('forbidden');
    const fd = made[0].body as FormData;
    expect(Array.from(fd.keys())).toEqual(['key', 'Content-Type', 'policy', 'x-amz-signature', 'file']);
  });

  it('abort during the upload → aborted (and the XHR is aborted); XML EntityTooLarge → too_large; error → network', async () => {
    const ac = new AbortController();
    const hold = fakeXhr(() => { ac.abort(); });
    expect(await codeOf(createHttpMediaAdapter({ baseUrl: m.baseUrl, xhr: hold.xhr }).upload(imageFile('a.png'), { signal: ac.signal }))).toBe('aborted');
    expect(m.requests.some((r) => r.path === '/api/media/complete')).toBe(false);
    const big = fakeXhr((x) => { x.status = 400; x.responseText = '<Error><Code>EntityTooLarge</Code></Error>'; x.onload?.(); });
    expect(await codeOf(createHttpMediaAdapter({ baseUrl: m.baseUrl, xhr: big.xhr }).upload(imageFile('a.png'), {}))).toBe('too_large');
    const net = fakeXhr((x) => x.onerror?.());
    expect(await codeOf(createHttpMediaAdapter({ baseUrl: m.baseUrl, xhr: net.xhr }).upload(imageFile('a.png'), {}))).toBe('network');
  });
});

it('createHttpMediaAdapter requires a baseUrl', () => {
  expect(() => createHttpMediaAdapter({} as never)).toThrow(TypeError);
});

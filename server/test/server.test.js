// Unit tests of the reference media server (node:test, no dependencies): SigV4 against AWS's published examples,
// the protocol operations on an in-memory S3, the HTTP layer (auth, tenants, CORS, limits) and the configuration.
// Run: cd server && npm test   (the MinIO end-to-end check is `npm run e2e:minio`).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { presignUrl, signHeaders, EMPTY_SHA256 } from '../src/sigv4.js';
import { createMediaStore, readToken, makeToken, sniff, cleanName, ApiError, COMPLETE_GRACE_MS } from '../src/media.js';
import { createHandler, memoryRateLimit, clientIp } from '../src/server.js';
import { readConfig, ConfigError } from '../src/config.js';
import { startServer } from '../src/start.js';
import { fakeS3, PNG, JPEG, GIF, pad } from './fake-s3.js';

const SECRET = 'x'.repeat(40);
const AWS = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' };
const T0 = Date.UTC(2026, 11, 11, 0, 0, 0);

function setup(extra = {}) {
  const s3 = fakeS3();
  const log = [];
  let t = T0;
  const store = createMediaStore({ s3, secret: SECRET, publicBaseUrl: 'https://img.example.com/', maxBytes: 1000, types: ['image/png', 'image/jpeg', 'image/gif'], uploadMethod: 'POST', presignSeconds: 300, deleteMode: 'soft', audit: (e) => log.push(e), now: () => t, ...extra });
  return { s3, store, log, tick: (ms) => { t += ms; } };
}
async function uploaded(env, tenant, name, bytes, type = 'image/png') {
  const p = await env.store.presign(tenant, { name, contentType: type, size: bytes.length }, '1.2.3.4');
  env.s3.upload(`incoming/${tenant}/${p.id}.${{ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }[type]}`, bytes);
  return p;
}
const code = async (p) => { try { await p; return 'resolved'; } catch (e) { assert.ok(e instanceof ApiError, String(e)); return e.code; } };

describe('SigV4 (AWS documentation examples)', () => {
  test('presigned GET URL: examplebucket/test.txt, 2013-05-24, 86400 s', () => {
    const url = presignUrl(AWS, { method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', expiresIn: 86400, now: new Date('2013-05-24T00:00:00Z') });
    assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404(&|$)/);
    assert.match(url, /X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request/);
  });
  test('header auth: GET Object with Range bytes=0-9', () => {
    const h = signHeaders(AWS, { method: 'GET', path: '/test.txt', headers: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9' }, payloadHash: EMPTY_SHA256, now: new Date('2013-05-24T00:00:00Z') });
    assert.equal(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });
});

describe('presign', () => {
  test('a POST policy bound to the exact key, size and type; 5 minutes; ids are time-ordered and random', async () => {
    const env = setup();
    const p = await env.store.presign('acme', { name: 'Logo.png', contentType: 'image/png', size: 120 }, 'ip');
    assert.equal(p.protocol, 1);
    assert.match(p.id, /^\d{13}-[A-Za-z0-9_-]{11}$/);
    assert.equal(p.upload.method, 'POST');
    assert.equal(p.upload.fields.key, `incoming/acme/${p.id}.png`);
    assert.equal(p.upload.fields['Content-Type'], 'image/png');
    const policy = JSON.parse(Buffer.from(p.upload.fields.Policy, 'base64').toString());
    assert.deepEqual(policy.conditions, [['content-length-range', 120, 120]]);
    assert.equal(policy.expiresIn, 300);
    assert.equal(p.expiresAt, new Date(T0 + 300_000).toISOString());
    const tok = readToken(SECRET, p.token);
    assert.deepEqual({ t: tok.t, i: tok.i, s: tok.s, c: tok.c, n: tok.n }, { t: 'acme', i: p.id, s: 120, c: 'image/png', n: 'Logo.png' });
    env.tick(1);
    const p2 = await env.store.presign('acme', { name: 'b.png', contentType: 'image/png', size: 1 }, 'ip');
    assert.ok(p2.id < p.id, 'newer ids sort first');
    assert.notEqual(p2.id.slice(14), p.id.slice(14));
  });
  test('PUT (R2): Content-Type and Content-Length are signed', async () => {
    const env = setup({ uploadMethod: 'PUT' });
    const p = await env.store.presign('acme', { name: 'a.png', contentType: 'image/png', size: 10 }, 'ip');
    assert.equal(p.upload.method, 'PUT');
    assert.match(p.upload.url, /signed=content-length%3Bcontent-type/);
    assert.deepEqual(p.upload.headers, { 'Content-Type': 'image/png' });
  });
  test('refuses: svg / html / webp (not enabled), 0 or too many bytes, non-integer sizes, missing name', async () => {
    const env = setup();
    for (const t of ['image/svg+xml', 'text/html', 'image/webp', '']) assert.equal(await code(env.store.presign('acme', { name: 'a', contentType: t, size: 10 })), 'unsupported_type', t);
    for (const s of [0, -1, 1001]) assert.equal(await code(env.store.presign('acme', { name: 'a', contentType: 'image/png', size: s })), 'too_large', String(s));
    for (const b of [{ name: 'a', contentType: 'image/png', size: 1.5 }, { name: 'a', contentType: 'image/png', size: '10' }, { contentType: 'image/png', size: 10 }, { name: 'x'.repeat(1001), contentType: 'image/png', size: 10 }, null]) {
      assert.equal(await code(env.store.presign('acme', b)), 'bad_request');
    }
    assert.deepEqual(env.log.filter((e) => e.event === 'presign').map((e) => e.result).slice(0, 2), ['unsupported_type', 'unsupported_type']);
  });
  test('names: NFC, control / bidi characters removed, at most 300 bytes of UTF-8', () => {
    assert.equal(cleanName('Café.png'), 'Café.png');
    assert.equal(cleanName('a‮gnp.exe\u0000'), 'agnp.exe');
    const long = cleanName('写'.repeat(200));
    assert.ok(Buffer.byteLength(long) <= 300 && long === '写'.repeat(100));
    assert.equal(cleanName('\u0000'), 'image');
  });
});

describe('complete', () => {
  test('verifies, publishes with immutable caching, indexes, removes the upload; idempotent', async () => {
    const env = setup();
    const p = await uploaded(env, 'acme', '写真 ①.png', pad(PNG, 200));
    const a = await env.store.complete('acme', { id: p.id, token: p.token }, 'ip');
    assert.deepEqual(a, { id: p.id, url: `https://img.example.com/acme/${p.id}.png`, name: '写真 ①.png', size: 200, type: 'image/png', createdAt: new Date(T0).toISOString() });
    const pub = env.s3.objects.get(`public/acme/${p.id}.png`);
    assert.equal(pub.headers['content-type'], 'image/png');
    assert.equal(pub.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.ok(!env.s3.objects.has(`incoming/acme/${p.id}.png`));
    assert.equal([...env.s3.objects.keys()].filter((k) => k.startsWith('index/acme/')).length, 1);
    // the checked bytes (If-Match on the ETag) are written create-only (If-None-Match: *)
    assert.ok(env.s3.calls.some((c) => c[0] === 'getBytes' && c[1] === `incoming/acme/${p.id}.png`));
    assert.equal(pub.headers['if-none-match'], '*');
    assert.ok(!env.s3.calls.some((c) => c[0] === 'copy'));
    // retry (e.g. the response was lost): same answer, nothing duplicated
    assert.deepEqual(await env.store.complete('acme', { id: p.id, token: p.token }, 'ip'), a);
    assert.equal([...env.s3.objects.keys()].filter((k) => k.startsWith('index/acme/')).length, 1);
  });
  test('the token is bound to tenant and id; tampering / other tenants are refused', async () => {
    const env = setup();
    const p = await uploaded(env, 'acme', 'a.png', pad(PNG, 50));
    assert.equal(await code(env.store.complete('evil', { id: p.id, token: p.token })), 'forbidden');
    assert.equal(await code(env.store.complete('acme', { id: p.id.replace(/.$/, 'A') === p.id ? p.id.replace(/.$/, 'B') : p.id.replace(/.$/, 'A'), token: p.token })), 'forbidden');
    const forged = makeToken('y'.repeat(40), readToken(SECRET, p.token));
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: forged })), 'forbidden');
    const [body, sig] = p.token.split('.');
    const bigger = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), s: 999 })).toString('base64url');
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: `${bigger}.${sig}` })), 'forbidden');
    for (const t of [undefined, '', 'a.b.c', 'x'.repeat(5000)]) assert.equal(await code(env.store.complete('acme', { id: p.id, token: t })), 'forbidden');
    assert.ok(env.s3.objects.has(`incoming/acme/${p.id}.png`), 'nothing published');
  });
  test('magic bytes must match the declared type (a polyglot / renamed file is deleted)', async () => {
    const env = setup();
    for (const [bytes, type] of [[Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png'], [pad(JPEG, 40), 'image/png'], [pad(PNG, 40), 'image/gif'], [Buffer.from('GIF87'), 'image/gif']]) {
      const p = await uploaded(env, 'acme', 'x', bytes, type);
      assert.equal(await code(env.store.complete('acme', { id: p.id, token: p.token })), 'unsupported_type');
      assert.equal([...env.s3.objects.keys()].filter((k) => k.includes(p.id)).length, 0);
    }
    assert.ok(env.log.some((e) => e.event === 'verify-failed'));
    assert.equal(sniff(pad(GIF, 20)), 'image/gif');
  });
  test('a different size than presigned (PUT has no size policy) → too_large and deleted', async () => {
    const env = setup({ uploadMethod: 'PUT' });
    const p = await env.store.presign('acme', { name: 'a.png', contentType: 'image/png', size: 10 });
    env.s3.upload(`incoming/acme/${p.id}.png`, pad(PNG, 900));
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: p.token })), 'too_large');
    assert.ok(!env.s3.objects.has(`incoming/acme/${p.id}.png`));
  });
  test('nothing uploaded → bad_request; after the expiry → expired', async () => {
    const env = setup();
    const p = await env.store.presign('acme', { name: 'a.png', contentType: 'image/png', size: 10 });
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: p.token })), 'bad_request');
    env.tick(301_000 + COMPLETE_GRACE_MS);
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: p.token })), 'expired');
  });
  test('a published object is never replaced: a re-upload with the same presign is discarded (review M1)', async () => {
    for (const ignoreIfNoneMatch of [false, true]) {
      const env = setup();
      env.s3.ignoreIfNoneMatch = ignoreIfNoneMatch; // a store without conditional writes: the HEAD check still holds
      const p = await uploaded(env, 'acme', 'a.png', pad(PNG, 64));
      const a = await env.store.complete('acme', { id: p.id, token: p.token });
      const before = env.s3.objects.get(`public/acme/${p.id}.png`).body;
      // same size, PNG magic, different content, uploaded again within the presign window
      env.s3.upload(`incoming/acme/${p.id}.png`, Buffer.concat([PNG, Buffer.from('SWAPPED-CONTENT'.padEnd(64 - PNG.length, '!'))]));
      assert.deepEqual(await env.store.complete('acme', { id: p.id, token: p.token }), a);
      assert.deepEqual(env.s3.objects.get(`public/acme/${p.id}.png`).body, before);
      assert.ok(!env.s3.objects.has(`incoming/acme/${p.id}.png`), 'the re-upload is deleted');
      assert.equal([...env.s3.objects.keys()].filter((k) => k.startsWith('index/acme/')).length, 1);
    }
  });
  test('a concurrent publish between the check and the write: create-only write → answered as already published', async () => {
    const env = setup();
    const p = await uploaded(env, 'acme', 'a.png', pad(PNG, 64));
    const getBytes = env.s3.getBytes;
    env.s3.getBytes = async (...args) => { const b = await getBytes.apply(env.s3, args); env.s3.objects.set(`public/acme/${p.id}.png`, { body: Buffer.from('first'), headers: {}, etag: '"x"' }); return b; };
    const a = await env.store.complete('acme', { id: p.id, token: p.token });
    assert.equal(a.id, p.id);
    assert.equal(env.s3.objects.get(`public/acme/${p.id}.png`).body.toString(), 'first');
  });
  test('two completes for the same upload at once: both answer with the asset, never 413 (issue #102)', async () => {
    // (1) the other complete publishes and deletes the upload between our HEAD and our GET (GET → 404)
    // (2) … between our HEAD and the If-Match GET after a re-upload (412); (3) … before our HEAD of the upload
    for (const at of ['getBytes', 'precondition', 'head']) {
      const env = setup();
      const p = await uploaded(env, 'acme', 'a.png', pad(PNG, 64));
      const other = () => env.store.complete('acme', { id: p.id, token: p.token });
      let raced = false;
      const race = async () => { if (raced) return; raced = true; await other(); if (at === 'precondition') env.s3.upload(`incoming/acme/${p.id}.png`, pad(PNG, 64).fill(2, 30)); };
      const { getBytes, head } = env.s3;
      if (at === 'head') env.s3.head = async (k, n) => { if (k.startsWith('incoming/')) await race(); return head.call(env.s3, k, n); };
      else env.s3.getBytes = async (k, o) => { await race(); return getBytes.call(env.s3, k, o); };
      // the first HEAD of public/ sees nothing yet: hide the object until the race ran
      const realHead = env.s3.head;
      let firstPublicHead = true;
      env.s3.head = async (k, n) => { if (k.startsWith('public/') && firstPublicHead) { firstPublicHead = false; return null; } return realHead.call(env.s3, k, n); };
      const a = await env.store.complete('acme', { id: p.id, token: p.token });
      assert.equal(a.id, p.id, at);
      assert.equal([...env.s3.objects.keys()].filter((k) => k.startsWith('index/acme/')).length, 1, at);
      assert.ok(!env.s3.objects.has(`incoming/acme/${p.id}.png`), at);
      assert.ok(env.log.some((e) => e.result === 'already-published'), at);
      assert.ok(!env.log.some((e) => e.result === 'too_large'), at);
    }
  });
  test('truly concurrent completes (no hooks): every one resolves to the same asset', async () => {
    for (let round = 0; round < 20; round++) {
      const env = setup();
      const p = await uploaded(env, 'acme', 'a.png', pad(PNG, 64));
      const all = await Promise.allSettled(Array.from({ length: 4 }, () => env.store.complete('acme', { id: p.id, token: p.token })));
      assert.deepEqual(all.map((r) => r.status), ['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'], JSON.stringify(all.map((r) => r.reason?.code)));
      assert.equal(new Set(all.map((r) => r.value.id)).size, 1);
    }
  });
  test('the bytes changed after the magic check (ETag): refused, nothing published', async () => {
    const env = setup();
    const p = await uploaded(env, 'acme', 'a.png', pad(PNG, 64));
    const head = env.s3.head;
    env.s3.head = async (k, n) => { const r = await head.call(env.s3, k, n); if (r && k.startsWith('incoming/')) env.s3.upload(k, pad(PNG, 64).fill(1, 20)); return r; };
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: p.token })), 'bad_request');
    assert.ok(!env.s3.objects.has(`public/acme/${p.id}.png`));
  });
  test('expired tokens and soft-deleted ids are never revived (review m1)', async () => {
    const env = setup();
    const p = await uploaded(env, 'acme', 'a.png', pad(PNG, 64));
    await env.store.complete('acme', { id: p.id, token: p.token });
    await env.store.remove('acme', p.id);
    // replay within the window, even with a fresh upload: still deleted
    env.s3.upload(`incoming/acme/${p.id}.png`, pad(PNG, 64));
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: p.token })), 'not_found');
    assert.ok(!env.s3.objects.has(`incoming/acme/${p.id}.png`));
    // replay long after: expired
    env.tick(3_600_000);
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: p.token })), 'expired');
    assert.equal((await env.store.list('acme', {})).items.length, 0);
    // within the grace period an upload that finished late is still accepted
    const env2 = setup();
    const q = await uploaded(env2, 'acme', 'b.png', pad(PNG, 64));
    env2.tick(300_000 + COMPLETE_GRACE_MS - 1000);
    assert.equal((await env2.store.complete('acme', { id: q.id, token: q.token })).id, q.id);
  });
  test('hard-deleted ids are never revived either: a nameless tombstone in trash/ (review m5)', async () => {
    const env = setup({ deleteMode: 'hard' });
    const p = await uploaded(env, 'acme', 'secret-name.png', pad(PNG, 64));
    await env.store.complete('acme', { id: p.id, token: p.token });
    await env.store.remove('acme', p.id, 'ip');
    assert.deepEqual([...env.s3.objects.keys()].filter((k) => k.split('/')[1] === 'acme'), [`trash/acme/${p.id}.png.0~`]); // no name kept
    // the presign is still valid: upload again and complete → 404, nothing published
    env.s3.upload(`incoming/acme/${p.id}.png`, pad(PNG, 64));
    assert.equal(await code(env.store.complete('acme', { id: p.id, token: p.token })), 'not_found');
    assert.ok(!env.s3.objects.has(`public/acme/${p.id}.png`));
    assert.ok(!env.s3.objects.has(`incoming/acme/${p.id}.png`));
    assert.equal((await env.store.list('acme', {})).items.length, 0);
    assert.equal(await code(env.store.remove('acme', p.id)), 'not_found');
  });
});

describe('list / delete / purge', () => {
  async function seed(env, tenant, names) {
    const out = [];
    for (const n of names) { const p = await uploaded(env, tenant, n, pad(PNG, 20)); out.push(await env.store.complete(tenant, { id: p.id, token: p.token })); env.tick(1000); }
    return out;
  }
  test('newest first, cursor paging, search (Japanese names), tenants never see each other', async () => {
    const env = setup();
    await seed(env, 'acme', ['犬.png', 'cat.png', 'ネコ.png', 'cat 2.png']);
    await seed(env, 'other', ['cat-secret.png']);
    const p1 = await env.store.list('acme', { limit: 3 });
    assert.deepEqual(p1.items.map((a) => a.name), ['cat 2.png', 'ネコ.png', 'cat.png']);
    assert.ok(p1.nextCursor);
    const p2 = await env.store.list('acme', { limit: 3, cursor: p1.nextCursor });
    assert.deepEqual(p2.items.map((a) => a.name), ['犬.png']);
    assert.equal(p2.nextCursor, undefined);
    assert.deepEqual((await env.store.list('acme', { q: 'CAT' })).items.map((a) => a.name), ['cat 2.png', 'cat.png']);
    assert.deepEqual((await env.store.list('acme', { q: 'ネコ' })).items.map((a) => a.name), ['ネコ.png']);
    const s1 = await env.store.list('acme', { q: 'cat', limit: 1 });
    assert.deepEqual(s1.items.map((a) => a.name), ['cat 2.png']);
    assert.deepEqual((await env.store.list('acme', { q: 'cat', limit: 1, cursor: s1.nextCursor })).items.map((a) => a.name), ['cat.png']);
    // a cursor from another tenant / garbage
    const other = await env.store.list('other', { limit: 1 });
    const forged = Buffer.from(`index/other/${other.items[0].id}`).toString('base64url');
    assert.equal(await code(env.store.list('acme', { cursor: forged })), 'bad_request');
    assert.equal(await code(env.store.list('acme', { cursor: '../../' })), 'bad_request');
    assert.equal((await env.store.list('acme', { limit: 1e9 })).items.length, 4);
  });
  test('soft delete: gone from the list, public file kept (sent emails work) and tagged; hard delete removes it', async () => {
    const env = setup();
    const [a, b] = await seed(env, 'acme', ['a.png', 'b.png']);
    await env.store.remove('acme', a.id, 'ip');
    assert.deepEqual((await env.store.list('acme', {})).items.map((x) => x.id), [b.id]);
    assert.ok(env.s3.objects.has(`public/acme/${a.id}.png`));
    assert.deepEqual(env.s3.objects.get(`public/acme/${a.id}.png`).tags, { deleted: 'true' });
    assert.equal([...env.s3.objects.keys()].filter((k) => k.startsWith('trash/acme/')).length, 1);
    await env.store.remove('acme', b.id, 'ip', 'hard');
    assert.ok(!env.s3.objects.has(`public/acme/${b.id}.png`));
    assert.equal(await code(env.store.remove('acme', a.id)), 'not_found');
  });
  test('ids are validated: other tenants, traversal and prefixes are not_found', async () => {
    const env = setup();
    const [a] = await seed(env, 'acme', ['a.png']);
    for (const id of ['', '..', '../acme/x', `${a.id}/../x`, a.id.slice(0, 14), '*', `${a.id}.png`, `${a.id}%2F..`]) assert.equal(await code(env.store.remove('acme', id)), 'not_found', id);
    assert.equal(await code(env.store.remove('other', a.id)), 'not_found');
    assert.ok(env.s3.objects.has(`public/acme/${a.id}.png`));
  });
  test('purgeTenant removes every object of that tenant only', async () => {
    const env = setup();
    await seed(env, 'acme', ['a.png', 'b.png']);
    await seed(env, 'keep', ['k.png']);
    const [x] = await seed(env, 'acme', ['c.png']);
    await env.store.remove('acme', x.id);
    await env.store.presign('acme', { name: 'z', contentType: 'image/png', size: 5 });
    env.s3.upload('incoming/acme/stray.png', PNG);
    const mine = [...env.s3.objects.keys()].filter((k) => k.split('/')[1] === 'acme').length;
    assert.ok(mine >= 7);
    assert.equal(await env.store.purgeTenant('acme'), mine);
    assert.deepEqual([...env.s3.objects.keys()].filter((k) => k.split('/')[1] === 'acme'), []);
    assert.equal([...env.s3.objects.keys()].filter((k) => k.split('/')[1] === 'keep').length, 2);
    assert.equal(await code(env.store.purgeTenant('../x')), 'bad_request');
  });
});

describe('HTTP layer', () => {
  async function serve(opts = {}) {
    const env = setup();
    const handler = createHandler({
      store: env.store, corsOrigins: ['https://app.example.com'], rateLimit: opts.rateLimit,
      authorize: opts.authorize ?? ((req) => (req.headers.authorization === 'Bearer acme' ? { tenant: 'acme' } : req.headers.authorization === 'Bearer bad' ? { tenant: 'Bad/Tenant' } : null)),
      onError: () => undefined,
    });
    const server = createServer(handler);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}/api/media`;
    const call = (path, init = {}) => fetch(base + path, { ...init, headers: { authorization: 'Bearer acme', ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers } });
    return { env, base, call, close: () => new Promise((r) => server.close(r)) };
  }
  const json = async (res) => ({ status: res.status, body: res.status === 204 ? null : await res.json() });

  test('the whole flow over HTTP; errors are {error:{code,message}} with generic messages', async () => {
    const s = await serve();
    try {
      const pre = await json(await s.call('/presign', { method: 'POST', body: JSON.stringify({ name: 'a.png', contentType: 'image/png', size: 30 }) }));
      assert.equal(pre.status, 200);
      s.env.s3.upload(`incoming/acme/${pre.body.id}.png`, pad(PNG, 30));
      const done = await json(await s.call('/complete', { method: 'POST', body: JSON.stringify({ id: pre.body.id, token: pre.body.token }) }));
      assert.equal(done.body.id, pre.body.id);
      const list = await json(await s.call('/?limit=5'));
      assert.deepEqual(list.body.items.map((a) => a.id), [pre.body.id]);
      assert.equal((await s.call(`/${encodeURIComponent(pre.body.id)}`, { method: 'DELETE' })).status, 204);
      const bad = await json(await s.call('/presign', { method: 'POST', body: JSON.stringify({ name: 'a.svg', contentType: 'image/svg+xml', size: 30 }) }));
      assert.deepEqual(bad, { status: 415, body: { error: { code: 'unsupported_type', message: 'unsupported_type' } } });
    } finally { await s.close(); }
  });
  test('auth: no / unknown credentials → 401; an invalid tenant from authorize → 403; a throwing authorize → 500 (generic)', async () => {
    let boom = false;
    const s = await serve({ authorize: (req) => { if (boom) throw new Error('db password=hunter2'); return req.headers.authorization === 'Bearer acme' ? { tenant: 'acme' } : req.headers.authorization === 'Bearer bad' ? { tenant: 'Bad/Tenant' } : null; } });
    try {
      assert.equal((await s.call('/', { headers: { authorization: '' } })).status, 401);
      assert.equal((await s.call('/', { headers: { authorization: 'Bearer bad' } })).status, 403);
      boom = true;
      const r = await json(await s.call('/'));
      assert.deepEqual(r, { status: 500, body: { error: { code: 'internal', message: 'internal' } } });
    } finally { await s.close(); }
  });
  test('ids in the path: encoded slashes / dots / traversal → 404 without touching other keys', async () => {
    const s = await serve();
    try {
      for (const p of ['/..%2F..%2Fpublic%2Facme', '/%2e%2e', '/a/b', '/%E0%A4%A', '/presign']) assert.equal((await s.call(p, { method: 'DELETE' })).status, 404, p);
      assert.equal((await fetch(s.base.replace('/api/media', '/other'), { headers: { authorization: 'Bearer acme' } })).status, 404);
    } finally { await s.close(); }
  });
  test('CORS: only the configured origins; preflight; JSON only, 16 KB max; rate limit → 429', async () => {
    const rl = memoryRateLimit({ perMinute: 2 });
    const s = await serve({ rateLimit: (k) => (k.endsWith(':list') ? rl(k) : true) });
    try {
      const ok = await s.call('/', { headers: { origin: 'https://app.example.com' } });
      assert.equal(ok.headers.get('access-control-allow-origin'), 'https://app.example.com');
      const evil = await s.call('/', { headers: { origin: 'https://evil.example.com' } });
      assert.equal(evil.headers.get('access-control-allow-origin'), null);
      const pre = await fetch(s.base + '/presign', { method: 'OPTIONS', headers: { origin: 'https://app.example.com', 'access-control-request-method': 'POST' } });
      assert.equal(pre.status, 204);
      assert.match(pre.headers.get('access-control-allow-headers'), /authorization/);
      assert.equal((await fetch(s.base + '/presign', { method: 'OPTIONS', headers: { origin: 'https://evil.example.com' } })).status, 403);
      assert.equal((await s.call('/presign', { method: 'POST', body: 'name=a', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 415);
      assert.equal((await s.call('/presign', { method: 'POST', body: JSON.stringify({ name: 'a'.repeat(20_000) }) })).status, 413);
      assert.equal((await s.call('/presign', { method: 'POST', body: '{nope' })).status, 400);
      assert.equal((await s.call('/')).status, 429); // 3rd list in this minute
    } finally { await s.close(); }
  });
});

describe('client address and rate limits (review m2, n1)', () => {
  const req = (xff, remote = '10.0.0.9') => ({ headers: xff === undefined ? {} : { 'x-forwarded-for': xff }, socket: { remoteAddress: remote } });
  test('X-Forwarded-For: the hops-th entry from the right; client-supplied entries on the left are ignored', () => {
    assert.equal(clientIp(req('6.6.6.6, 1.2.3.4'), 0), '10.0.0.9'); // not trusted
    assert.equal(clientIp(req('6.6.6.6, 1.2.3.4'), 1), '1.2.3.4'); // one proxy appended the real client
    assert.equal(clientIp(req('6.6.6.6, 1.2.3.4, 10.1.1.1'), 2), '1.2.3.4');
    assert.equal(clientIp(req('1.2.3.4'), 2), '10.0.0.9'); // fewer entries than hops: the socket
    assert.equal(clientIp(req('<script>'), 1), '10.0.0.9');
    assert.equal(clientIp(req(undefined), 1), '10.0.0.9');
    assert.equal(clientIp(req('2001:db8::1'), 1), '2001:db8::1');
  });
  test('spraying keys does not reset a busy tenant’s window (LRU eviction)', () => {
    const rl = memoryRateLimit({ perMinute: 2, maxKeys: 100, now: () => 0 });
    assert.equal(rl('busy'), true); assert.equal(rl('busy'), true); assert.equal(rl('busy'), false);
    for (let i = 0; i < 1000; i++) { rl(`spray-${i}`); if (i % 50 === 0) assert.equal(rl('busy'), false); }
    assert.equal(rl('busy'), false);
  });
  test('blocked keys are evicted last (review n1); a table full of blocked keys never locks out other tenants (review m7)', () => {
    const evicted = [];
    const rl = memoryRateLimit({ perMinute: 1, maxKeys: 3, now: () => 0, onEvictBlocked: (k) => evicted.push(k) });
    for (const k of ['b1', 'b2']) { rl(k); assert.equal(rl(k), false); } // two blocked keys, oldest first
    for (let i = 0; i < 50; i++) assert.equal(rl(`new-${i}`), true); // fresh keys only push each other out
    assert.equal(rl('b1'), false);
    assert.equal(rl('b2'), false);
    assert.deepEqual(evicted, []);
    rl('b3'); rl('b3'); // third blocked key: the table is full of blocked keys
    assert.equal(rl('late'), true); // a newcomer still gets in…
    assert.deepEqual(evicted, ['b1']); // …by evicting the least recently used blocked key, reported for the audit log
    // an attacker filling the table with blocked keys: legitimate tenants keep working
    const big = memoryRateLimit({ perMinute: 2, maxKeys: 100, now: () => 0 });
    for (let i = 0; i < 100; i++) for (let j = 0; j < 3; j++) big(`spray-${i}`);
    let ok = 0;
    for (let t = 0; t < 20; t++) if (big(`tenant-${t}:complete`)) ok++;
    assert.equal(ok, 20);
    const later = memoryRateLimit({ perMinute: 1, maxKeys: 3, now: (() => { let t = 0; return () => (t += 20_000); })() });
    for (const k of ['x', 'x', 'y', 'y', 'z', 'z']) later(k); // the window moves on: old windows are dropped first
    assert.equal(later('fresh'), true);
  });
  /** A handler whose store.complete is held until the test releases it (no timers). */
  async function gated(opts) {
    const gates = [];
    const store = { complete: (tenant) => new Promise((r) => gates.push(() => r({ id: tenant }))) };
    const handler = createHandler({ store, authorize: (req) => ({ tenant: String(req.headers['x-t'] ?? 'acme') }), ...opts });
    const server = createServer(handler);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}/api/media/complete`;
    const post = (t = 'acme') => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-t': t }, body: '{}' });
    const until = async (cond) => { while (!cond()) await new Promise((r) => setImmediate(r)); };
    /** Release every held complete until all `promises` settled. */
    const drain = async (promises) => {
      let done = false;
      void Promise.allSettled(promises).then(() => { done = true; });
      while (!done) { gates.splice(0).forEach((g) => g()); await new Promise((r) => setImmediate(r)); }
    };
    return { gates, post, until, drain, stats: handler.stats, close: () => new Promise((r) => server.close(r)) };
  }
  test('an over-quota tenant flooding complete never crowds out another tenant (review M1)', async () => {
    const rl = memoryRateLimit({ perMinute: 60, now: () => 0 });
    const s = await gated({ rateLimit: rl, maxConcurrentComplete: 2, completeQueueMs: 60_000 });
    try {
      const codes = [];
      const evil = Array.from({ length: 400 }, () => s.post('evil').then((r) => { codes.push(r.status); return r.status; }));
      await s.until(() => codes.includes(503) && s.stats().waiting === 2); // evil holds its slots and its queue places
      const legit = s.post('legit').then((r) => r.status);
      await s.drain([legit, ...evil]);
      assert.equal(await legit, 200);
      assert.equal(codes.length, 400);
      assert.ok(codes.every((c) => c === 200 || c === 429 || c === 503), String(codes));
      assert.ok(codes.filter((c) => c === 200).length <= 60, 'evil stays within its quota (refunded 503s included)');
    } finally { await s.close(); }
  });
  test('two LRU lists: a full table of blocked keys costs O(1) per request (review m9); stale blocked keys go first (m10); refund', () => {
    // O(n) eviction (the old single list) scanned the whole table on every call: 2,000 calls over 20,000 blocked keys
    // were 40 M steps (seconds); O(1) is milliseconds. The bound is loose so a loaded CI machine still passes.
    const rl = memoryRateLimit({ perMinute: 1, maxKeys: 20_000, now: () => 0, onEvictBlocked: () => undefined });
    for (let i = 0; i < 20_000; i++) { rl(`b-${i}`); rl(`b-${i}`); }
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) rl(`new-${i}`);
    const took = performance.now() - t0;
    assert.ok(took < 400, `${took.toFixed(1)} ms for 2,000 calls`);
    // m10: a key blocked in an earlier window is evicted before a key of the current window
    let t = 0;
    const evicted = [];
    const r2 = memoryRateLimit({ perMinute: 1, maxKeys: 2, now: () => t, onEvictBlocked: (k) => evicted.push(k) });
    r2('old'); r2('old'); // blocked in minute 0
    t = 60_000;
    r2('cur'); // within its limit in minute 1
    assert.equal(r2('new'), true); // the table is full: 'old' (stale) goes, not 'cur'
    assert.equal(r2('cur'), false, 'cur kept its count');
    assert.deepEqual(evicted, []); // a stale window is not reported
    // refund
    const r = memoryRateLimit({ perMinute: 1, now: () => 0 });
    assert.equal(r('k'), true);
    assert.equal(r('k'), false);
    r.refund('k'); r.refund('k');
    assert.equal(r('k'), true); // back within the limit
    assert.equal(r('k'), false);
  });
  test('complete runs at most maxConcurrentComplete at once; beyond the queue → 503 + Retry-After without using the quota (review m6, m8)', async () => {
    const quota = [];
    const rateLimit = Object.assign((k) => { quota.push(k); return true; }, { refund: (k) => quota.splice(quota.lastIndexOf(k), 1) });
    // no queue time: the third request is turned away
    const s = await gated({ rateLimit, maxConcurrentComplete: 2, completeQueueMs: 0 });
    try {
      const a = s.post(), b = s.post();
      await s.until(() => s.gates.length === 2);
      const c = await s.post();
      assert.equal(c.status, 503);
      assert.equal(quota.length, 2, 'the 503 did not use the tenant quota');
      assert.equal(c.headers.get('retry-after'), '1');
      assert.deepEqual(await c.json(), { error: { code: 'rate_limited', message: 'rate_limited' } });
      await s.drain([a, b]);
      assert.deepEqual([(await a).status, (await b).status], [200, 200]);
    } finally { await s.close(); }
    // with a queue: a waiter gets the slot as soon as one is released; a tenant holds at most 2 queue places
    const q = await gated({ rateLimit: () => true, maxConcurrentComplete: 2, completeQueueMs: 60_000 });
    try {
      const running = [q.post(), q.post()];
      await q.until(() => q.gates.length === 2);
      const waiters = [q.post(), q.post()];
      await q.until(() => q.stats().waiting === 2);
      const third = await q.post(); // the same tenant's third queue place
      assert.equal(third.status, 503);
      q.gates.shift()();
      await q.until(() => q.gates.length === 2); // a waiter took the released slot
      await q.drain([...running, ...waiters]);
      assert.deepEqual(await Promise.all([...running, ...waiters].map((p) => p.then((r) => r.status))), [200, 200, 200, 200]);
    } finally { await q.close(); }
  });
});

describe('configuration', () => {
  const env = { S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's', TOKEN_SECRET: SECRET, PUBLIC_BASE_URL: 'https://img.example.com' };
  test('defaults: soft delete, POST uploads, 5 minutes, 5 MB, PNG / JPEG / GIF', () => {
    const c = readConfig(env);
    assert.equal(c.deleteMode, 'soft');
    assert.equal(c.uploadMethod, 'POST');
    assert.equal(c.presignSeconds, 300);
    assert.equal(c.maxBytes, 5 * 1024 * 1024);
    assert.deepEqual(c.types, ['image/png', 'image/jpeg', 'image/gif']);
    assert.deepEqual(readConfig({ ...env, ALLOW_WEBP: '1', DELETE_MODE: 'hard' }).types.at(-1), 'image/webp');
  });
  test('refuses unsafe settings', () => {
    for (const bad of [{ TOKEN_SECRET: 'short' }, { TOKEN_SECRET: '' }, { DELETE_MODE: 'purge' }, { PUBLIC_BASE_URL: 'http://img.example.com' }, { PRESIGN_SECONDS: '3600' }, { S3_BUCKET: '' }, { UPLOAD_METHOD: 'get' }]) {
      assert.throws(() => readConfig({ ...env, ...bad }), ConfigError, JSON.stringify(bad));
    }
    assert.equal(readConfig({ ...env, PUBLIC_BASE_URL: 'http://localhost:9000/b/public', DEV_INSECURE: '1' }).publicBaseUrl, 'http://localhost:9000/b/public');
    // insecure mode only on loopback (review n3); TRUST_PROXY is a hop count
    assert.throws(() => readConfig({ ...env, DEV_INSECURE: '1', HOST: '0.0.0.0' }), ConfigError);
    assert.equal(readConfig({ ...env, HOST: '0.0.0.0' }).host, '0.0.0.0');
    assert.equal(readConfig({ ...env, TRUST_PROXY: '1' }).trustProxy, 1);
    assert.throws(() => readConfig({ ...env, TRUST_PROXY: 'yes' }), ConfigError);
    assert.equal(readConfig(env).maxConcurrentComplete, 4);
    assert.equal(readConfig({ ...env, MAX_CONCURRENT_COMPLETE: '16' }).maxConcurrentComplete, 16);
    assert.throws(() => readConfig({ ...env, MAX_CONCURRENT_COMPLETE: '0' }), ConfigError);
  });
  test('no authorize hook → refuses to start (DEV_INSECURE=1 is the only way around it)', async () => {
    await assert.rejects(startServer({ ...readConfig(env), port: 0 }, { log: () => undefined }), ConfigError);
    const s = await startServer({ ...readConfig({ ...env, DEV_INSECURE: '1' }), port: 0 }, { log: () => undefined });
    assert.equal(s.server.headersTimeout, 10_000);
    assert.equal(s.server.requestTimeout, 15_000);
    await s.close();
    // the audit log file is written asynchronously (a stream) and flushed on close
    const { mkdtempSync, readFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const file = `${mkdtempSync(`${tmpdir()}/mc-audit-`)}/audit.jsonl`;
    const a = await startServer({ ...readConfig({ ...env, DEV_INSECURE: '1', AUDIT_LOG: file }), port: 0 });
    await a.close();
    assert.equal(JSON.parse(readFileSync(file, 'utf8').trim()).event, 'start');
  });
});

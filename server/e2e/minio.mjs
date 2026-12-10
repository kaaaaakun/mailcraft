// End-to-end check of the reference server against a real MinIO (docker-compose.minio.yml), driven by mailcraft's own
// HTTP client (`createHttpMediaAdapter` from ../dist, so run `npm run build:lib` in the repo root first).
//
//   cd server && npm run minio:up && npm run e2e:minio && npm run minio:down
//
// Sets the bucket up like production (anonymous GetObject on public/* only, no ListBucket, lifecycle for incoming/),
// then checks uploads (POST policy and PUT), what S3 itself refuses (size, key, type, expiry), magic bytes, tenants,
// soft / hard delete and purgeTenant. Every check → $OUT/minio-e2e.jsonl (JSON Lines); exit 1 on any failure.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { signHeaders, sha256hex } from '../src/sigv4.js';
import { createS3 } from '../src/s3.js';
import { createMediaStore } from '../src/media.js';
import { readConfig } from '../src/config.js';
import { startServer } from '../src/start.js';

const { createHttpMediaAdapter } = await import(new URL('../../dist/mailcraft.js', import.meta.url).href);

const OUT = process.env.OUT ?? '/tmp/mailcraft-minio-e2e'; mkdirSync(OUT, { recursive: true });
const LOG = join(OUT, 'minio-e2e.jsonl'); writeFileSync(LOG, '');
const AUDIT = join(OUT, 'audit.jsonl'); writeFileSync(AUDIT, '');
const ENDPOINT = process.env.MINIO_ENDPOINT ?? `http://127.0.0.1:${process.env.MINIO_PORT ?? 9100}`;
const BUCKET = process.env.MINIO_BUCKET ?? 'mailcraft-media';
const KEYS = { accessKeyId: 'mailcraft-dev', secretAccessKey: 'mailcraft-dev-password', region: 'us-east-1' };

let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  // eslint-disable-next-line no-console -- a CLI check script: its output is the report
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const codeOf = async (p) => { try { await p; return 'resolved'; } catch (e) { return e?.code ?? String(e); } };

/** A signed admin request (bucket setup / inspection), outside the server. */
async function admin(method, path, { query = {}, body, headers = {} } = {}) {
  const u = new URL(ENDPOINT);
  const h = signHeaders(KEYS, { method, path, query, headers: { host: u.host, ...headers }, payloadHash: sha256hex(body ?? '') });
  delete h.host;
  const qs = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return fetch(`${ENDPOINT}${path}${qs ? `?${qs}` : ''}`, { method, headers: h, body });
}

// ---------------------------------------------------------------- bucket setup (as documented in server/README.md)
section = 'setup';
{
  const r = await admin('PUT', `/${BUCKET}`);
  check('bucket exists', r.ok || r.status === 409, r.status);
  const policy = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { AWS: ['*'] }, Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${BUCKET}/public/*`] }] });
  check('anonymous GetObject on public/* only', (await admin('PUT', `/${BUCKET}`, { query: { policy: '' }, body: policy })).ok);
  const lc = '<LifecycleConfiguration><Rule><ID>incoming-1d</ID><Filter><Prefix>incoming/</Prefix></Filter><Status>Enabled</Status><Expiration><Days>1</Days></Expiration><AbortIncompleteMultipartUpload><DaysAfterInitiation>1</DaysAfterInitiation></AbortIncompleteMultipartUpload></Rule></LifecycleConfiguration>';
  const lr = await admin('PUT', `/${BUCKET}`, { query: { lifecycle: '' }, body: lc, headers: { 'content-md5': createHash('md5').update(lc).digest('base64'), 'content-type': 'application/xml' } });
  check('lifecycle: incoming/ expires after 1 day', lr.ok, lr.status);
}

// ---------------------------------------------------------------- servers (POST policy, PUT, hard delete)
const env = { S3_ENDPOINT: ENDPOINT, S3_BUCKET: BUCKET, S3_ACCESS_KEY_ID: KEYS.accessKeyId, S3_SECRET_ACCESS_KEY: KEYS.secretAccessKey, S3_FORCE_PATH_STYLE: '1', TOKEN_SECRET: 'e2e-'.repeat(10), PUBLIC_BASE_URL: `${ENDPOINT}/${BUCKET}/public`, DEV_INSECURE: '1', PORT: '0', MAX_BYTES: '200000', RATE_LIMIT_PER_MINUTE: '1000' };
const USERS = { 'Bearer tok-acme': 'acme', 'Bearer tok-other': 'other' };
const authorize = (req) => (USERS[req.headers.authorization] ? { tenant: USERS[req.headers.authorization] } : null);
const log = (line) => appendFileSync(AUDIT, line + '\n');
const post = await startServer(readConfig(env), { authorize, log });
const put = await startServer(readConfig({ ...env, UPLOAD_METHOD: 'put' }), { authorize, log });
const hard = await startServer(readConfig({ ...env, DELETE_MODE: 'hard' }), { authorize, log });
const client = (srv, tok) => createHttpMediaAdapter({ baseUrl: srv.url, headers: { Authorization: `Bearer ${tok}` } });
const acme = client(post, 'tok-acme'), other = client(post, 'tok-other');
// leftovers of an interrupted earlier run would skew the list / search checks
for (const t of ['acme', 'other']) await post.store.purgeTenant(t);

const png = (w, size) => {
  // a real PNG header (+ zero padding up to `size`): enough for the magic-byte check
  const head = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const b = Buffer.alloc(size); head.copy(b); b.writeUInt32BE(w, 16); return b;
};
const file = (name, bytes, type = 'image/png') => new File([bytes], name, { type });
const anon = (url) => fetch(url).then(async (r) => ({ status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), len: (await r.arrayBuffer()).byteLength }));

section = 'upload (POST policy)';
let a1;
{
  const progress = [];
  a1 = await acme.upload(file('ロゴ 2026.png', png(64, 5000)), { onProgress: (l, t) => progress.push([l, t]) });
  check('asset answered', a1 && a1.name === 'ロゴ 2026.png' && a1.size === 5000 && a1.type === 'image/png', a1);
  check('id format', /^\d{13}-[A-Za-z0-9_-]{11}$/.test(a1.id), a1.id);
  const g = await anon(a1.url);
  check('the public URL loads anonymously with the right type and immutable caching', g.status === 200 && g.type === 'image/png' && g.len === 5000 && /immutable/.test(g.cache ?? ''), g);
  const inc = await admin('GET', `/${BUCKET}/incoming/acme/${a1.id}.png`);
  check('the upload was removed from incoming/', inc.status === 404, inc.status);
  check('incoming/ and index/ are not public', (await anon(`${ENDPOINT}/${BUCKET}/index/acme/`)).status === 403 && (await anon(`${ENDPOINT}/${BUCKET}/incoming/acme/x.png`)).status === 403);
  check('anonymous ListBucket is refused', (await anon(`${ENDPOINT}/${BUCKET}/?list-type=2&prefix=public/`)).status === 403);
  check('progress reported', progress.length >= 1 && progress.at(-1)[0] === 5000, progress);
}

section = 'list / search';
{
  const a2 = await acme.upload(file('cat.gif', Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(100)]), 'image/gif'), {});
  const l = await acme.list({ limit: 10 });
  check('newest first', l.items[0]?.id === a2.id && l.items[1]?.id === a1.id, l.items.map((x) => x.name));
  check('search by a Japanese name', (await acme.list({ query: 'ロゴ' })).items.map((x) => x.id).join() === a1.id);
  const p1 = await acme.list({ limit: 1 });
  const p2 = await acme.list({ limit: 1, cursor: p1.nextCursor });
  check('cursor paging', p1.items[0].id === a2.id && p2.items[0].id === a1.id && !!p1.nextCursor, [p1.nextCursor]);
}

section = 'tenants';
{
  check('another tenant sees nothing of acme', (await other.list({})).items.length === 0);
  check('another tenant cannot delete acme’s asset', await codeOf(other.delete(a1.id)) === 'not_found');
  const pre = await fetch(`${post.url}/presign`, { method: 'POST', headers: { authorization: 'Bearer tok-acme', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x.png', contentType: 'image/png', size: 100 }) }).then((r) => r.json());
  const c = await fetch(`${post.url}/complete`, { method: 'POST', headers: { authorization: 'Bearer tok-other', 'content-type': 'application/json' }, body: JSON.stringify({ id: pre.id, token: pre.token }) });
  check('another tenant cannot complete acme’s upload (403)', c.status === 403, c.status);
  check('no credentials → 401', (await fetch(`${post.url}/`)).status === 401);
}

section = 'what S3 itself refuses (POST policy)';
{
  const presign = (size, type = 'image/png') => fetch(`${post.url}/presign`, { method: 'POST', headers: { authorization: 'Bearer tok-acme', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x.png', contentType: type, size }) }).then((r) => r.json());
  const send = async (pre, bytes, edit = {}) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ ...pre.upload.fields, ...edit })) fd.append(k, v);
    fd.append('file', new Blob([bytes]));
    const r = await fetch(pre.upload.url, { method: 'POST', body: fd });
    return { status: r.status, code: /<Code>([^<]+)/.exec(await r.text())?.[1] };
  };
  const p = await presign(100);
  const big = await send(p, png(1, 101));
  check('more bytes than presigned → EntityTooLarge', big.status === 400 && big.code === 'EntityTooLarge', big);
  const small = await send(p, png(1, 99));
  check('fewer bytes than presigned → EntityTooSmall', small.status === 400 && small.code === 'EntityTooSmall', small);
  const other = await send(p, png(1, 100), { key: 'public/acme/evil.png' });
  check('another key (e.g. straight into public/) → AccessDenied', other.status === 403, other);
  const ctype = await send(p, png(1, 100), { 'Content-Type': 'text/html' });
  check('another Content-Type → AccessDenied', ctype.status === 403, ctype);
  // expired: a store whose clock is 10 minutes behind signs a policy that has already expired
  const s3 = createS3(readConfig(env).s3);
  const past = createMediaStore({ s3, secret: env.TOKEN_SECRET, publicBaseUrl: env.PUBLIC_BASE_URL, maxBytes: 1000, types: ['image/png'], uploadMethod: 'POST', presignSeconds: 300, deleteMode: 'soft', now: () => Date.now() - 600_000 });
  const old = await past.presign('acme', { name: 'x.png', contentType: 'image/png', size: 100 });
  const exp = await send(old, png(1, 100));
  check('an expired policy → AccessDenied', exp.status === 403, exp);
}

section = 'magic bytes';
{
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'.padEnd(200, ' '));
  check('an SVG declared as PNG → unsupported_type', await codeOf(acme.upload(file('evil.png', svg), {})) === 'unsupported_type');
  const left = await admin('GET', `/${BUCKET}`, { query: { 'list-type': '2', prefix: 'incoming/acme/' } }).then((r) => r.text());
  check('…and its upload was deleted', !/<Key>/.test(left), left.slice(0, 200));
  check('svg as a type is refused at presign', await codeOf(acme.upload(file('a.svg', svg, 'image/svg+xml'), {})) === 'unsupported_type');
  check('too large is refused at presign', await codeOf(acme.upload(file('big.png', png(1, 200_001)), {})) === 'too_large');
}

section = 'upload (presigned PUT, R2 style)';
{
  const c = client(put, 'tok-acme');
  const a = await c.upload(file('put.png', png(8, 3000)), {});
  check('PUT upload completes', a && (await anon(a.url)).status === 200, a);
  const pre = await fetch(`${put.url}/presign`, { method: 'POST', headers: { authorization: 'Bearer tok-acme', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x.png', contentType: 'image/png', size: 100 }) }).then((r) => r.json());
  const wrongLen = await fetch(pre.upload.url, { method: 'PUT', headers: pre.upload.headers, body: png(1, 150) });
  check('a different Content-Length than signed → refused', wrongLen.status === 403, wrongLen.status);
  const wrongType = await fetch(pre.upload.url, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: png(1, 100) });
  check('a different Content-Type than signed → refused', wrongType.status === 403, wrongType.status);
}

section = 'published files never change (review M1, m1)';
{
  const api = (srv, path, body, tok = 'tok-acme') => fetch(`${srv.url}${path}`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const sendTo = async (pre, bytes) => {
    if (pre.upload.method === 'PUT') return (await fetch(pre.upload.url, { method: 'PUT', headers: pre.upload.headers, body: bytes })).status;
    const fd = new FormData();
    for (const [k, v] of Object.entries(pre.upload.fields)) fd.append(k, v);
    fd.append('file', new Blob([bytes]));
    return (await fetch(pre.upload.url, { method: 'POST', body: fd })).status;
  };
  const sha = async (url) => createHash('sha256').update(Buffer.from(await (await fetch(url)).arrayBuffer())).digest('hex');
  for (const srv of [post, put]) {
    const kind = srv === post ? 'POST' : 'PUT';
    const first = png(7, 600);
    const pre = await (await api(srv, '/presign', { name: 'm1.png', contentType: 'image/png', size: 600 })).json();
    await sendTo(pre, first);
    const a = await (await api(srv, '/complete', { id: pre.id, token: pre.token })).json();
    const h1 = await sha(a.url);
    const swapped = png(7, 600); swapped.write('SWAPPED-CONTENT', 40);
    const st = await sendTo(pre, swapped);
    check(`${kind}: the presign can still be re-used by the uploader (storage accepts it)`, st >= 200 && st < 300, st);
    const again = await api(srv, '/complete', { id: pre.id, token: pre.token });
    const b = await again.json();
    check(`${kind}: complete again answers the same asset`, again.status === 200 && b.id === a.id && b.url === a.url, again.status);
    check(`${kind}: the public bytes did not change`, (await sha(a.url)) === h1 && h1 === createHash('sha256').update(first).digest('hex'));
    const inc = await admin('GET', `/${BUCKET}/incoming/acme/${pre.id}.png`);
    check(`${kind}: the re-upload was discarded`, inc.status === 404, inc.status);
    // soft delete, then replay: never revived
    await fetch(`${srv.url}/${encodeURIComponent(pre.id)}`, { method: 'DELETE', headers: { authorization: 'Bearer tok-acme' } });
    await sendTo(pre, first);
    const rev = await api(srv, '/complete', { id: pre.id, token: pre.token });
    check(`${kind}: a soft-deleted id is not revived by a replayed complete (404)`, rev.status === 404, rev.status);
    check(`${kind}: …and stays out of the list`, !(await client(srv, 'tok-acme').list({})).items.some((x) => x.id === pre.id));
  }
  // hard delete, then replay with the still-valid presign: the tombstone keeps the id dead (review m5)
  {
    const pre = await (await api(hard, '/presign', { name: 'm5.png', contentType: 'image/png', size: 600 })).json();
    await sendTo(pre, png(5, 600));
    const a = await (await api(hard, '/complete', { id: pre.id, token: pre.token })).json();
    await fetch(`${hard.url}/${encodeURIComponent(pre.id)}`, { method: 'DELETE', headers: { authorization: 'Bearer tok-acme' } });
    await sendTo(pre, png(5, 600));
    const rev = await api(hard, '/complete', { id: pre.id, token: pre.token });
    check('hard delete: a replayed complete with the valid presign → 404', rev.status === 404, rev.status);
    check('hard delete: …and nothing is published again', (await admin('GET', `/${BUCKET}/public/acme/${pre.id}.png`)).status === 404 && !!a.url);
    check('hard delete: the tombstone keeps no name', (await admin('GET', `/${BUCKET}/trash/acme/${pre.id}.png.0~`)).status === 200);
  }
  // the store refuses to overwrite: what complete's create-only write relies on (closes the race between two completes)
  const s3 = createS3(readConfig(env).s3);
  await s3.put('public/acme/inm-probe.png', png(1, 40), { 'content-type': 'image/png' });
  const inm = await s3.put('public/acme/inm-probe.png', png(2, 40), { 'content-type': 'image/png', 'if-none-match': '*' }).then(() => 'overwritten', (e) => e.code);
  check('MinIO honors If-None-Match: * on PUT (create-only)', inm === 'PreconditionFailed', inm);
  await s3.del('public/acme/inm-probe.png');
}

section = 'delete';
{
  await acme.delete(a1.id);
  check('soft delete: gone from the list', !(await acme.list({})).items.some((x) => x.id === a1.id));
  check('soft delete: the public file still loads (sent emails keep working)', (await anon(a1.url)).status === 200);
  const tags = await admin('GET', `/${BUCKET}/public/acme/${a1.id}.png`, { query: { tagging: '' } }).then((r) => r.text());
  check('soft delete: the object is tagged deleted=true (for a lifecycle rule)', /<Key>deleted<\/Key><Value>true<\/Value>/.test(tags), tags.slice(0, 200));
  check('deleting again → not_found', await codeOf(acme.delete(a1.id)) === 'not_found');
  const h = client(hard, 'tok-acme');
  const a = await h.upload(file('gone.png', png(2, 400)), {});
  await h.delete(a.id);
  const g = await anon(a.url);
  check('hard delete: the public file is gone (403 without ListBucket, like S3)', g.status === 403 || g.status === 404, g.status);
  check('traversal ids → 404', (await fetch(`${post.url}/..%2Fpublic%2Facme`, { method: 'DELETE', headers: { authorization: 'Bearer tok-acme' } })).status === 404);
}

section = 'purgeTenant';
{
  await other.upload(file('keep.png', png(1, 100)), {});
  const n = await post.store.purgeTenant('acme');
  const rest = await admin('GET', `/${BUCKET}`, { query: { 'list-type': '2' } }).then((r) => r.text());
  check('every acme object is gone, other tenants stay', n > 0 && !/<Key>[a-z]+\/acme\//.test(rest) && /<Key>public\/other\//.test(rest), { n });
  await post.store.purgeTenant('other');
}

section = 'audit log';
{
  const { readFileSync } = await import('node:fs');
  const lines = readFileSync(AUDIT, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  check('JSON Lines with presign / complete / verify-failed / delete', ['presign', 'complete', 'verify-failed', 'delete', 'purge-tenant'].every((e) => lines.some((l) => l.event === e)), lines.length);
  check('no tokens or credentials in the log', !readFileSync(AUDIT, 'utf8').match(/token|X-Amz-Signature|mailcraft-dev-password/i));
}

await Promise.all([post.close(), put.close(), hard.close()]);
// eslint-disable-next-line no-console -- the summary line of the CLI check script
console.log(fails ? `${fails} FAILED (log: ${LOG})` : `ALL PASS (log: ${LOG}, audit: ${AUDIT})`);
process.exit(fails ? 1 : 0);

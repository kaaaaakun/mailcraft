// Real-browser checks for media stage 2 (docs/requirements/image-storage.md F12 / F13): createHttpMediaAdapter against a
// cross-origin mock of the HTTP protocol v1 (presign → storage → complete, list, delete), ImageBlock.assetId, and a
// host-side onSelectImage picker — each with isolation 'none' and 'iframe'. NOT part of `npm test`.
// Usage: npm run build:lib && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/media] node tests/e2e/media-stage2-real.mjs
// Serves the repo root on http://localhost:4627 (PORT) and the mock API on a random port (another origin).
// Every check is also appended to $OUT/media-stage2-real.jsonl (one JSON object per line).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockMediaServer } from '../helpers/mock-media-server.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4627);
const OUT = process.env.OUT ?? '/tmp/mailcraft-media2'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'media-stage2-real.jsonl'); writeFileSync(LOG, '');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

const api = await startMockMediaServer();
api.maxBytes = 5_000_000;

/** The host page: editor + HTTP adapter + a host picker (a plain overlay in the host page). */
const page = (isolation) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/mailcraft.css">
<style>html,body{margin:0;height:100%;font:14px system-ui}#editor{height:100vh}
#picker{position:fixed;inset:0;display:none;place-items:center;background:rgba(15,23,42,.45);z-index:9999}
#picker.on{display:grid}#picker .box{background:#fff;border-radius:12px;padding:20px 24px;box-shadow:0 20px 60px rgba(0,0,0,.3);width:340px}
#picker h3{margin:0 0 6px}#picker p{color:#555;margin:0 0 14px}#picker button{margin-right:8px;padding:8px 14px;border-radius:8px;border:1px solid #ccc;background:#f8fafc;cursor:pointer}
#picker button.primary{background:#2563eb;border-color:#2563eb;color:#fff}</style></head><body>
<div id="editor"></div>
<div id="picker" role="dialog" aria-label="Brand asset picker"><div class="box"><h3>Brand assets (host picker)</h3><p>Your CMS, not mailcraft.</p>
<button class="primary" id="pick-hero">Use “hero-banner.jpg”</button><button id="pick-cancel">Cancel</button></div></div>
<script src="/dist/mailcraft.umd.cjs"></script>
<script>
  const M = window.Mailcraft || window.mailcraft;
  const mode = new URLSearchParams(location.search).get('picker');
  window.__pick = [];
  const pad = { top: 0, right: 0, bottom: 0, left: 0 };
  const design = { version: 1, body: { backgroundColor: '#f3f4f6', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', textColor: '#111827', linkColor: '#2563eb', padding: { top: 24, right: 0, bottom: 24, left: 0 }, preheader: '' },
    rows: [{ id: 'r1', ratios: [1], backgroundColor: '', padding: { top: 16, right: 24, bottom: 16, left: 24 }, stackOnMobile: true, columns: [{ id: 'c1', blocks: [
      { id: 'img', type: 'image', src: '', alt: '', href: '', widthPercent: 100, align: 'center', padding: pad },
      { id: 't1', type: 'text', html: '<p>Hello from the stage 2 check.</p>', color: '#111827', fontSize: 16, lineHeight: 1.5, align: 'left', padding: { top: 12, right: 0, bottom: 0, left: 0 } } ] }] }] };
  const opts = {
    container: document.getElementById('editor'), isolation: ${JSON.stringify(isolation)}, locale: 'en', design,
    ${isolation === 'iframe' ? "frameUrl: '/examples/embed-frame.html'," : ''}
    media: M.createHttpMediaAdapter({ baseUrl: ${JSON.stringify(api.baseUrl)}, headers: () => ({ Authorization: 'Bearer e2e' }) }),
  };
  if (mode) opts.onSelectImage = (ctx) => new Promise((resolve) => {
    window.__pick.push({ blockId: ctx.blockId, src: ctx.src, assetId: ctx.assetId ?? null, columnWidth: ctx.columnWidth });
    const el = document.getElementById('picker'); el.classList.add('on');
    document.getElementById('pick-hero').focus(); // like most pickers: focus moves into the overlay
    // picker=fade: answer first, then fade out (opacity transition) and hide 200 ms later, like many dialog libraries
    const done = mode === 'fade'
      ? (v) => { resolve(v); el.style.transition = 'opacity .2s'; el.style.opacity = '0'; setTimeout(() => { el.classList.remove('on'); el.style.opacity = ''; }, 200); }
      : (v) => { el.classList.remove('on'); resolve(v); };
    document.getElementById('pick-hero').onclick = () => done({ src: ${JSON.stringify(api.origin)} + '/public/hero.png', alt: 'Hero banner', width: 300, assetId: 'cms:hero-banner' });
    document.getElementById('pick-cancel').onclick = () => done(null);
    ctx.signal.addEventListener('abort', () => el.classList.remove('on'));
  });
  window.editor = M.createMailcraft ? M.createMailcraft(opts) : M.init(opts);
  window.getDesign = () => new Promise((r) => window.editor.saveDesign(r));
</script></body></html>`;

const server = await new Promise((res) => {
  const s = createServer((req, rsp) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__stage2.html') { rsp.writeHead(200, { 'content-type': 'text/html' }); return rsp.end(page(u.searchParams.get('iso') ?? 'none')); }
    const p = normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, '');
    let f = join(ROOT, p);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!f.startsWith(ROOT) || !existsSync(f)) { rsp.writeHead(404); return rsp.end(); }
    rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    rsp.end(readFileSync(f));
  });
  s.listen(PORT, 'localhost', () => res(s));
});
const BASE = `http://localhost:${PORT}`;
// 240x120 PNG (solid blue), generated with an OffscreenCanvas in the page below
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const shot = async (p, n) => { await p.waitForTimeout(250); await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };

async function open(iso, picker = false) { // picker: false | true | 'fade'
  const ctx = await b.newContext({ viewport: { width: 1280, height: 820 }, locale: 'en-US' });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/__stage2.html?iso=${iso}${picker ? `&picker=${picker === 'fade' ? 'fade' : '1'}` : ''}`);
  await p.evaluate(() => window.editor.ready);
  const ed = iso === 'iframe' ? p.frameLocator('#editor iframe') : p.locator('body');
  await ed.locator('.mc-canvas .mc-block[data-id="img"]').click();
  return { p, ctx, errors, ed };
}
const imageBlock = async (p) => (await p.evaluate(() => window.getDesign())).rows[0].columns[0].blocks[0];
const pngBytes = async (p) => Buffer.from(await p.evaluate(async () => {
  const c = new OffscreenCanvas(240, 120); const g = c.getContext('2d'); g.fillStyle = '#2563eb'; g.fillRect(0, 0, 240, 120); g.fillStyle = '#fff'; g.font = 'bold 28px sans-serif'; g.fillText('S3 upload', 50, 70);
  return Array.from(new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()));
}));

for (const iso of ['none', 'iframe']) {
  // ------------------------------------------------------------ HTTP adapter: upload → choose → assetId → delete
  section = `http-adapter/${iso}`;
  {
    const before = api.requests.length;
    const { p, ctx, errors, ed } = await open(iso);
    await ed.locator('.mc-panel [data-media-open]').click();
    await ed.locator('.mc-ml').waitFor();
    await ed.locator('.mc-ml input[type=file]').setInputFiles({ name: `banner-${iso}.png`, mimeType: 'image/png', buffer: await pngBytes(p) });
    await ed.locator('.mc-ml-item[aria-selected="true"]').waitFor();
    const reqs = api.requests.slice(before).map((r) => `${r.method} ${r.path.replace(/\/storage\/.*/, '/storage/…').replace(/\?.*/, '')}`);
    check('protocol: list, presign, storage POST, complete (in order)', JSON.stringify(reqs.filter((r) => !r.startsWith('GET /public'))) === JSON.stringify(['GET /api/media/', 'POST /api/media/presign', 'POST /storage/…', 'POST /api/media/complete']), reqs);
    const storage = api.requests.slice(before).find((r) => r.path.startsWith('/storage/'));
    check('the storage upload carries no Authorization / cookie', !storage.headers.authorization && !storage.headers.cookie);
    const presign = api.requests.slice(before).find((r) => r.path === '/api/media/presign');
    check('the API calls carry the host header', presign.headers.authorization === 'Bearer e2e');
    if (iso === 'none') await shot(p, '07-http-adapter-uploaded');
    await ed.locator('[data-ml="use"]').click();
    await ed.locator('.mc-ml').waitFor({ state: 'detached' });
    const blk = await imageBlock(p);
    const asset = api.assets.find((a) => a.name === `banner-${iso}.png`);
    check('the block has the public URL and the asset id', blk.src === asset.url && blk.assetId === asset.id, { src: blk.src, assetId: blk.assetId });
    const html = await p.evaluate(() => new Promise((r) => window.editor.exportHtml((d) => r(d.html))));
    check('exported HTML uses the URL, never the asset id', html.includes(asset.url) && !html.includes(`"${asset.id}"`) && !html.includes('assetId'));
    const st = await p.evaluate((u) => fetch(u).then((r) => r.status), asset.url);
    check('the public URL loads anonymously (200)', st === 200, st);
    const shown = await ed.locator('.mc-canvas .mc-block[data-id="img"] img').evaluate((i) => i.complete && i.naturalWidth);
    check('the canvas shows the uploaded image', shown === 240, shown);
    // delete: reopen, select, delete → in-use warning, then gone from the list
    await ed.locator('.mc-panel [data-media-open]').click();
    await ed.locator(`.mc-ml-item[data-media-id="${asset.id}"]`).click();
    await ed.locator('[data-ml="delete"]').click();
    check('delete warns that the asset is used in this email', (await ed.locator('.mc-ml-confirm').textContent()).includes('used in this email'));
    if (iso === 'none') await shot(p, '08-delete-in-use');
    await ed.locator('[data-ml="delete-yes"]').click();
    await p.waitForTimeout(300);
    check('DELETE /{id} removed it from the list', !api.assets.some((a) => a.id === asset.id) && api.requests.some((r) => r.method === 'DELETE' && r.path === `/api/media/${encodeURIComponent(asset.id)}`));
    check('no page errors', errors.length === 0, errors);
    await ctx.close();
  }

  // ------------------------------------------------------------ onSelectImage: the host's own picker
  section = `onSelectImage/${iso}`;
  {
    const { p, ctx, errors, ed } = await open(iso, true);
    const before = api.requests.length;
    await ed.locator('.mc-panel [data-media-open]').click();
    await p.locator('#picker.on').waitFor();
    check('the host picker opens (not the built-in dialog)', (await ed.locator('.mc-ml').count()) === 0);
    const call = await p.evaluate(() => window.__pick[0]);
    check('it gets the block context', call.blockId === 'img' && call.columnWidth === 600, call);
    if (iso === 'none') await shot(p, '09-host-picker');
    await p.click('#pick-cancel');
    await p.waitForTimeout(200);
    check('cancel changes nothing', (await imageBlock(p)).src === '');
    await ed.locator('.mc-panel [data-media-open]').click();
    await p.click('#pick-hero');
    await p.waitForTimeout(300);
    const blk = await imageBlock(p);
    check('the answer is applied: src, alt, assetId, natural width', blk.src === `${api.origin}/public/hero.png` && blk.alt === 'Hero banner' && blk.assetId === 'cms:hero-banner' && blk.widthPercent === 50, blk);
    check('the media API was not called for the pick', api.requests.slice(before).every((r) => r.method === 'GET' && r.path.startsWith('/public/')));
    // undo restores the empty block
    await ed.locator('.mc-canvas').click({ position: { x: 5, y: 5 } }).catch(() => {});
    await p.evaluate(() => window.editor.undo());
    await p.waitForTimeout(200);
    check('one undo step', (await imageBlock(p)).src === '');
    check('no page errors', errors.length === 0, errors);
    await ctx.close();
  }

  // ------------------------------------------------------------ focus after the host picker closes (PR #82 review)
  // The page's picker hides itself with display:none, so its focused button stays document.activeElement.
  section = `picker-focus/${iso}`;
  for (const how of ['keyboard-cancel', 'keyboard-pick', 'mouse-cancel', 'mouse-pick', 'fade-keyboard-cancel', 'fade-mouse-pick']) {
    const { p, ctx, errors, ed } = await open(iso, how.startsWith('fade') ? 'fade' : true);
    const trigger = ed.locator('.mc-panel [data-media-open]');
    if (how.includes('keyboard')) { await trigger.focus(); await p.keyboard.press('Enter'); } else await trigger.click();
    await p.locator('#picker.on').waitFor();
    if (how.endsWith('keyboard-cancel')) { await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); }
    else if (how.endsWith('keyboard-pick')) await p.keyboard.press('Enter');
    else await p.click(how.endsWith('mouse-cancel') ? '#pick-cancel' : '#pick-hero');
    await p.waitForTimeout(how.startsWith('fade') ? 700 : 300);
    const host = await p.evaluate(() => document.activeElement?.tagName);
    const frame = iso === 'iframe' ? p.frames().find((f) => f !== p.mainFrame()) : p.mainFrame();
    const inEditor = await frame.evaluate(() => { const a = document.activeElement; return a ? (a.matches('[data-media-open]') ? 'trigger' : a.closest('.mc-canvas .mc-block') ? 'block' : a.tagName) : null; });
    const picked = (await imageBlock(p)).src !== '';
    check(`${how}: focus is back in the editor on the trigger`, (iso === 'iframe' ? host === 'IFRAME' : true) && inEditor === 'trigger', { host, inEditor });
    check(`${how}: ${how.endsWith('pick') ? 'the image was applied' : 'nothing changed'}`, picked === how.endsWith('pick'));
    check(`${how}: no page errors`, errors.length === 0, errors);
    await ctx.close();
  }
  // a host that moves focus to its own visible field keeps it
  {
    const { p, ctx, ed } = await open(iso, true);
    await p.evaluate(() => { const i = document.createElement('input'); i.id = 'host-field'; document.body.append(i);});
    await ed.locator('.mc-panel [data-media-open]').click();
    await p.locator('#picker.on').waitFor();
    await p.evaluate(() => { const f = document.getElementById('host-field'); document.getElementById('pick-hero').addEventListener('click', () => f.focus(), { capture: true }); });
    await p.click('#pick-hero');
    await p.waitForTimeout(300);
    check('a visible host field that took the focus keeps it', await p.evaluate(() => document.activeElement?.id) === 'host-field');
    await ctx.close();
  }
}

await b.close();
server.close();
await api.close();
console.log(fails ? `${fails} FAILED (log: ${LOG})` : `ALL PASS (log: ${LOG})`);
process.exit(fails ? 1 : 0);

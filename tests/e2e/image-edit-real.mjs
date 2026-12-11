// Real-browser checks for image editing lite (ROADMAP 5-5): crop / aspect presets / rotate / width with 2x pixels,
// keyboard handles, touch at 390 px, EXIF orientation, maxImageBytes, upload through createHttpMediaAdapter (a new
// asset, the original kept) and the data URL fallback, one undo step, en / ja, and isolation 'iframe'.
// NOT part of `npm test`.
// Usage: npm run build:lib && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/media] node tests/e2e/image-edit-real.mjs
// Serves the repo root on http://localhost:4628 (PORT) and the mock media API on a random port (another origin).
// Every check is also appended to $OUT/image-edit-real.jsonl (one JSON object per line).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockMediaServer } from '../helpers/mock-media-server.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4628);
const OUT = process.env.OUT ?? '/tmp/mailcraft-image-edit'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'image-edit-real.jsonl'); writeFileSync(LOG, '');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

const api = await startMockMediaServer();
api.maxBytes = 5_000_000;

/** The host page: one image block; `media=1` adds the HTTP adapter, `max` sets maxImageBytes. */
const page = (q) => `<!doctype html><html lang="${q.get('locale') ?? 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/dist/mailcraft.css">
<style>html,body{margin:0;height:100%;font:14px system-ui}#editor{height:100vh}</style></head><body><div id="editor"></div>
<script src="/dist/mailcraft.umd.cjs"></script>
<script>
  const M = window.Mailcraft || window.mailcraft;
  const q = new URLSearchParams(location.search);
  const pad = { top: 0, right: 0, bottom: 0, left: 0 };
  const design = { version: 1, body: { backgroundColor: '#f3f4f6', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', textColor: '#111827', linkColor: '#2563eb', padding: { top: 24, right: 0, bottom: 24, left: 0 }, preheader: '' },
    rows: [{ id: 'r1', ratios: [1], backgroundColor: '', padding: { top: 16, right: 24, bottom: 16, left: 24 }, stackOnMobile: true, columns: [{ id: 'c1', blocks: [
      { id: 'img', type: 'image', src: ${JSON.stringify('__SRC__')}, ...(q.get('asset') ? { assetId: q.get('asset') } : {}), alt: 'Sample', href: '', widthPercent: 100, align: 'center', padding: pad },
      { id: 't1', type: 'text', html: '<p>Image editing lite.</p>', color: '#111827', fontSize: 16, lineHeight: 1.5, align: 'left', padding: { top: 12, right: 0, bottom: 0, left: 0 } } ] }] }] };
  const opts = { container: document.getElementById('editor'), isolation: q.get('iso') ?? 'none', locale: q.get('locale') ?? 'en', design };
  if (opts.isolation === 'iframe') opts.frameUrl = '/examples/embed-frame.html';
  if (q.get('media')) opts.media = M.createHttpMediaAdapter({ baseUrl: ${JSON.stringify('__API__')} });
  if (q.get('max')) opts.maxImageBytes = Number(q.get('max'));
  if (q.get('webp')) opts.imageEditor = { webp: true };
  if (q.get('hang')) opts.imageUploader = () => new Promise(() => {}); // an uploader that never settles
  window.editor = M.createMailcraft ? M.createMailcraft(opts) : M.init(opts);
  window.getDesign = () => new Promise((r) => window.editor.saveDesign(r));
</script></body></html>`;

const srcs = new Map(); // key → src for the page
const server = await new Promise((res) => {
  const s = createServer((req, rsp) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__ie.html') {
      rsp.writeHead(200, { 'content-type': 'text/html' });
      return rsp.end(page(u.searchParams).replace('__SRC__', srcs.get(u.searchParams.get('src')) ?? '').replace('__API__', api.baseUrl));
    }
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

// ------------------------------------------------------------ test images (drawn in a browser, so they are real files)
const tool = await b.newPage();
await tool.goto(`${BASE}/dist/mailcraft.css`);
/** A landscape photo-like JPEG: sky, sun, ground, a red stripe on the left edge (to check orientation). */
const draw = (w, h, type, quality) => tool.evaluate(async ([w, h, type, quality]) => {
  const c = new OffscreenCanvas(w, h); const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#60a5fa'); sky.addColorStop(1, '#dbeafe');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.fillStyle = '#facc15'; g.beginPath(); g.arc(w * 0.7, h * 0.35, h * 0.14, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#16a34a'; g.fillRect(0, h * 0.7, w, h * 0.3);
  g.fillStyle = '#dc2626'; g.fillRect(0, 0, Math.round(w * 0.1), h);
  g.fillStyle = '#fff'; g.font = `bold ${Math.round(h / 8)}px sans-serif`; g.fillText('mailcraft', w * 0.18, h * 0.6);
  return Array.from(new Uint8Array(await (await c.convertToBlob({ type, quality })).arrayBuffer()));
}, [w, h, type, quality]).then((a) => Buffer.from(a));
const photo = await draw(1600, 900, 'image/jpeg', 0.92);
/** The same kind of JPEG stored sideways with EXIF Orientation = 6 (rotate 90° clockwise to display). */
function withOrientation(jpeg, orientation) {
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}
const sideways = withOrientation(await draw(400, 200, 'image/jpeg', 0.92), 6); // stored 400×200, shown 200×400
await tool.close();
const seed = (name, bytes, type = 'image/jpeg') => {
  const id = `seed-${api.assets.length + 1}`;
  const a = { id, url: `${api.origin}/public/${id}.${type.split('/')[1]}`, name, size: bytes.length, type, width: 0, height: 0, createdAt: new Date().toISOString(), bytes };
  api.assets.unshift(a);
  return a;
};
const original = seed('beach.jpg', photo);
srcs.set('photo', original.url);
srcs.set('exif', `data:image/jpeg;base64,${sideways.toString('base64')}`);

async function open(params, view = { width: 1280, height: 820 }, extra = {}) {
  const ctx = await b.newContext({ viewport: view, locale: params.locale === 'ja' ? 'ja-JP' : 'en-US', ...extra });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/__ie.html?${new URLSearchParams(params)}`);
  await p.evaluate(() => window.editor.ready);
  const ed = params.iso === 'iframe' ? p.frameLocator('#editor iframe') : p.locator('body');
  await ed.locator('.mc-canvas .mc-block[data-id="img"]').click();
  return { p, ctx, errors, ed };
}
const imageBlock = async (p) => (await p.evaluate(() => window.getDesign())).rows[0].columns[0].blocks[0];
const cropLabel = (ed) => ed.locator('[data-ie="crop"]').getAttribute('aria-label');
const openEditor = async (ed) => {
  await ed.locator('.mc-panel [data-image-edit]').click();
  await ed.locator('[data-ie="apply"]:not([disabled])').waitFor();
};
/** Natural size and a few pixels of an image URL, decoded by the browser. */
const inspect = (p, url) => p.evaluate(async (u) => {
  const img = new Image(); img.crossOrigin = 'anonymous'; img.src = u; await img.decode();
  const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight); const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const px = (x, y) => Array.from(g.getImageData(Math.floor(x), Math.floor(y), 1, 1).data.slice(0, 3));
  return { w: img.naturalWidth, h: img.naturalHeight, topMid: px(img.naturalWidth / 2, 2), leftMid: px(2, img.naturalHeight / 2), bottomMid: px(img.naturalWidth / 2, img.naturalHeight - 3) };
}, url);
const reddish = ([r, g, b2]) => r > 180 && g < 90 && b2 < 90;

// ------------------------------------------------------------ desktop, HTTP adapter: crop 16:9 → 1:1, keyboard, apply
section = 'http-adapter';
{
  const { p, ctx, errors, ed } = await open({ src: 'photo', media: '1', asset: original.id });
  const before = api.assets.length;
  await openEditor(ed);
  check('the dialog opens with the whole image selected', /1600 × 900 px/.test(await cropLabel(ed)), await cropLabel(ed));
  check('focus is on the crop area', await ed.locator('[data-ie="crop"]').evaluate((n) => n === document.activeElement));
  check('it says the original stays unchanged', (await ed.locator('.mc-ie').textContent()).includes('original stays unchanged'));
  await ed.locator('[data-aspect="1:1"]').check();
  check('1:1 preset: the largest square', /900 × 900 px/.test(await cropLabel(ed)), await cropLabel(ed));
  // keyboard: move the box (Shift = 10 %), then shrink from the south-east handle (ratio kept)
  await ed.locator('[data-ie="crop"]').focus();
  await p.keyboard.press('Shift+ArrowLeft');
  const left = await ed.locator('[data-ie="crop"]').evaluate((n) => parseFloat(n.style.left));
  check('Shift+Arrow moves the crop 10 %', Math.abs(left - 11.875) < 0.2, left);
  await ed.locator('[data-corner="se"]').focus();
  await p.keyboard.press('Shift+ArrowLeft');
  await p.keyboard.press('Shift+ArrowLeft');
  check('a corner handle resizes by keyboard and keeps 1:1', /580 × 580 px/.test(await cropLabel(ed)), await cropLabel(ed));
  // mouse: drag the box to the right edge
  const boxBB = await ed.locator('[data-ie="crop"]').boundingBox();
  await p.mouse.move(boxBB.x + boxBB.width / 2, boxBB.y + boxBB.height / 2);
  await p.mouse.down();
  await p.mouse.move(boxBB.x + boxBB.width / 2 + 2000, boxBB.y + boxBB.height / 2, { steps: 5 });
  await p.mouse.up();
  const right = await ed.locator('[data-ie="crop"]').evaluate((n) => parseFloat(n.style.left) + parseFloat(n.style.width));
  check('dragging moves the crop, stopping at the edge', Math.abs(right - 100) < 0.2, right);
  check('output: never wider than the crop’s own pixels (580 px shown, 580 px file)', (await ed.locator('[data-ie="info"]').textContent()) === 'Output: 580 × 580 px, shown at 580 px wide', await ed.locator('[data-ie="info"]').textContent());
  await shot(p, '10-image-edit-crop');
  await ed.locator('[data-ie="apply"]').click();
  await ed.locator('.mc-ie').waitFor({ state: 'detached' });
  const blk = await imageBlock(p);
  const created = api.assets[0];
  check('a new asset was uploaded; the original is kept', api.assets.length === before + 1 && api.assets.some((a) => a.id === original.id) && created.name === 'seed-1-edited.jpg', api.assets.map((a) => a.name)); // from the panel: named after the URL
  check('the block points to the new asset (src, assetId), alt kept', blk.src === created.url && blk.assetId === created.id && blk.alt === 'Sample', blk);
  const out = await inspect(p, created.url);
  check('the file is the crop: 580 × 580 JPEG from the right side (no red stripe)', out.w === 580 && out.h === 580 && created.type === 'image/jpeg' && !reddish(out.leftMid), out);
  check('focus is back on "Edit image"', await ed.locator('.mc-panel [data-image-edit]').evaluate((n) => n === document.activeElement));
  await shot(p, '11-image-edit-applied');
  await p.evaluate(() => window.editor.undo());
  await p.waitForTimeout(150);
  const undone = await imageBlock(p);
  check('one undo step restores the original image', undone.src === original.url && undone.assetId === original.id, undone);
  // the Media Library's "Edit" on the selected asset
  await ed.locator('.mc-panel [data-media-open]').click();
  await ed.locator('.mc-ml-item').first().waitFor();
  await ed.locator(`.mc-ml-item:has-text("beach.jpg")`).first().click();
  await ed.locator('[data-ml="edit"]').click();
  await ed.locator('[data-ie="apply"]:not([disabled])').waitFor();
  check('the library hands over to the editor (one dialog at a time)', (await ed.locator('.mc-ml').count()) === 1 && (await ed.locator('.mc-ie').count()) === 1);
  await ed.locator('[data-ie="apply"]').click();
  await ed.locator('.mc-ie').waitFor({ state: 'detached' });
  check('from the library the copy is named after the asset', api.assets[0].name === 'beach-edited.jpg', api.assets.map((a) => a.name));
  await ed.locator('.mc-panel [data-image-edit]').click();
  await ed.locator('.mc-ie').waitFor();
  await p.keyboard.press('Escape');
  check('Escape closes it', (await ed.locator('.mc-ie').count()) === 0);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ------------------------------------------------------------ rotate + data URL fallback + EXIF orientation
section = 'exif-dataurl';
{
  const { p, ctx, errors, ed } = await open({ src: 'exif' });
  await openEditor(ed);
  check('EXIF orientation 6 is applied: the image is upright (200 × 400)', /200 × 400 px/.test(await cropLabel(ed)), await cropLabel(ed));
  await ed.locator('[data-ie="rotate-left"]').click();
  check('rotate left: 400 × 200', /400 × 200 px/.test(await cropLabel(ed)), await cropLabel(ed));
  await ed.locator('[data-ie="apply"]').click();
  await ed.locator('.mc-ie').waitFor({ state: 'detached' });
  const blk = await imageBlock(p);
  check('without media / imageUploader the result is a data URL', blk.src.startsWith('data:image/jpeg;base64,'), blk.src.slice(0, 40));
  const out = await inspect(p, blk.src);
  // stored: red stripe on the left of a 400×200 picture, EXIF 6 → shown upright with the stripe on top; rotated left → stripe on the left again
  check('the export is 400 × 200 with the red stripe on the left (EXIF + rotation both applied)', out.w === 400 && out.h === 200 && reddish(out.leftMid) && !reddish(out.topMid), out);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ------------------------------------------------------------ maxImageBytes: shrinks to fit, or says so
section = 'maxImageBytes';
{
  const { p, ctx, errors, ed } = await open({ src: 'photo', max: '40000' });
  await openEditor(ed);
  await ed.locator('[data-ie="format"]').selectOption('image/png');
  await ed.locator('[data-ie="apply"]').click();
  await ed.locator('.mc-ie').waitFor({ state: 'detached' });
  const blk = await imageBlock(p);
  const bytes = Math.floor((blk.src.length - 'data:image/png;base64,'.length) * 3 / 4);
  const out = await inspect(p, blk.src);
  check('a PNG over the limit is made smaller until it fits', bytes <= 40000 && out.w < 1104, { bytes, w: out.w });
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
  const tiny = await open({ src: 'photo', max: '1000' });
  await openEditor(tiny.ed);
  await tiny.ed.locator('[data-ie="apply"]').click();
  await tiny.ed.locator('.mc-ie-err p').waitFor({ timeout: 30000 }); // many encode passes: slow on a loaded machine
  check('impossible: a clear error, the dialog stays, nothing changes', (await tiny.ed.locator('.mc-ie-err').textContent()).includes('1000 B') && (await imageBlock(tiny.p)).src === original.url, await tiny.ed.locator('.mc-ie-err').textContent());
  await tiny.ctx.close();
}

// ------------------------------------------------------------ review M1 / m1: a hung save can be cancelled; a bomb is refused from its header
section = 'cancel-and-bomb';
{
  const { p, ctx, errors, ed } = await open({ src: 'photo', hang: '1' });
  for (const how of ['Escape', 'close', 'cancel']) {
    await openEditor(ed);
    await ed.locator('[data-ie="apply"]').click();
    await ed.locator('.mc-ie-layer[aria-busy="true"]').waitFor();
    const status = await ed.locator('.mc-ie [role="status"]').textContent();
    const t0 = Date.now();
    if (how === 'Escape') await p.keyboard.press('Escape');
    else await ed.locator(`[data-ie="${how}"]`).click();
    await ed.locator('.mc-ie').waitFor({ state: 'detached', timeout: 2000 }).catch(() => undefined);
    const inert = await ed.locator('[inert]').count();
    check(`a save that never finishes: ${how} leaves the dialog at once, editor usable, nothing changed`, (await ed.locator('.mc-ie').count()) === 0 && inert === 0 && (await imageBlock(p)).src === original.url && /Cancel/.test(status), { ms: Date.now() - t0, inert, status });
  }
  check('no page errors', errors.length === 0, errors);
  await ctx.close();

  // 16000 × 16000 PNG header (about 1 GB of pixels if decoded) on a small file
  const bomb = Buffer.alloc(4096);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x3e, 0x80, 0, 0, 0x3e, 0x80]).copy(bomb);
  srcs.set('bomb', seed('bomb.png', bomb, 'image/png').url);
  const bp = await open({ src: 'bomb' });
  const t1 = Date.now();
  await bp.ed.locator('.mc-panel [data-image-edit]').click();
  await bp.ed.locator('.mc-ie-err p').waitFor();
  check('a decompression bomb is refused from its header, quickly', /too large/i.test(await bp.ed.locator('.mc-ie-err').textContent()) && Date.now() - t1 < 1500, { ms: Date.now() - t1 });
  check('no page errors', bp.errors.length === 0, bp.errors);
  await bp.ctx.close();

  // issue #106: a JPEG whose frame header (16000 × 16000) comes after 5 × 64 KB of APP2 data
  const app2 = Buffer.alloc(65537); app2.set([0xff, 0xe2, 0xff, 0xff]);
  const jbomb = Buffer.concat([Buffer.from([0xff, 0xd8]), app2, app2, app2, app2, app2, Buffer.from([0xff, 0xc0, 0, 17, 8, 0x3e, 0x80, 0x3e, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda, 0, 2]), Buffer.alloc(4096)]);
  srcs.set('jbomb', seed('jbomb.jpg', jbomb, 'image/jpeg').url);
  const jp = await open({ src: 'jbomb' });
  const t2 = Date.now();
  await jp.ed.locator('.mc-panel [data-image-edit]').click();
  await jp.ed.locator('.mc-ie-err p').waitFor();
  check('a JPEG bomb behind 320 KB of APP2 segments is refused from its header, quickly', /too large/i.test(await jp.ed.locator('.mc-ie-err').textContent()) && Date.now() - t2 < 1500, { ms: Date.now() - t2, bytes: jbomb.length });
  check('no page errors', jp.errors.length === 0, jp.errors);
  await jp.ctx.close();

  // review #108 M1: 70,000 RST markers (140 KB) before the frame header exhaust the walk → refused, never decoded (fail closed)
  const rst = Buffer.alloc(70000 * 2); for (let k = 0; k < 70000; k++) rst.set([0xff, 0xd0], k * 2);
  const flood = Buffer.concat([Buffer.from([0xff, 0xd8]), rst, Buffer.from([0xff, 0xc0, 0, 17, 8, 0x3e, 0x80, 0x3e, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), Buffer.alloc(4096)]);
  srcs.set('flood', seed('flood.jpg', flood, 'image/jpeg').url);
  const fp = await open({ src: 'flood' });
  const t3 = Date.now();
  await fp.ed.locator('.mc-panel [data-image-edit]').click();
  await fp.ed.locator('.mc-ie-err p').waitFor();
  check('a JPEG whose frame header cannot be reached is refused without decoding, quickly', /cannot be edited/i.test(await fp.ed.locator('.mc-ie-err').textContent()) && Date.now() - t3 < 1500, { ms: Date.now() - t3 });
  check('no page errors', fp.errors.length === 0, fp.errors);
  await fp.ctx.close();

  // review #108 (2nd): 65,537 fill bytes across the 64 KB window, then APP15 segments hiding a fake 1×1 frame header,
  // then the real 16000² one: read as 16000² (no size confusion) → refused before decoding
  const sof = (w, h) => [0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const decoy = [...Array(300).fill(0), ...sof(1, 1), 0xff, 0xda, 0, 2, ...Array(200).fill(0)];
  const app15 = [0xff, 0xef, ((decoy.length + 2) >> 8) & 255, (decoy.length + 2) & 255, ...decoy];
  const confusing = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(65537, 0xff), Buffer.from([...app15, ...app15, ...sof(16000, 16000), 0xff, 0xda, 0, 2]), Buffer.alloc(4096)]);
  srcs.set('confusing', seed('confusing.jpg', confusing, 'image/jpeg').url);
  const cp = await open({ src: 'confusing' });
  const t4 = Date.now();
  await cp.ed.locator('.mc-panel [data-image-edit]').click();
  await cp.ed.locator('.mc-ie-err p').waitFor();
  check('fill bytes across a window boundary do not hide the real frame header (16000² refused, not read as 1×1)', /too large/i.test(await cp.ed.locator('.mc-ie-err').textContent()) && Date.now() - t4 < 1500, { ms: Date.now() - t4 });
  check('no page errors', cp.errors.length === 0, cp.errors);
  await cp.ctx.close();
}

// ------------------------------------------------------------ 390 px, touch, Japanese
section = '390-touch-ja';
{
  const { p, ctx, errors, ed } = await open({ src: 'photo', media: '1', locale: 'ja' }, { width: 390, height: 844 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await ed.locator('.mc-panel [data-image-edit]').scrollIntoViewIfNeeded();
  await openEditor(ed);
  check('Japanese UI', (await ed.locator('.mc-ie .mc-ml-title').textContent()).includes('画像を編集') && (await ed.locator('[data-ie="apply"]').textContent()) === '適用');
  check('a bottom sheet at 390 px', await ed.locator('.mc-ie-layer.mc-ml-sheet').count() === 1);
  const vw = await p.evaluate(() => document.documentElement.scrollWidth);
  check('no horizontal scrolling', vw <= 390, vw);
  const hb = await ed.locator('[data-corner="nw"]').boundingBox();
  check('handles are 44 × 44 px touch targets', Math.round(hb.width) === 44 && Math.round(hb.height) === 44, hb);
  await ed.locator('[data-aspect="3:2"]').check();
  const before = await cropLabel(ed);
  // a real touch drag on the north-west handle (CDP touch events → pointer events)
  const cdp = await ctx.newCDPSession(p);
  const sx = hb.x + hb.width / 2, sy = hb.y + hb.height / 2;
  await ed.locator('[data-ie="crop"]').evaluate(() => 0);
  const h2 = await ed.locator('[data-corner="nw"]').boundingBox();
  const x0 = h2.x + h2.width / 2, y0 = h2.y + h2.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + i * 10, y: y0 + i * 6 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const after = await cropLabel(ed);
  const size = (s) => s.match(/(\d+) × (\d+)/).slice(1).map(Number);
  const [bw] = size(before), [aw, ah] = size(after);
  check('a touch drag on a handle resizes the crop (3:2 kept)', aw < bw && Math.abs(aw / ah - 1.5) < 0.02, { before, after, from: [sx, sy] });
  await shot(p, '12-image-edit-390-ja');
  await ed.locator('[data-ie="apply"]').tap();
  await ed.locator('.mc-ie').waitFor({ state: 'detached' });
  const blk = await imageBlock(p);
  check('applied from the sheet', blk.src === api.assets[0].url && api.assets[0].name === 'seed-1-edited.jpg', blk.src);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ------------------------------------------------------------ isolation 'iframe' (the SDK passes imageEditor through)
section = 'iframe';
{
  const { p, ctx, errors, ed } = await open({ src: 'photo', media: '1', iso: 'iframe', webp: '1' });
  await openEditor(ed);
  const formats = await ed.locator('[data-ie="format"] option').evaluateAll((os) => os.map((o) => o.value));
  check('imageEditor: { webp: true } reaches the frame (WebP offered)', formats.join() === 'image/jpeg,image/png,image/webp', formats);
  await ed.locator('[data-aspect="16:9"]').check();
  await ed.locator('[data-ie="rotate-right"]').click();
  await shot(p, '13-image-edit-iframe-rotated');
  await ed.locator('[data-ie="apply"]').click();
  await ed.locator('.mc-ie').waitFor({ state: 'detached' });
  const blk = await imageBlock(p);
  const out = await inspect(p, blk.src);
  // rotated right, the 900 × 1600 picture gets the largest 16:9 crop (900 × 506); the green ground is now on the left
  check('rotate right + 16:9: a 900 × 506 file, turned clockwise (ground on the left)', out.w === 900 && out.h === 506 && out.leftMid[1] > 120 && out.leftMid[0] < 80 && blk.assetId === api.assets[0].id, { out, blk: blk.src });
  await p.evaluate(() => window.editor.undo());
  await p.waitForTimeout(200);
  check('undo in the frame restores the original', (await imageBlock(p)).src === original.url);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
await api.close();
console.log(fails ? `${fails} FAILED (log: ${LOG})` : `ALL PASS (log: ${LOG})`);
process.exit(fails ? 1 : 0);

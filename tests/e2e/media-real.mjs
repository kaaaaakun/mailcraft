// Real-browser checks for the Media Library (ROADMAP 5-1): keyboard-only flow, upload (progress / persistence), the 390px
// bottom sheet (touch), dark mode, and the embed proxy (adapter in the host page, editor in an iframe: list / upload with
// progress / cancel over postMessage). NOT part of `npm test`.
// Usage: npm run build && npm run build:lib && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/media] node tests/e2e/media-real.mjs
// Starts a static server on the repo root at http://localhost:4626 (demo: /dist-demo/, embed: /examples/embed.html).
// Every check is also appended to $OUT/media-real.jsonl (one JSON object per line).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4626);
const OUT = process.env.OUT ?? '/tmp/mailcraft-media'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'media-real.jsonl'); writeFileSync(LOG, '');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = await new Promise((res) => {
  const s = createServer((req, rsp) => {
    const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    let f = join(ROOT, p);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!f.startsWith(ROOT) || !existsSync(f)) { rsp.writeHead(404); return rsp.end(); }
    rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    rsp.end(readFileSync(f));
  });
  s.listen(PORT, 'localhost', () => res(s));
});
const BASE = `http://localhost:${PORT}`;
// 2x2 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEKmBgYGBgYGAA9dgQBXyPnqQAAAABJRU5ErkJggg==', 'base64');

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
async function fresh({ vp = { width: 1400, height: 900 }, q = '?lang=en', touch = false } = {}) {
  const ctx = await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, locale: 'en-US' });
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); } catch {} });
  await p.goto(`${BASE}/dist-demo/index.html${q}`);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(200);
  return { p, ctx, errors };
}
const inDialog = (p) => p.evaluate(() => !!document.activeElement?.closest('.mc-ml'));
const imgBlock = (p) => p.evaluate(() => { const s = document.querySelector('.mc-canvas .mc-block.selected'); const i = s?.querySelector('img'); return s ? { id: s.dataset.id, src: i?.getAttribute('src')?.slice(0, 30) ?? '', alt: i?.getAttribute('alt') ?? null } : null; });

// ---------------------------------------------------------------- 1. keyboard only
section = 'keyboard';
{
  const { p, ctx, errors } = await fresh();
  await p.click('[data-block-type=image]'); // a new, empty image block (selected)
  await p.waitForTimeout(250);
  await p.focus('.mc-panel [data-media-open]');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.mc-ml-item');
  check('Enter on "Choose from library" opens the dialog with focus in search', await p.evaluate(() => document.activeElement?.classList.contains('mc-ml-search') && document.querySelector('.mc-ml')?.getAttribute('aria-modal') === 'true'));
  check('demo library is seeded (IndexedDB)', (await p.$$('.mc-ml-item')).length >= 6);
  let trapped = true;
  for (let i = 0; i < 14; i++) { await p.keyboard.press('Tab'); trapped &&= await inDialog(p); }
  for (let i = 0; i < 4; i++) { await p.keyboard.press('Shift+Tab'); trapped &&= await inDialog(p); }
  check('Tab / Shift+Tab stay inside the dialog', trapped);
  await p.focus('.mc-ml-search');
  await p.keyboard.type('team');
  await p.waitForTimeout(450);
  const names = await p.$$eval('.mc-ml-item .mc-ml-name', (e) => e.map((x) => x.textContent));
  check('search filters (debounced, through the adapter)', names.length === 1 && names[0] === 'team-photo.png', names);
  await p.keyboard.press('Control+a'); await p.keyboard.press('Backspace');
  await p.waitForTimeout(450);
  await p.keyboard.press('ArrowDown');
  const a0 = await p.evaluate(() => document.activeElement?.dataset.mediaId);
  await p.keyboard.press('ArrowRight');
  const a1 = await p.evaluate(() => ({ id: document.activeElement?.dataset.mediaId, sel: document.activeElement?.getAttribute('aria-selected'), role: document.activeElement?.getAttribute('role') }));
  check('↓ into the grid, → moves; the focused option is selected', !!a0 && a1.id !== a0 && a1.sel === 'true' && a1.role === 'option', { a0, a1 });
  await shot(p, '01-desktop-selected');
  // to the alt field with Tab, type, Enter uses the image
  for (let i = 0; i < 8 && !(await p.evaluate(() => document.activeElement?.dataset.ml === 'alt')); i++) await p.keyboard.press('Tab');
  check('Tab reaches the alt text field', await p.evaluate(() => document.activeElement?.dataset.ml === 'alt'));
  await p.keyboard.type('Product on a teal background');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const blk = await imgBlock(p);
  check('Enter in alt uses the image: src + alt on the block, dialog closed', !(await p.$('.mc-ml')) && blk?.src.startsWith('data:image/png') && blk.alt === 'Product on a teal background', blk);
  check('focus is back in the editor (not BODY)', await p.evaluate(() => document.activeElement !== document.body && !!document.activeElement?.closest('.mc-root')));
  check('one undo step "Choose image"', (await p.getAttribute('[data-action=undo]', 'aria-label')) === 'Undo: Choose image');
  // Esc closes and returns focus to the opener
  await p.focus('.mc-panel [data-media-open]');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.mc-ml');
  await p.keyboard.press('Escape');
  check('Esc closes; focus back on "Choose from library"', !(await p.$('.mc-ml')) && await p.evaluate(() => document.activeElement?.hasAttribute('data-media-open')));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. upload (mouse), persistence, delete
section = 'upload';
{
  const { p, ctx, errors } = await fresh();
  await p.click('[data-block-type=image]');
  await p.waitForTimeout(250);
  await p.click('.mc-canvas .mc-block.selected [data-media-open]'); // the placeholder entry point
  await p.waitForSelector('.mc-ml-item');
  const n0 = (await p.$$('.mc-ml-item')).length;
  await p.setInputFiles('.mc-ml input[type=file]', [{ name: 'tiny.png', mimeType: 'image/png', buffer: PNG }, { name: 'evil.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg onload="alert(1)"/>') }]);
  await p.waitForTimeout(700);
  const first = await p.$eval('.mc-ml-item', (e) => ({ name: e.querySelector('.mc-ml-name').textContent, sel: e.getAttribute('aria-selected') }));
  check('the uploaded image is first and selected', first.name === 'tiny.png' && first.sel === 'true', first);
  check('the SVG is refused before the adapter (error tile)', (await p.$$eval('.mc-ml-up-err', (e) => e.map((x) => x.textContent))).some((t) => /unsupported/.test(t)));
  check('size shown in details', /2 × 2 px/.test(await p.textContent('.mc-ml-detail')));
  await p.click('[data-ml="use"]');
  await p.waitForTimeout(200);
  await p.reload(); await p.waitForSelector('.mc-root');
  await p.click('[data-block-type=image]'); await p.waitForTimeout(250);
  await p.click('.mc-panel [data-media-open]'); await p.waitForSelector('.mc-ml-item');
  check('IndexedDB keeps it across reloads', (await p.$$eval('.mc-ml-name', (e) => e.map((x) => x.textContent))).includes('tiny.png') && (await p.$$('.mc-ml-item')).length === n0 + 1);
  await p.click('.mc-ml-item >> nth=0');
  await p.click('[data-ml="delete"]');
  await p.click('[data-ml="delete-yes"]');
  await p.waitForTimeout(300);
  check('delete after confirmation', !(await p.$$eval('.mc-ml-name', (e) => e.map((x) => x.textContent))).includes('tiny.png'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. 390px touch: bottom sheet
section = '390';
for (const mode of ['light', 'dark']) {
  const { p, ctx, errors } = await fresh({ vp: { width: 390, height: 844 }, touch: true, q: `?lang=en&mode=${mode}` });
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').tap();
  await p.locator('.mc-ins-opt[data-ins-item="block:image"]').tap();
  await p.waitForTimeout(400);
  await p.locator('.mc-canvas .mc-block.selected [data-media-open]').tap();
  await p.waitForSelector('.mc-ml-item');
  const r = await p.evaluate(() => { const l = document.querySelector('.mc-ml-layer'); const d = document.querySelector('.mc-ml').getBoundingClientRect(); return { sheet: l.classList.contains('mc-ml-sheet'), left: d.left, right: d.right, bottom: Math.round(d.bottom), top: Math.round(d.top) }; });
  check(`bottom sheet at 390px (${mode})`, r.sheet && r.left >= 0 && r.right <= 390 && r.bottom >= 840, r);
  await p.locator('.mc-ml-item >> nth=1').tap();
  await shot(p, `02-390-sheet-${mode}`);
  await p.locator('[data-ml="use"]').tap();
  await p.waitForTimeout(300);
  check(`tap an image + Use sets it (${mode})`, !(await p.$('.mc-ml')) && (await imgBlock(p))?.src.startsWith('data:image/png'));
  check(`no h-scroll, no page errors (${mode})`, !(await p.evaluate(() => document.documentElement.scrollWidth > 390)) && errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 4. embed: adapter in the host, editor in an iframe
section = 'embed';
{
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/examples/embed.html?mode=iframe&media=1`);
  await p.waitForFunction(() => window.__log?.some((l) => l.event === 'editor:ready'));
  const fr = p.frameLocator('#editor-container iframe');
  await fr.locator('[data-block-type=image]').click();
  await p.waitForTimeout(300);
  await fr.locator('.mc-panel [data-media-open]').click();
  await fr.locator('.mc-ml').waitFor();
  await p.waitForTimeout(300);
  const logs = () => p.evaluate(() => window.__log.map((l) => l.event + (l.code ? ':' + l.code : '')));
  check('the frame lists through the host adapter (media:list in the host log)', (await logs()).includes('media:list'));
  await fr.locator('.mc-ml input[type=file]').setInputFiles({ name: 'hosted.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForTimeout(250);
  const prog = await fr.locator('.mc-ml-progress').getAttribute('aria-valuenow').catch(() => null);
  check('progress events reach the frame while the host uploads', prog !== null && Number(prog) > 0 && Number(prog) < 100, prog);
  await shot(p, '03-embed-progress');
  await p.waitForTimeout(800);
  check('upload done: the File crossed (host log isFile) and the asset is listed', (await p.evaluate(() => window.__log.some((l) => l.event === 'media:upload' && l.isFile))) && (await fr.locator('.mc-ml-item .mc-ml-name').first().textContent()) === 'hosted.png');
  // cancel
  await fr.locator('.mc-ml input[type=file]').setInputFiles({ name: 'cancel-me.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForTimeout(150);
  await fr.locator('[data-ml="cancel-upload"]').click();
  await p.waitForTimeout(400);
  check('Cancel in the frame aborts the host upload (media:upload:error:aborted)', (await logs()).includes('media:upload:error:aborted') && (await fr.locator('.mc-ml-up').count()) === 0, await logs());
  await fr.locator('.mc-ml-item >> nth=0').click();
  await fr.locator('[data-ml="use"]').click();
  await p.waitForTimeout(300);
  const { html } = await p.evaluate(() => window.editor.exportHtml());
  check('the chosen image is in the exported HTML', /src="data:image\/png;base64,/.test(html));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

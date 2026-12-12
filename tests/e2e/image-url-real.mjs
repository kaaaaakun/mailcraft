// Real-browser checks for image URLs that cannot be shown (owner report "画像のurl入れても反応しません": a Wikipedia article
// URL pasted as the image URL did nothing). Every case must say why, in the panel (under the field) and on the canvas,
// and keep what was typed; a URL that loads must just work. NOT part of `npm test`.
// Usage: npm run build:lib && OUT=/dir [CHROME=/path] node tests/e2e/image-url-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2`). Serves the library build (dist/), a harness page, a real PNG, an
//   HTML page and a 404 on a free port of its own (no network needed). Each check is also appended to
//   $OUT/image-url-real.jsonl (one JSON object per line); screenshots go to $OUT.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = process.env.OUT ?? '/tmp/mailcraft-image-url';
mkdirSync(OUT, { recursive: true });
const LOG = `${OUT}/image-url-real.jsonl`;
writeFileSync(LOG, '');
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const HARNESS = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/mailcraft.css">
<style>html,body{margin:0;height:100%}#app{height:100vh}</style></head><body><div id="app"></div>
<script type="module">
import { createEditor, createDesign, createRow, createBlock } from '/dist/mailcraft.js';
const q = new URLSearchParams(location.search);
const d = createDesign(); const r = createRow([1]); const b = createBlock('image');
b.id = 'img1'; b.src = q.get('src') ?? ''; b.alt = 'Photo';
r.columns[0].blocks.push(b); d.rows.push(r);
window.ed = createEditor(document.getElementById('app'), { design: d, locale: q.get('lang') === 'ja' ? 'ja' : 'en' });
document.querySelector('.mc-block[data-id="img1"]').click();
window.ready = true;
</script></body></html>`;
const MIME = { '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, rsp) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/harness.html') { rsp.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return rsp.end(HARNESS); }
  if (path === '/img/ok.png') { rsp.writeHead(200, { 'content-type': 'image/png' }); return rsp.end(PNG); }
  if (path === '/img/redirect') { rsp.writeHead(302, { location: '/img/ok.png' }); return rsp.end(); }
  if (path.startsWith('/wiki/')) { rsp.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return rsp.end('<!doctype html><title>Penguin</title><p>An article page'); }
  if (path === '/img/missing.png') { rsp.writeHead(404); return rsp.end(); }
  const f = join(ROOT, normalize(decodeURIComponent(path)).replace(/^([/\\])+/, ''));
  if (!f.startsWith(join(ROOT, 'dist')) || !existsSync(f) || statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
  rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
  rsp.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });

async function fresh({ lang = 'en', src = '', vp = { width: 1280, height: 900 }, touch = false } = {}) {
  const ctx = await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${ORIGIN}/harness.html?lang=${lang}&src=${encodeURIComponent(src)}`);
  await p.waitForFunction(() => window.ready === true);
  await p.waitForSelector('.mc-panel input[data-image-url]');
  return { p, ctx, errors };
}
const field = (p) => p.locator('.mc-panel input[data-image-url]');
const stored = (p) => p.evaluate(() => window.ed.getDesign().rows[0].columns[0].blocks[0].src);
const msgs = (p) => p.locator('.mc-panel .mc-imgurl-msg p').evaluateAll((ps) => ps.map((x) => ({ kind: x.dataset.kind, text: x.textContent })));
const note = (p) => p.evaluate(() => { const n = document.querySelector('.mc-block[data-id="img1"] .mc-img-note'); return n ? { why: n.dataset.imgNote, text: n.textContent } : null; });
const canvasImg = (p) => p.evaluate(() => { const i = document.querySelector('.mc-block[data-id="img1"] img'); return i ? { w: i.naturalWidth, h: Math.round(i.getBoundingClientRect().height) } : null; });
const live = (p) => p.evaluate(() => (document.querySelector('.mc-live')?.textContent ?? '').replace(/​/g, ''));
const waitMsg = (p, kind) => p.waitForFunction((k) => Array.from(document.querySelectorAll('.mc-panel .mc-imgurl-msg p')).some((x) => x.dataset.kind === k), kind, { timeout: 12000 }).then(() => true, () => false);
const waitNote = (p, why) => p.waitForFunction((w) => document.querySelector(`.mc-block[data-id="img1"] .mc-img-note[data-img-note="${w}"]`), why, { timeout: 12000 }).then(() => true, () => false);
/** Commit the way a user does: 'enter', 'tab' (blur), or 'click' elsewhere. */
async function enter(p, url, how = 'enter', mode = 'fill') {
  const f = field(p);
  if (mode === 'type') { await f.click(); await f.fill(''); await p.keyboard.type(url); }
  else if (mode === 'paste') { await f.click(); await f.fill(''); await p.keyboard.insertText(url); }
  else await f.fill(url);
  if (how === 'enter') await f.press('Enter');
  else if (how === 'tab') await f.press('Tab');
  else await p.locator('.mc-panel').click({ position: { x: 5, y: 5 } });
}

const WIKI_PATH = '/wiki/%E3%83%9A%E3%83%B3%E3%82%AE%E3%83%B3#/media/%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB:African_Penguin_at_Boulders_Beach_1.jpg';

// 1. the owner's case: a Wikipedia article URL (a web page) -> warning, then the load error, on the panel and the canvas
for (const lang of ['ja', 'en']) {
  section = `1 web page (${lang})`;
  const { p, ctx, errors } = await fresh({ lang });
  // the real URL (network): the "web page" warning is decided from the URL alone
  const real = 'https://ja.wikipedia.org' + WIKI_PATH;
  await enter(p, real, 'enter', 'paste');
  check('kept as typed (field + design)', (await field(p).inputValue()) === real && (await stored(p)) === real);
  const m = await msgs(p);
  check('warning under the field: a web page, not an image', m.length >= 1 && m.some((x) => (x.kind === 'warn' || x.kind === 'error') && (lang === 'ja' ? /Web ページ|読み込めません/.test(x.text) : /web page|could not be loaded/.test(x.text))), m);
  check('announced (aria-live)', (await live(p)).length > 10, await live(p));
  // the same shape served locally as an HTML page: the canvas cannot load it -> the note, and an error in the panel
  await enter(p, ORIGIN + WIKI_PATH, 'enter');
  check('canvas: note instead of an empty block', await waitNote(p, 'load'), await note(p));
  check('panel: load error', await waitMsg(p, 'error'), await msgs(p));
  const h = await p.locator('.mc-block[data-id="img1"]').evaluate((el) => Math.round(el.getBoundingClientRect().height));
  check('the block keeps a visible height', h >= 60, h);
  await p.screenshot({ path: `${OUT}/01-web-page-${lang}.png` });
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 2. every way to commit, for a URL that works and for one that does not
for (const how of ['enter', 'tab', 'click']) for (const mode of ['fill', 'type', 'paste']) {
  section = `2 commit ${how}/${mode}`;
  const { p, ctx, errors } = await fresh();
  await enter(p, ORIGIN + '/img/ok.png', how, mode);
  await p.waitForTimeout(150);
  const img = await canvasImg(p);
  check('a working URL shows the image, no message', (await stored(p)) === ORIGIN + '/img/ok.png' && img && img.w === 1 && (await msgs(p)).length === 0, { img, m: await msgs(p) });
  await enter(p, ORIGIN + '/img/missing.png', how, mode);
  check('a 404: note on the canvas + error in the panel', (await waitNote(p, 'load')) && (await waitMsg(p, 'error')), { n: await note(p), m: await msgs(p) });
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 3. URLs the export would drop, fixes, merge tags, redirects
{
  section = '3 kinds';
  const cases = [
    ['javascript:alert(1)', 'javascript:alert(1)', 'error', 'bad'],
    ['ftp://a.test/a.png', 'ftp://a.test/a.png', 'error', 'bad'],
    ['not a url at all', 'not a url at all', 'error', 'bad'],
    ['{{hero_url}}', '{{hero_url}}', 'info', 'merge'],
    ['*|IMG|*', '*|IMG|*', 'info', 'merge'],
    [`${ORIGIN}/img/redirect`, `${ORIGIN}/img/redirect`, null, null],
    [`127.0.0.1:${server.address().port}/img/ok.png`, null, null, null], // no scheme: not a host with a TLD, kept + error
  ];
  for (const [typed, want, kind, why] of cases) {
    const { p, ctx, errors } = await fresh();
    await enter(p, typed);
    await p.waitForTimeout(200);
    const m = await msgs(p);
    if (want) check(`${typed}: stored as typed`, (await stored(p)) === want, await stored(p));
    if (kind) check(`${typed}: ${kind} under the field`, m.some((x) => x.kind === kind), m);
    else if (want) check(`${typed}: no message, image shown`, m.length === 0 && (await canvasImg(p))?.w === 1, { m, img: await canvasImg(p) });
    if (why) check(`${typed}: canvas note "${why}"`, (await note(p))?.why === why, await note(p));
    if (!want) check(`${typed}: something is said`, m.length > 0 || !!(await note(p)), { m, n: await note(p) });
    check(`${typed}: no page errors`, errors.length === 0, errors);
    await ctx.close();
  }
  // fixes (info line, value replaced in the field)
  for (const [typed, want] of [['www.example.com/a.png', 'https://www.example.com/a.png'], ['ｈｔｔｐｓ：／／www.example.com/a.png', 'https://www.example.com/a.png'], ['https://www.example.com/my photo.png', 'https://www.example.com/my%20photo.png']]) {
    const { p, ctx } = await fresh({ lang: 'ja' });
    await enter(p, typed);
    const m = await msgs(p);
    check(`${typed}: fixed to ${want}`, (await stored(p)) === want && (await field(p).inputValue()) === want && m.some((x) => x.kind === 'info'), { s: await stored(p), m });
    await ctx.close();
  }
}

// 4. an uploaded image (data URL): typing a URL replaces it (was "(uploaded image)https://…" -> empty block)
{
  section = '4 over an uploaded image';
  const { p, ctx, errors } = await fresh({ src: 'data:image/png;base64,' + PNG.toString('base64') });
  check('field empty with a placeholder', (await field(p).inputValue()) === '' && /uploaded/.test(await field(p).getAttribute('placeholder')));
  await field(p).click();
  await p.keyboard.type(ORIGIN + '/img/ok.png');
  await field(p).press('Enter');
  await p.waitForTimeout(150);
  check('replaced, image shown', (await stored(p)) === ORIGIN + '/img/ok.png' && (await canvasImg(p))?.w === 1, await stored(p));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 5. the checks report an image that did not load
{
  section = '5 checks';
  const { p, ctx } = await fresh({ src: ORIGIN + '/img/missing.png' });
  await waitNote(p, 'load');
  const has = await p.waitForFunction(() => window.ed.audit().some((i) => i.code === 'image-not-loaded'), null, { timeout: 5000 }).then(() => true, () => false);
  check('image-not-loaded warning', has, await p.evaluate(() => window.ed.audit().map((i) => i.code)));
  await ctx.close();
}

// 6. mobile 390 (touch): the message is visible next to the field
{
  section = '6 mobile 390';
  const { p, ctx, errors } = await fresh({ lang: 'ja', vp: { width: 390, height: 844 }, touch: true });
  const f = field(p);
  await f.scrollIntoViewIfNeeded();
  await f.tap();
  await f.fill(ORIGIN + '/img/missing.png');
  await f.press('Enter');
  check('error shown', await waitMsg(p, 'error'), await msgs(p));
  const vis = await p.locator('.mc-panel .mc-imgurl-msg p').first().isVisible();
  check('message visible', vis);
  await p.locator('.mc-panel .mc-imgurl-msg').scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${OUT}/06-mobile-390.png` });
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

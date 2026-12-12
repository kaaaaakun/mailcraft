// Real-browser checks for the image URL field with content locking (#137) and its delayed write (PR #140 review).
// jsdom does not fire change / blur on a focused input that is removed; Chrome does, while it is still connected, so
// these cases only show in a real browser. NOT part of `npm test`.
// Usage: npm run build:lib && OUT=/dir [CHROME=/path] node tests/e2e/image-url-lock-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2`). Serves dist/, a harness page, a PNG and an HTML page on a free
//   port of its own. Each check is appended to $OUT/image-url-lock-real.jsonl (one JSON object per line).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '../..');
const OUT = process.env.OUT ?? '/tmp/mailcraft-image-url-lock';
mkdirSync(OUT, { recursive: true });
const LOG = join(OUT, 'image-url-lock-real.jsonl');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const H = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/mailcraft.css"><style>html,body{margin:0;height:100%}#app{height:100vh}</style></head><body><div id="app"></div>
<script type="module">
import { createEditor, createDesign, createRow, createBlock } from '/dist/mailcraft.js';
const q = new URLSearchParams(location.search);
const d = createDesign(); const r = createRow([1]); const b = createBlock('image');
b.id = 'img1'; b.src = location.origin + '/img/ok.png'; b.alt = 'Photo'; b.widthPercent = 50;
if (q.get('lock')) b.lock = { edit: q.get('lock') };
r.columns[0].blocks.push(b); d.rows.push(r);
window.ed = createEditor(document.getElementById('app'), { design: d, locale: 'en' });
document.querySelector('.mc-block[data-id="img1"]').click();
window.ready = true;
</script></body></html>`;
const server = createServer((req, rsp) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/h.html') { rsp.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return rsp.end(H); }
  if (path.startsWith('/img/')) { rsp.writeHead(200, { 'content-type': 'image/png' }); return rsp.end(PNG); }
  if (path.startsWith('/wiki/')) { rsp.writeHead(200, { 'content-type': 'text/html' }); return rsp.end('<p>page'); }
  const f = join(ROOT, normalize(decodeURIComponent(path)).replace(/^([/\\])+/, ''));
  if (!f.startsWith(join(ROOT, 'dist')) || !existsSync(f) || statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
  rsp.writeHead(200, { 'content-type': { '.js': 'text/javascript', '.css': 'text/css' }[extname(f)] ?? 'application/octet-stream' }); rsp.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const O = `http://127.0.0.1:${server.address().port}`;
const fw = (s) => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const br = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, data) => {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`, JSON.stringify(data));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), name, ok, data }) + '\n');
};
async function page(lock) {
  const p = await br.newPage({ viewport: { width: 1280, height: 900 } });
  p.setDefaultTimeout(5000);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const reqs = []; p.on('request', (r) => reqs.push(r.url()));
  // Wikipedia routed locally (no network): Special:FilePath -> 302 -> a PNG of this server; an article -> HTML
  await p.route(/^https:\/\/[a-z.-]*wikipedia\.org\//, (r) => (/\/Special:FilePath\//.test(r.request().url())
    ? r.fulfill({ status: 302, headers: { location: `${O}/img/wp.png` } })
    : r.fulfill({ status: 200, contentType: 'text/html', body: '<p>article' })));
  await p.goto(`${O}/h.html${lock ? `?lock=${lock}` : ''}`);
  await p.waitForFunction(() => window.ready === true);
  await p.evaluate(() => { window.__live = []; const l = document.querySelector('.mc-live'); new MutationObserver((rs) => { for (const r of rs) for (const n of r.addedNodes) { const x = (n.textContent ?? '').replace(/​/g, '').trim(); if (x) window.__live.push(x); } }).observe(l, { childList: true, characterData: true, subtree: true }); });
  return { p, errs, reqs };
}
const state = (p) => p.evaluate(() => {
  const b = window.ed.getDesign().rows[0].columns[0].blocks[0];
  return { src: b.src, width: b.widthPercent, alt: b.alt, live: window.__live, notice: document.querySelector('.mc-notice')?.textContent ?? '',
    panelMsgs: Array.from(document.querySelectorAll('.mc-panel .mc-imgurl-msg p')).map((x) => `${x.dataset.kind}:${x.textContent}`),
    field: document.querySelector('.mc-panel input[data-image-url]')?.value, canvasNote: document.querySelector('.mc-block[data-id="img1"] .mc-img-note')?.dataset.imgNote ?? null };
});
async function type(p, text) {
  const f = p.locator('.mc-panel input[data-image-url]');
  await f.click(); await f.fill(''); await p.keyboard.insertText(text);
  return f;
}

// 1. a frozen image (edit: 'none'): the URL field is disabled (content locking stage 2, PR #143); described by its
//    own messages and the lock note; trying to type does nothing: no request, src unchanged, no image error
for (const how of ['enter', 'tab', 'wait']) for (const [kind, url] of [['javascript', 'javascript:alert(1)'], ['webpage', `${O}/wiki/Penguin`], ['fixable', fw('http://127.0.0.1') + O.slice(16) + '/img/ok.png?v=2'], ['wikipedia', 'https://ja.wikipedia.org/wiki/%E3%83%9A%E3%83%B3%E3%82%AE%E3%83%B3#/media/%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB:African_Penguin_at_Boulders_Beach_1.jpg']]) {
  const { p, errs, reqs } = await page('none');
  const before = reqs.length;
  const f = p.locator('.mc-panel input[data-image-url]');
  const a11y = await f.evaluate((el) => ({ disabled: el.matches(':disabled'), describedby: (el.getAttribute('aria-describedby') ?? '').split(/\s+/), note: document.querySelector('.mc-panel .mc-lock-note')?.id ?? null }));
  await f.click({ force: true, timeout: 1000 }).catch(() => {});
  await p.keyboard.insertText(url);
  if (how !== 'wait') await p.keyboard.press(how === 'enter' ? 'Enter' : 'Tab');
  await p.waitForTimeout(how === 'wait' ? 1900 : 1200);
  const r = await state(p);
  const probes = reqs.slice(before).filter((u) => u.includes('/wiki/') || u.includes('?v=2') || u.includes('wikipedia.org'));
  check(`frozen/${kind}/${how}: field disabled (own messages + lock note), nothing written, no request`,
    a11y.disabled && a11y.describedby.includes('mc-imgurl-img1') && !!a11y.note && a11y.describedby.includes(a11y.note)
    && r.src === `${O}/img/ok.png` && r.field === `${O}/img/ok.png` && r.panelMsgs.length === 0 && r.canvasNote === null && probes.length === 0 && errs.length === 0,
    { a11y, ...r, probes, errs });
  await p.close();
}

// 1b. (PR #143 review n1) a frozen field that receives input directly (script / assistive tech bypassing `disabled`):
//     still nothing written, no conversion, no request
for (const url of [`${O}/wiki/Penguin`, 'https://ja.wikipedia.org/wiki/%E3%83%9A%E3%83%B3%E3%82%AE%E3%83%B3#/media/%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB:African_Penguin_at_Boulders_Beach_1.jpg']) {
  const { p, errs, reqs } = await page('none');
  const before = reqs.length;
  await p.evaluate((u) => {
    const f = document.querySelector('.mc-panel input[data-image-url]');
    f.value = u;
    for (const t of ['input', 'change']) f.dispatchEvent(new Event(t, { bubbles: true }));
    f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    f.dispatchEvent(new FocusEvent('blur'));
  }, url);
  await p.waitForTimeout(1900);
  const r = await state(p);
  const probes = reqs.slice(before).filter((u) => u.includes('/wiki/') || u.includes('wikipedia.org'));
  check(`frozen/direct-input/${url.includes('wikipedia') ? 'wikipedia' : 'webpage'}: nothing written, 0 requests`, r.src === `${O}/img/ok.png` && probes.length === 0 && r.canvasNote === null && errs.length === 0, { ...r, probes, errs });
  await p.close();
}

// 2. a content-only image (edit: 'content'): the URL is edited and fixed, the width is kept
for (const how of ['enter', 'tab']) {
  const { p, errs } = await page('content');
  const f = await type(p, fw('http://127.0.0.1') + O.slice(16) + '/img/ok.png?v=2');
  await (how === 'enter' ? f.press('Enter') : f.press('Tab'));
  await p.waitForTimeout(1900);
  const r = await state(p);
  check(`content/fixable/${how}: fixed, width kept`, r.src === `${O}/img/ok.png?v=2` && r.width === 50 && r.field === r.src && !r.notice && r.live.length === 1 && errs.length === 0, { ...r, errs });
  await p.close();
}

// 2b. a content-only image and the owner's Wikipedia link, pasted and left alone: stored converted, width kept, the
// article page never requested (#139)
{
  const { p, errs, reqs } = await page('content');
  await type(p, 'https://ja.wikipedia.org/wiki/%E3%83%9A%E3%83%B3%E3%82%AE%E3%83%B3#/media/%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB:African_Penguin_at_Boulders_Beach_1.jpg');
  await p.waitForTimeout(1500);
  const r = await state(p);
  const article = reqs.filter((u) => /\/wiki\/%E3%83%9A/.test(u));
  check('content/wikipedia/wait: stored converted, width kept, no article request', r.src === 'https://ja.wikipedia.org/wiki/Special:FilePath/African_Penguin_at_Boulders_Beach_1.jpg?width=1200' && r.width === 50 && !r.notice && article.length === 0 && errs.length === 0, { ...r, article, errs });
  await p.close();
}

// 3. loadDesign / undo within ~150 ms of typing: the typed URL is not written into the new state (redo kept)
{
  const { p, errs } = await page();
  await p.evaluate(() => { const d = window.ed.getDesign(); d.rows[0].columns[0].blocks[0].widthPercent = 60; window.__d60 = d; });
  await type(p, `${O}/img/typed.png`);
  await p.waitForTimeout(150);
  await p.evaluate(() => window.ed.loadDesign(window.__d60));
  await p.waitForTimeout(900);
  const r = await state(p);
  check('loadDesign (same src) within 150 ms: typed URL not kept', r.src === `${O}/img/ok.png` && r.width === 60 && errs.length === 0, { ...r, errs });
  await p.close();
}
{
  const { p, errs } = await page();
  await p.evaluate(() => { Array.from(document.querySelectorAll('.mc-panel input, .mc-panel textarea')).find((x) => x.value === 'Photo').setAttribute('data-alt-probe', '1'); });
  const alt = p.locator('[data-alt-probe]');
  await alt.fill('Photo 2'); await alt.press('Tab'); await p.waitForTimeout(200);
  await type(p, `${O}/img/typed.png`);
  await p.waitForTimeout(150);
  await p.evaluate(() => window.ed.undo());
  await p.waitForTimeout(900);
  const r = await state(p);
  const canRedo = await p.evaluate(() => window.ed.getHistory().future?.length ?? window.ed.canRedo?.());
  await p.evaluate(() => window.ed.redo());
  const after = await state(p);
  check('undo within 150 ms: typed URL not kept, redo intact', r.src === `${O}/img/ok.png` && r.alt === 'Photo' && after.alt === 'Photo 2' && after.src === `${O}/img/ok.png` && errs.length === 0, { r, canRedo, after, errs });
  await p.close();
}
{
  const { p } = await page();
  await type(p, `${O}/img/typed.png`);
  await p.waitForTimeout(900);
  check('no action: written after the delay', (await state(p)).src === `${O}/img/typed.png`, await state(p));
  await p.close();
}

await br.close(); server.close();
console.log(fails ? `${fails} FAILED (log: ${LOG})` : `ALL PASSED (log: ${LOG})`);
process.exit(fails ? 1 : 0);

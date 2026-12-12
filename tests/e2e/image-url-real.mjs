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
import { deflateSync } from 'node:zlib';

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

/** A w x h RGB PNG (sky-to-sea gradient with a sand band): the stand-in for a Wikimedia photo in screenshots. */
function picture(w = 600, h = 400) {
  const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3; const t = y / h;
    const [r, g, b] = t < 0.55 ? [120 + 100 * t, 180 + 60 * t, 235] : t < 0.75 ? [30, 110 + 40 * (t - 0.55), 170] : [225, 205, 160];
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PICTURE = picture();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const HARNESS = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/mailcraft.css">
<style>html,body{margin:0;height:100%}#app{height:100vh}</style></head><body><div id="app"></div>
<script type="module">
import { createEditor, createDesign, createRow, createBlock, defineBlocks } from '/dist/mailcraft.js';
const q = new URLSearchParams(location.search);
const d = createDesign(); const r = createRow([1]); const b = createBlock('image');
b.id = 'img1'; b.src = q.get('src') ?? ''; b.alt = 'Photo';
r.columns[0].blocks.push(b);
// a plugin with an image URL field that does not say image: true (most existing plugins); ?pluginimg=1: it does
const pic = { type: 'acme/pic', title: 'Pic', attributes: { photo: { type: 'url', default: '' } },
  panel: [{ id: 's', title: 'S', fields: [{ kind: 'url', key: 'photo', label: 'Photo', ...(q.get('pluginimg') ? { image: true } : {}) }] }],
  render: (a, c) => c.html\`<p style="margin:0">caption</p>\${c.image({ src: a.photo, alt: 'p' })}\` };
if (q.get('plugin')) r.columns[0].blocks.push({ id: 'pic1', type: 'acme/pic', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { photo: q.get('plugin') } });
d.rows.push(r);
window.ed = createEditor(document.getElementById('app'), { design: d, blocks: defineBlocks([pic]), locale: q.get('lang') === 'ja' ? 'ja' : 'en' });
document.querySelector('.mc-block[data-id="img1"]').click();
window.ready = true;
</script></body></html>`;
const MIME = { '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, rsp) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/harness.html') { rsp.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return rsp.end(HARNESS); }
  if (path === '/img/ok.png') { rsp.writeHead(200, { 'content-type': 'image/png' }); return rsp.end(PNG); }
  // stand-in for upload.wikimedia.org (Special:FilePath redirects here; see section 1a)
  if (path.startsWith('/upload.wikimedia.org/')) { rsp.writeHead(200, { 'content-type': 'image/png' }); return rsp.end(PICTURE); }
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

async function fresh({ lang = 'en', src = '', vp = { width: 1280, height: 900 }, touch = false, plugin = '', pluginimg = false } = {}) {
  const ctx = await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${ORIGIN}/harness.html?lang=${lang}&src=${encodeURIComponent(src)}${plugin ? `&plugin=${encodeURIComponent(plugin)}` : ''}${pluginimg ? '&pluginimg=1' : ''}`);
  // count what screen readers hear: live-region texts, and alerts / notes added to the canvas
  await p.evaluate(() => {
    window.__live = []; window.__alerts = 0;
    const l = document.querySelector('.mc-live');
    if (l) new MutationObserver(() => { const x = l.textContent.replace(/\u200b/g, '').trim(); if (x) window.__live.push(x); }).observe(l, { childList: true, characterData: true, subtree: true });
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches('[role=alert]') || n.querySelector('[role=alert]'))) window.__alerts++; }).observe(document.querySelector('.mc-canvas') ?? document.body, { childList: true, subtree: true });
  });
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
  // a real article URL (no image in it): the "web page" warning is decided from the URL alone
  const real = 'https://ja.wikipedia.org' + WIKI_PATH.split('#')[0];
  await enter(p, real, 'enter', 'paste');
  check('kept as typed (field + design)', (await field(p).inputValue()) === real && (await stored(p)) === real);
  const m = await msgs(p);
  check('warning under the field: a web page, not an image', m.length >= 1 && m.some((x) => (x.kind === 'warn' || x.kind === 'error') && (lang === 'ja' ? /Web ページ|読み込めません/.test(x.text) : /web page|could not be loaded/.test(x.text))), m);
  await p.waitForFunction(() => (document.querySelector('.mc-live')?.textContent ?? '').replace(/\u200b/g, '').length > 10, null, { timeout: 4000 }).catch(() => {});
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

/**
 * Routes Wikipedia to local answers (no network): Special:FilePath -> 302 -> this server's stand-in for
 * upload.wikimedia.org; anything else (an article page) -> HTML. Returns the list of Wikipedia / file URLs requested.
 */
async function routeWiki(ctx, p) {
  const seen = [];
  await ctx.route(/^https:\/\/[a-z.-]*wikipedia\.org\//, (r) => {
    seen.push(r.request().url());
    const m = /\/wiki\/Special:FilePath\/([^?]+)/.exec(r.request().url());
    if (m) return r.fulfill({ status: 302, headers: { location: `${ORIGIN}/upload.wikimedia.org/wikipedia/commons/thumb/b/b1/${m[1]}/1200px-${m[1]}` } });
    return r.fulfill({ status: 200, contentType: 'text/html', body: '<p>article' });
  });
  p.on('request', (r) => { if (r.url().includes('/upload.wikimedia.org/')) seen.push(r.url()); });
  return seen;
}
const ARTICLE = /\/wiki\/%E3%83%9A/;
const OWNER = 'https://ja.wikipedia.org' + WIKI_PATH;
const DIRECT = 'https://ja.wikipedia.org/wiki/Special:FilePath/African_Penguin_at_Boulders_Beach_1.jpg?width=1200';

// 1a. the owner's exact URL (#139): a Wikipedia MediaViewer link -> converted to the image (Special:FilePath), which
// redirects to the file. Wikimedia hosts are routed to local answers (no network): FilePath -> 302 -> a PNG from this
// server's /upload.wikimedia.org/… stand-in (Chrome does not route the second hop of a fulfilled redirect: ORB).
for (const lang of ['ja', 'en']) for (const how of ['enter', 'tab']) {
  section = `1a owner's Wikipedia URL (${lang}/${how})`;
  const { p, ctx, errors } = await fresh({ lang });
  const seen = await routeWiki(ctx, p);
  await p.evaluate(() => { window.__live = []; });
  const owner = OWNER;
  const direct = DIRECT;
  await enter(p, owner, how, 'paste');
  await p.waitForTimeout(1800);
  check('converted: the field shows the image URL, the design stores it', (await field(p).inputValue()) === direct && (await stored(p)) === direct, { field: await field(p).inputValue(), stored: await stored(p) });
  const m = await msgs(p);
  check('said under the field (info, no warning / error)', m.length === 1 && m[0].kind === 'info' && /Wikipedia/.test(m[0].text), m);
  const heard = await p.evaluate(() => window.__live);
  check('announced once', heard.length === 1 && /Wikipedia/.test(heard[0]), heard);
  const img = await p.waitForFunction(() => { const i = document.querySelector('.mc-block[data-id="img1"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 }).then(() => true, () => false);
  check('the canvas shows the image (FilePath -> 302 -> the file)', img && !(await note(p)), { note: await note(p), seen });
  check('the article page itself is never requested', !seen.some((u) => /\/wiki\/%E3%83%9A/.test(u)), seen);
  check('requests went FilePath -> the file (redirect followed)', seen.some((u) => u.startsWith(direct.split('?')[0])) && seen.some((u) => u.startsWith(`${ORIGIN}/upload.wikimedia.org/`)), seen);
  const html = await p.evaluate(() => window.ed.exportHtml());
  check('the export uses the converted URL', html.includes('Special:FilePath/African_Penguin_at_Boulders_Beach_1.jpg') && !html.includes('#/media/'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 1a'. the same URL pasted and left alone (no commit), and in a plugin field with `image: true`: what is stored is the
// image, so the article page is never requested (PR #139 review M1)
for (const lang of ['ja', 'en']) {
  section = `1a' paste and wait (${lang})`;
  const { p, ctx, errors } = await fresh({ lang });
  const seen = await routeWiki(ctx, p);
  const steps0 = await p.evaluate(() => window.ed.getHistory().entries.length);
  await field(p).click(); await field(p).fill(''); await p.keyboard.insertText(OWNER);
  await p.waitForTimeout(1500);
  check('stored converted after the pause; the field keeps what was pasted', (await stored(p)) === DIRECT && (await field(p).inputValue()) === OWNER, { stored: await stored(p) });
  const img = await p.waitForFunction(() => { const i = document.querySelector('.mc-block[data-id="img1"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 }).then(() => true, () => false);
  check('the canvas shows the image, no note', img && !(await note(p)), await note(p));
  check('the article page is never requested', !seen.some((u) => ARTICLE.test(u)), seen);
  await p.evaluate(() => { window.__live = []; });
  await field(p).press('Tab');
  await p.waitForTimeout(800);
  const heard = await p.evaluate(() => window.__live);
  check('the commit shows the converted URL and says it once, one undo step in all', (await field(p).inputValue()) === DIRECT && heard.length === 1 && (await p.evaluate(() => window.ed.getHistory().entries.length)) === steps0 + 1, { heard, steps: await p.evaluate(() => window.ed.getHistory().entries.length), steps0 });
  if (lang === 'ja') await p.screenshot({ path: `${OUT}/01a-wikipedia-converted-${lang}.png` });
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}
for (const how of ['wait', 'tab']) {
  section = `1a'' plugin image: true field (${how})`;
  const { p, ctx, errors } = await fresh({ plugin: ' ', pluginimg: true });
  const seen = await routeWiki(ctx, p);
  await p.locator('.mc-block[data-id="pic1"]').click();
  const f = p.locator('.mc-panel input[data-attr="photo"]');
  await f.click(); await f.fill(''); await p.keyboard.insertText(OWNER);
  if (how === 'tab') await f.press('Tab');
  await p.waitForTimeout(1500);
  const photo = await p.evaluate(() => window.ed.getDesign().rows[0].columns[0].blocks[1].attrs.photo);
  check('stored converted', photo === DIRECT, photo);
  check('the article page is never requested', !seen.some((u) => ARTICLE.test(u)), seen);
  const img = await p.waitForFunction(() => { const i = document.querySelector('.mc-block[data-id="pic1"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 }).then(() => true, () => false);
  check('the canvas shows the image', img);
  if (how === 'tab') check('after the commit the field shows the converted URL', (await f.inputValue()) === DIRECT, await f.inputValue());
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 1b. one commit, one announcement (PR #140 review M1); the canvas note is a note, never an alert (M2)
for (const lang of ['ja', 'en']) for (const how of ['enter', 'tab', 'click']) {
  section = `1b one announcement (${lang}/${how})`;
  const { p, ctx } = await fresh({ lang });
  await p.evaluate(() => { window.__live = []; });
  await enter(p, ORIGIN + WIKI_PATH, how, 'paste');
  await waitMsg(p, 'error');
  await p.waitForTimeout(1800);
  const heard = await p.evaluate(() => window.__live);
  check('exactly one live announcement, the final reason', heard.length === 1 && (lang === 'ja' ? /読み込めません/.test(heard[0]) : /could not be loaded/.test(heard[0])), heard);
  check('canvas note is role=note', (await p.locator('.mc-block[data-id="img1"] .mc-img-note').getAttribute('role')) === 'note');
  // typing alt text re-renders the canvas: the note stays, nothing is announced, no alert is inserted
  await p.evaluate(() => { window.__live = []; window.__alerts = 0; });
  const alt = p.locator('.mc-panel label:has-text("Alt") input, .mc-panel label:has-text("代替") input').first();
  await alt.click(); await p.keyboard.type('penguin', { delay: 30 });
  await p.waitForTimeout(600);
  check('typing elsewhere: no alert inserted, no announcement, note still shown', (await p.evaluate(() => window.__alerts)) === 0 && (await p.evaluate(() => window.__live)).length === 0 && !!(await note(p)), { alerts: await p.evaluate(() => window.__alerts), live: await p.evaluate(() => window.__live), n: await note(p) });
  await ctx.close();
}
{
  section = '1c typing a URL';
  const { p, ctx } = await fresh();
  await p.evaluate(() => { window.__alerts = 0; window.__live = []; });
  const reqs = [];
  p.on('request', (r) => { if (r.url().startsWith(ORIGIN + '/i')) reqs.push(r.url()); });
  await field(p).click();
  await p.keyboard.type(ORIGIN + '/img/missing.png', { delay: 15 });
  await p.waitForTimeout(150);
  check('no partial URL requested while typing (canvas waits)', reqs.length === 0, reqs);
  await p.waitForTimeout(800);
  check('requested once typing stopped', reqs.length >= 1 && reqs.length <= 2 && reqs.every((u) => u.endsWith('/img/missing.png')), reqs);
  check('no alerts and no announcements while typing (before commit)', (await p.evaluate(() => window.__alerts)) === 0 && (await p.evaluate(() => window.__live)).length === 0, { alerts: await p.evaluate(() => window.__alerts), live: await p.evaluate(() => window.__live) });
  await ctx.close();
}

// 1d. plugin images (M3): a src ctx.image rejects, and one that fails to load, without `image: true`
{
  section = '1d plugin images';
  {
    const { p, ctx, errors } = await fresh({ plugin: 'javascript:alert(1)' });
    const n = await p.evaluate(() => { const x = document.querySelector('.mc-block[data-id="pic1"] .mc-img-note'); return x ? { why: x.dataset.imgNote, role: x.getAttribute('role') } : null; });
    check('dropped URL: note on the canvas (role=note)', (n?.why === 'url' || n?.why === 'bad') && n.role === 'note', n);
    await p.locator('.mc-block[data-id="pic1"]').click();
    const err = await p.locator('.mc-panel .mc-imgurl-msg [data-kind="error"]').count();
    check('dropped URL: error under the plugin field (no image: true)', err === 1, err);
    const html = await p.evaluate(() => window.ed.exportHtml());
    check('export unchanged (no marker, no javascript:)', !html.includes('data-mc-img-bad') && !html.includes('javascript:'));
    check('no page errors', errors.length === 0, errors);
    await ctx.close();
  }
  {
    const { p, ctx } = await fresh({ plugin: ORIGIN + '/img/missing.png' });
    const ok = await p.waitForFunction(() => document.querySelector('.mc-block[data-id="pic1"] .mc-img-note[data-img-note="load"]'), null, { timeout: 8000 }).then(() => true, () => false);
    check('failed load: "load" note on the canvas', ok);
    const has = await p.waitForFunction(() => window.ed.audit().some((i) => i.code === 'image-not-loaded' && i.blockId === 'pic1'), null, { timeout: 5000 }).then(() => true, () => false);
    check('image-not-loaded for the plugin block', has, await p.evaluate(() => window.ed.audit().map((i) => [i.code, i.blockId])));
    await ctx.close();
  }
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

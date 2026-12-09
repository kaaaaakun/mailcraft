// Real-browser checks for the embed SDK (examples/embed.html). NOT part of `npm test`.
// Usage: npm run build:lib && npm i --no-save playwright-core && OUT=/dir node tests/e2e/embed-real.mjs
// Starts two static servers on the repo root: http://localhost:4180 (host) and http://127.0.0.1:4181 (other origin).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, appendFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = process.env.OUT ?? '/tmp/mailcraft-embed'; mkdirSync(OUT, { recursive: true });
const LOG = join(OUT, 'results.jsonl');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const serve = (host, port) => new Promise((res) => {
  const s = createServer((req, rsp) => {
    const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    const f = join(ROOT, p);
    if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
    rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    rsp.end(readFileSync(f));
  });
  s.listen(port, host, () => res(s));
});
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const servers = [await serve('localhost', 4180), await serve('127.0.0.1', 4181)];
const HOST = 'http://localhost:4180/examples/embed.html';
const OTHER = 'http://127.0.0.1:4181';

const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info);
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), name, ok, info: String(info) }) + '\n');
  if (!ok) fails++;
};
const open = async (url) => {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 860 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(url);
  return { p, errors };
};
const events = (p) => p.evaluate(() => window.__log.map((l) => l.event));
const waitEvent = (p, ev, timeout = 8000) => p.waitForFunction((e) => window.__log.some((l) => l.event === e), ev, { timeout }).then(() => true, () => false);

// 1 inline (script tag)
{
  const { p, errors } = await open(HOST);
  check('globals: window.mailcraft.init + Mailcraft.init', await p.evaluate(() => typeof window.mailcraft?.init === 'function' && window.mailcraft === window.Mailcraft));
  check('inline: editor:ready', await waitEvent(p, 'editor:ready'));
  check('inline: design:loaded', await waitEvent(p, 'design:loaded'));
  check('inline: 6 rows on canvas', (await p.locator('#editor-container .mc-row').count()) === 6);
  await p.screenshot({ path: `${OUT}/01-inline.png` });
  await p.click('#btn-export');
  check('inline: exportHtml', await waitEvent(p, 'exportHtml'));
  check('inline: html:exported event', (await events(p)).includes('html:exported'));
  const blocks0 = await p.locator('#editor-container .mc-block').count();
  await p.locator('#editor-container [data-block-type=button]').first().click();
  check('inline: design:updated (debounced) after palette click', await waitEvent(p, 'design:updated'));
  await p.click('#btn-save');
  check('inline: saveDesign', await waitEvent(p, 'saveDesign'));
  await p.click('#btn-sample'); await p.click('#btn-load');
  check('inline: loadDesign from storage', await waitEvent(p, 'loadDesign'));
  check('inline: saved design (+1 block) restored', await p.waitForFunction((n) => document.querySelectorAll('#editor-container .mc-block').length === n, blocks0 + 1, { timeout: 3000 }).then(() => true, () => false), blocks0);
  await p.click('#btn-preview');
  await p.waitForSelector('.mc-embed-preview iframe');
  check('inline: preview iframe is sandboxed', (await p.getAttribute('.mc-embed-preview iframe', 'sandbox')) === '');
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/02-inline-preview.png` });
  await p.click('.mc-embed-preview [data-device=mobile]'); await p.waitForTimeout(200);
  await p.screenshot({ path: `${OUT}/03-inline-preview-mobile.png` });
  await p.click('.mc-embed-preview [data-action=close]');
  check('inline: preview closed', (await p.locator('.mc-embed-preview').count()) === 0);
  await p.selectOption('#sel-theme', 'modern_dark'); await p.selectOption('#sel-locale', 'ja'); await p.waitForTimeout(200);
  check('inline: setLocale(ja)', (await p.getAttribute('#editor-container .mc-root', 'lang')) === 'ja');
  await p.screenshot({ path: `${OUT}/04-inline-dark-ja.png` });
  check('inline: no page errors', errors.length === 0, errors.join(' | '));
  await p.context().close();
}

// 2 iframe (same origin frameUrl), 3 srcdoc, 4 cross-origin frame
for (const [name, url, shot] of [
  ['iframe same-origin', `${HOST}?mode=iframe`, '05-iframe-same-origin'],
  ['iframe srcdoc', `${HOST}?mode=srcdoc`, '06-iframe-srcdoc'],
  ['iframe cross-origin', `${HOST}?mode=iframe&frame=${encodeURIComponent(OTHER + '/examples/embed-frame.html')}`, '07-iframe-cross-origin'],
]) {
  const { p, errors } = await open(url);
  check(`${name}: editor:ready`, await waitEvent(p, 'editor:ready', 15000));
  check(`${name}: design:loaded`, await waitEvent(p, 'design:loaded'));
  const frame = p.frameLocator('#editor-container iframe');
  await frame.locator('.mc-row').first().waitFor();
  check(`${name}: 6 rows inside frame`, (await frame.locator('.mc-row').count()) === 6);
  const src = await p.evaluate(() => { const f = document.querySelector('#editor-container iframe'); return f.getAttribute('src') ?? 'srcdoc'; });
  check(`${name}: iframe src`, name.includes('srcdoc') ? src === 'srcdoc' : src.startsWith('http'), src);
  await frame.locator('[data-block-type=divider]').first().click();
  check(`${name}: design:updated crosses the frame`, await waitEvent(p, 'design:updated'));
  await p.click('#btn-export');
  check(`${name}: exportHtml`, await waitEvent(p, 'exportHtml'));
  const html = await p.evaluate(() => window.editor.exportHtml().then((r) => r.html));
  check(`${name}: exported HTML is a document`, html.startsWith('<!DOCTYPE html'), html.slice(0, 30));
  if (name === 'iframe cross-origin') {
    // image callback round trip: File picked inside the (other-origin) frame -> host callback -> URL back into the design
    await frame.locator('[data-block-type=image]').first().click();
    await frame.locator('input[type=file]').first().setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: PNG });
    check(`${name}: image callback ran on the host with a File`, await p.waitForFunction(() => window.__log.some((l) => l.event === 'image:callback' && l.name === 'pixel.png' && l.isFile && l.type === 'image/png'), null, { timeout: 5000 }).then(() => true, () => false));
    const srcOk = await p.waitForFunction(() => window.editor.saveDesign().then((d) => d.rows.some((r) => r.columns.some((c) => c.blocks.some((b) => b.type === 'image' && b.src.startsWith('data:image/png'))))), null, { timeout: 5000 }).then(() => true, () => false);
    check(`${name}: uploaded URL landed in the design`, srcOk);
    await p.screenshot({ path: `${OUT}/09-iframe-cross-origin-image.png` });
  }
  await p.selectOption('#sel-theme', 'modern_dark'); await p.waitForTimeout(200);
  await p.screenshot({ path: `${OUT}/${shot}.png` });
  await p.click('#btn-preview'); await p.waitForSelector('.mc-embed-preview iframe'); await p.waitForTimeout(300);
  if (name === 'iframe cross-origin') await p.screenshot({ path: `${OUT}/08-iframe-preview.png` });
  check(`${name}: no page errors`, errors.length === 0, errors.join(' | '));
  await p.context().close();
}

// 5a destroy() right after init (React StrictMode): ready rejects instead of hanging
{
  const { p } = await open(HOST);
  const r = await p.evaluate(async () => {
    const el = document.createElement('div'); document.body.append(el);
    const ed = mailcraft.init({ container: el, isolation: 'iframe', frameUrl: new URL('embed-frame.html', location.href).href });
    const call = ed.saveDesign().then(() => 'resolved', (e) => e.code);
    ed.destroy();
    const ready = await Promise.race([ed.ready.then(() => 'resolved', (e) => e.code), new Promise((r) => setTimeout(() => r('HANG'), 3000))]);
    return { ready, call: await Promise.race([call, new Promise((r) => setTimeout(() => r('HANG'), 3000))]) };
  });
  check('destroy before ready: ready rejects (destroyed)', r.ready === 'destroyed', JSON.stringify(r));
  check('destroy before ready: queued call rejects (destroyed)', r.call === 'destroyed', JSON.stringify(r));
  const sb = await p.evaluate(() => { try { mailcraft.init({ container: document.body, isolation: 'iframe', frameUrl: '/x', iframeAttributes: { sandbox: 'allow-scripts' } }); return 'no error'; } catch (e) { return e.code; } });
  check('sandbox without allow-same-origin: clear opaque-origin error', sb === 'opaque-origin', sb);
  const ld = await p.evaluate(() => window.editor.loadDesign(null).then(() => 'resolved', (e) => e.code));
  check('loadDesign(null) rejects with invalid-design', ld === 'invalid-design', ld);
  await p.context().close();
}

// 5 negative: host origin not in the frame's allowedOrigins -> no init, ready times out
{
  const { p } = await open(`${OTHER}/examples/embed.html?mode=iframe&readyTimeout=2500&frame=${encodeURIComponent('http://localhost:4180/examples/embed-frame.html')}`);
  check('disallowed host: ready rejects (timeout)', await waitEvent(p, 'ready:failed', 6000));
  check('disallowed host: never ready', !(await events(p)).includes('editor:ready'));
  const mounted = await p.frameLocator('#editor-container iframe').locator('.mc-root').count();
  check('disallowed host: frame did not mount the editor', mounted === 0);
  await p.context().close();
}

await b.close();
for (const s of servers) s.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS', '->', OUT);
process.exit(fails ? 1 : 0);

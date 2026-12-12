// Real-browser checks for display conditions (ROADMAP 6-3): the row panel picker (keyboard), the canvas badge, the
// export (rows stay inside the table when Chromium parses it; a false condition removes exactly that row), the preview,
// a loaded design naming an unknown condition, undo, ja + dark and a 390px bottom sheet. NOT part of `npm test`.
// Usage: npm run build && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/display-conditions] node tests/e2e/display-conditions-real.mjs
// Starts a static server on the repo root at http://localhost:4637. Every check is appended to $OUT/display-conditions-real.jsonl.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4637);
const OUT = process.env.OUT ?? '/tmp/mailcraft-display-conditions'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'display-conditions-real.jsonl'); writeFileSync(LOG, '');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = await new Promise((res) => {
  const s = createServer((req, rsp) => {
    let f = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, ''));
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
const shot = async (p, n) => { await p.waitForTimeout(300); await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
async function fresh({ vp = { width: 1400, height: 900 }, q = '?lang=en', touch = false, design = null } = {}) {
  const c = await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, locale: 'en-US' });
  const p = await c.newPage(); p.setDefaultTimeout(6000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript((d) => { try { localStorage.clear(); if (d) localStorage.setItem('mailcraft-demo-design', d); } catch { /* blocked */ } }, design ? JSON.stringify(design) : '');
  await p.goto(`${BASE}/dist-demo/index.html${q}${q.includes('autosave') ? '' : '&autosave=0'}`);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(250);
  return { p, ctx: c, errors };
}
const rowId = (p, i) => p.evaluate((n) => window.mailcraftEditor.getDesign().rows[n].id, i);
const cond = (p, i) => p.evaluate((n) => window.mailcraftEditor.getDesign().rows[n].condition ?? null, i);
/** The export parsed by Chromium: rows of the content table, comments holding code, text outside the table. */
const parsed = (p) => p.evaluate(() => {
  const html = window.mailcraftEditor.exportHtml();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const t = doc.querySelector('table.mc-container');
  const comments = [];
  const it = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT);
  for (let n = it.nextNode(); n; n = it.nextNode()) if (n.data.includes('{%')) comments.push({ data: n.data, inTable: !!n.parentElement?.closest('table.mc-container') });
  // an ESP with every condition false: drop what is between the code
  const off = html.replace(/\{% if [^%]*%\}([\s\S]*?)\{% endif %\}/g, '');
  const offDoc = new DOMParser().parseFromString(off, 'text/html');
  return { rows: t.querySelectorAll(':scope > tbody > tr').length, offRows: offDoc.querySelectorAll('table.mc-container > tbody > tr').length, comments, strayText: doc.body.textContent.includes('{%') };
});

// ---------------------------------------------------------------- 1. desktop: pick with the keyboard, badge, export
section = 'desktop';
{
  const { p, ctx, errors } = await fresh();
  const id = await rowId(p, 1);
  const rows = await p.evaluate(() => window.mailcraftEditor.getDesign().rows.length);
  await p.click(`.mc-row[data-id="${id}"] .mc-row-gutter`);
  await p.waitForTimeout(200);
  const sel = p.locator('.mc-panel select[data-field="row.condition"]');
  check('row panel: "Display condition" picker with Everyone + 3 demo conditions', (await sel.isVisible()) && (await sel.locator('option').allTextContents()).join('|') === 'Everyone|VIP customers|New subscribers|Customers in Japan', await sel.locator('option').allTextContents());
  const desc = await p.evaluate(() => { const s = document.querySelector('.mc-panel select[data-field="row.condition"]'); return document.getElementById(s.getAttribute('aria-describedby'))?.textContent; });
  check('hint linked by aria-describedby', (desc ?? '').startsWith('Only recipients'), desc);
  await sel.focus();
  await p.keyboard.press('ArrowDown'); // keyboard: Everyone → VIP customers
  await p.waitForTimeout(200);
  check('keyboard pick stores { id, label }', JSON.stringify(await cond(p, 1)) === '{"id":"vip","label":"VIP customers"}', await cond(p, 1));
  check('focus stays on the picker', await p.evaluate(() => document.activeElement?.getAttribute('data-field') === 'row.condition'));
  const badge = p.locator(`.mc-row[data-id="${id}"] .mc-cond-badge`);
  check('canvas badge shows the condition', (await badge.isVisible()) && (await badge.textContent()) === 'VIP customers');
  check('row accessible name says who gets it', ((await p.locator(`.mc-row[data-id="${id}"]`).getAttribute('aria-label')) ?? '').includes('Only: VIP customers'));
  const hint = await p.evaluate(() => { const s = document.querySelector('.mc-panel select[data-field="row.condition"]'); return document.getElementById(s.getAttribute('aria-describedby'))?.textContent; });
  check('hint shows the condition description', hint === 'Sent only to customers tagged "vip".', hint);
  await shot(p, '01-row-condition');
  const x = await parsed(p);
  check('export: two comments with the code, inside the content table, no stray text', x.comments.length === 2 && x.comments.every((c) => c.inTable) && !x.strayText, x.comments);
  check('export: every row still a row of the content table (Chromium parser)', x.rows === rows, { rows: x.rows, expected: rows });
  check('ESP with the condition false: exactly that row is gone', x.offRows === rows - 1, x.offRows);
  // preview: every row shown (the code is in comments)
  await p.click('[data-action="preview"]');
  await p.waitForTimeout(800);
  // (the preview frame is sandboxed = opaque origin: read it through Playwright's frame, as preview-real.mjs does)
  const fr = await (await p.waitForSelector('.mc-pv iframe')).contentFrame();
  await fr.waitForSelector('table.mc-container');
  const pv = await fr.evaluate(() => ({ rows: document.querySelectorAll('table.mc-container > tbody > tr').length, text: document.body.textContent.includes('{%') }));
  await shot(p, '04-preview');
  check('preview shows every row and no code', pv && pv.rows === rows && !pv.text, pv);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  // undo: one step
  await p.click(`.mc-row[data-id="${id}"] .mc-row-gutter`);
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(300);
  check('one undo removes the condition and the badge', (await cond(p, 1)) === null && (await p.locator('.mc-cond-badge').count()) === 0);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. a loaded design: injected code ignored, unknown condition
section = 'loaded';
{
  const d0 = await (async () => { const { p, ctx } = await fresh(); const d = await p.evaluate(() => window.mailcraftEditor.getDesign()); await ctx.close(); return d; })();
  d0.rows[1].condition = { id: 'vip', label: 'VIP', before: '--><img src=x onerror="window.__pwned=1"><!--', after: '<script>window.__pwned=1</script>' };
  d0.rows[2].condition = { id: 'retired', label: 'Old segment' };
  const { p, ctx, errors } = await fresh({ q: '?lang=ja', design: d0 });
  const html = await p.evaluate(() => window.mailcraftEditor.exportHtml());
  check('code in the loaded design is not exported', !html.includes('__pwned') && html.includes('<!--{% if customer.tags contains "vip" %}-->'));
  check('the loaded design keeps only { id, label }', JSON.stringify(await cond(p, 1)) === '{"id":"vip","label":"VIP"}', await cond(p, 1));
  const id2 = await rowId(p, 2);
  const bad = p.locator(`.mc-row[data-id="${id2}"] .mc-cond-badge.mc-cond-unknown`);
  check('unknown condition: warning badge', (await bad.isVisible()) && (await bad.textContent()) === 'Old segment');
  await p.click(`.mc-row[data-id="${id2}"] .mc-row-gutter`);
  await p.waitForTimeout(200);
  const opt = await p.locator('.mc-panel select[data-field="row.condition"]').evaluate((s) => s.selectedOptions[0].textContent);
  check('panel: listed as unavailable (ja)', opt === 'Old segment(使用不可)', opt);
  check('panel: warning note', ((await p.locator('.mc-panel .mc-cond-warn').textContent()) ?? '').includes('全員に送られます'));
  const issues = await p.evaluate(() => window.mailcraftEditor.audit().filter((i) => i.code === 'condition-unknown').map((i) => i.message));
  check('pre-send checks: condition-unknown', issues.length === 1 && issues[0].includes('Old segment'), issues);
  await shot(p, '02-unknown-ja');
  check('nothing injected ran', await p.evaluate(() => !window.__pwned));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. dark theme + 390px bottom sheet
section = 'mobile-dark';
{
  const { p, ctx, errors } = await fresh({ vp: { width: 390, height: 844 }, q: '?lang=en', touch: true });
  await p.evaluate(() => window.mailcraftEditor.setTheme({ mode: 'dark' }));
  const id = await rowId(p, 1);
  await p.locator(`.mc-row[data-id="${id}"] .mc-row-gutter`).tap().catch(() => p.click(`.mc-row[data-id="${id}"] .mc-row-gutter`));
  await p.waitForTimeout(400);
  const sel = p.locator('.mc-panel select[data-field="row.condition"]');
  await sel.scrollIntoViewIfNeeded().catch(() => {});
  await sel.selectOption('jp');
  await p.waitForTimeout(300);
  check('pick on a phone (bottom sheet)', (await cond(p, 1))?.id === 'jp', await cond(p, 1));
  const box = await p.locator(`.mc-row[data-id="${id}"] .mc-cond-badge`).boundingBox();
  const row = await p.locator(`.mc-row[data-id="${id}"]`).boundingBox();
  check('badge inside the row at 390px', !!box && !!row && box.x >= row.x && box.x + box.width <= row.x + row.width + 1, { box, row });
  await shot(p, '03-mobile-dark');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `${fails} FAILED (log: ${LOG})` : `ALL PASS (log: ${LOG})`);
process.exit(fails ? 1 : 0);

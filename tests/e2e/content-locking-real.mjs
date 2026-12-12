// Real-browser checks for content locking (ROADMAP 4-6, core + API stage): in the demo with `?locks=1` (header row locked
// in place, content-only; footer frozen) the editor refuses what would break a lock (Delete, Alt+arrows, cut, a style
// change, typing in a frozen row), says why once, records no undo step; content edits still work; a pasted copy has no
// lock; `?locking=author` refuses nothing; the export is byte-identical with and without locks. NOT part of `npm test`.
// Usage: npm run build && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/content-locking] node tests/e2e/content-locking-real.mjs
// Starts a static server on the repo root at http://localhost:4641. Every check is appended to $OUT/content-locking-real.jsonl.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4641);
const OUT = process.env.OUT ?? '/tmp/mailcraft-content-locking'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'content-locking-real.jsonl'); writeFileSync(LOG, '');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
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
async function fresh(q, vp = { width: 1400, height: 900 }) {
  const c = await b.newContext({ viewport: vp, locale: 'en-US' });
  await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const p = await c.newPage(); p.setDefaultTimeout(6000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { try { localStorage.clear(); } catch { /* */ } });
  await p.goto(`${BASE}/dist-demo/index.html${q}`);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(250);
  return { p, ctx: c, errors };
}
const design = (p) => p.evaluate(() => window.mailcraftEditor.getDesign());
const steps = (p) => p.evaluate(() => window.mailcraftEditor.getHistory().entries.length);
const notice = (p) => p.evaluate(() => document.querySelector('.mc-notice')?.textContent ?? '');
const selectRow = async (p, n) => {
  // a row is selected through its handle / padding: click near its top-left corner, then focus it
  await p.evaluate((i) => { const r = document.querySelectorAll('.mc-row')[i]; r.scrollIntoView({ block: 'center' }); }, n);
  const box = await p.locator('.mc-row').nth(n).boundingBox();
  await p.mouse.click(box.x + 3, box.y + 3);
  await p.waitForTimeout(100);
  return p.evaluate(() => { const s = document.querySelector('.mc-row.selected'); s?.focus(); return !!s; });
};

// ---------------------------------------------------------------- 1. enforce: refusals
section = 'enforce';
{
  const { p, ctx, errors } = await fresh('?lang=en&autosave=0&locks=1');
  const d0 = await design(p);
  const nRows = d0.rows.length;
  check('the demo design has the two locked rows', d0.rows[0].lock?.edit === 'content' && d0.rows[nRows - 1].lock?.edit === 'none', [d0.rows[0].lock, d0.rows[nRows - 1].lock]);
  check('row 0 selectable', await selectRow(p, 0));
  await p.keyboard.press('Delete'); await p.waitForTimeout(200);
  let d = await design(p);
  check('Delete on the header row: refused', d.rows.length === nRows && d.rows[0].id === d0.rows[0].id);
  check('…told why (role=status notice)', (await notice(p)).includes('cannot be deleted'), await notice(p));
  check('…no undo step', (await steps(p)) === 0);
  await shot(p, 'locked-delete-refused');
  await selectRow(p, 0);
  await p.keyboard.press('Alt+ArrowDown'); await p.waitForTimeout(200);
  d = await design(p);
  check('Alt+Down on the header row: refused (locked in place)', d.rows[0].id === d0.rows[0].id && (await notice(p)).includes('locked in place'), await notice(p));
  await selectRow(p, 1);
  await p.keyboard.press('Alt+ArrowUp'); await p.waitForTimeout(200);
  d = await design(p);
  check('Alt+Up on row 1 (across the locked header): refused', d.rows[0].id === d0.rows[0].id && d.rows[1].id === d0.rows[1].id);
  await selectRow(p, 0);
  await p.keyboard.press('Control+X'); await p.waitForTimeout(250);
  d = await design(p);
  check('Ctrl+X on the header row: nothing removed', d.rows.length === nRows);
  // a style change of the content-only header row: the row panel's background color
  await selectRow(p, 0);
  const color = p.locator('.mc-panel input[type=color]').first();
  const hasColor = await color.count();
  if (hasColor) {
    await color.evaluate((el) => { el.value = '#ff0000'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    await p.waitForTimeout(250);
    d = await design(p);
    check('a color change on the content-only header row: refused and put back', JSON.stringify(d.rows[0]) === JSON.stringify(d0.rows[0]), (await notice(p)));
    check('…the panel shows the kept value again', (await p.locator('.mc-panel input[type=color]').first().inputValue()) !== '#ff0000');
  } else check('row panel has a color input', false);
  // typing in a text of the content-only header row: allowed
  const editable = p.locator('.mc-row').nth(0).locator('[data-editable], [data-heading-editable]').first();
  if (await editable.count()) {
    await editable.dblclick(); await p.waitForTimeout(150); await p.keyboard.press('End'); await p.keyboard.type(' OK'); await p.waitForTimeout(300);
    d = await design(p);
    check('typing in the content-only header: kept', JSON.stringify(d.rows[0]).includes(' OK'));
    check('…one undo step', (await steps(p)) === 1);
    await p.evaluate(() => window.mailcraftEditor.undo()); await p.waitForTimeout(200);
    check('…and undo works', !JSON.stringify((await design(p)).rows[0]).includes(' OK'));
  } else check('header has an editable text', false);
  // typing in the frozen footer: put back
  const frozen = p.locator('.mc-row').nth(nRows - 1).locator('[data-editable], [data-heading-editable]').first();
  if (await frozen.count()) {
    await frozen.scrollIntoViewIfNeeded(); await frozen.dblclick(); await p.waitForTimeout(150); await p.keyboard.press('End'); await p.keyboard.type('X'); await p.waitForTimeout(300);
    d = await design(p);
    check('typing in the frozen footer: put back', JSON.stringify(d.rows[nRows - 1]) === JSON.stringify(d0.rows[nRows - 1]));
    check('…canvas shows the kept text', !(await p.locator('.mc-row').nth(nRows - 1).innerText()).includes('X\n') && (await notice(p)).includes('locked'), await notice(p));
    await shot(p, 'locked-frozen-typing');
  } else check('footer has an editable text', false);
  // copy the header row, paste it below row 1: the copy has no lock
  await selectRow(p, 0);
  await p.keyboard.press('Control+C'); await p.waitForTimeout(200);
  await selectRow(p, 1);
  await p.keyboard.press('Control+V'); await p.waitForTimeout(300);
  d = await design(p);
  check('paste of the locked header: a new row', d.rows.length === nRows + 1);
  check('…without a lock (only an author adds locks)', d.rows.filter((r) => r.lock).length === 2 && !d.rows[2].lock, d.rows.map((r) => !!r.lock));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. author: nothing refused; export byte-identical
section = 'author';
{
  const { p, ctx, errors } = await fresh('?lang=en&autosave=0&locks=1&locking=author');
  const d0 = await design(p);
  const lockedHtml = await p.evaluate(() => window.mailcraftEditor.exportHtml());
  await selectRow(p, 0);
  await p.keyboard.press('Delete'); await p.waitForTimeout(200);
  check('author: Delete on the locked header removes it', (await design(p)).rows.length === d0.rows.length - 1);
  check('…no lock notice', !(await notice(p)).includes('locked'));
  await p.evaluate(() => window.mailcraftEditor.undo()); await p.waitForTimeout(150);
  check('…undo restores it with its lock', JSON.stringify((await design(p)).rows[0].lock) === JSON.stringify(d0.rows[0].lock));
  const plainHtml = await p.evaluate((d) => {
    const strip = JSON.parse(JSON.stringify(d), (k, v) => (k === 'lock' ? undefined : v));
    window.mailcraftEditor.loadDesign(strip);
    return window.mailcraftEditor.exportHtml();
  }, d0);
  check('export with locks === export without (byte-identical)', lockedHtml === plainHtml && lockedHtml.length > 1000, [lockedHtml.length, plainHtml.length]);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `${fails} FAILED (log: ${LOG})` : `ALL PASS (log: ${LOG})`);
process.exit(fails ? 1 : 0);

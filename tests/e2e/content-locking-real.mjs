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

// ---------------------------------------------------------------- 1b. enforce: what the UI shows (stage 2)
section = 'ui';
{
  const { p, ctx, errors } = await fresh('?lang=en&autosave=0&locks=1');
  const d0 = await design(p);
  const n = d0.rows.length;
  const rows = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-row')).map((r) => ({ locked: r.classList.contains('mc-locked'), label: r.getAttribute('aria-label'), badge: !!r.querySelector(':scope > .mc-lock-badge') })));
  check('locked rows carry a badge and "(locked)" in their name', rows[0].locked && rows[0].badge && rows[0].label.includes('(locked)') && rows[n - 1].locked && !rows[1].locked, rows.map((r) => r.label));
  await selectRow(p, 0);
  const chrome = await p.evaluate(() => {
    const c = document.querySelector('.mc-row.selected > .mc-chrome');
    const b = (a) => c.querySelector(`[data-act="${a}"]`);
    const off = (x) => x.getAttribute('aria-disabled') === 'true';
    return { del: off(b('del')), delTitle: b('del').title, up: off(b('up')), down: off(b('down')), dup: off(b('dup')), handle: !!b('handle-locked'), drag: !!b('handle') };
  });
  check('row toolbar: delete / up / down disabled, the reason in the tooltip; duplicate allowed', chrome.del && chrome.up && chrome.down && !chrome.dup && chrome.delTitle.includes('cannot be deleted'), chrome);
  check('row toolbar: the drag handle is a lock (not draggable)', chrome.handle && !chrome.drag);
  const rowPanel = await p.evaluate(() => {
    const note = document.querySelector('.mc-panel .mc-lock-note');
    const layouts = Array.from(document.querySelectorAll('.mc-panel .mc-layout'));
    return { note: note?.textContent ?? '', layoutsDisabled: layouts.length > 0 && layouts.every((x) => x.matches(':disabled')), described: !!document.querySelector(`.mc-panel fieldset[aria-describedby="${note?.id}"]`) };
  });
  check('row panel: lock note, layout buttons disabled and described by it', rowPanel.note.includes("layout, style and blocks") && rowPanel.layoutsDisabled && rowPanel.described, rowPanel);
  check('no + inside the content-only row', await p.evaluate(() => document.querySelectorAll('.mc-row')[0].querySelectorAll('.mc-ins-blk, button.mc-empty-col').length === 0));
  check('…but there is one inside an unlocked row', await p.evaluate(() => document.querySelectorAll('.mc-row')[1].querySelectorAll('.mc-ins-blk, button.mc-empty-col').length > 0));
  // a block of the content-only row: content fields enabled, the rest disabled
  await p.locator('.mc-row').nth(0).locator('.mc-block').first().click(); await p.waitForTimeout(200);
  const blk = await p.evaluate(() => {
    const panel = document.querySelector('.mc-panel');
    const inputs = Array.from(panel.querySelectorAll('input, select, textarea, button.mc-align-btn, .mc-align button'));
    const enabled = inputs.filter((x) => !x.matches(':disabled')).map((x) => x.getAttribute('data-heading-text') !== null ? 'text' : x.type || x.tagName);
    return { note: panel.querySelector('.mc-lock-note')?.textContent ?? '', enabled, color: panel.querySelector('input[type=color]')?.matches(':disabled') ?? null, type: document.querySelector('.mc-block.selected')?.getAttribute('aria-label'), inPlace: !!document.querySelector('.mc-block.selected [contenteditable="true"]') };
  });
  check('content-only block: note says only text / image / link', blk.note.includes('only the text'), blk);
  check('…its style fields (color, size) are disabled; its text stays editable in place', blk.color === true && blk.enabled.length === 0 && blk.inPlace, blk);
  await shot(p, 'locked-panel-content-only');
  // the frozen footer's text: not editable in place, every field disabled
  const fb = p.locator('.mc-row').nth(n - 1).locator('.mc-block').first();
  await fb.scrollIntoViewIfNeeded(); await fb.click(); await p.waitForTimeout(200);
  const frozen = await p.evaluate(() => ({
    editable: !!document.querySelector('.mc-block.selected [contenteditable="true"]'),
    note: document.querySelector('.mc-panel .mc-lock-note')?.textContent ?? '',
    enabled: Array.from(document.querySelectorAll('.mc-panel input, .mc-panel select, .mc-panel textarea')).filter((x) => !x.matches(':disabled')).length,
  }));
  check('frozen block: not editable in place, no enabled field, note', !frozen.editable && frozen.enabled === 0 && frozen.note.includes('cannot be changed'), frozen);
  // list view
  await p.locator('[data-tab="list"]').click(); await p.waitForTimeout(250);
  const lv = await p.evaluate(() => {
    const locked = Array.from(document.querySelectorAll('.mc-lv-node')).filter((x) => x.querySelector(':scope > .mc-lv-line .mc-lv-lock'));
    return { n: locked.length, draggable: locked.map((x) => x.getAttribute('draggable')), labels: locked.map((x) => x.getAttribute('aria-label')) };
  });
  check('list view: a lock on each locked row, not draggable, "(locked)" in the name', lv.n === 2 && lv.draggable.every((x) => x === null) && lv.labels.every((l) => l.includes('(locked)')), lv);
  await shot(p, 'locked-list-view');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 1c. style variations keep locked rows (#141 follow-up)
section = 'offered';
{
  // PR #143 review M1 / m1: what the guard would refuse is not offered; the reason is focusable / described
  const { p, ctx, errors } = await fresh('?lang=en&autosave=0&locks=1');
  const d0 = await design(p);
  await selectRow(p, 1);
  const up = await p.evaluate(() => {
    const b = document.querySelector('.mc-row.selected > .mc-chrome [data-act="up"]');
    return { off: b.getAttribute('aria-disabled'), why: document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent ?? '', focusable: !b.disabled };
  });
  check('row 2: Move up is aria-disabled, focusable, described by "Row 1 is locked in place…"', up.off === 'true' && up.focusable && /^Row 1 is locked in place/.test(up.why), up);
  await p.locator('.mc-row.selected > .mc-chrome [data-act="up"]').click({ force: true });
  await p.waitForTimeout(150);
  const live = await p.evaluate(() => document.querySelector('.mc-live')?.textContent ?? '');
  check('activating it changes nothing and announces the reason', JSON.stringify(await design(p)) === JSON.stringify(d0) && /Row 1 is locked in place/.test(live) && (await steps(p)) === 0, live);
  // text toolbar on the content-only header text: alignment off, bold on
  await p.evaluate(() => document.querySelector('.mc-row')?.scrollIntoView({ block: 'center' }));
  const ed = p.locator('.mc-row').first().locator('[data-editable], [data-heading-editable]').first();
  await ed.dblclick();
  await p.waitForTimeout(250);
  const tt = await p.evaluate(() => {
    const a = document.querySelector('.mc-tt:not([hidden]) [data-tt="align-right"]');
    const bold = document.querySelector('.mc-tt:not([hidden]) [data-tt="bold"]');
    return { shown: !!a, align: a?.getAttribute('aria-disabled') ?? null, bold: bold ? bold.getAttribute('aria-disabled') : 'n/a' };
  });
  check('header text toolbar: Align is aria-disabled, inline formatting is not', tt.shown && tt.align === 'true' && tt.bold !== 'true', tt);
  await shot(p, 'locked-offered');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

section = 'styles';
{
  const { p, ctx, errors } = await fresh('?lang=en&autosave=0&locks=1');
  const d0 = await design(p);
  const n0 = await steps(p);
  const clicked = await p.evaluate(() => { const b = document.querySelector('.mc-panel .mc-sv[data-style-variation="navy"]'); b?.click(); return !!b; });
  await p.waitForTimeout(200);
  const d1 = await design(p);
  const live = await p.evaluate(() => document.querySelector('.mc-live')?.textContent ?? '');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check('the Navy variation is applied (body styles), one undo step', clicked && d1.body.styles?.heading?.color && (await steps(p)) === n0 + 1, { n0 });
  check('locked header / footer rows are as they were', same(d1.rows[0], d0.rows[0]) && same(d1.rows.at(-1), d0.rows.at(-1)));
  check('other rows were restyled', !same(d1.rows.slice(1, -1), d0.rows.slice(1, -1)));
  check('the announcement says how many locked blocks were left', /locked blocks were left as they are/.test(live), live);
  check('nothing was refused (no notice)', !/locked/i.test(await notice(p)));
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
  // the author's Lock section (row 2): set "Prevent deleting" and "Content only", undo
  await selectRow(p, 1);
  const sec = await p.evaluate(() => ({ remove: !!document.querySelector('.mc-panel [data-field="lock.remove"]'), edit: !!document.querySelector('.mc-panel [data-field="lock.edit"]'), note: !!document.querySelector('.mc-panel .mc-lock-note') }));
  check('author: the row panel has a Lock section (and no lock note)', sec.remove && sec.edit && !sec.note, sec);
  await p.locator('.mc-panel [data-field="lock.remove"]').check(); await p.waitForTimeout(150);
  await p.locator('.mc-panel [data-field="lock.edit"]').selectOption('content'); await p.waitForTimeout(150);
  check('…sets row.lock', JSON.stringify((await design(p)).rows[1].lock) === JSON.stringify({ remove: true, edit: 'content' }), (await design(p)).rows[1].lock);
  await shot(p, 'author-lock-section');
  await p.evaluate(() => { window.mailcraftEditor.undo(); window.mailcraftEditor.undo(); }); await p.waitForTimeout(150);
  check('…two undo steps remove it again', (await design(p)).rows[1].lock === undefined);
  await p.locator('.mc-row').nth(0).locator('.mc-block').first().click(); await p.waitForTimeout(150);
  check('author: a block of a locked row is editable in the panel (nothing disabled)', await p.evaluate(() => !document.querySelector('.mc-panel fieldset.mc-lock-fixed') && !!document.querySelector('.mc-panel [data-field="lock.edit"]')));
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

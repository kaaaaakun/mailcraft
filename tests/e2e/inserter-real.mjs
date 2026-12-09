// Real-browser checks for the block inserter (ROADMAP 1-1): `+` between blocks / rows / empty columns / end of email, the searchable
// popover (mouse only, keyboard only, Japanese search, fuzzy search, Esc + focus return), palette click-to-add position + scroll,
// and the 390px bottom sheet with touch. NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4517/] [CHROME=/path] [SHOTS=docs/images/inserter] node tests/e2e/inserter-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4517 --strictPort`)
// Every check is also appended to $OUT/inserter-real.jsonl (one JSON object per line) for later analysis.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4517/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-inserter';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/inserter-real.jsonl`;
writeFileSync(LOG, '');
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const BLOCKS = ['text', 'heading', 'image', 'button', 'divider', 'spacer', 'html'];

async function fresh({ vp = { width: 1400, height: 1000 }, q = '', locale = 'en-US', touch = false } = {}) {
  const ctx = await b.newContext({ locale, viewport: vp, hasTouch: touch, isMobile: touch });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); } catch {} });
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(150);
  return { p, ctx, errors };
}
const shot = async (p, n, docName) => {
  await p.waitForTimeout(250); // let fade-in animations finish
  await p.screenshot({ path: `${OUT}/${n}.png` });
  if (SHOTS && docName) await p.screenshot({ path: `${SHOTS}/${docName}.png` });
};
const popOpen = (p) => p.locator('.mc-ins-pop').count().then((n) => n === 1);
const blockTypes = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.mc-block')).map((el) => el.dataset.id));
/** Block ids of a column and the type of each block, straight from the design (demo exposes nothing global: read the DOM + panel). */
const colIds = (p, colId) => p.evaluate((c) => Array.from(document.querySelectorAll(`.mc-col[data-col="${c}"] > .mc-block`)).map((el) => el.dataset.id), colId);
const colOf = (loc) => loc.evaluate((el) => el.closest('.mc-col').dataset.col);
const selectedId = (p) => p.evaluate(() => document.querySelector('.mc-block.selected, .mc-row.selected')?.dataset.id ?? null);
const live = (p) => p.evaluate(() => document.querySelector('.mc-live').textContent.replace(/​/g, ''));
const activeInfo = (p) => p.evaluate(() => { const a = document.activeElement; return { tag: a?.tagName, cls: a?.className ?? '', ins: a?.dataset?.ins ?? null, id: a?.dataset?.id ?? null, inPop: !!a?.closest?.('.mc-ins-pop') }; });
const inView = (loc, vh) => loc.evaluate((el, h) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= h; }, vh);
/** Mouse: hover the strip just inside the block's bottom (top) edge, then click the revealed +. */
async function edgeOpen(p, block, pos = 'after') {
  await block.scrollIntoViewIfNeeded();
  const r = await block.boundingBox();
  const x = r.x + r.width / 2;
  const y = pos === 'after' ? r.y + r.height - 1 : r.y + 1; // 1px inside the block edge: this block's own strip
  await p.mouse.move(x, y - (pos === 'after' ? 12 : -12));
  await p.mouse.move(x, y, { steps: 3 });
  await p.waitForTimeout(180);
  await p.mouse.click(x, y);
}
/** Keyboard: Tab (or Shift+Tab, e.g. from inside an editable text) to the + in the selected item's toolbar. */
async function toChrome(p) {
  const editing = await p.evaluate(() => !!document.activeElement?.closest('[contenteditable="true"]'));
  for (const k of editing ? ['Shift+Tab'] : ['Tab']) { // the toolbar comes before the text in DOM order
    for (let i = 0; i < 15; i++) { if (((await activeInfo(p)).ins ?? '').startsWith('chrome|')) return true; await p.keyboard.press(k); }
  }
  return ((await activeInfo(p)).ins ?? '').startsWith('chrome|');
}
const panelTitle = (p) => p.locator('.mc-panel h2, .mc-panel .mc-panel-title').first().textContent().catch(() => '');

// ---------------------------------------------------------------- 1. mouse only: + between blocks, every block type
section = 'mouse';
{
  const { p, ctx, errors } = await fresh();
  const anchor = p.locator('.mc-block').nth(1);
  const anchorId = await anchor.getAttribute('data-id');
  const col = await colOf(anchor);
  await anchor.hover();
  await p.waitForTimeout(200); // fade-in
  const dot = anchor.locator(':scope > .mc-ins-after .mc-ins-dot');
  check('hovering the block shows only a faint, non-clickable hint', await dot.evaluate((e) => { const cs = getComputedStyle(e); return Number(cs.opacity) < 0.6 && cs.pointerEvents === 'none'; }));
  const ab = await anchor.boundingBox();
  await p.mouse.move(ab.x + ab.width / 2, ab.y + ab.height - 1, { steps: 3 });
  await p.waitForTimeout(200);
  check('hovering the bottom edge reveals the clickable +', await dot.evaluate((e) => { const cs = getComputedStyle(e); return cs.opacity === '1' && cs.pointerEvents === 'auto'; }));
  check('every block has an edge strip at its top and its bottom', await p.evaluate(() => Array.from(document.querySelectorAll('.mc-block')).every((b) => b.querySelector(':scope > .mc-ins-before .mc-ins-btn') && b.querySelector(':scope > .mc-ins-after .mc-ins-btn'))));
  await shot(p, '01-hover-plus', 'desktop-light-hover');
  let prev = anchorId;
  for (const type of BLOCKS) {
    await edgeOpen(p, p.locator(`.mc-block[data-id="${prev}"]`));
    check(`popover opens (${type})`, await popOpen(p));
    if (type === 'text') await shot(p, '02-popover', 'desktop-light-popover');
    const before = await colIds(p, col);
    await p.locator(`.mc-ins-opt[data-ins-item="block:${type}"]`).click();
    await p.waitForTimeout(80);
    const after = await colIds(p, col);
    const newId = after.find((id) => !before.includes(id));
    check(`${type}: inserted right after the anchor in the same column`, !!newId && after.indexOf(newId) === after.indexOf(prev) + 1, { before: before.length, after: after.length });
    check(`${type}: popover closed, new block selected`, !(await popOpen(p)) && (await selectedId(p)) === newId);
    check(`${type}: announced`, /added \(\d+ of \d+\)/.test(await live(p)), await live(p));
    prev = newId;
  }
  // row + in the left page margin, every column count 1..4, via the Row layouts tab
  for (const ratio of ['1', '1:1', '1:1:1', '1:1:1:1']) {
    const row = p.locator('.mc-row').first();
    const rowsBefore = await p.locator('.mc-row').count();
    await row.scrollIntoViewIfNeeded();
    await row.hover({ position: { x: 20, y: 20 } });
    const band = row.locator(':scope > .mc-ins-after .mc-ins-rbtn');
    const bb = await band.boundingBox();
    const cb = await p.locator('.mc-canvas').boundingBox();
    if (ratio === '1') check('row + sits outside the email content (left margin)', bb.x + bb.width <= cb.x, { bb, canvasX: cb.x });
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 3 });
    if (ratio === '1') await shot(p, '03-row-band-hover', 'desktop-light-row-band');
    await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2);
    check(`row + opens on the Row layouts tab (${ratio})`, await p.locator('.mc-ins-tab.on').getAttribute('data-ins-tab') === 'rows');
    if (ratio === '1:1') await shot(p, '04-row-layouts', 'desktop-light-row-layouts');
    await p.locator(`.mc-ins-opt[data-ins-item="row:${ratio}"]`).click();
    await p.waitForTimeout(80);
    const second = p.locator('.mc-row').nth(1);
    check(`row ${ratio}: inserted as row 2 and selected`, (await p.locator('.mc-row').count()) === rowsBefore + 1 && await second.evaluate((e) => e.classList.contains('selected')) && await second.locator('.mc-col').count() === ratio.split(':').length);
  }
  // empty column button of the freshly inserted 4-column row
  const empty = p.locator('.mc-row').nth(1).locator('button.mc-empty-col').nth(2);
  const emptyCol = await empty.evaluate((e) => e.closest('.mc-col').dataset.col);
  await empty.click();
  check('empty column opens the inserter', await popOpen(p));
  await p.locator('.mc-ins-opt[data-ins-item="block:button"]').click();
  check('empty column: block lands in that column', (await colIds(p, emptyCol)).length === 1);
  // outside click closes without inserting
  const n0 = (await blockTypes(p)).length;
  await edgeOpen(p, p.locator('.mc-block').first());
  await p.mouse.click(5, 300);
  check('outside click closes, nothing inserted', !(await popOpen(p)) && (await blockTypes(p)).length === n0);
  // end-of-email appender
  const rows0 = await p.locator('.mc-row').count();
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').click();
  await p.locator('.mc-ins-opt[data-ins-item="block:divider"]').click();
  await p.waitForTimeout(500);
  check('appender adds a block as a new last row', (await p.locator('.mc-row').count()) === rows0 + 1 && await p.locator('.mc-row').last().locator('.mc-block.selected').count() === 1);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. keyboard only
section = 'keyboard';
{
  const { p, ctx, errors } = await fresh();
  // reach the canvas with Tab from the editor root (no mouse at all)
  await p.focus('.mc-root');
  let guard = 0;
  while (!(await p.evaluate(() => !!document.activeElement?.closest('.mc-canvas'))) && guard++ < 60) await p.keyboard.press('Tab');
  check('Tab reaches the canvas', guard < 60);
  await p.keyboard.press('ArrowDown'); // select the first block (row -> first block)
  await p.keyboard.press('Enter');
  const sel = await selectedId(p);
  // Tab -> the selected block's "+ after"
  await toChrome(p);
  const a = await activeInfo(p);
  check('Tab reaches the + in the selected block\'s toolbar', a.ins === `chrome|${sel}`, a);
  check('the focused + is visible', await p.evaluate(() => getComputedStyle(document.activeElement).opacity === '1'));
  // Enter opens with focus in search; Esc closes and returns focus
  await p.keyboard.press('Enter');
  check('Enter opens the popover, focus in search', await popOpen(p) && (await activeInfo(p)).tag === 'INPUT');
  await p.keyboard.press('Escape');
  const back = await activeInfo(p);
  check('Esc closes and returns focus to the + button', !(await popOpen(p)) && back.ins === `chrome|${sel}`, back);
  check('Esc in the popover does not deselect', (await selectedId(p)) === sel);
  // every block type by typed search + Enter (EN names, JA names, readings and a fuzzy typo)
  const queries = { text: 'paragraph', heading: '見出し', image: 'imge', button: 'ボタン', divider: 'くぎり', spacer: 'よはく', html: 'html' };
  for (const [type, q] of Object.entries(queries)) {
    const s0 = await selectedId(p);
    // focus is on the previously inserted block: Tab to its "+ after"
    await toChrome(p);
    await p.keyboard.press('Enter');
    await p.keyboard.type(q);
    const first = await p.locator('.mc-ins-opt.on').getAttribute('data-ins-item');
    check(`search "${q}" puts ${type} first`, first === `block:${type}`, first);
    if (type === 'image') await shot(p, '05-search-fuzzy', null);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(60);
    const ids = await blockTypes(p);
    const now = await selectedId(p);
    check(`${type}: inserted after ${s0} and selected`, ids.indexOf(now) === ids.indexOf(s0) + 1);
    const f = await activeInfo(p);
    check(`${type}: keyboard focus moved to the new block`, f.id === now || (type === 'text' && f.tag !== 'BODY'), f);
  }
  // arrows: tabs -> rows, ArrowDown into the grid, arrows across the grid, Enter
  await toChrome(p);
  await p.keyboard.press('Enter');
  await p.keyboard.press('Tab'); // search -> tab list
  check('Tab moves from search to the tab list', (await activeInfo(p)).cls.includes('mc-ins-tab'));
  await p.keyboard.press('ArrowRight');
  check('ArrowRight switches to Row layouts', await p.locator('.mc-ins-tab.on').getAttribute('data-ins-tab') === 'rows');
  await p.keyboard.press('ArrowDown'); // into the grid (first option active)
  await p.keyboard.press('ArrowRight'); // 1 -> 1:1
  await p.keyboard.press('ArrowDown'); // next grid row, same column: 1:2 (2 per row: [1][1:1] / [1:1:1][1:2])
  const act = await p.locator('.mc-ins-opt.on').getAttribute('data-ins-item');
  check('grid arrows move by row / column', act === 'row:1:2', act);
  await shot(p, '06-keyboard-rows', null);
  const rows0 = await p.locator('.mc-row').count();
  await p.keyboard.press('Enter');
  check('Enter inserts the active row layout', (await p.locator('.mc-row').count()) === rows0 + 1 && (await activeInfo(p)).cls.includes('mc-row'));
  // rows 1..4 columns by search from the end-of-email appender
  for (const [q, n] of [['1 column', 1], ['2列', 2], ['3 columns', 3], ['4カラム', 4]]) {
    await p.focus('.mc-ins-append'); // the appender is a normal tab stop after the canvas
    await p.keyboard.press('Enter');
    await p.keyboard.type(q);
    const firstRow = await p.locator('.mc-ins-opt.on').getAttribute('data-ins-item');
    check(`search "${q}" -> ${n}-column row first`, firstRow?.startsWith('row:') && firstRow.split(':').length - 1 === n, firstRow);
    await p.keyboard.press('Enter');
    check(`${n}-column row appended`, await p.locator('.mc-row').last().locator('.mc-col').count() === n);
  }
  // Tab stays in the dialog; no results message is text, not markup
  await p.focus('.mc-ins-append');
  await p.keyboard.press('Enter');
  for (let i = 0; i < 4; i++) await p.keyboard.press('Tab');
  check('Tab cycles inside the dialog', (await activeInfo(p)).inPop);
  await p.focus('.mc-ins-input');
  await p.keyboard.type('<img src=x onerror="window.__pwned=1">');
  await p.waitForTimeout(100);
  check('query rendered as text only (no injected element)', await p.locator('.mc-ins-pop img').count() === 0 && !(await p.evaluate(() => window.__pwned)) && (await p.locator('.mc-ins-empty').textContent()).includes('<img'));
  await shot(p, '07-no-results', null);
  await p.keyboard.press('Escape');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2b. clicks on block content are never taken by the inserter (review B1 / M1)
section = 'clicks';
{
  const { p, ctx, errors } = await fresh();
  // one block of every type in a fresh 1-column row (row padding 0; image / spacer have block padding 0)
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').click();
  await p.locator('.mc-ins-opt[data-ins-item="block:text"]').click();
  for (const type of BLOCKS.slice(1)) {
    await p.locator('.mc-block.selected > .mc-chrome [data-act="insert"]').click();
    await p.locator(`.mc-ins-opt[data-ins-item="block:${type}"]`).click();
  }
  await p.mouse.click(5, 300); // deselect
  const ids = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-row:last-child .mc-block')).map((b) => b.dataset.id));
  check('7 blocks in the padding-0 row', ids.length === 7, ids.length);
  for (const [i, id] of ids.entries()) {
    const type = BLOCKS[i];
    const blk = p.locator(`.mc-block[data-id="${id}"]`);
    await blk.scrollIntoViewIfNeeded();
    const r = await blk.boundingBox();
    for (const [where, y] of [['centre', r.y + r.height / 2], ['6px above the bottom edge', r.y + r.height - 6], ['6px below the top edge', r.y + 6]]) {
      if (y <= r.y || y >= r.y + r.height) continue;
      await p.mouse.click(5, 300);
      await p.mouse.move(r.x + r.width / 2, y, { steps: 2 }); // pointer already over the block (hover), as in real use
      await p.waitForTimeout(120);
      await p.mouse.click(r.x + r.width / 2, y);
      await p.waitForTimeout(60);
      check(`${type} (h=${Math.round(r.height)}): click at the ${where} selects it, no popover`, (await selectedId(p)) === id && !(await popOpen(p)), { sel: await selectedId(p), pop: await popOpen(p) });
    }
  }
  // caret placement in the last line of a selected (editable) text block, centred text included
  const textBlk = p.locator('.mc-block:has([data-editable])').first();
  await textBlk.scrollIntoViewIfNeeded();
  await textBlk.click({ position: { x: 10, y: 10 } });
  await p.waitForTimeout(120);
  const line = await p.evaluate(() => {
    const ed = document.querySelector('.mc-block.selected [data-editable]');
    const range = document.createRange(); range.selectNodeContents(ed);
    const rects = Array.from(range.getClientRects()); const last = rects[rects.length - 1];
    const b = ed.closest('.mc-block').getBoundingClientRect();
    return { x: b.left + b.width / 2, y: last.bottom - 4, blockBottom: b.bottom };
  });
  for (const dx of [0, -40, 40]) {
    await p.mouse.move(line.x + dx, line.y, { steps: 2 });
    await p.mouse.click(line.x + dx, line.y);
    await p.waitForTimeout(60);
    const caret = await p.evaluate(() => { const s = getSelection(); const ed = document.querySelector('.mc-block.selected [data-editable]'); return !!(s && s.anchorNode && ed && ed.contains(s.anchorNode) && document.activeElement === ed); });
    check(`selected text: click in the last line (dx=${dx}, ${Math.round(line.blockBottom - line.y)}px above the block edge) places the caret`, caret && !(await popOpen(p)));
  }
  // thin blocks (review minor 1): a 4px spacer and a 3px divider with padding 0 keep their centre half clickable
  const setNum = async (sel, v) => { const el = p.locator(sel); await el.fill(String(v)); await el.dispatchEvent('change'); await el.blur(); };
  const spacerId = ids[BLOCKS.indexOf('spacer')], dividerId = ids[BLOCKS.indexOf('divider')];
  await p.locator(`.mc-block[data-id="${spacerId}"]`).click();
  await setNum('.mc-num input[type="number"]', 4);
  await p.locator(`.mc-block[data-id="${dividerId}"]`).click();
  for (let i = 0; i < 4; i++) await setNum(`.mc-pads .mc-pad:nth-child(${i + 1}) input`, 0);
  await setNum('.mc-num input[type="number"]', 3); // thickness 3px (a 1px block at a fractional y is hit-tested by its neighbour's pixel)
  await p.mouse.click(5, 300);
  await p.waitForTimeout(150);
  for (const [type, id] of [['spacer', spacerId], ['divider', dividerId]]) {
    const blk = p.locator(`.mc-block[data-id="${id}"]`);
    await blk.scrollIntoViewIfNeeded();
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); // deselect (no toolbar shifting anything)
    await p.waitForTimeout(100);
    const r = await blk.boundingBox();
    check(`thin ${type} is at most 8px tall`, r.height <= 8, r.height);
    const strips = await blk.evaluate((b) => Array.from(b.querySelectorAll(':scope > .mc-ins .mc-ins-btn')).map((e) => e.getBoundingClientRect()).map((e) => ({ top: e.top, bottom: e.bottom })));
    const cy = r.y + r.height / 2;
    check(`thin ${type}: no edge strip covers its centre line`, strips.length === 2 && strips.every((e) => e.bottom <= cy + 0.01 || e.top >= cy - 0.01), { r, strips });
    const rows = []; // every whole device pixel row inside the block (a fractional y is hit-tested by whole pixels)
    for (let y = Math.ceil(r.y); y + 1 <= r.y + r.height + 0.01; y++) rows.push(y + 0.5 - cy);
    check(`thin ${type}: has whole pixel rows to click`, rows.length >= 2, rows);
    for (const dy of rows) {
      await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
      check(`thin ${type}: deselected before the click`, (await selectedId(p)) === null);
      await p.mouse.move(r.x + r.width / 2, r.y - 40);
      await p.mouse.move(r.x + r.width / 2, cy + dy, { steps: 2 });
      await p.waitForTimeout(120);
      const hit = await p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return { cls: e?.className?.baseVal ?? e?.className, ins: e?.closest('[data-ins]')?.dataset.ins ?? null, blk: e?.closest('.mc-block')?.dataset.id ?? null, sel: document.querySelector('.mc-block.selected')?.dataset.id ?? null }; }, [r.x + r.width / 2, cy + dy]);
      await p.mouse.click(r.x + r.width / 2, cy + dy);
      await p.waitForTimeout(60);
      check(`thin ${type} (h=${r.height}): click at centre ${dy >= 0 ? '+' : ''}${dy.toFixed(2)}px selects it, no popover`, (await selectedId(p)) === id && !(await popOpen(p)), { sel: await selectedId(p), pop: await popOpen(p), hit });
    }
  }
  // Esc after opening from an edge strip (review minor 2): focus goes to the block, and no round + is drawn by focus
  await p.mouse.click(5, 300);
  const eb = p.locator(`.mc-block[data-id="${ids[0]}"]`);
  await edgeOpen(p, eb);
  check('edge strip opens the popover', await popOpen(p));
  await p.keyboard.press('Escape');
  await p.mouse.move(5, 300);
  await p.waitForTimeout(200);
  const after = await p.evaluate(() => ({ id: document.activeElement?.dataset?.id ?? null, strip: !!document.activeElement?.closest('.mc-ins'), dots: Array.from(document.querySelectorAll('.mc-ins-dot')).filter((d) => getComputedStyle(d).opacity !== '0').length }));
  check('Esc from an edge strip returns focus to its block (not the strip)', after.id === ids[0] && !after.strip, after);
  check('no round + is visible after Esc (nothing drawn over the block)', after.dots === 0, after);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. palette click-to-add position (wide)
section = 'palette';
{
  const { p, ctx } = await fresh();
  const target = p.locator('.mc-block').nth(3);
  const tid = await target.getAttribute('data-id');
  await target.click();
  await p.locator('[data-block-type="divider"]').click();
  await p.waitForTimeout(500);
  const ids = await blockTypes(p);
  const now = await selectedId(p);
  check('palette click inserts right after the selected block', ids.indexOf(now) === ids.indexOf(tid) + 1);
  await p.locator('[data-tab="rows"]').click();
  const selRowIdx = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-row')).findIndex((r) => r.querySelector('.mc-block.selected')));
  await p.locator('[data-row-layout="1:1"]').click();
  const newIdx = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-row')).findIndex((r) => r.classList.contains('selected')));
  check('palette row click inserts after the selected block\'s row', newIdx === selRowIdx + 1, { selRowIdx, newIdx });
  await ctx.close();
}

// ---------------------------------------------------------------- 4. 390px phone: stacked layout, touch, bottom sheet, scroll into view
section = '390px';
for (const mode of ['light', 'dark']) {
  const vp = { width: 390, height: 844 };
  const { p, ctx, errors } = await fresh({ vp, touch: true, q: `?lang=ja&mode=${mode}`, locale: 'ja-JP' });
  check(`stacked layout (${mode})`, await p.evaluate(() => document.querySelector('.mc-root').dataset.layout) === 'stacked');
  // U2: select a block far down, then add from the palette strip: the new block must be scrolled into view
  const rootTop = () => p.evaluate(() => Math.round(document.querySelector('.mc-root').getBoundingClientRect().top));
  const top0 = await rootTop();
  const deep = p.locator('.mc-block').nth(6);
  await deep.scrollIntoViewIfNeeded();
  await deep.tap();
  const deepId = await deep.getAttribute('data-id');
  await p.locator('[data-block-type="image"]').scrollIntoViewIfNeeded();
  await p.locator('[data-block-type="image"]').tap();
  await p.waitForTimeout(700);
  const ids = await blockTypes(p);
  const now = await selectedId(p);
  check('palette tap inserts after the selected block', ids.indexOf(now) === ids.indexOf(deepId) + 1);
  check('the new block is scrolled into the viewport', await inView(p.locator(`.mc-block[data-id="${now}"]`), vp.height));
  if (mode === 'light') await shot(p, '08-390-after-palette', 'mobile-390-light-after-add');
  // tap the selected block's + -> bottom sheet, the insertion point stays visible above it
  const plus = p.locator(`.mc-block[data-id="${now}"] > .mc-chrome [data-act="insert"]`);
  check('selected block has a + in its toolbar (touch, no hover needed)', await plus.isVisible());
  await plus.tap();
  await p.waitForTimeout(300);
  const sheet = await p.locator('.mc-ins-pop').evaluate((e) => { const r = e.getBoundingClientRect(); return { sheet: e.classList.contains('mc-ins-sheet'), top: r.top, bottom: r.bottom, w: r.width }; });
  check('opens as a bottom sheet across the width', sheet.sheet && Math.abs(sheet.bottom - vp.height) < 2 && sheet.w === vp.width, sheet);
  const fa = await activeInfo(p);
  check('touch open focuses the dialog, not search (no keyboard over the sheet)', fa.tag !== 'INPUT' && fa.cls.includes('mc-ins-pop'), fa);
  check('sheet is aria-modal and locks background scroll', await p.evaluate(() => document.querySelector('.mc-ins-pop').getAttribute('aria-modal') === 'true' && getComputedStyle(document.querySelector('.mc-main')).overflowY === 'hidden'));
  const anchorBox = await plus.boundingBox();
  check('insertion point visible above the sheet', anchorBox && anchorBox.y >= 0 && anchorBox.y + anchorBox.height <= sheet.top, { anchorBox, sheetTop: sheet.top });
  await shot(p, `09-390-sheet-${mode}`, `mobile-390-${mode}-sheet`);
  const optBox = await p.locator('.mc-ins-opt').first().boundingBox();
  check('options are large touch targets', optBox.height >= 64 && optBox.width >= 88, optBox);
  await p.locator('.mc-ins-opt[data-ins-item="block:button"]').tap();
  await p.waitForTimeout(700);
  const ids2 = await blockTypes(p);
  const now2 = await selectedId(p);
  check('sheet tap inserts after the anchor block', ids2.indexOf(now2) === ids2.indexOf(now) + 1);
  check('inserted block is in view', await inView(p.locator(`.mc-block[data-id="${now2}"]`), vp.height));
  // search in Japanese on the phone
  await p.locator(`.mc-block[data-id="${now2}"] > .mc-chrome [data-act="insert"]`).tap();
  await p.locator('.mc-ins-input').tap();
  await p.keyboard.type('しゃしん');
  check('ja reading "しゃしん" finds 画像', await p.locator('.mc-ins-opt.on').getAttribute('data-ins-item') === 'block:image');
  if (mode === 'light') await shot(p, '10-390-search-ja', 'mobile-390-light-search-ja');
  await p.locator('.mc-ins-x').tap();
  check('the editor itself never shifted inside the host page (no scrollIntoView on host containers)', (await rootTop()) === top0, { top0, now: await rootTop() });
  check('close button closes the sheet and unlocks scroll', !(await popOpen(p)) && await p.locator('.mc-ins-backdrop').count() === 0 && await p.evaluate(() => getComputedStyle(document.querySelector('.mc-main')).overflowY !== 'hidden'));
  check('no horizontal page scroll at 390', !(await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 4b. with the properties bottom sheet (#35) and touch drags
section = 'sheets';
{
  const vp = { width: 390, height: 844 };
  const { p, ctx, errors } = await fresh({ vp, touch: true });
  const sheetState = () => p.evaluate(() => document.querySelector('.mc-root').dataset.sheet ?? null);
  const blk = p.locator('.mc-block').nth(1);
  await blk.scrollIntoViewIfNeeded();
  await blk.tap();
  await p.waitForTimeout(450);
  const s0 = await sheetState();
  check('selecting a block raises the properties sheet', s0 === 'half' || s0 === 'full', s0);
  const plus = p.locator('.mc-block.selected > .mc-chrome [data-act="insert"]');
  const plusKey = await plus.getAttribute('data-ins');
  await plus.tap();
  await p.waitForTimeout(350);
  const g = await p.evaluate(() => {
    const pop = document.querySelector('.mc-ins-pop'), panel = document.querySelector('.mc-panel'), root = document.querySelector('.mc-root');
    const pr = pop.getBoundingClientRect(), sr = panel.getBoundingClientRect(), rr = root.getBoundingClientRect();
    const x = pr.left + pr.width / 2, y = Math.max(pr.top, sr.top) + 20; // a point where both sheets overlap
    const hit = document.elementFromPoint(x, y);
    return { sheet: pop.classList.contains('mc-ins-sheet'), onTop: !!hit?.closest('.mc-ins-pop'), bottomGap: Math.round(rr.bottom - pr.bottom), inPop: !!document.activeElement?.closest('.mc-ins-pop'),
      popInert: !!pop.closest('[inert]'), z: [getComputedStyle(pop).zIndex, getComputedStyle(panel).zIndex] };
  });
  check('inserter sheet is drawn above the properties sheet', g.sheet && g.onTop, g);
  check('inserter sheet sits on the editor bottom edge', Math.abs(g.bottomGap) <= 1, g);
  check('focus is inside the inserter (not inert)', g.inPop && !g.popInert, g);
  check('the properties sheet keeps its state under the inserter', (await sheetState()) === s0);
  await shot(p, '09-390-two-sheets', null);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(200);
  const back = await activeInfo(p);
  check('Esc closes the inserter first; the properties sheet is untouched', !(await popOpen(p)) && (await sheetState()) === s0, { s: await sheetState() });
  check('focus returns to the toolbar + after Esc', back.ins === plusKey, back);
  check('no page errors (sheets)', errors.length === 0, errors);
  await ctx.close();
}
{
  // touch drag (dnd.ts mc:dragstart / mc:dragend) closes the inserter and keeps every + inert until the drop, pointer moves included
  const { p, ctx, errors } = await fresh({ vp: { width: 1000, height: 768 }, touch: true });
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const order = () => p.evaluate(() => Array.from(document.querySelectorAll('.mc-block')).map((e) => e.dataset.id));
  const a = p.locator('.mc-block').nth(2);
  await a.scrollIntoViewIfNeeded();
  await a.tap();
  await p.waitForTimeout(300);
  await p.locator('.mc-block.selected > .mc-chrome [data-act="insert"]').tap();
  await p.waitForTimeout(300);
  check('touch (1000px): popover open', await popOpen(p));
  const o0 = await order();
  const src = await p.locator('.mc-block').nth(0).boundingBox();
  const dst = await p.locator('.mc-block').nth(3).boundingBox();
  const sx = src.x + src.width / 2, sy = src.y + src.height / 2;
  await touch('touchStart', sx, sy);
  await p.waitForTimeout(550);
  const ty = dst.y + dst.height * 0.8;
  for (let i = 1; i <= 10; i++) { await touch('touchMove', sx, sy + (ty - sy) * i / 10); await p.waitForTimeout(30); }
  const during = await p.evaluate(() => {
    const root = document.querySelector('.mc-root');
    const strip = document.querySelector('.mc-block .mc-ins-after .mc-ins-btn');
    return { lifted: !!document.querySelector('.mc-lifted'), dragging: root.classList.contains('mc-ins-dragging'), pe: getComputedStyle(strip).pointerEvents, pop: !!document.querySelector('.mc-ins-pop') };
  });
  check('touch drag: the inserter is closed', !during.pop, during);
  check('touch drag: every + is inert while the finger moves', during.lifted && during.dragging && during.pe === 'none', during);
  await touch('touchEnd');
  await p.waitForTimeout(300);
  const o1 = await order();
  check('touch drag: the block moved', JSON.stringify(o1) !== JSON.stringify(o0), o1.slice(0, 5));
  check('touch drag end: the + controls work again', !(await p.evaluate(() => document.querySelector('.mc-root').classList.contains('mc-ins-dragging'))));
  check('no page errors (touch drag)', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 5. screenshots for the docs (desktop dark, ja)
section = 'shots';
{
  const { p, ctx } = await fresh({ q: '?lang=ja&mode=dark', locale: 'ja-JP' });
  const a = p.locator('.mc-block').nth(2);
  await edgeOpen(p, a);
  await shot(p, '11-desktop-dark-popover', 'desktop-dark-popover');
  await p.keyboard.type('列');
  await shot(p, '12-desktop-dark-search', 'desktop-dark-search-ja');
  check('dark popover uses the panel colour', await p.locator('.mc-ins-pop').evaluate((e) => getComputedStyle(e).backgroundColor !== 'rgb(255, 255, 255)'));
  await ctx.close();
}

await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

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
  const btn = anchor.locator(':scope > .mc-ins-after .mc-ins-btn');
  check('+ after appears on hover', await btn.evaluate((e) => getComputedStyle(e).opacity === '1'));
  check('+ before appears on the first block of a column only', await p.locator('.mc-block').nth(1).locator(':scope > .mc-ins-before').count() === 1 && await p.locator('.mc-block').nth(2).locator(':scope > .mc-ins-before').count() === 0);
  await shot(p, '01-hover-plus', 'desktop-light-hover');
  let prev = anchorId;
  for (const type of BLOCKS) {
    const a = p.locator(`.mc-block[data-id="${prev}"]`);
    await a.hover();
    await a.locator(':scope > .mc-ins-after .mc-ins-btn').click();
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
  // + row band, every column count 1..4, via the Row layouts tab
  for (const ratio of ['1', '1:1', '1:1:1', '1:1:1:1']) {
    const row = p.locator('.mc-row').first();
    const rowsBefore = await p.locator('.mc-row').count();
    await row.scrollIntoViewIfNeeded();
    const band = row.locator(':scope > .mc-ins-after .mc-ins-band');
    const bb = await band.boundingBox();
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    if (ratio === '1') await shot(p, '03-row-band-hover', 'desktop-light-row-band');
    await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2);
    check(`row band opens on the Row layouts tab (${ratio})`, await p.locator('.mc-ins-tab.on').getAttribute('data-ins-tab') === 'rows');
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
  await p.locator('.mc-block').first().hover();
  await p.locator('.mc-block').first().locator(':scope > .mc-ins-after .mc-ins-btn').click();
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
  guard = 0;
  while (!((await activeInfo(p)).ins ?? '').startsWith('after|') && guard++ < 15) await p.keyboard.press('Tab');
  const a = await activeInfo(p);
  check('Tab reaches the selected block\'s + (after)', a.ins === `after|${sel}`, a);
  check('the focused + is visible', await p.evaluate(() => getComputedStyle(document.activeElement).opacity === '1'));
  // Enter opens with focus in search; Esc closes and returns focus
  await p.keyboard.press('Enter');
  check('Enter opens the popover, focus in search', await popOpen(p) && (await activeInfo(p)).tag === 'INPUT');
  await p.keyboard.press('Escape');
  const back = await activeInfo(p);
  check('Esc closes and returns focus to the + button', !(await popOpen(p)) && back.ins === `after|${sel}`, back);
  check('Esc in the popover does not deselect', (await selectedId(p)) === sel);
  // every block type by typed search + Enter (EN names, JA names, readings and a fuzzy typo)
  const queries = { text: 'paragraph', heading: '見出し', image: 'imge', button: 'ボタン', divider: 'くぎり', spacer: 'よはく', html: 'html' };
  for (const [type, q] of Object.entries(queries)) {
    const s0 = await selectedId(p);
    // focus is on the previously inserted block: Tab to its "+ after"
    guard = 0;
    while (!((await activeInfo(p)).ins ?? '').startsWith('after|') && guard++ < 15) await p.keyboard.press('Tab');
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
    if (type === 'text') { await p.keyboard.press('Escape'); } // leave text editing (Esc deselects -> focus stays on block)
    if (type === 'text') { await p.keyboard.press('Enter'); } // re-select the focused block
  }
  // arrows: tabs -> rows, ArrowDown into the grid, arrows across the grid, Enter
  guard = 0;
  while (!((await activeInfo(p)).ins ?? '').startsWith('after|') && guard++ < 15) await p.keyboard.press('Tab');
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
  const plus = p.locator(`.mc-block[data-id="${now}"] > .mc-ins-after .mc-ins-btn`);
  check('selected block shows its + without hover (touch)', await plus.evaluate((e) => getComputedStyle(e).opacity === '1'));
  const hit = await plus.evaluate((e) => { const r = e.getBoundingClientRect(); const a = getComputedStyle(e, '::after'); return { w: r.width - 2 * parseFloat(a.left || '0'), h: r.height - 2 * parseFloat(a.top || '0') }; });
  check('+ touch target >= 44px', hit.w >= 44 && hit.h >= 44, hit);
  await plus.tap();
  await p.waitForTimeout(300);
  const sheet = await p.locator('.mc-ins-pop').evaluate((e) => { const r = e.getBoundingClientRect(); return { sheet: e.classList.contains('mc-ins-sheet'), top: r.top, bottom: r.bottom, w: r.width }; });
  check('opens as a bottom sheet across the width', sheet.sheet && Math.abs(sheet.bottom - vp.height) < 2 && sheet.w === vp.width, sheet);
  check('touch open does not focus search (no keyboard over the sheet)', (await activeInfo(p)).tag !== 'INPUT');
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
  await p.locator(`.mc-block[data-id="${now2}"] > .mc-ins-after .mc-ins-btn`).tap();
  await p.locator('.mc-ins-input').tap();
  await p.keyboard.type('しゃしん');
  check('ja reading "しゃしん" finds 画像', await p.locator('.mc-ins-opt.on').getAttribute('data-ins-item') === 'block:image');
  if (mode === 'light') await shot(p, '10-390-search-ja', 'mobile-390-light-search-ja');
  await p.locator('.mc-ins-x').tap();
  check('close button closes the sheet', !(await popOpen(p)) && await p.locator('.mc-ins-backdrop').count() === 0);
  check('no horizontal page scroll at 390', !(await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 5. screenshots for the docs (desktop dark, ja)
section = 'shots';
{
  const { p, ctx } = await fresh({ q: '?lang=ja&mode=dark', locale: 'ja-JP' });
  const a = p.locator('.mc-block').nth(2);
  await a.hover();
  await a.locator(':scope > .mc-ins-after .mc-ins-btn').click();
  await shot(p, '11-desktop-dark-popover', 'desktop-dark-popover');
  await p.keyboard.type('列');
  await shot(p, '12-desktop-dark-search', 'desktop-dark-search-ja');
  check('dark popover uses the panel colour', await p.locator('.mc-ins-pop').evaluate((e) => getComputedStyle(e).backgroundColor !== 'rgb(255, 255, 255)'));
  await ctx.close();
}

await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

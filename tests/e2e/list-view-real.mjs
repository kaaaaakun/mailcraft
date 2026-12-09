// Real-browser checks for the list view (1-6): tree rendering, selection sync both ways, keyboard-only operation (WAI-ARIA tree),
// Alt+Shift move + undo, real mouse drag reorder in the tree, status-bar breadcrumb, and the compact / stacked layouts.
// NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4191/] [CHROME=/path] node tests/e2e/list-view-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` + `npm run build && npx vite preview --outDir dist-demo --port 4191`)
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const OUT = process.env.OUT ?? '/tmp/mailcraft-list-view'; mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL ?? 'http://localhost:4191/';
const CHROME = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: CHROME });
let fails = 0;
const check = (name, ok, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); if (!ok) fails++; };
const page = async (vp, q = '') => {
  const ctx = await b.newContext({ viewport: vp, locale: q.includes('lang=ja') ? 'ja-JP' : 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => check('no page error', false, e.message));
  // (try: Playwright also runs init scripts in the sandboxed preview iframe (1-5), where localStorage throws)
  await p.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); } catch {} });
  await p.goto(BASE + q); await p.waitForTimeout(250);
  return p;
};
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
const focusedId = (p) => p.evaluate(() => document.activeElement?.closest('[role=treeitem]')?.dataset.id ?? null);
const focusedLabel = (p) => p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);
const selectedId = (p) => p.evaluate(() => document.querySelector('.mc-canvas .selected')?.dataset.id ?? null);
const crumbs = (p) => p.$$eval('.mc-statusbar .mc-crumb', (els) => els.map((e) => e.firstChild.textContent).join(' › ')); // (first text node: the column crumb also has a visually hidden description)
const rowIds = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.mc-canvas .mc-row')).map((r) => r.dataset.id));
const treeIds = (p) => p.$$eval('.mc-lv [role=treeitem]', (els) => els.map((e) => e.dataset.id));

// ---------- 1 wide: open, names, selection sync ----------
let p = await page({ width: 1400, height: 900 });
await p.click('.mc-tab[data-tab=list]');
check('list tab opens a tree', await p.isVisible('.mc-lv [role=tree]'));
const labels = await p.$$eval('.mc-lv [role=treeitem]', (els) => els.map((e) => e.getAttribute('aria-label')));
check('rows / columns / blocks are named', labels[0].startsWith('Row 1') && labels.some((l) => /^Column 1/.test(l)) && labels.some((l) => /^(Text|Heading|Button|Image): ./.test(l)), labels.slice(0, 6).join(' | '));
check('tree contains every canvas block', (await p.$$eval('.mc-lv [data-kind=block]', (e) => e.length)) === (await p.$$eval('.mc-canvas .mc-block', (e) => e.length)));
check('statusbar shows Body when nothing is selected', (await crumbs(p)) === 'Body');
await shot(p, '01-wide-list');

// tree -> canvas
const firstBtn = await p.$eval('.mc-lv [data-kind=block][aria-label^="Button"]', (e) => e.dataset.id);
await p.click(`.mc-lv [data-id="${firstBtn}"] > .mc-lv-line`);
check('click in tree selects block on canvas', (await selectedId(p)) === firstBtn);
check('focus stays in tree after click', (await focusedId(p)) === firstBtn);
const crumbTxt = await crumbs(p);
check('breadcrumb Body › Row n › Column n › Button', /^Body › Row \d+ › Column \d+ › Button$/.test(crumbTxt), crumbTxt);
check('selected canvas block is in view', await p.evaluate((id) => { const r = document.querySelector(`.mc-canvas [data-id="${id}"]`).getBoundingClientRect(); const w = document.querySelector('.mc-canvas-wrap').getBoundingClientRect(); return r.top >= w.top - 1 && r.top < w.bottom; }, firstBtn));
await shot(p, '02-wide-selected-button');

// canvas -> tree
const lastBlock = await p.$$eval('.mc-canvas .mc-block', (els) => els[els.length - 1].dataset.id);
await p.click(`.mc-canvas .mc-block[data-id="${lastBlock}"]`, { position: { x: 5, y: 5 } });
check('canvas click marks tree node selected', await p.$eval(`.mc-lv [data-id="${lastBlock}"]`, (e) => e.getAttribute('aria-selected') === 'true'));
check('selected node scrolled into the tree viewport', await p.evaluate((id) => { const n = document.querySelector(`.mc-lv [data-id="${id}"] > .mc-lv-line`).getBoundingClientRect(); const s = document.querySelector('.mc-sidebar .mc-panel-scroll').getBoundingClientRect(); return n.top >= s.top - 1 && n.bottom <= s.bottom + 1; }, lastBlock));

// breadcrumb row crumb selects the row
await p.click('.mc-statusbar [data-crumb=row]');
check('row crumb selects the parent row', (await p.evaluate(() => document.querySelector('.mc-canvas .mc-row.selected')?.dataset.id ?? null)) !== null && /^Body › Row \d+$/.test(await crumbs(p)), await crumbs(p));
await p.click('.mc-statusbar [data-crumb=body]');
check('body crumb clears the selection', (await selectedId(p)) === null && (await crumbs(p)) === 'Body');
await p.context().close();

// ---------- 2 keyboard only ----------
p = await page({ width: 1400, height: 900 });
await p.click('.mc-toolbar', { position: { x: 2, y: 2 } }); // a neutral start point in the editor
await p.focus('.mc-tab[data-tab=content]');
await p.keyboard.press('End'); // tabs: jump to List view
check('keyboard: End activates the List view tab', await p.$eval('.mc-tab[data-tab=list]', (e) => e.getAttribute('aria-selected') === 'true'));
await p.keyboard.press('Tab'); // into the tab panel: first focusable is the close button (hidden in wide) or the tree
let guard = 0;
while (!(await focusedId(p)) && guard++ < 5) await p.keyboard.press('Tab');
const rows0 = await rowIds(p);
check('keyboard: Tab reaches the tree (first row)', (await focusedId(p)) === rows0[0], await focusedId(p));
await p.keyboard.press('ArrowDown');
check('ArrowDown -> column', /^Column 1/.test(await focusedLabel(p) ?? ''), await focusedLabel(p));
await p.keyboard.press('ArrowLeft'); // open column: collapse first (APG)
check('ArrowLeft on an open column collapses it', /^Column 1/.test(await focusedLabel(p) ?? '') && (await p.evaluate(() => document.activeElement.getAttribute('aria-expanded'))) === 'false');
await p.keyboard.press('ArrowLeft'); // closed column -> parent row
check('ArrowLeft on closed child -> parent', (await focusedId(p)) === rows0[0]);
await p.keyboard.press('ArrowLeft'); // collapse row
check('ArrowLeft collapses', await p.$eval(`.mc-lv [data-id="${rows0[0]}"]`, (e) => e.getAttribute('aria-expanded') === 'false'));
await p.keyboard.press('ArrowDown');
check('ArrowDown skips collapsed children -> row 2', (await focusedId(p)) === rows0[1]);
await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowRight');
check('ArrowRight expands', await p.$eval(`.mc-lv [data-id="${rows0[0]}"]`, (e) => e.getAttribute('aria-expanded') === 'true'));
await p.keyboard.press('End');
const lastVisible = await p.$$eval('.mc-lv [role=treeitem]', (els) => els.filter((e) => !e.parentElement.closest('[aria-expanded=false]')).pop().dataset.id);
check('End -> last visible node', (await focusedId(p)) === lastVisible);
await p.keyboard.press('Home');
check('Home -> first node', (await focusedId(p)) === rows0[0]);
check('arrows did not change the selection', (await selectedId(p)) === null);
// go to the 2nd row and select it with Enter
await p.keyboard.press('ArrowDown'); // col
// walk down until row 2
for (let i = 0; i < 20 && (await focusedId(p)) !== rows0[1]; i++) await p.keyboard.press('ArrowDown');
await p.keyboard.press('Enter');
check('Enter selects the row on the canvas', (await selectedId(p)) === rows0[1]);
check('Enter keeps focus in the tree', (await focusedId(p)) === rows0[1]);
await shot(p, '03-keyboard-row-selected');
// Alt+Shift+Up moves row 2 above row 1
await p.keyboard.press('Alt+Shift+ArrowUp');
const rows1 = await rowIds(p);
check('Alt+Shift+ArrowUp moves the row up', rows1[0] === rows0[1] && rows1[1] === rows0[0], rows1.slice(0, 2).join(','));
check('focus follows the moved node', (await focusedId(p)) === rows0[1]);
check('tree order follows', (await treeIds(p)).indexOf(rows0[1]) < (await treeIds(p)).indexOf(rows0[0]));
await p.keyboard.press('Alt+Shift+ArrowUp'); // at the top: no-op
check('no-op at the top edge', (await rowIds(p))[0] === rows0[1]);
await p.keyboard.press('Control+z');
check('Ctrl+Z from the tree undoes the move', (await rowIds(p)).join() === rows0.join());
// a block: Right into the row, Enter selects a block, Alt+Shift+Down moves it within its column (when it has a next sibling)
const col = await p.evaluate(() => { for (const c of document.querySelectorAll('.mc-canvas .mc-col')) if (c.querySelectorAll(':scope > .mc-block').length >= 2) return { col: c.dataset.col, ids: Array.from(c.querySelectorAll(':scope > .mc-block')).map((b) => b.dataset.id) }; return null; });
if (col) {
  await p.focus(`.mc-lv [data-id="${col.ids[0]}"]`);
  await p.keyboard.press('Enter');
  check('Enter selects a block (focus stays in tree, not the text editable)', (await selectedId(p)) === col.ids[0] && (await focusedId(p)) === col.ids[0]);
  await p.keyboard.press('Alt+Shift+ArrowDown');
  const after = await p.evaluate((c) => Array.from(document.querySelector(`.mc-canvas .mc-col[data-col="${c}"]`).querySelectorAll(':scope > .mc-block')).map((b) => b.dataset.id), col.col);
  check('Alt+Shift+ArrowDown moves the block down', after[0] === col.ids[1] && after[1] === col.ids[0], after.join(','));
  await p.keyboard.press('Control+z');
  await p.keyboard.press('Escape');
  check('Escape in tree deselects and keeps focus in tree', (await selectedId(p)) === null && (await focusedId(p)) === col.ids[0]);
}
// breadcrumb by keyboard: select a block via the tree, then Shift+Tab... just Tab into the status bar
await p.focus(`.mc-lv [data-kind=block]`);
await p.keyboard.press('Enter');
await p.focus('.mc-statusbar [data-crumb=row]');
await p.keyboard.press('Enter');
check('keyboard: row crumb (Enter) selects the row and keeps focus on the crumb', (await p.evaluate(() => document.querySelector('.mc-canvas .mc-row.selected') !== null)) && (await p.evaluate(() => document.activeElement?.dataset.crumb)) === 'row');
await p.context().close();

// ---------- 3 mouse drag in the tree ----------
p = await page({ width: 1400, height: 900 });
await p.click('.mc-tab[data-tab=list]');
const r0 = await rowIds(p);
const undoOff = () => p.evaluate(() => document.querySelector('.mc-toolbar button[title^="Undo"]').disabled);
// a no-op drop (row 1 onto the top half of row 2) changes nothing and adds no undo step
const r2b = await (await p.$(`.mc-lv [data-id="${r0[1]}"] > .mc-lv-line`)).boundingBox();
check('no undo step before drags', await undoOff());
await p.dragAndDrop(`.mc-lv [data-id="${r0[0]}"] > .mc-lv-line`, `.mc-lv [data-id="${r0[1]}"] > .mc-lv-line`, { sourcePosition: { x: 30, y: 8 }, targetPosition: { x: 30, y: 2 } });
await p.waitForTimeout(150);
check('no-op tree drop: order unchanged and no undo step', (await rowIds(p)).join() === r0.join() && await undoOff(), String(r2b.height));
const src = await p.$(`.mc-lv [data-id="${r0[2]}"] > .mc-lv-line`);
await src.scrollIntoViewIfNeeded();
const sb = await src.boundingBox();
await p.dragAndDrop(`.mc-lv [data-id="${r0[2]}"] > .mc-lv-line`, `.mc-lv [data-id="${r0[0]}"] > .mc-lv-line`, { sourcePosition: { x: 30, y: sb.height / 2 }, targetPosition: { x: 30, y: 3 } });
await p.waitForTimeout(150);
const r1 = await rowIds(p);
check('drag row 3 before row 1 in the tree', r1[0] === r0[2] && r1.length === r0.length, r1.slice(0, 3).join(','));
check('dragged row selected', (await selectedId(p)) === r0[2]);
check('no stale drop indicator', (await p.$$('.mc-lv [data-drop]')).length === 0);
// a block into another column
const blocks = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-canvas .mc-block')).map((b) => ({ id: b.dataset.id, col: b.closest('.mc-col').dataset.col })));
const a = blocks[0];
const z = blocks.find((x) => x.col !== a.col);
const zb = await (await p.$(`.mc-lv [data-id="${z.id}"] > .mc-lv-line`)).boundingBox();
await p.dragAndDrop(`.mc-lv [data-id="${a.id}"] > .mc-lv-line`, `.mc-lv [data-id="${z.id}"] > .mc-lv-line`, { sourcePosition: { x: 40, y: 8 }, targetPosition: { x: 40, y: zb.height - 3 } });
await p.waitForTimeout(150);
const moved = await p.evaluate((id) => document.querySelector(`.mc-canvas .mc-block[data-id="${id}"]`).closest('.mc-col').dataset.col, a.id);
check('drag block into another column (after target)', moved === z.col);
await shot(p, '04-after-drags');
await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z');
check('undo restores both drags', (await rowIds(p)).join() === r0.join() && (await p.evaluate((id) => document.querySelector(`.mc-canvas .mc-block[data-id="${id}"]`).closest('.mc-col').dataset.col, a.id)) === a.col);
await p.context().close();

// ---------- 4 compact: overlay, canvas width unchanged ----------
p = await page({ width: 1000, height: 820 });
check('compact layout', (await p.evaluate(() => document.querySelector('.mc-root').dataset.layout)) === 'compact');
const wrapBefore = await p.$eval('.mc-canvas-wrap', (e) => e.getBoundingClientRect().width);
await p.click('.mc-tab[data-tab=list]');
await p.waitForTimeout(100);
const wrapAfter = await p.$eval('.mc-canvas-wrap', (e) => e.getBoundingClientRect().width);
check('compact: list view does not shrink the canvas', Math.abs(wrapBefore - wrapAfter) < 1, `${wrapBefore} -> ${wrapAfter}`);
const ov = await p.$eval('.mc-sidebar .mc-panel-scroll', (e) => { const r = e.getBoundingClientRect(); return { w: r.width, pos: getComputedStyle(e).position }; });
check('compact: list view is an overlay with a readable width', ov.pos === 'absolute' && ov.w >= 240, JSON.stringify(ov));
// select a block in the right-most column of the 3-column row: it must end up clear of the overlay
const farId = await p.evaluate(() => { const row = Array.from(document.querySelectorAll('.mc-canvas .mc-row')).find((r) => r.querySelectorAll('.mc-col').length >= 3); return row.querySelectorAll('.mc-col')[2].querySelector('.mc-block').dataset.id; });
const nearId = await p.$eval('.mc-canvas .mc-block', (e) => e.dataset.id);
const clear = (id, whole = true) => p.evaluate(([id, whole]) => { const o = document.querySelector('.mc-sidebar .mc-panel-scroll').getBoundingClientRect(); const w = document.querySelector('.mc-canvas-wrap').getBoundingClientRect(); const b = document.querySelector(`.mc-canvas [data-id="${id}"]`).getBoundingClientRect(); return b.left >= o.right - 1 && (!whole || b.right <= w.right + 1) && b.top >= w.top - 1 && b.top < w.bottom; }, [id, whole]);
const canvasW = await p.$eval('.mc-canvas', (e) => e.getBoundingClientRect().width);
check('compact: email keeps its width while the overlay is open', canvasW >= 590, String(canvasW));
await p.click(`.mc-lv [data-id="${farId}"] > .mc-lv-line`);
check('compact: selecting works', (await selectedId(p)) === farId);
check('compact: block selected from the tree (right column) is visible beside the overlay', await clear(farId));
await shot(p, '05-compact-overlay');
await p.click(`.mc-lv [data-id="${nearId}"] > .mc-lv-line`);
check('compact: full-width block selected from the tree starts right of the overlay (scrolled back)', await clear(nearId, false));
await shot(p, '05b-compact-overlay-left');
await p.focus('.mc-lv [role=treeitem][tabindex="0"]');
await p.keyboard.press('Escape');
check('compact: Escape closes the overlay, focus on the List view tab', !(await p.isVisible('.mc-lv [role=tree]')) && (await p.evaluate(() => document.activeElement?.dataset.tab)) === 'list');
await p.click('.mc-tab[data-tab=list]');
await p.click('.mc-lv-close');
check('compact: close button closes', !(await p.isVisible('.mc-lv [role=tree]')));
await p.click('.mc-tab[data-tab=list]');
await p.focus('.mc-lv-close');
await p.keyboard.press('Escape');
check('compact: Escape on the × button closes', !(await p.isVisible('.mc-lv [role=tree]')) && (await p.evaluate(() => document.activeElement?.dataset.tab)) === 'list');
await p.click('.mc-tab[data-tab=list]');
const vis = await p.$$eval('.mc-canvas .mc-block', (els) => els.map((e) => e.dataset.id));
await p.click(`.mc-canvas .mc-block[data-id="${vis[1]}"]`, { position: { x: 5, y: 5 } });
check('compact: clicking the canvas closes the overlay (and selects)', !(await p.isVisible('.mc-lv [role=tree]')) && (await selectedId(p)) === vis[1]);
check('compact: closed overlay restores the centered canvas', await p.evaluate(() => getComputedStyle(document.querySelector('.mc-canvas-wrap')).justifyContent === 'center'));
await p.context().close();

// ---------- 5 stacked (390px): short scrolling tree, no horizontal page scroll ----------
p = await page({ width: 390, height: 820 }, '?lang=ja');
await p.click('.mc-tab[data-tab=list]');
await p.waitForTimeout(100);
const st = await p.$eval('.mc-sidebar', (e) => e.getBoundingClientRect().height);
check('stacked: list view height is capped', st <= 300, String(st));
check('stacked: no page h-scroll', !(await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)));
check('stacked: ja names', /^行 1/.test(await p.$eval('.mc-lv [role=treeitem]', (e) => e.getAttribute('aria-label'))));
await p.click('.mc-lv [data-kind=block] > .mc-lv-line');
check('stacked: ja breadcrumb', /^メール全体 › 行 \d+ › 列 \d+ › /.test(await crumbs(p)), await crumbs(p));
await shot(p, '06-stacked-390-ja');
// selecting on the canvas far below must not scroll the page back up to the tree (the tree scrolls on its own)
const lastId = await p.$$eval('.mc-canvas .mc-block', (els) => els[els.length - 1].dataset.id);
await p.$eval(`.mc-canvas .mc-block[data-id="${lastId}"]`, (e) => e.scrollIntoView({ block: 'center' }));
const mainTop = await p.$eval('.mc-main', (e) => e.scrollTop);
await p.click(`.mc-canvas .mc-block[data-id="${lastId}"]`, { position: { x: 5, y: 5 } });
await p.waitForTimeout(100);
// (1-8: at 390px the properties panel is a bottom sheet that rises on selection; the page may then scroll only to keep the
// selected block above the sheet, never back up to the tree)
if (await p.evaluate(() => !!document.querySelector('.mc-root').dataset.sheet)) {
  check('stacked: canvas selection does not scroll back to the tree; the block stays visible above the sheet', await p.evaluate(({ id, top }) => {
    const b = document.querySelector(`.mc-canvas .mc-block[data-id="${id}"]`).getBoundingClientRect();
    const s = document.querySelector('.mc-panel').getBoundingClientRect();
    return document.querySelector('.mc-main').scrollTop >= top - 2 && b.top < s.top;
  }, { id: lastId, top: mainTop }));
} else check('stacked: canvas selection keeps the page scroll', Math.abs((await p.$eval('.mc-main', (e) => e.scrollTop)) - mainTop) < 2);
check('stacked: tree revealed the node inside its own scroller', await p.evaluate((id) => { const n = document.querySelector(`.mc-lv [data-id="${id}"] > .mc-lv-line`).getBoundingClientRect(); const s = document.querySelector('.mc-sidebar .mc-panel-scroll').getBoundingClientRect(); return n.top >= s.top - 1 && n.bottom <= s.bottom + 1; }, lastId));
await p.context().close();

// ---------- 6 preview hides the status bar ----------
p = await page({ width: 1400, height: 900 });
check('status bar visible while editing', await p.isVisible('.mc-statusbar'));
await p.click('.mc-toolbar [data-act=preview], .mc-toolbar button[title*="review"]').catch(() => {});
await p.waitForTimeout(100);
if (await p.evaluate(() => document.querySelector('.mc-root').classList.contains('mc-previewing'))) check('status bar hidden in preview', !(await p.isVisible('.mc-statusbar')));
// 1-5: Preview is a dialog over the whole editor; the status bar stays behind it, inert
if (await p.locator('.mc-pv').count()) check('status bar covered and inert behind the preview dialog', await p.evaluate(() => !!document.querySelector('.mc-statusbar').closest('[inert]')));
await p.context().close();

await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

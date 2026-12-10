// Real-browser checks for labeled undo history (1-3): undo / redo tooltips + accessible names, the History popover (mouse and
// keyboard only), jumping to any step, coalesced typing, the 100-step cap through the UI, ja labels and narrow layouts.
// NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4192/] [CHROME=/path] node tests/e2e/history-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` + `npm run build && npx vite preview --outDir dist-demo --port 4192`)
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const OUT = process.env.OUT ?? '/tmp/mailcraft-history'; mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL ?? 'http://localhost:4192/';
const CHROME = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: CHROME });
let fails = 0;
const log = [];
const check = (name, ok, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); log.push({ ts: new Date().toISOString(), name, ok, info }); if (!ok) fails++; };
const page = async (vp, q = '') => {
  const ctx = await b.newContext({ viewport: vp, locale: q.includes('lang=ja') ? 'ja-JP' : 'en-US' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => check('no page error', false, e.message));
  await p.addInitScript(() => localStorage.removeItem('mailcraft-demo-design'));
  // autosave + versions (1-9) off: these checks read the design the demo writes on every change, and the History popover without Versions
  await p.goto(BASE + q + (q.includes('?') ? '&' : '?') + 'autosave=0'); await p.waitForTimeout(250);
  return p;
};
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
const attr = (p, sel, a) => p.$eval(sel, (e, a) => e.getAttribute(a), a);
const blockTypes = (p) => p.$$eval('.mc-canvas .mc-block', (els) => els.length);
const options = (p) => p.$$eval('.mc-history [role=option] .mc-history-label', (els) => els.map((e) => e.textContent));

// ---------- 1 mouse: labels on undo / redo, popover, jump ----------
let p = await page({ width: 1400, height: 900 });
check('undo starts unlabeled and disabled', (await attr(p, '[data-action=undo]', 'aria-label')) === 'Undo' && await p.$eval('[data-action=undo]', (e) => e.disabled));
check('history button disabled with no steps', await p.$eval('[data-action=history]', (e) => e.disabled));
const n0 = await blockTypes(p);
await p.click('[data-block-type=button]');
check('palette add -> "Undo: Add button"', (await attr(p, '[data-action=undo]', 'aria-label')) === 'Undo: Add button');
check('tooltip has the shortcut', (await attr(p, '[data-action=undo]', 'title')) === 'Undo: Add button (Ctrl+Z)');
// change a color in the panel (selected button): first color input
const color = await p.$('.mc-panel input[type=color]');
if (color) { await color.evaluate((e) => { e.value = '#ff0000'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }); await p.waitForTimeout(100); }
check('panel color -> "Undo: Change color"', (await attr(p, '[data-action=undo]', 'aria-label')) === 'Undo: Change color', await attr(p, '[data-action=undo]', 'aria-label'));
// delete the selected block with the floating toolbar / Delete key
await p.click('.mc-canvas .mc-block.selected', { position: { x: 4, y: 4 } });
await p.keyboard.press('Delete');
check('Delete -> "Undo: Delete button"', (await attr(p, '[data-action=undo]', 'aria-label')) === 'Undo: Delete button', await attr(p, '[data-action=undo]', 'aria-label'));
// type into a text block: one coalesced "Edit text" step
const textId = await p.$eval('.mc-canvas [data-editable]', (e) => e.closest('.mc-block').dataset.id);
await p.click(`.mc-canvas .mc-block[data-id="${textId}"]`);
await p.waitForTimeout(50);
await p.keyboard.press('End');
await p.keyboard.type(' quick', { delay: 30 });
check('typing -> one "Edit text" step', (await attr(p, '[data-action=undo]', 'aria-label')) === 'Undo: Edit text');
await p.keyboard.press('Escape');
await p.click('[data-action=history]');
const opts1 = await options(p);
check('popover lists steps newest first + start', opts1.join('|') === 'Edit text|Delete button|Change color|Add button|Opened design', opts1.join('|'));
check('times shown', (await p.$$eval('.mc-history-time', (els) => els.filter((e) => /\d{1,2}:\d{2}/.test(e.textContent)).length)) === 4);
await shot(p, '01-popover');
await p.click('.mc-history [data-index="1"]');
check('click jumps to "Add button" (3 steps back)', (await blockTypes(p)) === n0 + 1 && (await attr(p, '[data-action=redo]', 'aria-label')) === 'Redo: Change color');
check('undone steps marked, popover still open', (await p.$$('.mc-history .undone')).length === 3 && await p.isVisible('.mc-history'));
await shot(p, '02-jumped');
await p.click('.mc-history [data-index="0"]');
check('jump to start restores the loaded design', (await blockTypes(p)) === n0 && await p.$eval('[data-action=undo]', (e) => e.disabled));
await p.click('.mc-history [data-index="4"]');
check('jump forward to the latest', (await attr(p, '[data-action=undo]', 'aria-label')) === 'Undo: Edit text' && await p.$eval('[data-action=redo]', (e) => e.disabled));
await p.mouse.click(700, 600); // outside
check('outside click closes', !(await p.isVisible('.mc-history')));
await p.context().close();

// ---------- 2 keyboard only ----------
p = await page({ width: 1400, height: 900 });
await p.focus('[data-block-type=divider]'); await p.keyboard.press('Enter');
await p.focus('[data-block-type=spacer]'); await p.keyboard.press('Enter');
await p.focus('[data-action=history]');
await p.keyboard.press('Enter');
check('keyboard: Enter opens, focus on the current step', await p.isVisible('.mc-history') && (await p.evaluate(() => document.activeElement?.getAttribute('aria-selected'))) === 'true');
check('aria-expanded true, aria-haspopup dialog', (await attr(p, '[data-action=history]', 'aria-expanded')) === 'true' && (await attr(p, '[data-action=history]', 'aria-haspopup')) === 'dialog');
await p.keyboard.press('ArrowDown');
await p.keyboard.press('Enter');
check('keyboard: ArrowDown + Enter undoes one step', (await attr(p, '[data-action=redo]', 'aria-label')) === 'Redo: Add spacer');
check('focus stays on the chosen step', (await p.evaluate(() => document.activeElement?.dataset.index)) === '1');
await p.keyboard.press('Home'); await p.keyboard.press(' ');
check('keyboard: Home + Space redoes', (await attr(p, '[data-action=undo]', 'aria-label')) === 'Undo: Add spacer');
await p.keyboard.press('End'); await p.keyboard.press('Enter');
check('keyboard: End + Enter = back to start', await p.$eval('[data-action=undo]', (e) => e.disabled));
await p.keyboard.press('Control+Shift+z');
check('Ctrl+Shift+Z inside the popover redoes and the list follows', (await p.$eval('.mc-history [aria-current=step]', (e) => e.dataset.index)) === '1');
await p.keyboard.press('Escape');
check('Escape closes and returns focus to the History button', !(await p.isVisible('.mc-history')) && (await p.evaluate(() => document.activeElement?.dataset.action)) === 'history');
// Tab out of the popover: closes it and continues with the next toolbar control (never leaves the editor)
await p.keyboard.press('Enter');
await p.keyboard.press('Tab');
const after = await p.evaluate(() => ({ inside: !!document.activeElement?.closest('.mc-root'), tb: !!document.activeElement?.closest('.mc-toolbar'), act: document.activeElement?.dataset.action ?? document.activeElement?.getAttribute('aria-label') }));
check('Tab closes the popover and moves on inside the toolbar', !(await p.isVisible('.mc-history')) && after.inside && after.tb && after.act !== 'history', JSON.stringify(after));
await p.focus('[data-action=history]'); await p.keyboard.press('Enter');
await p.keyboard.press('Shift+Tab');
check('Shift+Tab closes and goes back to Redo', !(await p.isVisible('.mc-history')) && (await p.evaluate(() => document.activeElement?.dataset.action)) === 'redo');
// `?` from the popover: help opens, popover closes, Esc returns to the History button
await p.focus('[data-action=history]'); await p.keyboard.press('Enter');
await p.keyboard.press('?');
await p.waitForTimeout(50);
check('? opens help and closes the popover', !(await p.isVisible('.mc-history')) && await p.isVisible('[data-mc-shortcuts]'));
await p.keyboard.press('Escape');
check('closing help returns to the History button', (await p.evaluate(() => document.activeElement?.dataset.action)) === 'history');
await p.context().close();

// ---------- 3 100-step cap through the UI ----------
p = await page({ width: 1400, height: 900 });
for (let i = 0; i < 105; i++) await p.click('[data-block-type=spacer]');
await p.click('[data-action=history]');
check('100-step cap (100 steps + start)', (await p.$$('.mc-history [role=option]')).length === 101);
await p.context().close();

// ---------- 4 ja + narrow ----------
p = await page({ width: 390, height: 820 }, '?lang=ja');
await p.click('[data-block-type=button]');
check('ja: "元に戻す: ボタンを追加"', (await attr(p, '[data-action=undo]', 'aria-label')) === '元に戻す: ボタンを追加');
await p.click('[data-action=history]');
const box = await p.$eval('.mc-history', (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right }; });
check('390px: popover inside the viewport', box.l >= 0 && box.r <= 390, JSON.stringify(box));
check('390px: no page h-scroll', !(await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)));
await shot(p, '03-stacked-390-ja');
await p.context().close();

// ---------- 5 explicit labels (#41): repeated add, cut / paste, drag swap ----------
p = await page({ width: 1400, height: 900 });
const undoLabel = () => attr(p, '[data-action=undo]', 'aria-label');
await p.click('[data-block-type=divider]');
await p.click('[data-block-type=divider]'); // an identical default block right after the selected one
check('repeated palette add -> "Add divider" (not Duplicate)', (await undoLabel()) === 'Undo: Add divider', await undoLabel());
await p.focus('.mc-canvas .mc-block.selected');
await p.keyboard.press('Control+x');
check('Ctrl+X -> "Undo: Cut divider"', (await undoLabel()) === 'Undo: Cut divider', await undoLabel());
await p.click('.mc-canvas .mc-block >> nth=0');
await p.focus('.mc-canvas .mc-block.selected');
await p.keyboard.press('Control+v');
check('Ctrl+V -> "Undo: Paste divider"', (await undoLabel()) === 'Undo: Paste divider', await undoLabel());
// real mouse drag: select the first block of a column, then drag its neighbour above it in the list view (the selection stays on the first)
const pair = await p.$$eval('.mc-canvas .mc-col', (cols) => {
  const c = cols.find((x) => x.querySelectorAll('.mc-block').length >= 2);
  return c ? Array.from(c.querySelectorAll('.mc-block')).slice(0, 2).map((e) => ({ id: e.dataset.id, name: e.getAttribute('aria-label') })) : [];
});
check('sample has a column with two blocks', pair.length === 2, JSON.stringify(pair));
if (pair.length === 2) {
  await p.click(`.mc-canvas .mc-block[data-id="${pair[0].id}"]`);
  await p.click('.mc-tab[data-tab=list]'); // drag in the list view: any row is draggable, selected or not
  const [la, lz] = pair.map((x) => `.mc-lv [data-id="${x.id}"] > .mc-lv-line`);
  await p.dragAndDrop(lz, la, { sourcePosition: { x: 40, y: 8 }, targetPosition: { x: 40, y: 2 } });
  await p.waitForTimeout(150);
  const order = await p.$$eval('.mc-canvas .mc-block', (els) => els.map((e) => e.dataset.id));
  const swapped = order.indexOf(pair[1].id) < order.indexOf(pair[0].id);
  const label = await undoLabel();
  check('drag swap happened', swapped, JSON.stringify(pair));
  check('drag swap names the dragged block', label === `Undo: Move ${pair[1].name.toLowerCase()}`, `${label} dragged=${pair[1].name} selected=${pair[0].name}`);
}
await shot(p, '04-explicit-labels');
await p.context().close();

// ---------- default demo (autosave + versions on): History is enabled with "Versions…", keyboard path through it ----------
{
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  p = await ctx.newPage();
  p.on('pageerror', (e) => check('no page error', false, e.message));
  await p.addInitScript(() => { try { localStorage.clear(); } catch { /* sandboxed preview frames */ } });
  await p.goto(BASE + '?lang=en'); await p.waitForTimeout(250);
  check('default demo: History enabled before any step (Versions… is there)', !(await p.$eval('[data-action=history]', (e) => e.disabled)));
  await p.focus('[data-action=history]');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.mc-history');
  await p.keyboard.press('Tab');
  check('Tab from the popover reaches "Versions…"', await p.evaluate(() => document.activeElement?.dataset.action === 'versions'));
  await p.keyboard.press('Tab');
  const after = await p.evaluate(() => ({ open: !!document.querySelector('.mc-history:not([hidden])'), inToolbar: !!document.activeElement?.closest('.mc-toolbar') }));
  check('Tab again closes the popover and moves on in the toolbar', !after.open && after.inToolbar, after);
  await p.focus('[data-action=history]');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Tab');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.mc-rv');
  check('Enter on "Versions…" opens the Versions dialog', true);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.mc-rv', { state: 'detached' });
  await ctx.close();
}

await b.close();
writeFileSync(`${OUT}/history-real.jsonl`, log.map((l) => JSON.stringify(l)).join('\n') + '\n');
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

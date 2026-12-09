// Real-browser checks for ROADMAP 1-8 (layout-touch) with touch emulation (hasTouch, isMobile) at 390x844: the properties bottom
// sheet (snap points, swipe / fling, dismiss, inert when full, keyboard), the "add -> select -> change a property" flow without
// scrolling, Pointer Events drag & drop (long press, handle, palette tile, auto-scroll, Esc / outside cancel), and the compact
// palette flyout with a mouse and with touch (drops under the flyout), and the floating text toolbar above the sheet. NOT part of `npm test`. Writes one JSON line per check to $OUT/touch-real.jsonl.
// Usage: OUT=/dir [BASE_URL=http://localhost:4471/] [CHROME=/path] [SHOTS=docs/images/touch] node tests/e2e/touch-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4471`)
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4471/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-touch';
const SHOTS = process.env.SHOTS ?? OUT;
mkdirSync(OUT, { recursive: true }); mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/touch-real.jsonl`; writeFileSync(LOG, '');
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const wait = (p, ms = 150) => p.waitForTimeout(ms);

async function phone(q = '?lang=en', extra = {}) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'en-US', ...extra });
  await ctx.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); } catch {} });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  await p.goto(BASE + q); await p.waitForSelector('.mc-root'); await wait(p, 300);
  const cdp = await ctx.newCDPSession(p);
  /** Raw touch input (Playwright has no touch drag): start / move / end at CSS px. */
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y }] });
  const swipe = async (x0, y0, x1, y1, { hold = 0, steps = 10, stepMs = 16 } = {}) => {
    await touch('touchStart', x0, y0);
    if (hold) await wait(p, hold);
    for (let i = 1; i <= steps; i++) { await touch('touchMove', x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await wait(p, stepMs); }
    await touch('touchEnd');
    await wait(p, 300);
  };
  return { p, ctx, touch, swipe };
}
const sheet = (p) => p.evaluate(() => document.querySelector('.mc-root').dataset.sheet ?? null);
const view = (p) => p.evaluate(() => document.querySelector('.mc-panel').dataset.view);
const order = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.mc-block')).map((e) => e.dataset.id));
const rectOf = (p, sel) => p.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: r.height } : null; }, sel);
const mainScroll = (p) => p.evaluate(() => document.querySelector('.mc-main').scrollTop);
const hscroll = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

// ---------------------------------------------------------------- 1 the 390px flow: add -> select -> change a property
{
  const { p, ctx } = await phone();
  check('1 stacked layout with a bottom sheet at 390px', await p.evaluate(() => document.querySelector('.mc-root').dataset.layout) === 'stacked' && await sheet(p) === 'peek');
  check('1 no horizontal page scroll', !(await hscroll(p)));
  const peek = await rectOf(p, '.mc-panel');
  check('1 peek sheet: a short strip at the bottom with the panel title', peek.h <= 80 && peek.bottom >= 843 && await p.isVisible('.mc-panel .mc-panel-title'), peek);
  await p.screenshot({ path: `${SHOTS}/01-phone-peek.png` });
  const s0 = await mainScroll(p);
  await p.locator('[data-block-type=button]').tap(); await wait(p, 450);
  check('1 tap on a tile adds and selects the block', await p.locator('.mc-block.selected').count() === 1);
  check('1 the sheet rises to half', await sheet(p) === 'half');
  const sel = await rectOf(p, '.mc-block.selected');
  const panel = await rectOf(p, '.mc-panel');
  const strip = await rectOf(p, '.mc-sidebar');
  check('1 the new block is scrolled into the band between the palette strip and the sheet', sel.top >= strip.bottom - 1 && sel.bottom <= panel.top + 1, { sel, panel, strip });
  check('1 the editor scrolled for the user (no manual scrolling)', (await mainScroll(p)) !== s0);
  const field = p.locator('.mc-panel input[type=text]').first();
  const fr = await field.boundingBox();
  check('1 the first property field is visible inside the sheet', fr && fr.y >= panel.top && fr.y + fr.height <= 844, fr);
  await p.screenshot({ path: `${SHOTS}/02-phone-added-half.png` });
  await field.tap(); await field.fill('Book now'); await wait(p, 200);
  check('1 changing the property updates the canvas', (await p.textContent('.mc-block.selected')).includes('Book now'));
  check('1 the palette strip is still on screen (sticky)', (await rectOf(p, '.mc-sidebar')).top >= 0);
  await ctx.close();
}

// ---------------------------------------------------------------- 2 sheet gestures, keyboard and inert
{
  const { p, ctx, swipe } = await phone();
  await p.locator('.mc-block').nth(1).tap(); await wait(p, 400);
  check('2 tapping a block opens the sheet to half', await sheet(p) === 'half');
  let h = await rectOf(p, '.mc-sheet-handle');
  await swipe(195, h.top + 12, 195, 120, { steps: 12, stepMs: 25 });
  check('2 dragging the handle up snaps to full', await sheet(p) === 'full');
  check('2 full: modal dialog, the rest of the editor inert', await p.evaluate(() => {
    const panel = document.querySelector('.mc-panel');
    return panel.getAttribute('aria-modal') === 'true' && document.querySelector('.mc-sidebar').inert && document.querySelector('.mc-center').inert;
  }));
  await p.screenshot({ path: `${SHOTS}/03-phone-full.png` });
  h = await rectOf(p, '.mc-sheet-handle');
  await swipe(195, h.top + 12, 195, h.top + 340, { steps: 14, stepMs: 25 });
  check('2 a slow drag down snaps to the nearest point (half)', await sheet(p) === 'half', await sheet(p));
  check('2 inert removed below full', await p.evaluate(() => !document.querySelector('.mc-root [inert]')));
  h = await rectOf(p, '.mc-sheet-handle');
  await swipe(195, h.top + 12, 195, h.top + 220, { steps: 3, stepMs: 8 });
  check('2 a fast fling down goes one step (peek); the selection stays', await sheet(p) === 'peek' && await view(p) === 'props');
  h = await rectOf(p, '.mc-sheet-handle');
  await p.touchscreen.tap(195, h.top + 12); await wait(p, 300);
  check('2 a tap on the handle toggles peek -> half', await sheet(p) === 'half');
  await p.touchscreen.tap(195, (await rectOf(p, '.mc-sheet-handle')).top + 12); await wait(p, 300);
  h = await rectOf(p, '.mc-sheet-handle');
  await swipe(195, h.top + 10, 195, 843, { steps: 3, stepMs: 8 });
  check('2 swiping down from peek dismisses (deselects)', await sheet(p) === 'peek' && await view(p) === 'body');
  // keyboard (select with a dispatched click: this part is about the handle, not about where a tap lands after the swipes above)
  await p.evaluate(() => { document.querySelector('.mc-main').scrollTop = 0; }); await wait(p);
  await p.locator('.mc-block').nth(1).dispatchEvent('click'); await wait(p, 300);
  check('2 (precondition) block selected, sheet half', await sheet(p) === 'half', await sheet(p));
  await p.focus('.mc-sheet-handle');
  await p.keyboard.press('ArrowUp'); await wait(p);
  check('2 keyboard: ArrowUp on the handle -> full, focus stays in the sheet', await sheet(p) === 'full' && await p.evaluate(() => !!document.activeElement?.closest('.mc-panel')));
  await p.keyboard.press('Enter'); await wait(p);
  check('2 keyboard: Enter toggles (full -> peek)', await sheet(p) === 'peek');
  check('2 the handle is labelled and reports its state', await p.evaluate(() => { const h = document.querySelector('.mc-sheet-handle'); return !!h.getAttribute('aria-label') && h.getAttribute('aria-expanded') === 'false'; }));
  // full = modal: everything outside the sheet is inert (the top toolbar too); Esc closes it from any state, email settings included
  await p.keyboard.press('Escape'); await wait(p); // at peek: Esc reaches the editor and deselects
  check('2 (precondition) email settings, peek', await view(p) === 'body' && await sheet(p) === 'peek');
  await p.focus('.mc-sheet-handle');
  await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp'); await wait(p);
  check('2 full with the email settings: the top toolbar is inert too, live region is not', await sheet(p) === 'full' && await p.evaluate(() => document.querySelector('.mc-toolbar').inert && document.querySelector('.mc-sidebar').inert && !document.querySelector('.mc-live').inert));
  await p.locator('.mc-panel input, .mc-panel select').first().focus();
  await p.keyboard.press('Escape'); await wait(p);
  check('2 Esc in the full sheet (email settings) collapses it to peek, focus on the handle', await sheet(p) === 'peek' && await p.evaluate(() => document.activeElement?.classList.contains('mc-sheet-handle')));
  check('2 inert restored after collapsing', await p.evaluate(() => !document.querySelector('.mc-root [inert]')));
  // a touch drag of the handle to full moves focus into the sheet (the canvas block that had it is inert now)
  await p.evaluate(() => { document.querySelector('.mc-main').scrollTop = 0; }); await wait(p);
  await p.locator('.mc-block').nth(1).dispatchEvent('click'); await wait(p, 300);
  await p.evaluate(() => document.querySelector('.mc-canvas .mc-block.selected').focus());
  h = await rectOf(p, '.mc-sheet-handle');
  await swipe(195, h.top + 12, 195, 120, { steps: 12, stepMs: 25 });
  check('2 touch drag to full moves focus into the sheet', await sheet(p) === 'full' && await p.evaluate(() => !!document.activeElement?.closest('.mc-panel')), await p.evaluate(() => document.activeElement?.className));
  await ctx.close();
}

// ---------------------------------------------------------------- 3 touch drag & drop on the canvas
{
  const { p, ctx, touch, swipe } = await phone();
  const o0 = await order(p);
  const a = await p.locator('.mc-block').nth(0).boundingBox();
  const c = await p.locator('.mc-block').nth(2).boundingBox();
  // a quick swipe is a scroll, never a drag
  await swipe(195, c.y + 10, 195, c.y - 150, { steps: 6, stepMs: 16 });
  check('3 a swipe without a long press scrolls and moves nothing', JSON.stringify(await order(p)) === JSON.stringify(o0) && await p.locator('.mc-lifted').count() === 0);
  await p.evaluate(() => { document.querySelector('.mc-main').scrollTop = 0; }); await wait(p);
  // long press -> lift -> move -> drop
  await touch('touchStart', 195, a.y + a.height / 2);
  await wait(p, 550);
  check('3 a long press lifts the block and shows a ghost', await p.locator('.mc-block.mc-lifted').count() === 1 && await p.locator('.mc-touch-ghost').count() === 1);
  const y1 = c.y + c.height * 0.8;
  for (let i = 1; i <= 10; i++) { await touch('touchMove', 195, a.y + a.height / 2 + (y1 - a.y - a.height / 2) * i / 10); await wait(p, 30); }
  check('3 the drop indicator follows the finger', await p.locator('.mc-indicator').count() === 1);
  await p.screenshot({ path: `${SHOTS}/04-phone-touch-drag.png` });
  await touch('touchEnd'); await wait(p, 300);
  const o1 = await order(p);
  check('3 release moves the block after the target', o1.indexOf(o0[0]) === o1.indexOf(o0[2]) + 1, o1.slice(0, 4));
  check('3 no ghost / lift left behind', await p.locator('.mc-touch-ghost, .mc-lifted, .mc-indicator').count() === 0);
  await p.locator('.mc-toolbar button').first().tap(); await wait(p); // undo
  check('3 one undo step restores the order', JSON.stringify(await order(p)) === JSON.stringify(o0));

  // drag handle: starts at once (no long press)
  await p.locator('.mc-block').nth(1).tap(); await wait(p, 400);
  await p.touchscreen.tap(195, (await rectOf(p, '.mc-sheet-handle')).top + 12); await wait(p, 300); // lower the sheet
  const hd = await p.locator('.mc-block.selected .mc-handle').boundingBox();
  const target = await p.locator('.mc-block').nth(3).boundingBox();
  await swipe(hd.x + hd.width / 2, hd.y + hd.height / 2, 195, target.y + target.height * 0.8, { steps: 12, stepMs: 25 });
  const o2 = await order(p);
  check('3 dragging the handle moves the block without a long press', o2.indexOf(o0[1]) === o2.indexOf(o0[3]) + 1, o2.slice(0, 5));
  await p.locator('.mc-toolbar button').first().tap(); await wait(p);

  // Esc cancels
  const b0 = await p.locator('.mc-block').nth(0).boundingBox();
  await touch('touchStart', 195, b0.y + b0.height / 2); await wait(p, 550);
  await touch('touchMove', 195, b0.y + 120); await wait(p, 60);
  await p.keyboard.press('Escape'); await wait(p, 100);
  await touch('touchEnd'); await wait(p, 300);
  check('3 Esc cancels the drag (nothing moved, nothing lifted)', JSON.stringify(await order(p)) === JSON.stringify(o0) && await p.locator('.mc-lifted, .mc-touch-ghost').count() === 0);

  // auto-scroll near the bottom edge, then release outside the canvas -> cancelled
  const s0 = await mainScroll(p);
  await touch('touchStart', 195, b0.y + b0.height / 2); await wait(p, 550);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', 195, b0.y + (835 - b0.y) * i / 6); await wait(p, 30); }
  await wait(p, 600);
  const s1 = await mainScroll(p);
  check('3 holding near the bottom edge auto-scrolls the editor', s1 > s0 + 40, { s0, s1 });
  await touch('touchEnd'); await wait(p, 300);
  check('3 releasing over the sheet (outside the canvas) cancels', JSON.stringify(await order(p)) === JSON.stringify(o0));

  // palette tile: long press + drag a new block in
  await p.evaluate(() => { document.querySelector('.mc-main').scrollTop = 0; }); await wait(p);
  const tile = await p.locator('[data-block-type=heading]').boundingBox();
  const dst = await p.locator('.mc-block').nth(1).boundingBox();
  const n0 = (await order(p)).length;
  await touch('touchStart', tile.x + tile.width / 2, tile.y + tile.height / 2); await wait(p, 550);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', tile.x + tile.width / 2 + (195 - tile.x - tile.width / 2) * i / 10, tile.y + tile.height / 2 + (dst.y + dst.height * 0.8 - tile.y - tile.height / 2) * i / 10); await wait(p, 30); }
  await touch('touchEnd'); await wait(p, 300);
  check('3 a long-pressed palette tile drops a new block', (await order(p)).length === n0 + 1);
  check('3 no page zoom / horizontal scroll after the gestures', !(await hscroll(p)));
  await ctx.close();
}

// ---------------------------------------------------------------- 4 dark phone screenshot
{
  const { p, ctx } = await phone('?lang=ja&mode=dark', { locale: 'ja-JP' });
  await p.locator('.mc-block').nth(3).tap(); await wait(p, 450);
  check('4 [dark ja] sheet half after a tap', await sheet(p) === 'half');
  await p.screenshot({ path: `${SHOTS}/05-phone-dark-ja-half.png` });
  await ctx.close();
}

// ---------------------------------------------------------------- 4b floating text toolbar (#27) with the sheet at 390px
{
  const { p, ctx } = await phone();
  const texts = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-canvas .mc-block')).map((b, i) => [i, b.getAttribute('aria-label')]).filter(([, l]) => l === 'Text' || l === 'Heading').map(([i]) => i));
  const selectWord = () => p.evaluate(() => {
    const ce = document.querySelector('.mc-block.selected [contenteditable="true"]');
    if (!ce) return false;
    ce.focus();
    const w = document.createTreeWalker(ce, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode()) && !t.data.trim());
    if (!t) return false;
    const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, Math.min(4, t.data.length));
    getSelection().removeAllRanges(); getSelection().addRange(r);
    return true;
  });
  const ttGeom = () => p.evaluate(() => {
    const tt = document.querySelector('.mc-tt');
    if (!tt || tt.hidden || tt.classList.contains('mc-tt-off')) return null;
    const r = tt.getBoundingClientRect();
    const hitEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), sheetTop: Math.round(document.querySelector('.mc-panel').getBoundingClientRect().top), onTop: !!hitEl?.closest('.mc-tt') };
  });
  const results = [];
  for (const i of [texts[0], texts[Math.floor(texts.length / 2)], texts[texts.length - 1]]) {
    await p.evaluate(() => { document.activeElement?.blur?.(); getSelection().removeAllRanges(); });
    await p.locator('.mc-canvas .mc-block').nth(i).dispatchEvent('click'); await wait(p, 450);
    if (!(await selectWord())) { results.push({ i, editable: false }); continue; }
    await wait(p, 300);
    results.push({ i, sheet: await sheet(p), ...(await ttGeom()) });
  }
  check('4b the floating text toolbar shows above the half sheet, on top (not covered by the sheet or the strip)', results.every((r) => r.sheet === 'half' && r.top >= 0 && r.bottom <= r.sheetTop && r.onTop), results);
  // the text right at the sheet's edge: the toolbar goes above it, still clear of the sheet
  const i = texts[texts.length - 1];
  await p.evaluate((i) => {
    const b = document.querySelectorAll('.mc-canvas .mc-block')[i];
    const m = document.querySelector('.mc-main');
    const sheetTop = document.querySelector('.mc-panel').getBoundingClientRect().top;
    m.scrollTop += b.getBoundingClientRect().bottom - (sheetTop - 4);
  }, i);
  await wait(p, 300);
  const edge = await ttGeom();
  check('4b text at the sheet edge: the toolbar stays above the sheet', !!edge && edge.bottom <= edge.sheetTop && edge.onTop, edge);
  await p.screenshot({ path: `${SHOTS}/07-phone-text-toolbar.png` });
  await ctx.close();
}

// ---------------------------------------------------------------- 5 compact flyout (mouse)
for (const mode of ['light', 'dark']) {
  const ctx = await b.newContext({ viewport: { width: 1000, height: 820 }, locale: 'en-US' });
  await ctx.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); } catch {} });
  const p = await ctx.newPage(); await p.goto(`${BASE}?lang=en&mode=${mode}`); await p.waitForSelector('.mc-root'); await wait(p, 300);
  check(`5 [${mode}] compact layout`, await p.evaluate(() => document.querySelector('.mc-root').dataset.layout) === 'compact');
  check(`5 [${mode}] the rail shows tabs only (palette closed)`, !(await p.isVisible('[data-block-type=text]')));
  const w0 = (await rectOf(p, '.mc-canvas-wrap')).right - (await rectOf(p, '.mc-canvas-wrap')).left;
  await p.click('.mc-tab[data-tab=content]'); await wait(p);
  check(`5 [${mode}] Content opens the flyout (aria-expanded)`, await p.isVisible('[data-block-type=text]') && await p.getAttribute('.mc-tab[data-tab=content]', 'aria-expanded') === 'true');
  const w1 = (await rectOf(p, '.mc-canvas-wrap')).right - (await rectOf(p, '.mc-canvas-wrap')).left;
  check(`5 [${mode}] the flyout overlays: canvas width unchanged`, Math.abs(w0 - w1) < 1, { w0, w1 });
  await p.screenshot({ path: `${SHOTS}/06-compact-flyout-${mode}.png` });
  await p.keyboard.press('Escape'); await wait(p);
  check(`5 [${mode}] Esc closes it and focuses the tab`, !(await p.isVisible('[data-block-type=text]')) && await p.evaluate(() => document.activeElement?.dataset.tab) === 'content');
  await p.click('.mc-tab[data-tab=content]'); await wait(p);
  const n0 = (await order(p)).length;
  await p.click('[data-block-type=divider]'); await wait(p);
  check(`5 [${mode}] a tile click adds and closes the flyout`, (await order(p)).length === n0 + 1 && !(await p.isVisible('[data-block-type=text]')));
  await p.click('.mc-tab[data-tab=rows]'); await wait(p);
  check(`5 [${mode}] Rows opens the flyout with row layouts`, await p.isVisible('[data-row-layout="1:1"]'));
  await p.mouse.click(700, 400); await wait(p);
  check(`5 [${mode}] a press outside closes it`, !(await p.isVisible('[data-row-layout="1:1"]')));
  // mouse HTML5 drag from the flyout still works and closes it
  await p.click('.mc-tab[data-tab=content]'); await wait(p);
  await p.locator('.mc-block').nth(1).scrollIntoViewIfNeeded(); // the tile click above scrolled to the new block (1-1: palette adds are revealed)
  const t = await p.locator('[data-block-type=button]').boundingBox();
  const c = await p.locator('.mc-block').nth(1).boundingBox();
  const n1 = (await order(p)).length;
  await p.mouse.move(t.x + t.width / 2, t.y + t.height / 2); await p.mouse.down();
  await p.mouse.move(t.x + t.width / 2 + 8, t.y + t.height / 2 + 8, { steps: 4 });
  await p.mouse.move(c.x + c.width / 2, c.y + c.height * 0.8, { steps: 25 }); await p.mouse.move(c.x + c.width / 2 + 1, c.y + c.height * 0.8 + 1, { steps: 3 });
  await p.mouse.up(); await wait(p, 200);
  check(`5 [${mode}] mouse drag from the flyout adds a block and closes it`, (await order(p)).length === n1 + 1 && !(await p.isVisible('[data-block-type=text]')));
  await ctx.close();
}

// ---------------------------------------------------------------- 6 compact flyout with touch (1000x768, e.g. a tablet in landscape)
{
  const ctx = await b.newContext({ viewport: { width: 1000, height: 768 }, hasTouch: true, locale: 'en-US' });
  await ctx.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); } catch {} });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  await p.goto(`${BASE}?lang=en`); await p.waitForSelector('.mc-root'); await wait(p, 300);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  check('6 compact at 1000px with touch', await p.evaluate(() => document.querySelector('.mc-root').dataset.layout) === 'compact');
  for (const [k, frac] of [['left part', 0.35], ['right part', 0.85]]) {
    await p.locator('.mc-tab[data-tab=content]').tap(); await wait(p);
    const fly = await rectOf(p, '.mc-sidebar .mc-panel-scroll');
    const tile = await p.locator('[data-block-type=button]').boundingBox();
    const x = fly.left + (fly.right - fly.left) * frac;
    const y = 420;
    const underCanvas = await p.evaluate(({ x, y }) => {
      const f = document.querySelector('.mc-sidebar .mc-panel-scroll'); f.style.visibility = 'hidden';
      const el = document.elementFromPoint(x, y); f.style.visibility = '';
      return !!el?.closest('.mc-canvas-wrap');
    }, { x, y });
    const n0 = (await order(p)).length;
    await touch('touchStart', tile.x + tile.width / 2, tile.y + tile.height / 2); await wait(p, 550);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', tile.x + tile.width / 2 + (x - tile.x - tile.width / 2) * i / 10, tile.y + tile.height / 2 + (y - tile.y - tile.height / 2) * i / 10); await wait(p, 30); }
    await wait(p, 100);
    const during = await p.evaluate(() => ({ pass: document.querySelector('.mc-sidebar').dataset.passthrough !== undefined, ind: !!document.querySelector('.mc-indicator') }));
    if (k === 'left part') await p.screenshot({ path: `${SHOTS}/08-compact-touch-drop-under-flyout.png` });
    await touch('touchEnd'); await wait(p, 300);
    check(`6 touch drag from the flyout: drops on the canvas under the flyout's ${k}`, underCanvas && during.pass && during.ind && (await order(p)).length === n0 + 1, { underCanvas, ...during, x });
    check(`6 (${k}) the flyout closed, nothing left behind`, await p.evaluate(() => !document.querySelector('.mc-sidebar').dataset.flyout && document.querySelector('.mc-sidebar').dataset.passthrough === undefined && !document.querySelector('.mc-touch-ghost, .mc-lifted, .mc-indicator')));
    await wait(p, 450);
  }
  await ctx.close();
}

// 7 (#42) widening past the sheet breakpoint (phone rotated / window resized) while the sheet handle has focus
{
  const { p, ctx } = await phone('?lang=en', { isMobile: false });
  await p.locator('.mc-canvas .mc-block').nth(1).tap(); await wait(p, 300);
  await p.focus('.mc-sheet-handle');
  check('7 handle focused in the sheet', await p.evaluate(() => document.activeElement?.classList.contains('mc-sheet-handle')));
  for (const w of [700, 1400]) {
    await p.setViewportSize({ width: w, height: 900 }); await wait(p, 400);
    const f = await p.evaluate(() => { const a = document.activeElement; return { tag: a?.tagName, inPanel: !!a?.closest('.mc-panel'), sheet: document.querySelector('.mc-root').dataset.sheet ?? null, handle: !!document.querySelector('.mc-sheet-handle'), label: a?.getAttribute('aria-label') ?? a?.textContent?.trim().slice(0, 30) }; });
    check(`7 at ${w}px the sheet is off and focus moved into the side panel, not BODY`, f.sheet === null && !f.handle && f.tag !== 'BODY' && f.inPanel, f);
    if (w === 700) { await p.setViewportSize({ width: 390, height: 844 }); await wait(p, 400); await p.focus('.mc-sheet-handle'); }
  }
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/09-sheet-off-focus-in-panel.png` });
  await p.screenshot({ path: `${OUT}/09-sheet-off-focus-in-panel.png` });
  await ctx.close();
}

await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

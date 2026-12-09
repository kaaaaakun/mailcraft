// Real-browser checks for #43: the selected block's toolbar in narrow columns (4-column rows at 1400px and 390px). The toolbar
// never gets wider than its block (secondary actions fold into a "…" menu button), never covers text (its own or a
// neighbour's), stays on screen, and the folded actions are reachable by keyboard (menu button pattern) and touch.
// NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4293/] [CHROME=/path] [SHOTS=docs/images/block-toolbar] node tests/e2e/block-toolbar-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4293`)
// Writes one JSON line per check to $OUT/results.jsonl.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4293/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-block-toolbar';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const log = [];
const check = (name, ok, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info)); log.push({ ts: new Date().toISOString(), suite: 'block-toolbar-real', name, ok: !!ok, info }); if (!ok) fails++; };
const tick = (p, ms = 200) => p.waitForTimeout(ms);
const shot = async (p, n, doc) => { await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS && doc) await p.screenshot({ path: `${SHOTS}/${doc}.png` }); };

const pad = (t, r, bo, l) => ({ top: t, right: r, bottom: bo, left: l });
const text = (id, s) => ({ id, type: 'text', html: `<p style="margin:0">${s}</p>`, color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left', padding: pad(10, 20, 10, 20) });
const head = (id, s) => ({ id, type: 'heading', text: s, level: 2, color: '#111111', fontSize: 22, align: 'left', padding: pad(10, 20, 10, 20) });
const DESIGN = {
  version: 1,
  body: { backgroundColor: '#eef0f3', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', preheader: '' },
  rows: [
    { id: 'r0', ratios: [1], columns: [{ id: 'c0', blocks: [text('t0', 'Intro paragraph above the narrow row.')] }], backgroundColor: '', padding: pad(0, 0, 0, 0), stackOnMobile: true },
    { id: 'r1', ratios: [1, 1, 1, 1], columns: [0, 1, 2, 3].map((i) => ({ id: `c1${i}`, blocks: [head(`h${i}`, `Title ${i}`), text(`x${i}`, 'Narrow column text that wraps onto several lines.'), text(`y${i}`, 'Second paragraph.')] })), backgroundColor: '', padding: pad(0, 0, 0, 0), stackOnMobile: false },
    { id: 'r2', ratios: [1], columns: [{ id: 'c2', blocks: [text('t2', 'Closing paragraph below the narrow row.')] }], backgroundColor: '', padding: pad(0, 0, 0, 0), stackOnMobile: true },
  ],
};

async function fresh(vp, opts = {}) {
  const ctx = await b.newContext({ viewport: vp, locale: 'en-US', ...opts });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  await p.addInitScript((d) => { if (!sessionStorage.getItem('__kept')) localStorage.setItem('mailcraft-demo-design', JSON.stringify(d)); sessionStorage.setItem('__kept', '1'); }, DESIGN);
  await p.goto(BASE + (opts.q ?? ''));
  await p.waitForSelector('.mc-root'); await tick(p, 300);
  return { p, ctx };
}

/** Geometry of the selected block's toolbar against the block, all text lines and the visible area. */
const geom = (p) => p.evaluate(() => {
  const sel = document.querySelector('.mc-block.selected'); const ch = sel.querySelector(':scope > .mc-chrome');
  const c = ch.getBoundingClientRect(); const r = sel.getBoundingClientRect(); const w = document.querySelector('.mc-canvas-wrap').getBoundingClientRect();
  const hit = (q) => c.left < q.right - 1 && c.right > q.left + 1 && c.top < q.bottom - 1 && c.bottom > q.top + 1;
  let coversOwn = false; let coversOther = null;
  for (const blk of document.querySelectorAll('.mc-block')) {
    // glyph boxes of every text node (element boxes such as a full-width <p> are not text)
    const lines = []; const tw = document.createTreeWalker(blk.querySelector(':scope > .mc-block-content'), NodeFilter.SHOW_TEXT); const rg = document.createRange();
    for (let n = tw.nextNode(); n; n = tw.nextNode()) { if (!n.nodeValue.trim()) continue; rg.selectNodeContents(n); lines.push(...[...rg.getClientRects()].filter((q) => q.width && q.height)); }
    if (lines.some(hit)) { if (blk === sel) coversOwn = true; else coversOther = blk.dataset.id; }
  }
  return {
    id: sel.dataset.id, cw: Math.round(c.width), bw: Math.round(r.width), cls: ch.className, overflow: !!ch.querySelector(':scope > .mc-more'),
    coversOwn, coversOther, onScreen: c.left >= Math.max(w.left, 0) - 1 && c.right <= Math.min(w.right, innerWidth) + 1,
    reserve: sel.classList.contains('mc-chrome-reserve'), c: [Math.round(c.left), Math.round(c.top), Math.round(c.right), Math.round(c.bottom)],
  };
});
const active = (p) => p.evaluate(() => { const a = document.activeElement; return { act: a?.dataset?.act ?? null, role: a?.getAttribute('role') ?? null, inRoot: !!a?.closest('.mc-root') }; });
const menuOpen = (p) => p.evaluate(() => { const m = document.querySelector('.mc-block.selected .mc-more-menu, .mc-row.selected .mc-more-menu'); return !!m && !m.hidden; });
const blockCount = (p) => p.locator('.mc-block').count();
/** Select a block by clicking its top-left padding, centred in view first (sticky / overlay chrome at 390px). */
async function pick(p, id, touch = false) {
  const loc = p.locator(`.mc-block[data-id="${id}"]`);
  await loc.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await tick(p, 120);
  const bb = await loc.boundingBox(); // (raw coordinates: locator.click would re-scroll the block under the sticky strip)
  // left padding, vertically centred (the top / bottom edges carry the inserter's + on hover)
  if (touch) await p.touchscreen.tap(bb.x + 3, bb.y + bb.height / 2); else await p.mouse.click(bb.x + 3, bb.y + bb.height / 2);
  await tick(p);
}

// ---------------------------------------------------------------- B1 geometry at 1400 and 390 (light / dark)
for (const [vp, mode] of [[{ width: 1400, height: 900 }, 'light'], [{ width: 1400, height: 900 }, 'dark'], [{ width: 390, height: 844 }, 'light']]) {
  const { p, ctx } = await fresh(vp, { q: mode === 'dark' ? '?mode=dark' : '' });
  const tag = `${vp.width} ${mode}`;
  const res = [];
  for (const id of ['h0', 'h1', 'x1', 'y2', 'h3', 'x3', 't0', 't2']) {
    await pick(p, id);
    res.push(await geom(p));
  }
  const narrow = res.filter((g) => !g.id.startsWith('t'));
  const wide = res.filter((g) => g.id.startsWith('t'));
  check(`B1 [${tag}] narrow blocks: toolbar never wider than its block`, narrow.every((g) => g.cw <= g.bw + 1), narrow.map((g) => [g.id, g.cw, g.bw]));
  check(`B1 [${tag}] narrow blocks fold into "…"`, narrow.every((g) => g.overflow), narrow.map((g) => [g.id, g.overflow]));
  check(`B1 [${tag}] wide blocks keep the full toolbar`, wide.every((g) => !g.overflow), wide.map((g) => [g.id, g.overflow, g.cw]));
  check(`B1 [${tag}] toolbar never covers its own text`, res.every((g) => !g.coversOwn || /mc-chrome-ghost/.test(g.cls)), res.map((g) => [g.id, g.coversOwn, g.cls, g.reserve, g.c]));
  check(`B1 [${tag}] toolbar never covers another block's text`, res.every((g) => !g.coversOther || /mc-chrome-ghost/.test(g.cls)), res.map((g) => [g.id, g.coversOther]));
  check(`B1 [${tag}] toolbar stays on screen`, res.every((g) => g.onScreen), res.map((g) => [g.id, g.onScreen]));
  await pick(p, 'h1');
  await shot(p, `01-${vp.width}-${mode}`, vp.width === 1400 ? `narrow-${mode}` : 'narrow-390');
  await p.locator('.mc-block.selected .mc-more-btn').click(); await tick(p);
  const m = await p.evaluate(() => {
    const r = document.querySelector('.mc-block.selected .mc-more-menu').getBoundingClientRect();
    const root = document.querySelector('.mc-root');
    let top = 0; let bottom = innerHeight;
    if (root.hasAttribute('data-sheet')) { // phones: not under the sticky tool strip nor the bottom sheet (#35)
      top = document.querySelector('.mc-sidebar').getBoundingClientRect().bottom;
      bottom = document.querySelector('.mc-panel').getBoundingClientRect().top;
    }
    return { l: r.left, r: r.right, t: r.top, b: r.bottom, top, bottom };
  });
  check(`B1 [${tag}] menu opens on click and stays in the visible area`, await menuOpen(p) && m.l >= 0 && m.r <= vp.width && m.t >= m.top - 1 && m.b <= m.bottom + 1, m);
  await shot(p, `02-${vp.width}-${mode}-menu`, vp.width === 1400 ? `menu-${mode}` : 'menu-390');
  await p.mouse.click(5, vp.height - 5); await tick(p);
  check(`B1 [${tag}] click outside closes the menu`, !(await menuOpen(p)));
  await ctx.close();
}

// ---------------------------------------------------------------- B2 keyboard: menu button pattern
{
  const { p, ctx } = await fresh({ width: 1400, height: 900 });
  await pick(p, 'x1');
  await p.locator('.mc-block[data-id="x1"]').focus();
  let found = false;
  for (let i = 0; i < 12 && !found; i++) { await p.keyboard.press('Tab'); found = (await active(p)).act === 'more'; }
  check('B2 Tab reaches the "…" button', found, await active(p));
  check('B2 aria: haspopup=menu, expanded=false, controls', await p.evaluate(() => { const b = document.activeElement; const m = document.getElementById(b.getAttribute('aria-controls')); return b.getAttribute('aria-haspopup') === 'menu' && b.getAttribute('aria-expanded') === 'false' && m?.getAttribute('role') === 'menu'; }));
  await p.keyboard.press('Enter'); await tick(p);
  check('B2 Enter opens the menu and focuses the first item', await menuOpen(p) && (await active(p)).role === 'menuitem' && (await active(p)).act === 'select-parent', await active(p));
  check('B2 aria-expanded=true while open', await p.evaluate(() => document.querySelector('.mc-block.selected .mc-more-btn').getAttribute('aria-expanded') === 'true'));
  await p.keyboard.press('ArrowDown'); await tick(p, 80);
  check('B2 ArrowDown moves to the next item', (await active(p)).act === 'up');
  await p.keyboard.press('End'); await tick(p, 80);
  check('B2 End goes to the last item (Delete)', (await active(p)).act === 'del');
  await p.keyboard.press('ArrowDown'); await tick(p, 80);
  check('B2 ArrowDown wraps to the first item', (await active(p)).act === 'select-parent');
  await p.keyboard.press('Escape'); await tick(p);
  check('B2 Esc closes the menu, focus back on "…", block still selected', !(await menuOpen(p)) && (await active(p)).act === 'more' && (await p.locator('.mc-block.selected[data-id="x1"]').count()) === 1);
  // ArrowUp on the button opens at the last item; Duplicate via keyboard
  await p.keyboard.press('ArrowUp'); await tick(p);
  check('B2 ArrowUp on "…" opens at the last item', await menuOpen(p) && (await active(p)).act === 'del');
  await p.keyboard.press('ArrowUp'); await tick(p, 80);
  const n0 = await blockCount(p);
  check('B2 ArrowUp reaches Duplicate', (await active(p)).act === 'dup');
  await p.keyboard.press('Enter'); await tick(p, 300);
  check('B2 Enter on Duplicate duplicates the block', (await blockCount(p)) === n0 + 1, { n0, n: await blockCount(p) });
  check('B2 focus stays in the editor after the action', (await active(p)).inRoot, await active(p));
  // Move down via the menu, keyboard only
  const order = () => p.evaluate(() => [...document.querySelectorAll('.mc-col[data-col="c11"] .mc-block')].map((x) => x.dataset.id).join());
  await pick(p, 'h1');
  await p.locator('.mc-block.selected .mc-more-btn').focus();
  const o0 = await order();
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await tick(p, 80);
  check('B2 reached Move down', (await active(p)).act === 'down');
  await p.keyboard.press('Space'); await tick(p, 300);
  check('B2 Space on Move down moves the block', (await order()) !== o0 && (await order()).startsWith('x1'), { o0, now: await order() });
  check('B2 after the move, keyboard focus is back on "…" of the moved block', (await active(p)).act === 'more', await active(p));
  // Tab out closes
  await p.keyboard.press('Enter'); await tick(p);
  await p.keyboard.press('Tab'); await tick(p);
  check('B2 Tab closes the menu', !(await menuOpen(p)));
  await shot(p, '03-keyboard', 'keyboard');
  await ctx.close();
}

// ---------------------------------------------------------------- B3 touch at 390
{
  const { p, ctx } = await fresh({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
  await pick(p, 'x2', true);
  const g = await geom(p);
  check('B3 touch: folded toolbar fits the block', g.overflow && g.cw <= g.bw + 1, g);
  await p.locator('.mc-block.selected .mc-more-btn').tap(); await tick(p);
  check('B3 tap "…" opens the menu', await menuOpen(p));
  const h = await p.evaluate(() => Math.round(document.querySelector('.mc-block.selected .mc-more-menu [data-act="dup"]').getBoundingClientRect().height));
  check('B3 menu items are touch-sized (>= 44px)', h >= 44, h);
  const n0 = await blockCount(p);
  await p.locator('.mc-block.selected .mc-more-menu [data-act="dup"]').tap(); await tick(p, 300);
  check('B3 tap Duplicate duplicates and closes', (await blockCount(p)) === n0 + 1 && !(await menuOpen(p)));
  await ctx.close();
}

// ---------------------------------------------------------------- B4 coexistence with the floating text toolbar
{
  const { p, ctx } = await fresh({ width: 1400, height: 900 });
  await pick(p, 'x1');
  const ed = p.locator('.mc-block.selected [data-editable]');
  const box = await ed.boundingBox();
  await p.mouse.dblclick(box.x + 14, box.y + 8); await tick(p, 300);
  const r = await p.evaluate(() => {
    const t = document.querySelector('.mc-tt'); const c = document.querySelector('.mc-block.selected > .mc-chrome').getBoundingClientRect(); const q = t.getBoundingClientRect();
    return { visible: !t.hidden, overlap: q.left < c.right && q.right > c.left && q.top < c.bottom && q.bottom > c.top };
  });
  check('B4 text toolbar shown and not covering the block toolbar', r.visible && !r.overlap, r);
  await shot(p, '04-with-text-toolbar', 'with-text-toolbar');
  await ctx.close();
}

// ---------------------------------------------------------------- B5 selecting never moves content (sample design, 1400 / 390)
for (const vp of [{ width: 1400, height: 900 }, { width: 390, height: 844 }]) {
  const ctx = await b.newContext({ viewport: vp, locale: 'en-US' });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  await p.goto(BASE); await p.waitForSelector('.mc-root'); await tick(p, 300);
  /** Every block / content box relative to the canvas (so canvas scrolling does not count as movement). */
  const boxes = () => p.evaluate(() => {
    const c = document.querySelector('.mc-canvas').getBoundingClientRect();
    return [...document.querySelectorAll('.mc-block, .mc-block-content, .mc-row')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left - c.left), Math.round(r.top - c.top), Math.round(r.width), Math.round(r.height)].join(',') + '|' + (e.closest('.mc-block')?.getAttribute('aria-label') ?? 'row') + ':' + (e.closest('.mc-block, .mc-row')?.querySelector('.mc-block-content')?.textContent ?? '').trim().slice(0, 24); });
  });
  const base = await boxes();
  const ids = await p.evaluate(() => [...document.querySelectorAll('.mc-block')].map((e) => e.dataset.id));
  const moved = [];
  const covered = [];
  let squeezed = 0;
  for (const id of ids) {
    await pick(p, id);
    await tick(p, 150);
    const now = await boxes();
    const geo = (x) => x.split('|')[0];
    const diff = now.map((x, i) => (geo(x) === geo(base[i]) ? null : [i, base[i], x])).filter(Boolean);
    if (diff.length) moved.push([id, diff.slice(0, 2)]);
    const g = await geom(p);
    if (g.coversOwn || g.coversOther) {
      // allowed only when squeezed between text on every side: then the toolbar is folded and translucent
      if (!/mc-chrome-ghost/.test(g.cls)) covered.push([g.id, g.cls]); else squeezed++;
    }
  }
  check(`B5 [${vp.width}] selecting each of the ${ids.length} sample blocks never moves any content`, moved.length === 0, moved.slice(0, 4));
  check(`B5 [${vp.width}] toolbar covers no text unless squeezed (then folded + translucent)`, covered.length === 0, { covered, squeezed });
  // click to select, then click again at the same point to place the caret: the second click hits the same text
  const tid = await p.evaluate(() => document.querySelector('.mc-block:has([data-editable]) ')?.dataset.id);
  await p.mouse.click(5, vp.height - 5); await tick(p); // (deselect)
  const loc = p.locator(`.mc-block[data-id="${tid}"] [data-editable]`);
  await loc.evaluate((e) => e.scrollIntoView({ block: 'center' })); await tick(p, 200);
  const bb = await loc.boundingBox();
  const pt = { x: bb.x + Math.min(60, bb.width / 2), y: bb.y + bb.height - 8 };
  const at = () => p.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-editable]')?.dataset.editable ?? document.elementFromPoint(x, y)?.className, pt);
  const before = await at();
  await p.mouse.click(pt.x, pt.y); await tick(p, 250);
  const after = await at();
  check(`B5 [${vp.width}] after the selecting click the same point is still the same text`, before === tid && after === tid, { before, after });
  await ctx.close();
}

// ---------------------------------------------------------------- B6 390 + bottom sheet: the whole "…" menu is visible
{
  const { p, ctx } = await fresh({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
  for (const id of ['x1', 'y3']) {
    await pick(p, id, true); await tick(p, 400);
    const sheet = await p.evaluate(() => document.querySelector('.mc-root').dataset.sheet);
    await p.locator('.mc-block.selected .mc-more-btn').tap(); await tick(p, 500);
    const r = await p.evaluate(() => {
      const items = [...document.querySelectorAll('.mc-block.selected .mc-more-menu [role="menuitem"]')];
      const top = document.querySelector('.mc-sidebar').getBoundingClientRect().bottom;
      const bottom = Math.min(innerHeight, document.querySelector('.mc-panel').getBoundingClientRect().top);
      const hits = items.map((it) => { const q = it.getBoundingClientRect(); const e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return it.contains(e); });
      const m = document.querySelector('.mc-block.selected .mc-more-menu');
      return { hits, sheet: document.querySelector('.mc-root').dataset.sheet, top, bottom, scrolls: m.scrollHeight > m.clientHeight + 1 };
    });
    check(`B6 [${id}] sheet ${sheet}: every menu item is visible and tappable (Delete included)`, r.hits.length === 5 && r.hits.every(Boolean) && !r.scrolls, r);
    if (id === 'x1') await shot(p, '05-390-menu-sheet', 'menu-390');
    const n0 = await blockCount(p);
    await p.locator('.mc-block.selected .mc-more-menu [data-act="del"]').tap(); await tick(p, 300);
    check(`B6 [${id}] tap Delete works`, (await blockCount(p)) === n0 - 1);
  }
  await ctx.close();
}

await b.close();
writeFileSync(`${OUT}/results.jsonl`, log.map((l) => JSON.stringify(l)).join('\n') + '\n');
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);

// Real-browser checks for the floating text toolbar (1-4): selection toolbar, formats, link popover (validation, new tab,
// unlink), brand color swatches, alignment, keyboard-only (Ctrl+B/I/U/K, Alt+F10 roving toolbar, Esc), placement (inside
// the canvas viewport, never over the selection, flips, follows scroll), IME composition (CDP Input.imeSetComposition),
// placeholders (never exported), heading inline editing, 390px. NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4292/] [CHROME=/path] [SHOTS=docs/images/text-toolbar] node tests/e2e/text-toolbar-real.mjs
//   (needs `npm i --no-save playwright-core` and `npm run build && npx vite preview --outDir dist-demo --port 4292`)
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4292/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-text-toolbar';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const log = [];
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  log.push({ name, ok: !!ok, info });
  if (!ok) fails++;
};

async function fresh(q = '', vp = { width: 1400, height: 1000 }, locale = 'en-US') {
  const ctx = await b.newContext({ locale, viewport: vp });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  p.on('dialog', async (d) => { check('no native dialog (window.prompt) ever opens', false, d.type()); await d.dismiss(); });
  await p.addInitScript(() => { try { if (!sessionStorage.getItem('__kept')) localStorage.removeItem('mailcraft-demo-design'); sessionStorage.setItem('__kept', '1'); } catch {} });
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  return { p, ctx };
}
const tick = (p, ms = 150) => p.waitForTimeout(ms);
// The editor's current design (window.mailcraftEditor, set by the demo). Not the demo's localStorage copy: since autosave
// (#92) the demo writes it only after a quiet time / on page hide, so it lags behind an edit.
const stored = (p) => p.evaluate(() => window.mailcraftEditor.getDesign());
const blockById = async (p, id) => (await stored(p)).rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((x) => x.id === id);
const shot = async (p, n, docName) => {
  await p.screenshot({ path: `${OUT}/${n}.png` });
  if (SHOTS && docName) await p.screenshot({ path: `${SHOTS}/${docName}.png` });
};
const barVisible = (p) => p.evaluate(() => { const t = document.querySelector('.mc-tt'); return !!t && !t.hidden && !t.classList.contains('mc-tt-off'); });
const exportHtml = async (p) => { await p.click('#btn-html'); const v = await p.inputValue('#out'); await p.click('#btn-close'); return v; };

/** Geometry: toolbar rect, selection rect, visible canvas area. */
const geom = (p, sel = '.mc-tt') => p.evaluate((sel) => {
  const t = document.querySelector(sel).getBoundingClientRect();
  const s = window.getSelection();
  const r = s.rangeCount ? s.getRangeAt(0).getBoundingClientRect() : null;
  const w = document.querySelector('.mc-canvas-wrap').getBoundingClientRect();
  const vis = { top: Math.max(w.top, 0), bottom: Math.min(w.bottom, innerHeight), left: Math.max(w.left, 0), right: Math.min(w.right, innerWidth) };
  const overlap = r && t.left < r.right && t.right > r.left && t.top < r.bottom && t.bottom > r.top;
  const inside = t.top >= vis.top - 1 && t.bottom <= vis.bottom + 1 && t.left >= vis.left - 1 && t.right <= vis.right + 1;
  return { t: { top: t.top, bottom: t.bottom, left: t.left, right: t.right }, r: r && { top: r.top, bottom: r.bottom }, overlap: !!overlap, inside, placement: document.querySelector(sel).dataset.placement };
}, sel);

/** Whether the visible format bar intersects the selected block's toolbar (.mc-chrome); `near`: the bar sits right above /
 * below the selection or the block toolbar (gap 8px). */
const chromeHit = (p) => p.evaluate(() => {
  const tt = document.querySelector('.mc-tt');
  const ch = document.querySelector('.mc-block.selected > .mc-chrome');
  const t = tt.getBoundingClientRect();
  const c = ch && getComputedStyle(ch).display !== 'none' && getComputedStyle(ch).visibility !== 'hidden' ? ch.getBoundingClientRect() : null;
  const shown = !tt.hidden && !tt.classList.contains('mc-tt-off') && t.height > 0;
  const hit = !!(shown && c && c.width > 0 && t.left < c.right && t.right > c.left && t.top < c.bottom && t.bottom > c.top);
  const s = window.getSelection();
  const r = s.rangeCount ? s.getRangeAt(0).getBoundingClientRect() : null;
  const close = (a, b) => Math.abs(a - b) < 2.5;
  const near = !!r && (close(t.bottom, r.top - 8) || close(t.top, r.bottom + 8) || (!!c && (close(t.bottom, c.top - 8) || close(t.top, c.bottom + 8))));
  const f = (x) => x && { top: Math.round(x.top), bottom: Math.round(x.bottom), left: Math.round(x.left), right: Math.round(x.right) };
  return { hit, shown, near, tt: f(t), ch: f(c), sel: f(r) };
});

/** Select the n-th text block and select a word in it with a real double click. */
async function selectWord(p, n = 0, kind = 'text') {
  const sel = kind === 'text' ? '[data-editable]' : '[data-heading-editable]';
  const blk = p.locator(`.mc-block:has(${sel})`).nth(n);
  await blk.click();
  await tick(p);
  const ed = p.locator(`.mc-block.selected ${sel}`);
  const box = await ed.boundingBox();
  // the first word, unless the block toolbar sits over it (narrow column: placed inside the block): then the first visible word below
  const pt = await ed.evaluate((e, b) => {
    for (let y = b.y + 10; y < b.y + b.height; y += 4) if (e.contains(document.elementFromPoint(b.x + 12, y))) return { x: b.x + 12, y };
    return { x: b.x + 12, y: b.y + 10 };
  }, box);
  await p.mouse.dblclick(pt.x, pt.y);
  await tick(p, 250);
  const id = await ed.evaluate((e) => e.dataset.editable ?? e.dataset.headingEditable);
  return { ed, id };
}

// ---------------------------------------------------------------- T1 show on selection, formats, placement
{
  const { p, ctx } = await fresh();
  check('T1 hidden before any selection', !(await barVisible(p)));
  const { ed, id } = await selectWord(p, 1);
  check('T1 toolbar appears on a double-click selection', await barVisible(p));
  let g = await geom(p);
  check('T1 inside the visible canvas area', g.inside, g);
  check('T1 never covers the selection', !g.overlap, g);
  check('T1 placed above by default', g.placement === 'above', g.placement);
  await shot(p, '01-toolbar-light', 'toolbar-light');
  const selected = await p.evaluate(() => window.getSelection().toString());
  await p.click('.mc-tt [data-tt="bold"]'); await tick(p);
  let html = (await blockById(p, id)).html;
  check('T1 Bold button wraps the selection', new RegExp(`<(b|strong)>${selected.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</(b|strong)>`).test(html), html.slice(0, 160));
  check('T1 Bold aria-pressed=true', (await p.getAttribute('.mc-tt [data-tt="bold"]', 'aria-pressed')) === 'true');
  check('T1 selection kept after clicking a button', (await p.evaluate(() => window.getSelection().toString())) === selected);
  await p.keyboard.press('Control+i'); await tick(p);
  await p.keyboard.press('Control+u'); await tick(p);
  html = (await blockById(p, id)).html;
  check('T1 Ctrl+I / Ctrl+U applied', /<i>|<em>/.test(html) && /<u>/.test(html), html.slice(0, 200));
  await p.click('.mc-tt [data-tt="strike"]'); await tick(p);
  html = (await blockById(p, id)).html;
  check('T1 strikethrough', /<strike>|<s>/.test(html), html.slice(0, 200));
  await p.click('.mc-tt [data-tt="clear"]'); await tick(p);
  html = (await blockById(p, id)).html;
  check('T1 clear formatting removes inline formats', !/<(b|strong|i|em|u|strike|s)>/.test(html), html.slice(0, 200));
  // alignment (block-level)
  await p.click('.mc-tt [data-tt="align-right"]'); await tick(p);
  check('T1 align right stored', (await blockById(p, id)).align === 'right');
  check('T1 align right visible without re-render', await ed.evaluate((e) => e.isConnected && getComputedStyle(e).textAlign === 'right'));
  check('T1 panel align segment follows', (await p.getAttribute('.mc-panel .mc-seg button.on', 'aria-label')) === 'Right');
  await p.keyboard.press('Control+z'); await tick(p);
  // collapsed caret hides
  await p.keyboard.press('End'); await tick(p, 250);
  check('T1 caret only (collapsed) -> hidden', !(await barVisible(p)));
  await ctx.close();
}

// ---------------------------------------------------------------- T2 link popover
{
  const { p, ctx } = await fresh();
  const { id } = await selectWord(p, 1);
  const word = await p.evaluate(() => window.getSelection().toString().trim());
  await p.keyboard.press('Control+k'); await tick(p);
  check('T2 Ctrl+K opens the link popover', await p.isVisible('.mc-tt-link'));
  check('T2 URL input focused', await p.evaluate(() => document.activeElement?.classList.contains('mc-tt-url')));
  let g = await geom(p, '.mc-tt-link');
  check('T2 popover inside the canvas area and off the selection', g.inside && !g.overlap, g);
  await p.keyboard.type('javascript:alert(1)');
  await p.keyboard.press('Enter'); await tick(p);
  check('T2 unsafe URL refused with a message', (await p.textContent('.mc-tt-err')).includes('cannot be used'));
  check('T2 aria-invalid on the input', (await p.getAttribute('.mc-tt-url', 'aria-invalid')) === 'true');
  await shot(p, '02-link-error', 'link-error');
  check('T2 nothing linked yet', !(await blockById(p, id)).html.includes('<a'));
  await p.fill('.mc-tt-url', 'example.com/sale');
  check('T2 message cleared while typing', !(await p.textContent('.mc-tt-err')));
  await p.check('.mc-tt-check input');
  await shot(p, '03-link-popover', 'link-popover');
  await p.keyboard.press('Enter'); await tick(p);
  let html = (await blockById(p, id)).html;
  check('T2 link applied with https:// and target=_blank', /<a href="https:\/\/example\.com\/sale" target="_blank"/.test(html) && html.includes(`>${word}</a>`), html.slice(0, 220));
  check('T2 focus back in the text', await p.evaluate(() => !!document.activeElement?.matches('[contenteditable="true"]')));
  const exported = await exportHtml(p);
  check('T2 exported HTML has the link', exported.includes('href="https://example.com/sale"'));
  // edit existing: caret inside the link, Ctrl+K shows the current URL, unlink
  await p.locator('.mc-block.selected [contenteditable="true"] a').first().click(); await tick(p);
  await p.keyboard.press('Control+k'); await tick(p);
  check('T2 existing link URL prefilled', (await p.inputValue('.mc-tt-url')) === 'https://example.com/sale');
  check('T2 new-tab box reflects the link', await p.isChecked('.mc-tt-check input'));
  await p.keyboard.press('Escape'); await tick(p);
  check('T2 Esc closes the popover, focus back to text', !(await p.isVisible('.mc-tt-link')) && await p.evaluate(() => !!document.activeElement?.matches('[contenteditable="true"]')));
  check('T2 Esc did not deselect the block', (await p.locator('.mc-block.selected').count()) === 1);
  await p.keyboard.press('Control+k'); await tick(p);
  await p.click('.mc-tt-unlink'); await tick(p);
  html = (await blockById(p, id)).html;
  check('T2 unlink removes the anchor, keeps the text', !html.includes('<a') && html.includes(word), html.slice(0, 160));
  // e-mail address -> mailto:
  await selectWord(p, 1);
  await p.keyboard.press('Control+k'); await tick(p);
  await p.keyboard.type('hello@example.com'); await p.keyboard.press('Enter'); await tick(p);
  check('T2 e-mail becomes mailto:', (await blockById(p, id)).html.includes('href="mailto:hello@example.com"'));
  await ctx.close();
}

// ---------------------------------------------------------------- T3 color swatches (brand)
{
  const { p, ctx } = await fresh();
  const { id } = await selectWord(p, 1);
  await p.click('.mc-tt [data-tt="color"]'); await tick(p);
  check('T3 color popover open', await p.isVisible('.mc-tt-colors'));
  const labels = await p.$$eval('.mc-tt-swatch', (s) => s.map((x) => x.getAttribute('aria-label')));
  check('T3 brand swatches offered', labels.some((l) => l.startsWith('Brand primary')) && labels.some((l) => l.startsWith('Brand secondary')) && labels.some((l) => l.startsWith('Brand text')), labels);
  await shot(p, '04-colors', 'colors');
  const primary = labels.find((l) => l.startsWith('Brand primary')).split(' ').pop();
  await p.click('.mc-tt-swatch:nth-child(2)'); await tick(p);
  let html = (await blockById(p, id)).html;
  check('T3 color applied as inline style', /color:\s*(rgb|#)/i.test(html), { primary, html: html.slice(0, 200) });
  await p.click('.mc-tt [data-tt="color"]'); await tick(p);
  await p.click('.mc-tt-swatch-none'); await tick(p);
  html = (await blockById(p, id)).html;
  check('T3 "Default color" removes the inline color', !/color:\s*(rgb|#)/i.test(html) && !html.includes('#010203') && !html.includes('rgb(1, 2, 3)'), html.slice(0, 200));
  await ctx.close();
}

// ---------------------------------------------------------------- T4 keyboard only
{
  const { p, ctx } = await fresh();
  // Start from "nothing selected" without depending on the staged Esc order (text -> block -> deselect): click the gray margin.
  await p.locator('.mc-canvas-wrap').click({ position: { x: 5, y: 5 } }); await tick(p);
  check('T4 nothing selected at start', (await p.locator('.mc-block.selected').count()) === 0);
  // Tab into the canvas and select the text block with arrows
  await p.locator('.mc-block:has([data-editable])').nth(1).focus();
  await p.keyboard.press('Enter'); await tick(p); // select
  await p.keyboard.press('Enter'); await tick(p); // edit (caret at the end)
  check('T4 Enter puts the caret into the text', await p.evaluate(() => !!document.activeElement?.matches('[data-editable][contenteditable="true"]')));
  const id = await p.evaluate(() => document.activeElement.dataset.editable);
  await p.keyboard.press('Shift+Home'); await tick(p, 250);
  check('T4 keyboard selection shows the toolbar', await barVisible(p));
  await p.keyboard.press('Alt+F10'); await tick(p);
  check('T4 Alt+F10 focuses the first toolbar button', await p.evaluate(() => document.activeElement?.dataset.tt === 'bold'));
  check('T4 exactly one tab stop in the toolbar', (await p.$$eval('.mc-tt button', (bs) => bs.filter((x) => x.tabIndex === 0).length)) === 1);
  await p.keyboard.press('ArrowRight'); await tick(p);
  check('T4 ArrowRight moves to Italic', await p.evaluate(() => document.activeElement?.dataset.tt === 'italic'));
  await p.keyboard.press('Enter'); await tick(p);
  check('T4 Enter on Italic formats the selection', /<i>|<em>/.test((await blockById(p, id)).html));
  check('T4 focus stays on the toolbar button', await p.evaluate(() => document.activeElement?.dataset.tt === 'italic'));
  await p.keyboard.press('End'); await tick(p);
  check('T4 End jumps to the last button', await p.evaluate(() => { const bs = [...document.querySelectorAll('.mc-tt .mc-tt-btn')]; return document.activeElement === bs[bs.length - 1]; }));
  await p.keyboard.press('Home'); await tick(p);
  await p.keyboard.press('Delete'); await tick(p);
  check('T4 Delete on a toolbar button does not delete the block', (await p.locator('.mc-block.selected').count()) === 1);
  await shot(p, '05-keyboard-focus', 'keyboard-focus');
  await p.keyboard.press('Escape'); await tick(p);
  check('T4 Esc returns focus to the text, selection kept', await p.evaluate(() => !!document.activeElement?.matches('[contenteditable="true"]') && window.getSelection().toString().length > 0));
  // link via keyboard only
  await p.keyboard.press('Control+k'); await tick(p);
  await p.keyboard.type('https://kb.example'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Space');
  await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Enter'); await tick(p);
  check('T4 keyboard-only link with new tab', /<a href="https:\/\/kb\.example" target="_blank"/.test((await blockById(p, id)).html), (await blockById(p, id)).html.slice(0, 200));
  await p.keyboard.press('Escape'); await tick(p); // closes the toolbar and leaves the text (staged Esc: text -> block -> deselect)
  check('T4 Esc in the text closes the toolbar, block still selected and focused', !(await barVisible(p)) && await p.evaluate(() => document.activeElement?.matches('.mc-block.selected')));
  check('T4 hidden popovers never match [role=dialog]', (await p.locator('.mc-tt-pop[role="dialog"]').count()) === 0);
  await ctx.close();
}

// ---------------------------------------------------------------- T5 IME composition (Japanese)
{
  const { p, ctx } = await fresh('', { width: 1400, height: 1000 }, 'ja-JP');
  const cdp = await ctx.newCDPSession(p);
  const { id } = await selectWord(p, 1);
  check('T5 toolbar visible before composition', await barVisible(p));
  await p.evaluate(() => {
    window.__ttFlips = 0;
    const t = document.querySelector('.mc-tt');
    new MutationObserver((m) => { window.__ttFlips += m.filter((x) => x.attributeName === 'hidden' || x.attributeName === 'style').length; }).observe(t, { attributes: true });
  });
  await cdp.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 }); await tick(p, 120);
  await cdp.send('Input.imeSetComposition', { text: 'かん', selectionStart: 2, selectionEnd: 2 }); await tick(p, 120);
  await cdp.send('Input.imeSetComposition', { text: '漢字', selectionStart: 2, selectionEnd: 2 }); await tick(p, 120);
  const during = await p.evaluate(() => window.__ttFlips);
  check('T5 no toolbar show/hide/move while composing', during === 0, during);
  check('T5 Enter during composition is not a shortcut target (no block change)', (await p.locator('.mc-block.selected').count()) === 1);
  await cdp.send('Input.insertText', { text: '漢字' }); await tick(p, 300);
  const html = (await blockById(p, id)).html;
  check('T5 committed Japanese text stored', html.includes('漢字'), html.slice(0, 120));
  check('T5 after composition the caret is collapsed -> toolbar hidden', !(await barVisible(p)));
  // Japanese in the link popover: Enter while composing must not apply
  await selectWord(p, 1);
  await p.keyboard.press('Control+k'); await tick(p);
  await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 }); await tick(p);
  await p.keyboard.press('Enter'); await tick(p);
  check('T5 Enter while composing in the URL field does not submit', await p.isVisible('.mc-tt-link'));
  await cdp.send('Input.insertText', { text: '' }); await p.keyboard.press('Escape'); await tick(p);
  await ctx.close();
}

// ---------------------------------------------------------------- T6 placement: flip + follow scroll
{
  const { p, ctx } = await fresh('', { width: 1400, height: 700 });
  // the first text block sits near the top of the canvas: scroll so its text is at the very top of the visible area
  const { ed } = await selectWord(p, 0);
  await ed.evaluate((e) => { const w = document.querySelector('.mc-canvas-wrap'); w.scrollTop += e.getBoundingClientRect().top - w.getBoundingClientRect().top - 6; });
  await tick(p, 250);
  let g = await geom(p);
  check('T6 flips below when there is no room above', g.placement === 'below' && !g.overlap && g.inside, g);
  await shot(p, '06-flipped-below');
  await p.evaluate(() => { document.querySelector('.mc-canvas-wrap').scrollTop -= 120; });
  await tick(p, 250);
  g = await geom(p);
  check('T6 after scrolling it follows the text and goes back above', g.placement === 'above' && !g.overlap && g.inside, g);
  // Follow scroll, then settle (PR #111 review): while scrolling the toolbar moves exactly with the text (sampled in the
  // first frame after the scroll); once scrolling stops it is placed from scratch: next to the text, clear of the text
  // and of the block toolbar. (The old check compared the settled positions and assumed the dodge never changes, which
  // is not true when the block toolbar itself moved; the review traced main's +6px to that.)
  const before = g;
  const mid = await p.evaluate(() => new Promise((res) => {
    const w = document.querySelector('.mc-canvas-wrap');
    const s = window.getSelection().getRangeAt(0);
    const t0 = document.querySelector('.mc-tt').getBoundingClientRect().top;
    const s0 = s.getBoundingClientRect().top;
    const from = w.scrollTop;
    w.scrollTop = from >= 40 ? from - 40 : from + 30;
    const applied = w.scrollTop - from;
    requestAnimationFrame(() => res({ applied, dSel: s.getBoundingClientRect().top - s0, dBar: document.querySelector('.mc-tt').getBoundingClientRect().top - t0 }));
  }));
  check('T6 scroll actually applied', Math.abs(mid.applied) >= 20, mid);
  check('T6 while scrolling it moves exactly with the text', Math.abs(mid.dBar - mid.dSel) < 2 && Math.abs(mid.dSel + mid.applied) < 2, mid);
  await tick(p, 300);
  g = await geom(p);
  const settled = await chromeHit(p);
  check('T6 after scrolling stops: clear of the text and of the block toolbar, inside, next to the text', !g.overlap && g.inside && !settled.hit && settled.near, { ...settled, placement: g.placement, before: before.placement });
  // selection near the right edge: clamped horizontally inside the canvas area
  await p.setViewportSize({ width: 900, height: 700 }); await tick(p, 300);
  g = await geom(p);
  check('T6 still inside after resize', g.inside, g);
  await ctx.close();
}

// ---------------------------------------------------------------- T6b settled placement sweep (PR #111 reviews)
// After every scroll step has settled (220 ms: past scrollend / the 120 ms fallback), the format bar must cover neither
// the selected text nor the selected block's toolbar. Steps: real wheel scrolls of 14px (20 down, 20 up), or keyboard
// (Shift+Down / Shift+Up: the caret drives the scroll), starting with a word near the bottom of the canvas, in the first
// four text blocks. Variants: en / ja / rtl / 900x600 / 390 touch, no `scrollend` support (timer fallback), keyboard,
// and the iframe embed (examples/embed.html?mode=iframe, served from the repo root; needs `npm run build:lib`).
// Counts are logged per variant (selHits / chromeHits) so they can be compared with main using the same probe
// (main 976e575: selection 0 everywhere; block toolbar en 4, ja 4, rtl 0, 900x600 6, 390 touch 40, no scrollend 4,
// keyboard 0, iframe 4. This PR: 0 / 0 in every variant).
const { createServer } = await import('node:http');
const { existsSync, readFileSync, statSync } = await import('node:fs');
const { extname, join, normalize } = await import('node:path');
const ROOT = new URL('../../', import.meta.url).pathname;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css' };
const rootServer = createServer((req, rsp) => {
  const f = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, ''));
  if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
  rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
  rsp.end(readFileSync(f));
});
await new Promise((r) => rootServer.listen(0, '127.0.0.1', r)); // a free port of its own
const EMBED = `http://127.0.0.1:${rootServer.address().port}/examples/embed.html?mode=iframe`;

/** Format bar vs selection and vs block toolbar, in the document that holds the editor. */
const overlaps = (doc) => doc.evaluate(() => {
  const tt = document.querySelector('.mc-tt');
  const t = tt.getBoundingClientRect();
  const shown = !tt.hidden && !tt.classList.contains('mc-tt-off') && t.height > 0;
  const ch = document.querySelector('.mc-block.selected > .mc-chrome');
  const c = ch && getComputedStyle(ch).display !== 'none' && getComputedStyle(ch).visibility !== 'hidden' ? ch.getBoundingClientRect() : null;
  const s = window.getSelection();
  const r = s.rangeCount ? s.getRangeAt(0).getBoundingClientRect() : null;
  const x = (a) => !!(shown && a && a.width > 0 && t.left < a.right && t.right > a.left && t.top < a.bottom && t.bottom > a.top);
  const f = (a) => a && { top: Math.round(a.top), bottom: Math.round(a.bottom) };
  return { shown, chrome: x(c), sel: x(r), tt: f(t), ch: f(c), r: f(r) };
});

async function sweep(name, { q = '', vp, locale = 'en-US', touch = false, rtl = false, noScrollEnd = false, keys = false, embed = false }) {
  const ctx = await b.newContext({ locale, viewport: vp, ...(touch ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  if (rtl) await p.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.dir = 'rtl'; }));
  // a browser without `scrollend`: the listener never fires, the 120 ms quiet-time fallback has to settle
  if (noScrollEnd) await p.addInitScript(() => { const add = EventTarget.prototype.addEventListener; EventTarget.prototype.addEventListener = function (type, ...rest) { if (type === 'scrollend') return undefined; return add.call(this, type, ...rest); }; });
  await p.addInitScript(() => { try { localStorage.clear(); } catch { /* storage blocked */ } });
  await p.goto(embed ? EMBED : BASE + q);
  let doc = p;
  if (embed) {
    const fe = await p.waitForSelector('iframe');
    doc = await fe.contentFrame();
  }
  await doc.waitForSelector('.mc-root .mc-block [data-editable]');
  const fe = embed ? await (await doc.frameElement()).boundingBox() : { x: 0, y: 0 };
  let steps = 0;
  const selHits = [];
  const chromeHits = [];
  for (let n = 0; n < 4; n++) {
    const blk = doc.locator('.mc-block:has([data-editable])').nth(n);
    if (!(await blk.count())) break;
    try {
      await blk.click();
      await p.waitForTimeout(150);
      const ed = doc.locator('.mc-block.selected [data-editable]');
      const box = await ed.boundingBox(); // page coordinates
      const pt = await ed.evaluate((e, b) => { // frame coordinates
        for (let y = b.y + 10; y < b.y + b.height; y += 4) if (e.contains(document.elementFromPoint(b.x + 12, y))) return { x: b.x + 12, y };
        return { x: b.x + 12, y: b.y + 10 };
      }, { x: box.x - fe.x, y: box.y - fe.y, height: box.height });
      await p.mouse.dblclick(pt.x + fe.x, pt.y + fe.y);
      await p.waitForTimeout(250);
    } catch { continue; }
    if (!(await overlaps(doc)).shown) continue;
    // the selection near the bottom of the visible canvas
    await doc.evaluate(() => {
      const w = document.querySelector('.mc-canvas-wrap');
      const r = window.getSelection().getRangeAt(0).getBoundingClientRect();
      const v = w.getBoundingClientRect();
      w.scrollTop += r.bottom - Math.min(v.bottom, innerHeight) + 24;
    });
    await p.waitForTimeout(250);
    const wb = await doc.locator('.mc-canvas-wrap').boundingBox();
    await p.mouse.move(wb.x + wb.width / 2, wb.y + Math.min(wb.height, vp.height - wb.y) / 2);
    for (const dir of [1, -1]) {
      for (let i = 0; i < 20; i++) {
        if (keys) await p.keyboard.press(dir > 0 ? 'Shift+ArrowDown' : 'Shift+ArrowUp');
        else await p.mouse.wheel(0, 14 * dir);
        await p.waitForTimeout(220);
        const o = await overlaps(doc);
        if (!o.shown) continue;
        steps++;
        if (o.sel) selHits.push({ block: n, dir, i, tt: o.tt, r: o.r, ch: o.ch });
        if (o.chrome) chromeHits.push({ block: n, dir, i, tt: o.tt, ch: o.ch, r: o.r });
      }
    }
  }
  const info = { steps, selHits: selHits.length, chromeHits: chromeHits.length, firstSel: selHits.slice(0, 2), firstChrome: chromeHits.slice(0, 2) };
  check(`T6b ${name}: settled after each step, the format bar never covers the selected text`, steps >= 20 && selHits.length === 0, info);
  check(`T6b ${name}: settled after each step, the format bar does not cover the block toolbar`, chromeHits.length === 0, info);
  check(`T6b ${name}: no page errors`, errors.length === 0, errors);
  await ctx.close();
}
await sweep('desktop en', { vp: { width: 1400, height: 700 } });
await sweep('desktop ja', { q: '?lang=ja', vp: { width: 1400, height: 700 }, locale: 'ja-JP' });
await sweep('desktop rtl', { vp: { width: 1400, height: 700 }, rtl: true });
await sweep('900x600', { vp: { width: 900, height: 600 } });
await sweep('390 touch', { vp: { width: 390, height: 844 }, touch: true });
await sweep('no scrollend (timer fallback)', { vp: { width: 1400, height: 700 }, noScrollEnd: true });
await sweep('keyboard (Shift+Arrow)', { vp: { width: 1400, height: 700 }, keys: true });
await sweep('iframe embed', { vp: { width: 1400, height: 800 }, embed: true });
rootServer.close();

// ---------------------------------------------------------------- T7 placeholders
for (const [locale, ph, q] of [['en-US', 'Type your text…', ''], ['ja-JP', 'テキストを入力…', '?lang=ja']]) {
  const { p, ctx } = await fresh(q, { width: 1400, height: 1000 }, locale);
  await p.click('[data-block-type="text"]'); await tick(p, 250);
  const ed = p.locator('.mc-block.selected [data-editable]');
  const before = await ed.evaluate((e) => ({ empty: e.hasAttribute('data-empty'), ph: getComputedStyle(e, '::before').content, text: e.textContent, focused: document.activeElement === e }));
  check(`T7 ${locale} new text block is empty with a placeholder`, before.empty && before.ph === `"${ph}"` && before.text === '', before);
  check(`T7 ${locale} new text block has the caret`, before.focused);
  if (locale === 'en-US') await shot(p, '07-placeholder', 'placeholder');
  let exported = await exportHtml(p);
  check(`T7 ${locale} placeholder never exported`, !exported.includes(ph) && !exported.includes('data-placeholder') && !exported.includes('Write something'), '');
  await ed.click(); await p.keyboard.type('Hello'); await tick(p);
  check(`T7 ${locale} typing hides the placeholder`, await ed.evaluate((e) => !e.hasAttribute('data-empty') && getComputedStyle(e, '::before').content === 'none'));
  await p.keyboard.press('Control+a'); await p.keyboard.press('Backspace'); await tick(p);
  check(`T7 ${locale} clearing shows it again`, await ed.evaluate((e) => e.hasAttribute('data-empty')));
  exported = await exportHtml(p);
  check(`T7 ${locale} still not exported after editing`, !exported.includes(ph));
  // unselected empty block keeps the placeholder visible; preview hides it
  await p.locator('.mc-block:not(.selected)').first().click(); await tick(p);
  check(`T7 ${locale} unselected empty block shows the placeholder`, await p.evaluate(() => { const e = document.querySelector('[data-editable][data-empty]'); return !!e && getComputedStyle(e, '::before').content !== 'none'; }));
  await ctx.close();
}

// ---------------------------------------------------------------- T8 heading inline editing
{
  const { p, ctx } = await fresh();
  const { ed, id } = await selectWord(p, 1, 'heading');
  check('T8 heading selection shows the toolbar', await barVisible(p));
  check('T8 heading toolbar has no inline formats', (await p.locator('.mc-tt [data-tt="bold"]').count()) === 0 && (await p.locator('.mc-tt [data-tt="align-center"]').count()) === 1);
  await p.keyboard.type('Fresh');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Control+b');
  await tick(p);
  const h = await blockById(p, id);
  check('T8 typing replaces the selected word, stored as plain text', h.text.includes('Fresh') && !/[<\n]/.test(h.text), h.text);
  check('T8 panel text field follows', (await p.inputValue(`.mc-panel [data-heading-text="${id}"]`)) === h.text);
  check('T8 no markup inside the heading', await ed.evaluate((e) => !e.querySelector('b, strong, br, div, p')));
  await ctx.close();
}

// ---------------------------------------------------------------- T9 dark + 390px screenshots
{
  const { p, ctx } = await fresh();
  await p.click('#theme-dark'); await tick(p, 250);
  await selectWord(p, 1);
  check('T9 dark: toolbar visible', await barVisible(p));
  const g = await geom(p);
  check('T9 dark: inside & not covering', g.inside && !g.overlap, g);
  await shot(p, '08-toolbar-dark', 'toolbar-dark');
  await ctx.close();
}
{
  const { p, ctx } = await fresh('', { width: 390, height: 844 });
  await selectWord(p, 1);
  check('T9 390px: toolbar visible', await barVisible(p));
  const g = await geom(p);
  check('T9 390px: inside the viewport & not covering', g.inside && !g.overlap && g.t.right <= 390 && g.t.left >= 0, g);
  check('T9 390px: no page horizontal scroll', await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await shot(p, '09-toolbar-390', 'toolbar-390');
  await p.keyboard.press('Control+k'); await tick(p);
  const gl = await geom(p, '.mc-tt-link');
  check('T9 390px: link popover inside & not covering', gl.inside && !gl.overlap, gl);
  await shot(p, '10-link-390', 'link-390');
  await ctx.close();
}

// ---------------------------------------------------------------- T10 interplay with 1-7 (staged Esc, block clipboard, ? dialog)
{
  const { p, ctx } = await fresh();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
  await selectWord(p, 1);
  const n0 = await p.locator('.mc-block').count();
  await p.keyboard.press('Control+c'); await tick(p);
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('Control+v'); await tick(p, 300);
  check('T10 Ctrl+C / Ctrl+V while editing stay native text (no block pasted)', (await p.locator('.mc-block').count()) === n0);
  await selectWord(p, 1);
  await p.keyboard.press('Escape'); await tick(p);
  check('T10 Esc 1: toolbar closed and the block itself is focused and selected', !(await barVisible(p)) && await p.evaluate(() => document.activeElement?.classList.contains('mc-block') && document.activeElement.classList.contains('selected')));
  await p.keyboard.press('Control+c'); await tick(p);
  await p.keyboard.press('Control+v'); await tick(p, 400);
  check('T10 block copy / paste works after Esc', (await p.locator('.mc-block').count()) === n0 + 1, await p.locator('.mc-block').count());
  await p.keyboard.press('Escape'); await tick(p); // (focus is on the pasted copy, selected)
  check('T10 further Esc deselects', (await p.locator('.mc-block.selected').count()) === 0);
  await p.keyboard.press('?'); await tick(p);
  check('T10 ? dialog is the only [role=dialog]', (await p.locator('[role="dialog"]').count()) === 1);
  const txt = await p.locator('[role="dialog"]').textContent();
  check('T10 ? dialog lists the text toolbar shortcuts', txt.includes('Text editing') && txt.includes('F10') && txt.includes('Link'), txt.slice(0, 120));
  await shot(p, '11-shortcuts-dialog');
  await p.keyboard.press('Escape'); await tick(p);
  await ctx.close();
}

await b.close();
const { writeFileSync } = await import('node:fs');
writeFileSync(`${OUT}/results.jsonl`, log.map((l) => JSON.stringify({ ts: new Date().toISOString(), suite: 'text-toolbar-real', ...l })).join('\n') + '\n');
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);

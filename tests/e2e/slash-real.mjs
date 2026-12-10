// Real-browser checks for the `/` slash command (ROADMAP 1-2): opening at the caret in an empty text block / at a line start, live
// filtering, keyboard (↑↓ Enter Esc Backspace), mouse, "replace when empty, else insert after", the labeled undo step, the combobox
// ARIA on the editable, never mid-word / in a URL, IME composition (Japanese) via CDP, the list staying above a phone's soft
// keyboard (visualViewport shrink, emulated) and no blank line left after a /command on a line of its own. NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4731/] [CHROME=/path] [SHOTS=docs/images/slash] node tests/e2e/slash-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4731 --strictPort`)
// Every check is also appended to $OUT/slash-real.jsonl (one JSON object per line) for later analysis.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4731/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-slash';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/slash-real.jsonl`;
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

async function fresh({ vp = { width: 1400, height: 1000 }, q = '?lang=en', locale = 'en-US', touch = false } = {}) {
  const ctx = await b.newContext({ locale, viewport: vp, hasTouch: touch, isMobile: touch });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); } catch {} });
  // the demo's built-in patterns are covered by patterns-real.mjs; here they would add matches to the block searches
  await p.goto(BASE + q + (q.includes('?') ? '&' : '?') + 'patterns=0');
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(150);
  return { p, ctx, errors };
}
const shot = async (p, n, docName) => {
  await p.waitForTimeout(250);
  await p.screenshot({ path: `${OUT}/${n}.png` });
  if (SHOTS && docName) await p.screenshot({ path: `${SHOTS}/${docName}.png` });
};
const popOpen = (p) => p.locator('.mc-ins-pop.mc-ins-inline').count().then((n) => n === 1);
const ids = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.mc-block')).map((el) => el.dataset.id));
const selected = (p) => p.evaluate(() => { const s = document.querySelector('.mc-block.selected'); return s ? { id: s.dataset.id, text: !!s.querySelector('[data-editable]'), heading: !!s.querySelector('[data-heading-editable]'), button: !!s.querySelector('.mc-btn, a[role], table') } : null; });
const ed = (p) => p.locator('.mc-block.selected [data-editable]');
const aria = (p) => ed(p).evaluate((e) => ({ role: e.getAttribute('role'), multi: e.getAttribute('aria-multiline'), auto: e.getAttribute('aria-autocomplete'), expanded: e.getAttribute('aria-expanded'), ad: e.getAttribute('aria-activedescendant'), controls: e.getAttribute('aria-controls'), on: document.querySelector('.mc-ins-opt.on')?.id ?? null, ctlOk: !!(e.getAttribute('aria-controls') && document.getElementById(e.getAttribute('aria-controls'))) }));
const undoTitle = (p) => p.locator('.mc-toolbar button').first().getAttribute('title');

/** A new, empty text block at the end of the email, in edit mode with the caret in it. */
async function emptyText(p) {
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').click();
  await p.locator('.mc-ins-opt[data-ins-item="block:text"]').click();
  await p.waitForTimeout(250);
  await ed(p).click();
  await p.keyboard.press('Control+a');
  await p.keyboard.press('Delete');
  await p.waitForTimeout(100);
  return (await selected(p)).id;
}

// ---------------------------------------------------------------- 1. keyboard: open, filter, insert (replace), undo label
section = 'keyboard';
{
  const { p, ctx, errors } = await fresh();
  const id = await emptyText(p);
  const n0 = (await ids(p)).length;
  await p.keyboard.type('/');
  await p.waitForTimeout(150);
  check('"/" in an empty text block opens the inline list', await popOpen(p));
  const g = await p.evaluate(() => {
    const s = getSelection().getRangeAt(0).getBoundingClientRect();
    const e = document.querySelector('.mc-block.selected [data-editable]').getBoundingClientRect();
    const caret = s.height ? s : e;
    const pr = document.querySelector('.mc-ins-pop').getBoundingClientRect();
    return { gapBelow: Math.round(pr.top - caret.bottom), gapAbove: Math.round(caret.top - pr.bottom), left: Math.round(pr.left - caret.left) };
  });
  check('the list sits next to the caret (just below or above it)', (g.gapBelow >= 0 && g.gapBelow <= 16) || (g.gapAbove >= 0 && g.gapAbove <= 16), g);
  let a = await aria(p);
  check('the editable stays a multiline textbox with aria-autocomplete=list, aria-expanded, aria-controls, aria-activedescendant = the active option', a.role === 'textbox' && a.multi === 'true' && a.auto === 'list' && a.expanded === 'true' && a.ctlOk && a.ad && a.ad === a.on, a);
  check('focus stays in the text', await ed(p).evaluate((e) => document.activeElement === e));
  const L = await p.evaluate(() => {
    const os = Array.from(document.querySelectorAll('.mc-ins-opt')).map((o) => o.getBoundingClientRect());
    const body = document.querySelector('.mc-ins-body');
    const br = body.getBoundingClientRect();
    return { oneCol: os.every((r, i) => i === 0 || r.top >= os[i - 1].bottom - 1), sameLeft: os.every((r) => Math.abs(r.left - os[0].left) < 1), visible: os.filter((r) => r.top >= br.top - 1 && r.bottom <= br.bottom + 1).length, scrolls: body.scrollHeight > body.clientHeight, hint: document.querySelector('.mc-ins-opt-hint')?.textContent ?? '' };
  });
  check('one-column list with hints, about 8 visible, the rest scrolls', L.oneCol && L.sameLeft && L.visible >= 6 && L.visible <= 9 && L.scrolls && L.hint === 'Paragraphs of text', L);
  await shot(p, '01-open', 'desktop-open');
  await p.keyboard.type('butt');
  await p.waitForTimeout(120);
  check('typing filters live', (await p.locator('.mc-ins-opt').count()) === 1 && (await p.locator('.mc-ins-opt').first().getAttribute('data-ins-item')) === 'block:button');
  await shot(p, '02-filter', 'desktop-filter');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const after = await ids(p);
  check('Enter replaces the empty text block (same count, old block gone)', after.length === n0 && !after.includes(id), { n0, n: after.length });
  const sel = await selected(p);
  check('the new block is selected and in view', !!sel && !sel.text && await p.locator('.mc-block.selected').isVisible());
  check('one undo step, labeled', /Insert button with \//.test(await undoTitle(p)), await undoTitle(p));
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(200);
  check('undo brings the text block back', (await ids(p)).includes(id));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. line start in a block with text: insert after; arrows; mouse
section = 'line-start';
{
  const { p, ctx, errors } = await fresh();
  const id = await emptyText(p);
  await p.keyboard.type('Hello');
  await p.keyboard.press('Shift+Enter');
  await p.keyboard.type('/');
  await p.waitForTimeout(120);
  check('"/" at the start of a later line opens it', await popOpen(p));
  const a0 = (await aria(p)).ad;
  await p.keyboard.press('ArrowDown');
  const a1 = (await aria(p)).ad;
  check('↓ moves the active option (aria-activedescendant follows)', a0 !== a1 && a1 === (await aria(p)).on, { a0, a1 });
  await p.keyboard.press('ArrowUp');
  check('↑ moves back', (await aria(p)).ad === a0);
  await p.keyboard.type('div');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const all = await ids(p);
  const i = all.indexOf(id);
  const selNow = await selected(p);
  const chromeLabel = await p.locator('.mc-block.selected > .mc-chrome').innerText().catch(() => '');
  check('a block with text stays; the new block goes right after it', i >= 0 && selNow?.id === all[i + 1] && /Divider/.test(chromeLabel), { i, chromeLabel });
  const txt = await p.locator(`.mc-block[data-id="${id}"] [data-editable]`).innerText();
  check('the text keeps its content, without "/div"', txt.includes('Hello') && !txt.includes('/'), txt);
  // mouse
  await p.locator(`.mc-block[data-id="${id}"]`).click();
  await p.waitForTimeout(150);
  await ed(p).press('End');
  await ed(p).press('Control+End');
  await p.keyboard.press('Shift+Enter');
  await p.keyboard.type('/spa');
  await p.waitForTimeout(120);
  await p.locator('.mc-ins-opt[data-ins-item="block:spacer"]').click();
  await p.waitForTimeout(300);
  const all2 = await ids(p);
  check('a click on an option inserts like Enter', all2.length === all.length + 1 && !(await popOpen(p)));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. closing keeps the text; never mid-word / in a URL
section = 'close';
{
  const { p, ctx, errors } = await fresh();
  await emptyText(p);
  await p.keyboard.type('/ima');
  await p.waitForTimeout(100);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(100);
  check('Esc closes', !(await popOpen(p)));
  check('Esc keeps the typed text and the selection', (await ed(p).innerText()).trim() === '/ima' && !!(await selected(p)));
  check('closed: still role=textbox, autocomplete attributes removed (aria-expanded / -autocomplete / -controls / -activedescendant)', await ed(p).evaluate((e) => e.getAttribute('role') === 'textbox' && !e.hasAttribute('aria-expanded') && !e.hasAttribute('aria-autocomplete') && !e.hasAttribute('aria-controls') && !e.hasAttribute('aria-activedescendant')));
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  await p.keyboard.type('/h');
  await p.keyboard.press('Backspace');
  check('Backspace to "/" keeps it open', await popOpen(p));
  await p.keyboard.press('Backspace');
  await p.waitForTimeout(80);
  check('Backspace past "/" closes', !(await popOpen(p)));
  await p.keyboard.type('/te');
  await p.locator('.mc-toolbar').click({ position: { x: 600, y: 20 } });
  await p.waitForTimeout(120);
  check('a click elsewhere closes, text stays', !(await popOpen(p)) && (await p.locator('.mc-block [data-editable]').last().innerText()).includes('/te'));
  await p.locator('.mc-block:has([data-editable])').last().click();
  await p.waitForTimeout(150);
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  for (const s of ['a/', 'https://example.com/x', 'and /or']) {
    await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
    await p.keyboard.type(s);
    await p.waitForTimeout(80);
    check(`"${s}": no list (mid-word / URL / after text)`, !(await popOpen(p)));
  }
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  await p.keyboard.type('/x');
  await p.keyboard.press('Home');
  await p.keyboard.up('Home');
  await p.waitForTimeout(80);
  check('moving the caret before "/" closes', !(await popOpen(p)));
  // headings: "/" is a character
  await p.locator('.mc-block:has([data-heading-editable])').first().click();
  await p.waitForTimeout(150);
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  await p.keyboard.type('/');
  check('headings never open it', !(await popOpen(p)));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 4. IME (Japanese) via CDP
section = 'ime';
{
  const { p, ctx, errors } = await fresh({ q: '?lang=ja', locale: 'ja-JP' });
  const cdp = await ctx.newCDPSession(p);
  const compose = async (steps, commit) => {
    for (const s of steps) { await cdp.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length }); await p.waitForTimeout(40); }
    if (commit !== undefined) await cdp.send('Input.insertText', { text: commit });
    await p.waitForTimeout(100);
  };
  await emptyText(p);
  const n0 = (await ids(p)).length;
  await compose(['/'], '/');
  check('a "/" committed from an IME composition does not open it', !(await popOpen(p)));
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  await compose(['／'], '／');
  check('a full-width "／" does not open it', !(await popOpen(p)));
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  await p.keyboard.type('/');
  check('a typed "/" opens it (ja UI)', await popOpen(p));
  await compose(['m', 'み', 'みd', 'みだ', 'みだs', 'みだし']);
  check('composing never inserts anything', (await ids(p)).length === n0 && await popOpen(p));
  await compose([], 'みだし');
  check('the committed reading filters (みだし -> 見出し)', (await p.locator('.mc-ins-opt').first().getAttribute('data-ins-item')) === 'block:heading', await p.locator('.mc-ins-opt').allTextContents());
  await shot(p, '03-ime-ja', 'desktop-ja-ime');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const sel = await selected(p);
  check('Enter after the composition inserts the heading', !!sel?.heading, sel);
  check('undo label in Japanese', /\/ で見出しを挿入/.test(await undoTitle(p)), await undoTitle(p));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 5. 390px phone: inline list at the caret (not a sheet), fits
section = '390px';
for (const mode of ['light', 'dark']) {
  const vp = { width: 390, height: 844 };
  const { p, ctx, errors } = await fresh({ vp, touch: true, q: `?lang=en&mode=${mode}` });
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').tap();
  await p.locator('.mc-ins-opt[data-ins-item="block:text"]').tap();
  await p.waitForTimeout(400);
  await ed(p).tap();
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  await p.keyboard.type('/');
  await p.waitForTimeout(200);
  const r = await p.evaluate(() => { const e = document.querySelector('.mc-ins-pop'); const x = e.getBoundingClientRect(); return { sheet: e.classList.contains('mc-ins-sheet'), modal: e.getAttribute('aria-modal'), left: x.left, right: x.right, top: x.top, bottom: x.bottom, backdrop: !!document.querySelector('.mc-ins-backdrop') }; });
  check(`inline list, not a bottom sheet (${mode})`, !r.sheet && r.modal === null && !r.backdrop, r);
  check(`fits the screen width (${mode})`, r.left >= 0 && r.right <= vp.width, r);
  await shot(p, `04-390-${mode}`, `mobile-390-${mode}`);
  await p.keyboard.type('ima');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  check(`inserts on the phone (${mode})`, !(await popOpen(p)) && /Insert image/.test(await undoTitle(p)));
  check(`no page errors (${mode})`, errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 6. soft keyboard (visualViewport), ARIA roles, no leftover line
section = 'keyboard-vv';
{
  const vp = { width: 390, height: 844 };
  const { p, ctx, errors } = await fresh({ vp, touch: true });
  // Emulate the soft keyboard: like iOS Safari / Chrome Android, only window.visualViewport shrinks (innerHeight stays).
  await p.evaluate(() => {
    const real = window.visualViewport;
    const fake = new EventTarget();
    const live = new Set();
    const add = fake.addEventListener.bind(fake);
    const rem = fake.removeEventListener.bind(fake);
    fake.addEventListener = (t, f, o) => { live.add(t + '|' + (f.name || 'fn')); add(t, f, o); };
    fake.removeEventListener = (t, f, o) => { live.delete(t + '|' + (f.name || 'fn')); rem(t, f, o); };
    Object.assign(fake, { offsetTop: 0, offsetLeft: 0, width: real.width, height: real.height, scale: 1, pageTop: 0, pageLeft: 0 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
    window.__kb = (h) => { fake.height = h; fake.dispatchEvent(new Event('resize')); };
    window.__vvListeners = () => live.size;
  });
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').tap();
  await p.locator('.mc-ins-opt[data-ins-item="block:text"]').tap();
  await p.waitForTimeout(400);
  await ed(p).tap();
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  // put the line low on the screen, where the keyboard will be
  await p.evaluate(() => { const e = document.querySelector('.mc-block.selected'); const sc = e.closest('.mc-canvas-wrap, .mc-main'); const r = e.getBoundingClientRect(); if (sc) sc.scrollTop -= Math.max(0, 640 - r.top); });
  await p.waitForTimeout(150);
  await p.keyboard.type('/');
  await p.waitForTimeout(200);
  check('list open', await popOpen(p));
  const rect = () => p.evaluate(() => { const r = document.querySelector('.mc-ins-pop').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
  const r0 = await rect();
  const caretTop = await p.evaluate(() => Math.round(document.querySelector('.mc-block.selected [data-editable]').getBoundingClientRect().top));
  const kbTop = 844 - 336; // a typical phone keyboard
  await p.evaluate((h) => window.__kb(h), kbTop);
  await p.waitForTimeout(200);
  const r1 = await rect();
  check('keyboard opens (visualViewport 844 -> 508): the list moves above it', r1.bottom <= kbTop && r1.top >= 0, { before: r0, after: r1, caretTop, kbTop });
  await shot(p, '06-390-keyboard', 'mobile-390-keyboard');
  await p.evaluate(() => window.__kb(844));
  await p.waitForTimeout(200);
  check('keyboard closes: the list may use the space again', (await rect()).bottom > 0, await rect());
  const a = await ed(p).evaluate((e) => { const c = document.getElementById(e.getAttribute('aria-controls')); const pop = document.querySelector('.mc-ins-pop'); return { role: e.getAttribute('role'), expanded: e.getAttribute('aria-expanded'), controls: c?.getAttribute('role'), popRole: pop.getAttribute('role'), dialogInside: !!pop.querySelector('[role=dialog], [role=tabpanel]') }; });
  check('ARIA: the editable stays role=textbox, aria-controls -> the listbox, the inline popup is not a dialog', a.role === 'textbox' && a.expanded === 'true' && a.controls === 'listbox' && a.popRole === null && !a.dialogInside, a);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(100);
  check('visualViewport listeners removed on close', await p.evaluate(() => window.__vvListeners()) === 0);
  // "Hello", Enter, "/divid", Enter: the text keeps no empty line / trailing <br>
  await p.keyboard.press('Control+a'); await p.keyboard.press('Delete');
  await p.keyboard.type('Hello');
  await p.keyboard.press('Enter');
  await p.keyboard.type('/divid');
  await p.waitForTimeout(150);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const sel = await selected(p);
  const textHtml = await p.evaluate((id) => { const all = Array.from(document.querySelectorAll('.mc-canvas .mc-block')); const i = all.findIndex((x) => x.dataset.id === id); const t = all[i - 1]; const ed = t?.querySelector('[data-editable]'); return (ed ?? t)?.innerHTML ?? ''; }, sel?.id);
  const clean = textHtml.replace(/<[^>]+class="mc-(chrome|ins)[\s\S]*$/, '');
  check('"Hello" Enter "/divid" Enter: no empty line or trailing <br> left in the text', /Hello/.test(clean) && !/<br\s*\/?>\s*(<\/(p|div)>)?\s*$/.test(clean.trim()) && !/<(p|div)>(\s|<br\s*\/?>)*<\/(p|div)>/.test(clean), clean.slice(0, 200));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

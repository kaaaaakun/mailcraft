// Real-browser checks for the pre-send Checks (badge + preview Checks tab) and the Plain text tab. NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4292/] [CHROME=/path] [SHOTS=docs/images/checks] node tests/e2e/checks-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2`, `npm run build:lib` (the sample design is built from dist/) and
//    `npm run build && npx vite preview --outDir dist-demo --port 4292`)
import { chromium } from 'playwright-core';
import { mkdirSync, appendFileSync } from 'node:fs';
import { createSampleDesign, createRow, createBlock, auditDesign } from '../../dist/mailcraft.js';
const BASE = process.env.BASE_URL ?? 'http://localhost:4292/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-checks';
const SHOTS = process.env.SHOTS ?? OUT;
mkdirSync(OUT, { recursive: true }); mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/checks-real.jsonl`;
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), name, ok, info }) + '\n');
  if (!ok) fails++;
};
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png` });
const tick = (p, ms = 150) => p.waitForTimeout(ms);

/** The sample with known problems: image without alt, button without link, no preheader, a link whose text contains markup. */
function flawed(lang = 'en') {
  const d = createSampleDesign(lang);
  d.body.preheader = '';
  const blocks = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
  const row = createRow([1]); const img = createBlock('image'); img.src = 'https://img.example.com/hero.png'; img.alt = '';
  row.columns[0].blocks.push(img); d.rows.splice(1, 0, row);
  const btn = blocks.find((x) => x.type === 'button'); btn.href = '';
  const txt = blocks.find((x) => x.type === 'text'); txt.html = '<p>Read <a href="">&lt;img src=x onerror=alert(1)&gt;</a> today.</p>';
  return d;
}
async function fresh(design, q = '', vp = { width: 1400, height: 950 }, locale = 'en-US') {
  const ctx = await b.newContext({ locale, viewport: vp });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
  // Hermetic network: the fixture image (img.example.com) never resolves, and the page's `load` event waits for it.
  // How long a failed DNS lookup takes depends on the host's resolver (1 s to 30 s seen), so goto() timed out at random.
  // Serve the example hosts locally (like render-matrix-real / export-shots) and abort everything else off-origin.
  await ctx.route('https://*.example.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64') }));
  await ctx.route((u) => u.origin !== new URL(BASE).origin && /^https?:$/.test(u.protocol) && !u.hostname.endsWith('.example.com'), (r) => r.abort());
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => { errors.push('dialog:' + d.message()); d.dismiss(); });
  await p.addInitScript((json) => { try { if (!sessionStorage.getItem('__kept')) { localStorage.setItem('mailcraft-demo-design', json); localStorage.removeItem('mailcraft:preview'); } sessionStorage.setItem('__kept', '1'); } catch {} }, JSON.stringify(design));
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  return { p, ctx, errors };
}
const badgeData = (p) => p.$eval('[data-checks-badge]', (e) => ({ ...e.dataset, label: e.getAttribute('aria-label') }));

// ---------------------------------------------------------------- 1 badge + Checks tab + go to block + live update
{
  const d = flawed();
  const expected = auditDesign(d, { locale: 'en' });
  const { p, ctx, errors } = await fresh(d);
  await tick(p, 600);
  const bd = await badgeData(p);
  const nErr = expected.filter((i) => i.severity === 'error').length;
  check('1 badge shows the error count from auditDesign', bd.level === 'error' && Number(bd.errors) === nErr, { bd, nErr });
  check('1 badge sits inside the canvas area, above the status bar', await p.evaluate(() => {
    const bb = document.querySelector('[data-checks-badge]').getBoundingClientRect();
    const c = document.querySelector('.mc-center').getBoundingClientRect();
    const s = document.querySelector('.mc-statusbar')?.getBoundingClientRect();
    return bb.right <= c.right && bb.bottom <= (s ? s.top : c.bottom) && bb.width > 40;
  }));
  await shot(p, '01-badge');
  await p.click('[data-checks-badge]'); await p.waitForSelector('.mc-ck'); await tick(p);
  check('1 badge opens the preview on the Checks tab (focus on the tab)', await p.evaluate(() => document.activeElement?.dataset.tab === 'checks' && document.querySelector('.mc-pv [data-tab="checks"]').getAttribute('aria-selected') === 'true'));
  const items = await p.$$eval('.mc-ck-item', (els) => els.map((e) => e.dataset.code));
  check('1 every issue is listed', items.length === expected.length && expected.every((i) => items.includes(i.code)), { items, expected: expected.map((i) => i.code) });
  check('1 groups ordered error / warning / info', JSON.stringify(await p.$$eval('.mc-ck-group', (g) => g.map((x) => x.dataset.severity))) === JSON.stringify(['error', 'warning', 'info'].filter((s) => expected.some((i) => i.severity === s))));
  const linkItem = await p.$eval('.mc-ck-item[data-code="link-empty"]', (e) => ({ text: e.textContent, imgs: e.querySelectorAll('img').length }));
  check('1 user content in messages is text, not markup (no <img>, no dialog)', linkItem.text.includes('<img src=x onerror=alert(1)>') && linkItem.imgs === 0 && !errors.some((x) => x.startsWith('dialog')), linkItem);
  await shot(p, '02-checks-tab');
  // go to the button
  const target = expected.find((i) => i.code === 'button-link-missing');
  await p.$eval('.mc-pv-stage', (s) => s.scrollTo(0, 0));
  await p.click('.mc-ck-item[data-code="button-link-missing"]'); await tick(p, 700);
  const after = await p.evaluate((id) => {
    const sel = document.querySelector('.mc-block.selected');
    const r = sel?.getBoundingClientRect(); const w = document.querySelector('.mc-canvas-wrap').getBoundingClientRect();
    return { open: !!document.querySelector('.mc-pv'), id: sel?.dataset.id, focused: document.activeElement === sel, inView: !!r && r.top >= w.top - 1 && r.bottom <= w.bottom + 1, want: id };
  }, target.blockId);
  check('1 clicking an issue closes the preview, selects + focuses + scrolls to the block', !after.open && after.id === after.want && after.focused && after.inView, after);
  await shot(p, '03-went-to-block');
  // live: delete the selected button (keyboard) -> one error fewer after the debounce
  await p.keyboard.press('Delete'); await tick(p, 100);
  const mid = Number((await badgeData(p)).errors);
  await tick(p, 600);
  const now = Number((await badgeData(p)).errors);
  check('1 badge re-runs after an edit (debounced)', now === nErr - 1 && mid >= now, { before: nErr, mid, now });
  check('1 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2 Plain text tab: width, copy, keyboard
{
  const { p, ctx, errors } = await fresh(createSampleDesign('en'));
  await p.click('[data-action="preview"]'); await p.waitForSelector('.mc-pv'); await tick(p);
  await p.focus('.mc-pv [data-tab="html"]');
  await p.keyboard.press('ArrowRight'); await tick(p);
  check('2 ArrowRight moves to the Plain text tab', await p.evaluate(() => document.activeElement?.dataset.tab === 'text'));
  const text = await p.textContent('.mc-pv-text');
  const longest = (s) => Math.max(...s.split('\n').map((l) => l.length));
  check('2 plain text is shown, no tags, wrapped at 78 by default', text.length > 100 && !/<[a-z]/i.test(text) && longest(text) <= 78, { longest: longest(text) });
  await shot(p, '04-plain-text');
  await p.selectOption('[data-action="wrap"]', '60'); await tick(p);
  const t60 = await p.textContent('.mc-pv-text');
  check('2 width 60 rewraps (longest line <= 60, except long URLs)', t60.split('\n').filter((l) => !/https?:\/\//.test(l)).every((l) => l.length <= 60) && t60 !== text);
  check('2 focus stays on the width select', await p.evaluate(() => document.activeElement?.dataset.action === 'wrap'));
  await p.click('[data-action="copy"]'); await tick(p, 200);
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  check('2 Copy puts the exact text on the clipboard', clip === t60 && (await p.textContent('.mc-pv-copystate')) === 'Copied', { len: clip.length });
  await p.keyboard.press('Escape'); await tick(p);
  await p.click('[data-action="preview"]'); await tick(p);
  check('2 last tab and width are remembered', (await p.getAttribute('.mc-pv [data-tab="text"]', 'aria-selected')) === 'true' && (await p.$eval('[data-action="wrap"]', (s) => s.value)) === '60');
  check('2 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3 ja + stacked layout + all good
{
  const { p, ctx } = await fresh(flawed('ja'), '?lang=ja', { width: 700, height: 900 }, 'ja-JP');
  await tick(p, 600);
  check('3 ja badge label', (await badgeData(p)).label.includes('送信前チェック'));
  await shot(p, '05-badge-stacked-ja');
  await p.click('[data-checks-badge]'); await p.waitForSelector('.mc-ck'); await tick(p);
  check('3 ja messages + fix hints', (await p.textContent('.mc-ck')).includes('直し方'));
  await shot(p, '06-checks-ja');
  const hs = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  check('3 no page h-scroll at 700', !hs);
  await ctx.close();
}

// ---------------------------------------------------------------- 3b stacked / bottom-sheet widths: the sticky badge stays in view
// and never covers the (sticky) palette strip, its tiles or the inserter + buttons, after real wheel scrolling
for (const width of [360, 390, 430, 600]) {
  const { p, ctx } = await fresh(flawed(), '', { width, height: 844 });
  await tick(p, 600);
  const geo = () => p.evaluate(() => {
    const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
    const hit = (a, c) => a.l < c.r && c.l < a.r && a.t < c.b && c.t < a.b;
    const visible = (c, m) => c.b > m.t && c.t < m.b && c.r > c.l && c.b > c.t;
    const badge = r(document.querySelector('[data-checks-badge]')), main = r(document.querySelector('.mc-main'));
    const sidebar = r(document.querySelector('.mc-sidebar'));
    const tiles = [...document.querySelectorAll('.mc-sidebar .mc-item, .mc-sidebar .mc-tab')].map(r).filter((c) => visible(c, main));
    const ins = [...document.querySelectorAll('[data-ins]')].map(r).filter((c) => visible(c, main));
    // a tap on each visible palette tile reaches the tile, not the badge
    const stolen = [...document.querySelectorAll('.mc-sidebar .mc-item')].filter((e) => {
      const c = r(e); if (!visible(c, main)) return false;
      const x = Math.min(Math.max((c.l + c.r) / 2, 1), innerWidth - 1), y = (c.t + c.b) / 2;
      return !!document.elementFromPoint(x, y)?.closest('[data-checks-badge]');
    }).length;
    return {
      layout: document.querySelector('.mc-root').dataset.layout, sheet: document.querySelector('.mc-root').dataset.sheet ?? null,
      scrollTop: Math.round(document.querySelector('.mc-main').scrollTop), badgeTop: Math.round(badge.t), sidebarBottom: Math.round(sidebar.b),
      inView: badge.t >= main.t && badge.b <= main.b, onSidebar: hit(badge, sidebar), onTile: tiles.some((c) => hit(badge, c)),
      onIns: ins.filter((c) => hit(badge, c)).length, stolen,
    };
  });
  const g0 = await geo();
  check(`3b ${width}: at rest the badge is in view and covers no palette tile / inserter +`, g0.layout === 'stacked' && g0.inView && !g0.onSidebar && !g0.onTile && g0.onIns === 0 && g0.stolen === 0, g0);
  const box = await p.$eval('.mc-canvas-wrap', (e) => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: Math.max(b.top, 0) + 40 }; });
  await p.mouse.move(box.x, Math.min(box.y, 700));
  for (let i = 0; i < 8; i++) { await p.mouse.wheel(0, 150); await tick(p, 60); }
  await tick(p, 300);
  const g1 = await geo();
  check(`3b ${width}: after wheel scrolling the badge stays in view below the sticky strip`, g1.scrollTop > 300 && g1.inView && !g1.onSidebar && !g1.onTile && g1.stolen === 0, g1);
  if (width === 390) await shot(p, '09-badge-stacked-scrolled');
  await ctx.close();
}

// ---------------------------------------------------------------- 4 severity colors meet WCAG AA in the light and dark themes
for (const mode of ['light', 'dark']) {
  const { p, ctx } = await fresh(flawed(), `?mode=${mode}`);
  await tick(p, 600);
  // contrast of an element's text color against its effective background (walks up through transparent backgrounds)
  const contrastOf = (sel) => p.$$eval(sel, (els) => els.map((e) => {
    const parse = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
    let bg = null; for (let n = e; n && !bg; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c.a > 0.99) bg = c; }
    const fg = parse(getComputedStyle(e).color);
    const L = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const a = L(fg), b2 = L(bg || { r: 255, g: 255, b: 255 });
    return +((Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05)).toFixed(2);
  }));
  const badge = await contrastOf('[data-checks-badge]');
  const pills = await contrastOf('.mc-ck-count');
  check(`4 ${mode}: badge text >= 4.5:1`, badge.every((r) => r >= 4.5), badge);
  check(`4 ${mode}: count pills >= 4.5:1`, pills.length > 0 && pills.every((r) => r >= 4.5), pills);
  await p.click('[data-checks-badge]'); await p.waitForSelector('.mc-ck'); await tick(p);
  const titles = await contrastOf('.mc-ck-gtitle span:first-of-type');
  const tab = await contrastOf('.mc-pv-tabcount');
  check(`4 ${mode}: group titles >= 4.5:1`, titles.length > 0 && titles.every((r) => r >= 4.5), titles);
  check(`4 ${mode}: tab count >= 4.5:1`, tab.every((r) => r >= 4.5), tab);
  if (mode === 'dark') { await shot(p, '07-checks-dark'); await p.keyboard.press('Escape'); await tick(p); await shot(p, '08-badge-dark'); }
  await ctx.close();
}

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);

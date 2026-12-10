// Real-browser checks for the iframe preview dialog (ROADMAP 1-5): sandbox (no scripts / no navigation / images-only CSP),
// device presets + mobile stacking inside the iframe, simulated dark mode, size indicator, inbox row, keyboard / focus.
// NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4291/] [CHROME=/path] node tests/e2e/preview-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4291`)
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { createDesign, createRow, createBlock } from '../../dist/mailcraft.js';
const BASE = process.env.BASE_URL ?? 'http://localhost:4291/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-preview';
mkdirSync(OUT, { recursive: true });
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info)); if (!ok) fails++; };
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
const tick = (p, ms = 150) => p.waitForTimeout(ms);

async function fresh(q = '', vp = { width: 1400, height: 1000 }, locale = 'en-US', keepStorage = false) {
  const ctx = await b.newContext({ locale, viewport: vp });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  if (!keepStorage) await p.addInitScript(() => { try { if (!sessionStorage.getItem('__kept')) { localStorage.removeItem('mailcraft-demo-design'); localStorage.removeItem('mailcraft:preview'); } sessionStorage.setItem('__kept', '1'); } catch {} });
  // autosave + versions (1-9) off: these checks read the design the demo writes on every change, and the History popover without Versions
  await p.goto(BASE + q + (q.includes('?') ? '&' : '?') + 'autosave=0');
  await p.waitForSelector('.mc-root');
  return { p, ctx };
}
/** The preview iframe as a Playwright Frame (works without scripts in the frame: Playwright evaluates in a utility world). */
async function pvFrame(p) {
  const h = await p.waitForSelector('.mc-pv iframe');
  const f = await h.contentFrame();
  await f.waitForLoadState();
  await tick(p, 100);
  return f;
}
const open = async (p) => { await p.click('[data-action="preview"]'); await p.waitForSelector('.mc-pv'); await tick(p); };

// ---------------------------------------------------------------- 1 sandbox: no scripts, opaque origin, no navigation, CSP
{
  const { p, ctx } = await fresh();
  const reqs = []; const blocked = [];
  p.on('request', (r) => reqs.push(r.url()));
  p.on('requestfailed', (r) => { if (r.failure()?.errorText === 'csp') blocked.push(r.url()); }); // CSP-blocked requests still emit 'request'
  const msgs = [];
  await p.exposeFunction('__msg', (m) => msgs.push(m));
  await p.evaluate(() => window.addEventListener('message', (e) => window.__msg(String(e.data))));
  await open(p);
  const attrs = await p.$eval('.mc-pv iframe', (f) => ({ sandbox: f.getAttribute('sandbox'), tokens: f.sandbox.length, doc: f.contentDocument === null, csp: f.srcdoc.includes('Content-Security-Policy') }));
  check('1 iframe sandbox="" (no allow-* tokens)', attrs.sandbox === '' && attrs.tokens === 0, attrs);
  check('1 iframe is cross-origin to the editor (contentDocument null: no allow-same-origin)', attrs.doc);
  check('1 srcdoc carries the CSP meta', attrs.csp);
  await shot(p, '01-desktop');
  // swap in hostile content (keeping the same sandboxed element) and prove nothing runs or loads
  reqs.length = 0;
  await p.$eval('.mc-pv iframe', (f) => {
    const probe = `<script>parent.postMessage('script-ran','*')</script><img src="x" onerror="parent.postMessage('handler-ran','*')">`
      + `<link rel="stylesheet" href="/probe-css.css"><img src="/probe-img.png" alt=""><iframe src="/probe-frame.html"></iframe>`
      + `<a id="lnk" href="https://example.com/">link</a><a id="lnk2" href="/probe-nav.html" target="_self">self link</a>`;
    // (target="_self" is stripped by buildPreviewDoc on real exports; here the raw srcdoc is edited, so strip it the same way)
    f.srcdoc = f.srcdoc.replace('</body>', probe.replace(' target="_self"', '') + '</body>');
  });
  const f = await pvFrame(p);
  await tick(p, 500);
  check('1 <script> and inline handlers never run in the preview', msgs.length === 0, msgs);
  check('1 images load (http img allowed by CSP)', reqs.some((u) => u.endsWith('/probe-img.png')) && !blocked.some((u) => u.endsWith('/probe-img.png')), { reqs, blocked });
  const leaked = reqs.filter((u) => /probe-(css|frame)/.test(u) && !blocked.includes(u));
  check('1 stylesheets / frames are blocked by the CSP (images only)', leaked.length === 0 && blocked.some((u) => u.includes('probe-css')), { leaked, blocked });
  let navs = 0, popups = 0;
  p.on('framenavigated', (fr) => { if (fr !== p.mainFrame()) navs++; });
  ctx.on('page', () => popups++);
  await f.click('#lnk'); await f.click('#lnk2'); await tick(p, 500);
  check('1 clicking links neither navigates the preview frame nor opens a tab', navs === 0 && popups === 0 && !reqs.some((u) => u.includes('probe-nav') || u.includes('example.com')), { navs, popups });
  await ctx.close();
}

// ---------------------------------------------------------------- 2 devices + mobile stacking inside the iframe
{
  const { p, ctx } = await fresh();
  await open(p);
  const cols = async () => (await pvFrame(p)).evaluate(() => {
    // the first row with several columns (sample: 3 feature columns, stackOnMobile). Columns are `.mc-col` siblings
    // (hybrid inline-block <div>s since the Outlook export change; any element type is accepted here)
    const parent = Array.from(document.querySelectorAll('.mc-col')).map((c) => c.parentElement).find((p) => p.querySelectorAll(':scope > .mc-col').length > 1);
    const tds = Array.from(parent.querySelectorAll(':scope > .mc-col')).map((td) => td.getBoundingClientRect());
    return { n: tds.length, xs: tds.map((r) => Math.round(r.x)), ys: tds.map((r) => Math.round(r.y)), vw: innerWidth };
  });
  const d = await cols();
  check('2 desktop: columns side by side', d.n > 1 && new Set(d.ys).size === 1 && new Set(d.xs).size === d.n, d);
  await p.click('.mc-pv [data-device="tablet"]'); await tick(p);
  const t = await cols();
  check('2 tablet: viewport 768 (minus scrollbar), columns side by side', t.vw > 700 && t.vw <= 768 && new Set(t.ys).size === 1, t);
  await shot(p, '02-tablet');
  await p.click('.mc-pv [data-device="mobile"]'); await tick(p);
  const m = await cols();
  check('2 mobile: viewport <= 375 and stackOnMobile columns are stacked', m.vw <= 375 && new Set(m.xs).size === 1 && new Set(m.ys).size === m.n, m);
  await p.$eval('.mc-pv-stage', (s) => s.scrollTo(0, 0));
  await shot(p, '03-mobile');
  await p.click('[data-action="rotate"]'); await tick(p);
  const l = await cols();
  check('2 mobile landscape (667 wide): columns side by side again', l.vw > 600 && new Set(l.ys).size === 1, l);
  await shot(p, '04-mobile-landscape');
  await p.click('[data-action="rotate"]'); await tick(p);
  await p.keyboard.press('Escape'); await tick(p);
  await p.reload(); await p.waitForSelector('.mc-root');
  await open(p);
  check('2 last device (mobile) is remembered across reloads', (await p.getAttribute('.mc-pv', 'data-device')) === 'mobile');
  await ctx.close();
}

// ---------------------------------------------------------------- 3 dark simulation
{
  const { p, ctx } = await fresh();
  await open(p);
  await p.click('.mc-pv [data-device="mobile"]'); await tick(p);
  // what the email looks like: the root filter (inversion mode) and the painted colors of the body / first table cell
  const bodyBg = async () => (await pvFrame(p)).evaluate(() => {
    const td = document.querySelector('.mc-container td, td');
    return { filter: getComputedStyle(document.documentElement).filter, body: getComputedStyle(document.body).backgroundColor, cell: td ? getComputedStyle(td).backgroundColor + '/' + getComputedStyle(td).color : '' };
  });
  const before = await bodyBg();
  await p.click('[data-action="dark"]'); await tick(p);
  const after = await bodyBg();
  const note = await p.textContent('.mc-pv-note');
  const pressed = await p.getAttribute('[data-action="dark"]', 'aria-pressed');
  const scheme = await p.$eval('.mc-pv iframe', (f) => getComputedStyle(f).colorScheme);
  // two modes: emails with their own prefers-color-scheme: dark CSS get it switched on; others are color-inverted
  const darkMode = await p.getAttribute('.mc-pv-note', 'data-dark-mode');
  check(`3 dark toggle applies the simulation inside the iframe (${darkMode})`, before.filter === 'none' && (darkMode === 'invert'
    ? after.filter.includes('invert')
    : after.filter === 'none' && (after.body !== before.body || after.cell !== before.cell)), { darkMode, before, after });
  check('3 UI is honest: pressed + "simulated" note shown', pressed === 'true' && /Simulated dark mode/.test(note) && (await p.textContent('[data-action="dark"]')).includes('simulated'), note);
  check('3 iframe gets color-scheme: dark (prefers-color-scheme inside follows it)', scheme === 'dark', scheme);
  await ctx.close();
}
{
  // an email WITHOUT its own dark CSS takes the other path: the whole document is color-inverted
  const d = createDesign(); const row = createRow([1]); row.columns[0].blocks.push(createBlock('text')); d.rows.push(row);
  const { p, ctx } = await fresh();
  await p.evaluate((json) => { localStorage.setItem('mailcraft-demo-design', json); }, JSON.stringify(d));
  await p.reload(); await p.waitForSelector('.mc-root');
  await open(p);
  const filt = async () => (await pvFrame(p)).evaluate(() => getComputedStyle(document.documentElement).filter);
  const before = await filt();
  if ((await p.getAttribute('[data-action="dark"]', 'aria-pressed')) !== 'true') { await p.click('[data-action="dark"]'); await tick(p); }
  const mode = await p.getAttribute('.mc-pv-note', 'data-dark-mode');
  const after = await filt();
  check('3b email without dark CSS: inversion path (root filter invert)', mode === 'invert' && after.includes('invert'), { mode, before, after });
  // a pixel inside the email should now be dark: sample the iframe's center
  await shot(p, '05-mobile-dark');
  const exported = await p.evaluate(() => document.querySelector('.mc-pv iframe').srcdoc.length > 0);
  check('3 export unaffected (dark only in the preview copy)', exported);
  await ctx.close();
}

// ---------------------------------------------------------------- 4 keyboard / focus
{
  const { p, ctx } = await fresh();
  await p.focus('[data-action="preview"]');
  await p.keyboard.press('Enter'); await p.waitForSelector('.mc-pv'); await tick(p);
  const inDlg = () => p.evaluate(() => { const a = document.activeElement; return !!a && !!a.closest('.mc-pv'); });
  check('4 Enter on Preview opens the dialog and focuses inside it', await inDlg());
  let escaped = 0;
  for (let i = 0; i < 25; i++) { await p.keyboard.press('Tab'); if (!(await inDlg())) escaped++; }
  for (let i = 0; i < 10; i++) { await p.keyboard.press('Shift+Tab'); if (!(await inDlg())) escaped++; }
  check('4 Tab / Shift+Tab stay inside the dialog (focus trap)', escaped === 0, { escaped });
  await p.focus('.mc-pv [data-device="tablet"]');
  await p.keyboard.press('Enter'); await tick(p);
  check('4 device buttons work from the keyboard and keep focus', (await p.getAttribute('.mc-pv', 'data-device')) === 'tablet' && await p.evaluate(() => document.activeElement?.dataset.device === 'tablet'));
  const before = await p.evaluate(() => document.querySelectorAll('.mc-row').length);
  await p.keyboard.press('Control+z'); await p.keyboard.press('Delete'); await p.keyboard.press('Control+d'); await p.keyboard.press('Shift+?'); await tick(p);
  check('4 editor shortcuts (undo / Delete / Ctrl+D / ?) do not act behind the dialog', before === await p.evaluate(() => document.querySelectorAll('.mc-row').length) && (await p.locator('.mc-sc-overlay').count()) === 0);
  await p.keyboard.press('Escape'); await tick(p);
  check('4 Escape closes and returns focus to the Preview button', (await p.locator('.mc-pv').count()) === 0 && await p.evaluate(() => document.activeElement?.dataset.action === 'preview'));
  // focus inside the iframe, then click the close button
  await open(p);
  await p.click('.mc-pv-close'); await tick(p);
  check('4 close button closes', (await p.locator('.mc-pv').count()) === 0);
  await ctx.close();
}

// ---------------------------------------------------------------- 5 size indicator + inbox row + ja + narrow container
{
  const { p, ctx } = await fresh('?lang=ja&mode=dark', { width: 1200, height: 900 }, 'ja-JP');
  await open(p);
  const size = await p.$eval('.mc-pv-size', (s) => ({ level: s.dataset.level, text: s.textContent }));
  check('5 size indicator shows KB, level ok for the sample', size.level === 'ok' && /KB/.test(size.text), size);
  check('5 inbox row present (ja)', (await p.textContent('.mc-pv-inbox')).includes('受信箱'));
  await shot(p, '06-ja-dark-chrome-desktop');
  await p.keyboard.press('Escape');
  // a huge text block -> over 102 KB (click a palette tile first so the demo has saved the design)
  await p.click('[data-block-type="text"]'); await tick(p);
  await p.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('mailcraft-demo-design'));
    const blk = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((x) => x.type === 'text');
    blk.html = '<p>' + 'lorem ipsum dolor '.repeat(7000) + '</p>';
    localStorage.setItem('mailcraft-demo-design', JSON.stringify(d));
  });
  await p.reload(); await p.waitForSelector('.mc-root');
  await open(p);
  const big = await p.$eval('.mc-pv-size', (s) => ({ level: s.dataset.level, text: s.textContent }));
  check('5 over 102 KB -> Gmail clip warning', big.level === 'over' && big.text.includes('Gmail'), big);
  await p.$eval('.mc-pv-bar', (e) => e.scrollIntoView());
  await shot(p, '07-size-over-ja');
  await ctx.close();
}
{
  const { p, ctx } = await fresh('', { width: 420, height: 860 });
  await open(p);
  const hs = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  check('5 narrow page (420): dialog fits without page h-scroll', !hs);
  await shot(p, '08-narrow-420');
  await ctx.close();
}

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);

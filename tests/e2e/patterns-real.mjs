// Real-browser checks for built-in patterns (ROADMAP 4-2 step 2): the inserter's Patterns tab (8 starter patterns with
// sandboxed inert thumbnails, next to My sections), inserting one (fresh ids, one labeled undo step), the slash menu
// (`/cta`), Japanese UI, dark mode, the 390px bottom sheet, and the demo without patterns. NOT part of `npm test`.
// Usage: npm run build && npm run build:lib && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/patterns] node tests/e2e/patterns-real.mjs
// Starts a static server on the repo root at http://localhost:4629 (demo: /dist-demo/).
// Every check is appended to $OUT/patterns-real.jsonl (JSON Lines).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4629);
const OUT = process.env.OUT ?? '/tmp/mailcraft-patterns'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'patterns-real.jsonl'); writeFileSync(LOG, '');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = await new Promise((res) => {
  const s = createServer((req, rsp) => {
    let f = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, ''));
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!f.startsWith(ROOT) || !existsSync(f)) { rsp.writeHead(404); return rsp.end(); }
    rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    rsp.end(readFileSync(f));
  });
  s.listen(PORT, 'localhost', () => res(s));
});
const BASE = `http://localhost:${PORT}`;
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const shot = async (p, n) => { await p.waitForTimeout(300); await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
async function fresh({ vp = { width: 1400, height: 900 }, q = '?lang=en', touch = false, ctx = null } = {}) {
  const c = ctx ?? await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, locale: 'en-US' });
  const p = await c.newPage(); p.setDefaultTimeout(6000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/dist-demo/index.html${q}`);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(250);
  return { p, ctx: c, errors };
}
const rows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.mc-canvas .mc-row')).map((r) => r.dataset.id));
const openPatterns = async (p) => {
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').click();
  await p.click('.mc-ins-tab[data-ins-tab="patterns"]');
  await p.waitForTimeout(600);
};
const tiles = (p) => p.$$eval('.mc-ins-grid-patterns .mc-ins-opt', (o) => o.map((x) => ({ id: x.dataset.insItem, label: x.querySelector('.mc-ins-opt-label').textContent, frame: !!x.querySelector('iframe[sandbox=""]'), inert: !!x.querySelector('.mc-sec-thumb[inert]'), cross: x.querySelector('iframe')?.contentDocument === null })));

// ---------------------------------------------------------------- 1. desktop: Patterns tab, insert, undo, slash
section = 'desktop';
{
  const { p, ctx, errors } = await fresh({ q: '?lang=en&sections=0' });
  const before = await rows(p);
  await openPatterns(p);
  const t = await tiles(p);
  check('Patterns tab: the 8 starter patterns, sandboxed (cross-origin) inert thumbnails', t.length === 8 && t.every((x) => x.frame && x.inert && x.cross), t.map((x) => x.id));
  // arrow keys move in the 2-column grid
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('ArrowRight');
  const act = await p.evaluate(() => document.querySelector('.mc-ins-opt.on')?.dataset.insItem);
  check('arrow keys move through the 2-column grid', act === 'pattern:features-3', act);
  await shot(p, '01-inserter-patterns');
  await p.click('.mc-ins-opt[data-ins-item="pattern:product-grid"]');
  await p.waitForTimeout(300);
  const after = await rows(p);
  const added = after.filter((id) => !before.includes(id));
  check('insert: the pattern rows with fresh ids at the end', added.length === 4 && new Set(after).size === after.length, { added: added.length });
  check('one undo step "Insert pattern: Product grid"', (await p.getAttribute('[data-action=undo]', 'aria-label')) === 'Undo: Insert pattern: Product grid');
  // the 2 x 2 grid with its image slots (#84): two columns side by side, an empty image placeholder per product
  const grid = await p.evaluate((id) => {
    const row = document.querySelector(`.mc-canvas .mc-row[data-id="${id}"]`);
    row.scrollIntoView({ block: 'start' });
    const cols = [...row.querySelectorAll('.mc-col')].map((c) => c.getBoundingClientRect());
    return { slots: row.querySelectorAll('.mc-img-ph').length, sideBySide: cols.length >= 2 && Math.abs(cols[0].top - cols[1].top) < 2 && cols[1].left > cols[0].right - 1 };
  }, added[1]);
  check('product grid: two columns side by side with an image slot each (#84)', grid.slots === 2 && grid.sideBySide, grid);
  await p.mouse.move(5, 5);
  await shot(p, '02-inserted-product-grid');
  await p.click('[data-action=undo]');
  await p.waitForTimeout(200);
  check('undo removes all its rows', (await rows(p)).join() === before.join());
  // slash
  await p.locator('.mc-canvas .mc-block:has([data-editable])').first().click();
  await p.waitForTimeout(200);
  await p.keyboard.press('Control+End');
  await p.keyboard.press('Enter');
  await p.keyboard.type('/cta');
  await p.waitForTimeout(300);
  const slash = await p.$$eval('.mc-ins-inline .mc-ins-opt', (o) => o.map((x) => x.dataset.insItem));
  check('slash "/cta" lists the call-to-action band (patterns after blocks)', slash.includes('pattern:cta-band'), slash);
  for (let i = 0; i < 10 && (await p.evaluate(() => document.querySelector('.mc-ins-opt.on')?.dataset.insItem)) !== 'pattern:cta-band'; i++) await p.keyboard.press('ArrowDown');
  await shot(p, '03-slash-cta');
  const n0 = (await rows(p)).length;
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const undoLabel = await p.getAttribute("[data-action=undo]", "aria-label");
  check("slash Enter inserts it (one undo step)", (await rows(p)).length >= n0 && /Insert pattern: Call-to-action band/.test(undoLabel), { undoLabel, n0, n1: (await rows(p)).length });
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. Japanese + dark, with My sections
section = 'ja-dark';
{
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ja-JP', colorScheme: 'dark' });
  await ctx.addInitScript(() => { try { if (window === window.top) localStorage.clear(); } catch { /* sandboxed frame */ } });
  const { p, errors } = await fresh({ ctx, q: '?lang=ja&mode=dark' });
  await openPatterns(p);
  const groups = await p.$$eval('.mc-ins-group', (g) => g.map((x) => x.textContent));
  check('both groups with headings, My sections first (マイセクション / パターン, #84)', groups.join() === 'マイセクション,パターン', groups);
  const t = await tiles(p);
  check('Japanese names', t.some((x) => x.label === 'フッター(SNS リンクつき)'), t.map((x) => x.label));
  await shot(p, '04-ja-dark-patterns');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. 390px: bottom sheet
section = '390';
{
  const { p, ctx, errors } = await fresh({ vp: { width: 390, height: 844 }, touch: true, q: '?lang=en&sections=0' });
  await openPatterns(p);
  const sheet = await p.evaluate(() => { const pop = document.querySelector('.mc-ins-pop'); const r = pop.getBoundingClientRect(); return { sheet: pop.classList.contains('mc-ins-sheet'), left: Math.round(r.left), right: Math.round(r.right) }; });
  check('Patterns tab in the bottom sheet, within the screen', sheet.sheet && sheet.left >= 0 && sheet.right <= 390, sheet);
  check('8 tiles in the sheet', (await tiles(p)).length === 8);
  await shot(p, '05-390-sheet');
  check('no h-scroll, no page errors', !(await p.evaluate(() => document.documentElement.scrollWidth > 390)) && errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 5. demo defaults (patterns ON) + a saved section named like a pattern (#84)
section = 'tie-break';
{
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  await ctx.addInitScript(() => {
    try {
      if (window !== window.top) return;
      localStorage.clear();
      const rows = [{ id: 'r_tb', ratios: [1], columns: [{ id: 'c_tb', blocks: [{ id: 'b_tb', type: 'text', html: '<p>MY OWN HERO SECTION</p>' }] }] }];
      localStorage.setItem('mailcraft-demo-sections', JSON.stringify([{ id: 'my-hero', name: 'Hero', category: 'Headers', rows }]));
    } catch { /* sandboxed frame */ }
  });
  const { p, errors } = await fresh({ ctx, q: '?lang=en' });
  // "+" search: the section before the pattern
  await openPatterns(p);
  await p.fill('.mc-ins-pop input', 'hero');
  await p.waitForTimeout(250);
  const plus = await p.$$eval('.mc-ins-pop .mc-ins-opt', (o) => o.map((x) => x.dataset.insItem));
  check('"+" search "hero" (patterns on): saved section "Hero" before the built-in Hero pattern', plus.indexOf('section:my-hero') >= 0 && plus.indexOf('section:my-hero') < plus.indexOf('pattern:hero'), plus);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(200);
  // slash: first option and Enter = the saved section
  await p.locator('.mc-canvas .mc-block:has([data-editable])').first().click();
  await p.waitForTimeout(200);
  await p.keyboard.press('Control+End');
  await p.keyboard.press('Enter');
  await p.keyboard.type('/hero');
  await p.waitForTimeout(300);
  const sl = await p.$$eval('.mc-ins-inline .mc-ins-opt', (o) => o.map((x) => ({ id: x.dataset.insItem, on: x.classList.contains('on') })));
  check('slash "/hero" (patterns on): the saved section is listed first and highlighted', sl[0]?.id === 'section:my-hero' && sl[0]?.on && sl.some((x) => x.id === 'pattern:hero'), sl);
  await shot(p, '06-tie-break-slash');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const txt = await p.textContent('.mc-canvas');
  check('Enter inserts the saved section (not the pattern)', txt.includes('MY OWN HERO SECTION') && /Insert section: Hero/.test(await p.getAttribute('[data-action=undo]', 'aria-label')), await p.getAttribute('[data-action=undo]', 'aria-label'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 6. exported JA patterns at 375 / 320: headings on one line (#84)
section = 'ja-lines';
{
  const golden = readFileSync(join(ROOT, 'tests/golden/__output__/patterns-ja.html'), 'utf8');
  for (const width of [375, 320]) {
    for (const scheme of ['light', 'dark']) {
      const ctx = await b.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
      const p = await ctx.newPage();
      await p.setContent(golden, { waitUntil: 'load' });
      const hs = await p.$$eval('h1, h2, h3', (els) => els.map((e) => {
        const r = document.createRange(); r.selectNodeContents(e);
        const tops = new Set(Array.from(r.getClientRects()).map((x) => Math.round(x.top)));
        return { text: e.textContent, lines: tops.size };
      }));
      const multi = hs.filter((h) => h.lines > 1);
      check(`${width}px ${scheme}: every JA heading on one line`, hs.length > 5 && multi.length === 0, multi);
      check(`${width}px ${scheme}: no horizontal overflow`, !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
      if (width === 375) await p.screenshot({ path: `${OUT}/07-ja-${width}-${scheme}.png`, fullPage: true });
      await ctx.close();
    }
  }
}

// ---------------------------------------------------------------- 4. without patterns (and sections): "no patterns"
section = 'off';
{
  const { p, ctx, errors } = await fresh({ q: '?lang=en&sections=0&patterns=0' });
  await openPatterns(p);
  check('no pattern tiles, the tab says there are none', (await tiles(p)).length === 0 && /No patterns/.test(await p.textContent('.mc-ins-empty')));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

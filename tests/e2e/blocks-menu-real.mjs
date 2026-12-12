// Real-browser checks for the first-party "mailcraft/menu" block (`mailcraft/blocks`, ROADMAP 3-5) in the demo:
// palette tile + click to add, canvas render, panel edits -> canvas + export, "+" / "/" / ⌘K find it, Japanese UI, the
// exported email at 320 / 600px (items wrap as whole units, no horizontal overflow, dark mode readable), and the export
// through the email linter (scripts/email-lint.mjs, #107). NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4731/] [CHROME=/path] [SHOTS=docs/images/blocks] node tests/e2e/blocks-menu-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4731 --strictPort`)
// Every check is also appended to $OUT/blocks-menu-real.jsonl (one JSON object per line) for later analysis.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { lintEmail } from '../../scripts/email-lint.mjs';

const BASE = process.env.BASE_URL ?? 'http://localhost:4731/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-blocks-menu';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/blocks-menu-real.jsonl`;
writeFileSync(LOG, '');
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), suite: 'blocks-menu-real', section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const TYPE = 'mailcraft/menu';

async function fresh({ q = '?lang=en', vp = { width: 1400, height: 1000 }, scheme = 'light' } = {}) {
  const ctx = await b.newContext({ viewport: vp, colorScheme: scheme });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { try { localStorage.clear(); } catch { /* storage blocked */ } });
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(150);
  return { p, ctx, errors };
}
const shot = async (p, n, docName) => {
  await p.waitForTimeout(250);
  await p.screenshot({ path: `${OUT}/${n}.png` });
  if (SHOTS && docName) await p.screenshot({ path: `${SHOTS}/${docName}.png` });
};
const design = (p) => p.evaluate(() => window.mailcraftEditor.getDesign());
const menus = (d) => (d?.rows ?? []).flatMap((r) => r.columns.flatMap((c) => c.blocks)).filter((x) => x.type === TYPE);
const exportHtml = (p) => p.evaluate(() => window.mailcraftEditor.exportHtml());

// 1. palette -> canvas -> panel -> export
let exported = '';
{
  section = '1 add + edit';
  const { p, ctx, errors } = await fresh();
  const tile = p.locator(`.mc-palette [data-block-type="${TYPE}"]`);
  check('palette tile "Menu" with an svg icon', (await tile.count()) === 1 && (await tile.textContent()).includes('Menu') && (await tile.locator('svg').count()) === 1);
  const before = menus(await design(p)).length;
  await tile.click();
  await p.waitForTimeout(300);
  const added = menus(await design(p));
  check('click adds one menu block', added.length === before + 1, added.length);
  const id = added.at(-1)?.id;
  const el = p.locator(`.mc-canvas .mc-block[data-id="${id}"]`);
  const links = await el.locator('a').allTextContents();
  check('canvas: four default links', JSON.stringify(links) === JSON.stringify(['Shop', 'New in', 'Sale', 'About']), links);
  const item = (i) => p.locator(`.mc-panel .mc-list-item[data-index="${i}"]`);
  check('panel title "Menu" and the links as a list (4 cards)', (await p.locator('.mc-panel .mc-panel-title').first().textContent()).includes('Menu') && (await p.locator('.mc-panel .mc-list-item').count()) === 4);
  await item(1).locator('input[data-attr="label"]').fill('Journal');
  await item(1).locator('input[data-attr="url"]').fill('https://shop.test/journal');
  check('the card title follows the text while typing', (await item(1).locator('.mc-list-title').textContent()) === 'Link 2 · Journal');
  await p.locator('.mc-panel .mc-list-add').click();
  await item(4).locator('input[data-attr="label"]').fill('Help');
  await item(4).locator('input[data-attr="url"]').fill('https://shop.test/help');
  for (const [i, u] of [[0, 'https://shop.test/'], [2, 'https://shop.test/sale'], [3, 'https://shop.test/about']]) await item(i).locator('input[data-attr="url"]').fill(u);
  await p.waitForTimeout(300);
  const links2 = await el.locator('a').allTextContents();
  check('panel edits reach the canvas (label, added 5th link)', JSON.stringify(links2) === JSON.stringify(['Shop', 'Journal', 'Sale', 'About', 'Help']), links2);
  // reorder by dragging the grip of "Help" above "Shop"
  const g = await item(4).locator('[data-list-act="grip"]').boundingBox();
  const first = await item(0).boundingBox();
  await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await p.mouse.down();
  await p.mouse.move(g.x + g.width / 2, g.y - 20, { steps: 4 });
  await p.mouse.move(g.x + g.width / 2, first.y + first.height * 0.25, { steps: 10 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  const links3 = await el.locator('a').allTextContents();
  check('drag reorders the links on the canvas', JSON.stringify(links3) === JSON.stringify(['Help', 'Shop', 'Journal', 'Sale', 'About']), links3);
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(200);
  check('one undo step puts the dragged link back', JSON.stringify(await el.locator('a').allTextContents()) === JSON.stringify(['Shop', 'Journal', 'Sale', 'About', 'Help']));
  check('saved as v2 with a links list', (await p.evaluate((id) => { const b = window.mailcraftEditor.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((x) => x.id === id); return b.v === 2 && Array.isArray(b.attrs.links) && !('label1' in b.attrs); }, id)));
  await el.scrollIntoViewIfNeeded();
  await shot(p, '1-menu-panel', 'menu-panel');
  exported = await exportHtml(p);
  check('export: the links with their URLs', exported.includes('href="https://shop.test/journal"') && exported.includes('>Journal</a>') && exported.includes('>Help</a>'));
  const lint = lintEmail(exported);
  check('export passes the email linter (0 errors)', lint.errors === 0, lint.findings.filter((f) => f.severity === 'error'));
  const issues = await p.evaluate(() => window.mailcraftEditor.audit?.() ?? null);
  if (issues) check('no "no link yet" warning once every item has a URL', !issues.some((i) => i.code === 'block-custom' && /has no link/.test(i.message)), issues.filter((i) => i.code === 'block-custom'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 2. "+" / "/" / ⌘K find it, Japanese title
{
  section = '2 find';
  const { p, ctx, errors } = await fresh({ q: '?lang=ja' });
  check('ja: palette title メニュー', (await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).textContent()).includes('メニュー'));
  await p.locator('.mc-canvas .mc-block').first().click({ position: { x: 4, y: 4 } });
  await p.keyboard.press('Escape');
  await p.waitForTimeout(100);
  if (await p.locator('.mc-canvas .mc-block.selected').count()) await p.locator('.mc-canvas .mc-block.selected').first().focus();
  await p.keyboard.press('Control+k');
  await p.locator('.mc-cp-input').fill('ナビ');
  await p.waitForTimeout(150);
  const act = (await p.locator('.mc-cp-list [aria-selected="true"]').first().textContent()) ?? '';
  check('⌘K "ナビ" (keyword): the active command inserts メニュー', act.includes('メニュー'), act);
  const n0 = menus(await design(p)).length;
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  check('Enter inserts it', menus(await design(p)).length === n0 + 1);
  await p.locator('.mc-row > .mc-ins-after .mc-ins-rbtn, .mc-ins-btn').first().click().catch(() => {});
  await p.waitForTimeout(150);
  const input = p.locator('.mc-ins-pop input');
  if (await input.count()) {
    await input.fill('menu');
    await p.waitForTimeout(150);
    check('"+" search "menu" lists the block', (await p.locator(`.mc-ins-opt[data-ins-item="block:${TYPE}"]`).count()) === 1);
    await p.keyboard.press('Escape');
  }
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 1b. a menu saved before the list (v1: six fixed slots) loads as a list
{
  section = '1b v1 migration';
  const { p, ctx, errors } = await fresh();
  await p.evaluate(() => {
    const d = window.mailcraftEditor.getDesign();
    d.rows[0].columns[0].blocks.unshift({ id: 'oldmenu', type: 'mailcraft/menu', padding: { top: 10, right: 20, bottom: 10, left: 20 },
      attrs: { label1: 'Home', url1: 'https://shop.test/', label2: '', label3: 'Sale', url3: 'https://shop.test/sale', label5: 'Help', url5: 'https://shop.test/help', separator: 'dot' } });
    window.mailcraftEditor.loadDesign(d);
  });
  await p.waitForTimeout(300);
  const el = p.locator('.mc-canvas .mc-block[data-id="oldmenu"]');
  const v1Links = await el.locator('a').allTextContents();
  // v1 defaults for slots that were never stored: slot 4 "About"; the emptied slot 2 stays hidden
  check('v1 slots render in order', JSON.stringify(v1Links) === JSON.stringify(['Home', 'Sale', 'About', 'Help']), v1Links);
  await el.click({ position: { x: 4, y: 4 } });
  await p.waitForTimeout(200);
  const titles = await p.locator('.mc-panel .mc-list-item .mc-list-title').allTextContents();
  check('the panel shows them as list cards', JSON.stringify(titles) === JSON.stringify(['Link 1 · Home', 'Link 2 · Sale', 'Link 3 · About', 'Link 4 · Help']), titles);
  const ex = await exportHtml(p);
  check('export keeps the v1 menu (dot separator, URLs)', ex.includes('href="https://shop.test/help"') && ex.includes('·'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 2b. long labels: the export at 320px must wrap between items
let longExport = '';
{
  section = '2b long labels';
  const { p, ctx } = await fresh();
  await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).click();
  await p.waitForTimeout(300);
  const labels = ['Women’s collection', 'Men’s collection', 'Gift cards', 'Store locator', 'Journal'];
  for (const [i, l] of labels.entries()) {
    if (!(await p.locator(`.mc-panel .mc-list-item[data-index="${i}"]`).count())) await p.locator('.mc-panel .mc-list-add').click();
    await p.locator(`.mc-panel .mc-list-item[data-index="${i}"] input[data-attr="label"]`).fill(l);
  }
  await p.waitForTimeout(300);
  longExport = await exportHtml(p);
  check('long labels exported', labels.every((l) => longExport.includes(l.replace('’', '’'))));
  await ctx.close();
}

// 3. the exported email: 600 / 320px, light / dark
{
  section = '3 export view';
  for (const [w, scheme, html, tag] of [[600, 'light', () => exported, 'Journal'], [320, 'light', () => longExport, 'Journal'], [320, 'dark', () => longExport, 'Journal']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 700 }, colorScheme: scheme });
    const p = await ctx.newPage();
    await p.setContent(html(), { waitUntil: 'load' });
    const m = await p.evaluate((tag) => {
      const a = Array.from(document.querySelectorAll('a')).find((x) => x.textContent === tag);
      const para = a?.closest('p');
      const units = Array.from(para?.querySelectorAll(':scope > span') ?? []);
      // each unit (separator + label) on one line: its height is one line box
      const lh = parseFloat(getComputedStyle(para).lineHeight);
      const split = units.filter((u) => u.getBoundingClientRect().height > lh * 1.5).length;
      const color = getComputedStyle(a).color;
      const bg = (() => { let n = para; while (n) { const c = getComputedStyle(n).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c; n = n.parentElement; } return getComputedStyle(document.body).backgroundColor; })();
      const need = units.reduce((n, u) => n + u.getBoundingClientRect().width, 0);
      return { overflow: document.documentElement.scrollWidth - window.innerWidth, units: units.length, split, color, bg, lines: Math.round(para.getBoundingClientRect().height / lh), need: Math.round(need), avail: Math.round(para.clientWidth) };
    }, tag);
    check(`${w}px ${scheme}: no horizontal overflow`, m.overflow <= 0, m);
    check(`${w}px ${scheme}: no item split across lines`, m.units === 5 && m.split === 0, m);
    check(`${w}px ${scheme}: one line when the items fit, more lines when they do not`, m.need <= m.avail ? m.lines === 1 : m.lines >= 2, m);
    if (scheme === 'dark') check('dark: link color differs from the background', m.color !== m.bg, m);
    await p.locator('a', { hasText: 'Journal' }).scrollIntoViewIfNeeded();
    await shot(p, `3-export-${w}-${scheme}`, `menu-export-${w}-${scheme}`);
    await ctx.close();
  }
}

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);

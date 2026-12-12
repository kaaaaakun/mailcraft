// Real-browser checks for the first-party "mailcraft/social" block (`mailcraft/blocks`, ROADMAP 3-5) in the demo:
// palette tile + click to add, default items, panel list (service select, link, label) -> canvas + export, one undo
// step, ⌘K in Japanese, icons from a host URL (`?socialicons=`; served here by a route with dummy PNGs), the exported
// email at 600 / 320px light + dark (whole items wrap, no overflow, readable), 390px touch, and the email linter.
// NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4731/] [CHROME=/path] [SHOTS=docs/images/blocks-social] node tests/e2e/blocks-social-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4731 --strictPort`)
// Every check is also appended to $OUT/blocks-social-real.jsonl (one JSON object per line) for later analysis.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { lintEmail } from '../../scripts/email-lint.mjs';

const BASE = process.env.BASE_URL ?? 'http://localhost:4731/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-blocks-social';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/blocks-social-real.jsonl`;
writeFileSync(LOG, '');
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), suite: 'blocks-social-real', section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const TYPE = 'mailcraft/social';
const ICONS = 'https://icons.test/social';
// a dummy 2x2 PNG (gray): the test checks loading and size, not artwork
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNkYPhfz4AEGEkXAAB1yAMBZ0fDewAAAABJRU5ErkJggg==', 'base64');
const iconRequests = [];

async function fresh({ q = '?lang=en', vp = { width: 1400, height: 1000 }, scheme = 'light', touch = false } = {}) {
  const ctx = await b.newContext({ viewport: vp, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await ctx.route(`${ICONS}/**`, (r) => { iconRequests.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'image/png', body: PNG }); });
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
const socials = (d) => (d?.rows ?? []).flatMap((r) => r.columns.flatMap((c) => c.blocks)).filter((x) => x.type === TYPE);
const exportHtml = (p) => p.evaluate(() => window.mailcraftEditor.exportHtml());
const item = (p, i) => p.locator(`.mc-panel .mc-list-item[data-index="${i}"]`);

// 1. add -> default items -> edit in the panel -> canvas + export; one undo step
let exported = '';
{
  section = '1 add + edit';
  const { p, ctx, errors } = await fresh();
  const tile = p.locator(`.mc-palette [data-block-type="${TYPE}"]`);
  check('palette tile "Social links" with an svg icon', (await tile.count()) === 1 && (await tile.textContent()).includes('Social links') && (await tile.locator('svg').count()) === 1);
  const before = socials(await design(p)).length;
  await tile.click();
  await p.waitForTimeout(300);
  const added = socials(await design(p));
  check('click adds one social block', added.length === before + 1, added.length);
  const id = added.at(-1)?.id;
  const el = p.locator(`.mc-canvas .mc-block[data-id="${id}"]`);
  check('canvas: X / Instagram / Facebook text buttons', JSON.stringify(await el.locator('a').allTextContents()) === JSON.stringify(['X', 'Instagram', 'Facebook']));
  const titles = await p.locator('.mc-panel .mc-list-item .mc-list-title').allTextContents();
  check('list cards are titled by service name', JSON.stringify(titles) === JSON.stringify(['Link 1 · X', 'Link 2 · Instagram', 'Link 3 · Facebook']), titles);
  const issues0 = await p.evaluate(() => window.mailcraftEditor.audit());
  check('audit: "no link yet" for the three new items', issues0.filter((i) => i.code === 'block-custom' && /has no link yet/.test(i.message)).length === 3);
  await item(p, 0).locator('input[data-attr="url"]').fill('https://x.com/maple');
  await item(p, 1).locator('input[data-attr="url"]').fill('https://instagram.com/maple');
  await item(p, 2).locator('select').selectOption('email');
  await p.waitForTimeout(150);
  check('changing the service renames the card and the button', (await item(p, 2).locator('.mc-list-title').textContent()) === 'Link 3 · Email' && (await el.locator('a').nth(2).textContent()) === 'Email');
  await item(p, 2).locator('input[data-attr="url"]').fill('https://maple.test/contact');
  await p.waitForTimeout(150);
  const issues1 = await p.evaluate(() => window.mailcraftEditor.audit());
  check('audit: an email item without mailto: is warned', issues1.some((i) => i.code === 'block-custom' && /does not start with mailto:/.test(i.message)));
  await item(p, 2).locator('input[data-attr="url"]').fill('mailto:hello@maple.test');
  await p.locator('.mc-panel .mc-list-add').click();
  await item(p, 3).locator('select').selectOption('line');
  await item(p, 3).locator('input[data-attr="url"]').fill('https://line.me/R/ti/p/@maple');
  await item(p, 3).locator('input[data-attr="label"]').fill('LINE 公式');
  await p.waitForTimeout(300);
  const labels = await el.locator('a').allTextContents();
  check('panel edits reach the canvas', JSON.stringify(labels) === JSON.stringify(['X', 'Instagram', 'Email', 'LINE 公式']), labels);
  const issues2 = await p.evaluate(() => window.mailcraftEditor.audit());
  check('no social warnings once every item has a proper link', !issues2.some((i) => i.code === 'block-custom' && i.blockId === id), issues2.filter((i) => i.blockId === id));
  const steps = await p.evaluate(() => window.mailcraftEditor.getHistory().entries.length);
  await item(p, 3).locator('input[data-attr="label"]').fill('LINE');
  await p.waitForTimeout(100);
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(200);
  check('one undo step per field edit', (await el.locator('a').nth(3).textContent()) === 'LINE 公式' && (await p.evaluate(() => window.mailcraftEditor.getHistory().entries.length)) === steps, steps);
  await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await shot(p, '1-panel-en', 'panel-en');
  exported = await exportHtml(p);
  const seg = exported.slice(exported.indexOf('>X</a>') - 3000, exported.indexOf('>LINE 公式</a>') + 3000);
  check('export: links with their URLs (mailto kept), no images, no VML in the block', exported.includes('href="mailto:hello@maple.test"') && exported.includes('>LINE 公式</a>') && !/<img[^>]+icons\.test/.test(exported) && !/<v:/.test(seg.slice(seg.indexOf('<table role="presentation" align'))));
  const lint = lintEmail(exported);
  check('export passes the email linter (0 errors)', lint.errors === 0, lint.findings.filter((f) => f.severity === 'error'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 2. ⌘K in Japanese
{
  section = '2 find (ja)';
  const { p, ctx, errors } = await fresh({ q: '?lang=ja' });
  check('ja: palette title SNS リンク', (await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).textContent()).includes('SNS リンク'));
  await p.locator('.mc-canvas .mc-block').first().click({ position: { x: 4, y: 4 } });
  await p.keyboard.press('Escape');
  await p.waitForTimeout(100);
  if (await p.locator('.mc-canvas .mc-block.selected').count()) await p.locator('.mc-canvas .mc-block.selected').first().focus();
  await p.keyboard.press('Control+k');
  await p.locator('.mc-cp-input').fill('フォロー');
  await p.waitForTimeout(150);
  const act = (await p.locator('.mc-cp-list [aria-selected="true"]').first().textContent()) ?? '';
  check('⌘K "フォロー" (keyword): the active command inserts SNS リンク', act.includes('SNS リンク'), act);
  const n0 = socials(await design(p)).length;
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  check('Enter inserts it', socials(await design(p)).length === n0 + 1);
  const titles = await p.locator('.mc-panel .mc-list-item .mc-list-title').allTextContents();
  check('ja list titles', JSON.stringify(titles) === JSON.stringify(['リンク 1 · X', 'リンク 2 · Instagram', 'リンク 3 · Facebook']), titles);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 3. icons from the host (?socialicons=): images with alt, fixed names, loaded; export uses them
let iconExport = '';
{
  section = '3 icons';
  const { p, ctx, errors } = await fresh({ q: `?lang=en&socialicons=${encodeURIComponent(ICONS)}` });
  await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).click();
  await p.waitForTimeout(400);
  const id = socials(await design(p)).at(-1).id;
  const el = p.locator(`.mc-canvas .mc-block[data-id="${id}"]`);
  const imgs = await el.locator('img').evaluateAll((l) => l.map((i) => ({ src: i.getAttribute('src'), alt: i.alt, w: i.width, h: i.height, ok: i.complete && i.naturalWidth > 0 })));
  check('canvas: three icons with alt text, 32x32, loaded from the host', imgs.length === 3 && imgs.every((i) => i.ok && i.w === 32 && i.h === 32) && JSON.stringify(imgs.map((i) => i.alt)) === JSON.stringify(['X', 'Instagram', 'Facebook']) && imgs[0].src === `${ICONS}/x.png`, imgs);
  await item(p, 0).locator('input[data-attr="url"]').fill('https://x.com/maple');
  const colorSel = p.locator('.mc-panel .mc-field', { hasText: /^Colors/ }).locator('select');
  if (!(await colorSel.isVisible())) await p.locator('.mc-panel summary', { hasText: 'Style' }).click();
  await colorSel.selectOption('white');
  await p.waitForTimeout(300);
  check('color "white" switches to the -white files', (await el.locator('img').first().getAttribute('src')) === `${ICONS}/x-white.png`);
  iconExport = await exportHtml(p);
  check('export: icons (Outlook cells too), alt, width/height', (iconExport.match(/<img src="https:\/\/icons\.test\/social\/x-white\.png" alt="X" width="32" height="32"/g) ?? []).length === 2);
  check('only fixed file names were requested', iconRequests.every((u) => /^https:\/\/icons\.test\/social\/(x|instagram|facebook)(-white)?\.png$/.test(u)), [...new Set(iconRequests)]);
  await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await shot(p, '3-icons', 'icons-en');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 4. the exported email: 600 / 320px, light / dark — whole items wrap, no overflow, button text readable
{
  section = '4 export view';
  for (const [w, scheme, html, label] of [[600, 'light', () => exported, 'Instagram'], [320, 'light', () => exported, 'Instagram'], [320, 'dark', () => exported, 'Instagram'], [320, 'light', () => iconExport, null]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 700 }, colorScheme: scheme });
    await ctx.route(`${ICONS}/**`, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    const p = await ctx.newPage();
    await p.setContent(html(), { waitUntil: 'load' });
    const m = await p.evaluate((label) => {
      const box = document.querySelector('div[style*="line-height:0"], div[style*="line-height: 0"]');
      const units = Array.from(box?.children ?? []);
      const one = (u) => u.getBoundingClientRect().height;
      const a = label ? Array.from(document.querySelectorAll('a')).find((x) => x.textContent === label) : null;
      const s = a ? getComputedStyle(a) : null;
      return { overflow: document.documentElement.scrollWidth - window.innerWidth, units: units.length, heights: [...new Set(units.map((u) => Math.round(one(u))))], tops: [...new Set(units.map((u) => Math.round(u.getBoundingClientRect().top)))].length, fg: s?.color, bg: s?.backgroundColor };
    }, label);
    const tag = `${w}px ${scheme}${label ? '' : ' icons'}`;
    check(`${tag}: no horizontal overflow`, m.overflow <= 0, m);
    check(`${tag}: every item is one unit of the same height (none split)`, m.units === (label ? 4 : 3) && m.heights.length === 1, m);
    if (label) check(`${tag}: button text color differs from its fill`, m.fg && m.bg && m.fg !== m.bg, m);
    await p.evaluate(() => document.querySelector('div[style*="line-height:0"], div[style*="line-height: 0"]')?.scrollIntoView({ block: 'center' }));
    await shot(p, `4-export-${w}-${scheme}${label ? '' : '-icons'}`, `export-${w}-${scheme}${label ? '' : '-icons'}`);
    await ctx.close();
  }
}

// 5. 390px touch, ja: the panel controls are usable
{
  section = '5 touch 390';
  const { p, ctx, errors } = await fresh({ q: '?lang=ja', vp: { width: 390, height: 844 }, touch: true });
  await p.evaluate((t) => { const d = window.mailcraftEditor.getDesign(); d.rows[0].columns[0].blocks.unshift({ id: 'sx', type: t, padding: { top: 10, right: 10, bottom: 10, left: 10 }, attrs: { links: [{ service: 'x', url: 'https://x.com/a', label: '' }, { service: 'line', url: 'https://line.me/a', label: 'LINE 公式' }, { service: 'youtube', url: 'https://youtube.com/a', label: '' }, { service: 'email', url: 'mailto:a@b.test', label: '' }] } }); window.mailcraftEditor.loadDesign(d); }, TYPE);
  await p.waitForTimeout(300);
  const el = p.locator('.mc-canvas .mc-block[data-id="sx"]');
  await el.tap({ position: { x: 4, y: 4 } });
  await p.waitForTimeout(300);
  const sel = item(p, 0).locator('select');
  await sel.scrollIntoViewIfNeeded();
  const box = await sel.boundingBox();
  // (WCAG 2.2 target size 24px; the panel's controls are 33px on touch everywhere — a panel-wide question, not this block's)
  check('service select at least 24px high', box && box.height >= 24, box);
  const btns = await el.locator('a').evaluateAll((l) => l.map((a) => Math.round(a.getBoundingClientRect().height)));
  check('canvas buttons 32px high (the default size)', btns.length === 4 && btns.every((h) => h === 32), btns);
  await el.scrollIntoViewIfNeeded();
  await shot(p, '5-touch-ja', 'touch-ja-390');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);

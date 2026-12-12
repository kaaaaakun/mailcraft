// Real-browser checks for style variations (ROADMAP 4-5): the picker at the top of the Styles section (demo:
// starterStyleVariations), a click switches body.styles and restyles the sample as one undo step (Ctrl+Z), keyboard use,
// the announcement, ja labels, 390px, no new contrast findings. NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4443/] [CHROME=/path] [SHOTS=docs/images/style-variations] node tests/e2e/style-variations-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4443`)
// Writes one JSON line per check to $OUT/results.jsonl.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4443/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-style-variations';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const log = [];
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  log.push({ ts: new Date().toISOString(), suite: 'style-variations-real', name, ok: !!ok, info });
  if (!ok) fails++;
};
const tick = (p, ms = 150) => p.waitForTimeout(ms);
const shot = async (p, n, doc) => { await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS && doc) await p.screenshot({ path: `${SHOTS}/${doc}.png` }); };

async function fresh(vp = { width: 1400, height: 1000 }, extra = {}, q = '') {
  const ctx = await b.newContext({ locale: 'en-US', viewport: vp, ...extra });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.addInitScript(() => { try { if (!sessionStorage.getItem('__kept')) localStorage.clear(); sessionStorage.setItem('__kept', '1'); } catch { /* sandboxed preview frame */ } });
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  await tick(p, 250);
  return { p, ctx, errors };
}
const design = (p) => p.evaluate(() => window.mailcraftEditor.getDesign());
const blocks = async (p) => (await design(p)).rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
const toBody = (p) => p.evaluate(() => { document.querySelector('.mc-crumb, [data-crumb="body"]')?.click(); });

const contrast = (p) => p.evaluate(() => window.mailcraftEditor.audit().filter((i) => i.code === 'contrast-low' || i.code === 'dark-contrast-low').map((i) => i.code + ' ' + i.blockId).sort());
const said = (p) => p.evaluate(() => [...document.querySelectorAll('[aria-live]')].map((n) => n.textContent).join(' | '));

// ---------------------------------------------------------------- V1 click a variation, one undo step back
{
  const { p, ctx, errors } = await fresh();
  await toBody(p); await tick(p, 200);
  const names = await p.locator('.mc-panel .mc-sv .mc-sv-name').allTextContents();
  check('V1 the picker lists the built-in variations', JSON.stringify(names) === JSON.stringify(['Classic', 'Navy', 'Forest', 'Sunset', 'Violet', 'Monochrome']), names);
  const before = await design(p);
  const c0 = await contrast(p);
  await p.locator('.mc-panel .mc-sv[data-style-variation="forest"]').scrollIntoViewIfNeeded();
  await shot(p, 'V1-before', '');
  await p.locator('.mc-panel .mc-sv[data-style-variation="forest"]').click(); await tick(p, 300);
  const after = await design(p);
  const heads = after.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).filter((x) => x.type === 'heading').map((x) => x.color);
  check('V1 body.styles is the variation', after.body.styles?.heading?.color === '#14532d' && after.body.styles?.button?.borderRadius === 20, after.body.styles);
  check('V1 the headings on light rows take the color, the hero heading stays white', heads.includes('#14532d') && heads.includes('#ffffff'), heads);
  check('V1 announced', /"Forest" applied: \d+ blocks restyled/.test(await said(p)), await said(p));
  check('V1 no new contrast findings', (await contrast(p)).filter((x) => !c0.includes(x)).length === 0, await contrast(p));
  check('V1 focus stays on the clicked variation', (await p.evaluate(() => document.activeElement?.dataset.styleVariation)) === 'forest');
  check('V1 the current one is pressed', (await p.locator('.mc-panel .mc-sv[data-style-variation="forest"]').getAttribute('aria-pressed')) === 'true');
  await p.locator('.mc-panel .mc-sv[data-style-variation="forest"]').scrollIntoViewIfNeeded();
  await shot(p, 'V1-after', 'picker-en');
  await p.keyboard.press('Control+z'); await tick(p, 300);
  check('V1 one Ctrl+Z restores the design', JSON.stringify(await design(p)) === JSON.stringify(before));
  check('V1 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- V2 keyboard, ja, 390px
{
  const { p, ctx, errors } = await fresh({ width: 390, height: 844 }, { locale: 'ja-JP', hasTouch: true, isMobile: true }, '?lang=ja');
  await toBody(p); await tick(p, 300);
  const btn = p.locator('.mc-sv[data-style-variation="navy"]');
  await btn.scrollIntoViewIfNeeded();
  check('V2 ja labels', (await btn.textContent()) === 'ネイビー' && (await p.locator('.mc-sv-field .mc-field-label').textContent()) === 'スタイルバリエーション');
  const box = await btn.boundingBox();
  check('V2 touch target at least 44px high', box && box.height >= 44, box);
  await p.locator('[data-sheet-handle]').focus(); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp'); await tick(p, 400); // (sheet: full)
  await p.evaluate(() => document.querySelector('.mc-sv-field')?.scrollIntoView({ block: 'center' })); await tick(p, 200);
  await shot(p, 'V2-picker-ja', 'picker-ja-390');
  await btn.focus(); await p.keyboard.press('Enter'); await tick(p, 300);
  check('V2 Enter applies', (await design(p)).body.styles?.heading?.color === '#1e3a5f');
  check('V2 focus stays for the next key', (await p.evaluate(() => document.activeElement?.dataset.styleVariation)) === 'navy');
  check('V2 no page errors', errors.length === 0, errors);
  await ctx.close();
}

writeFileSync(`${OUT}/results.jsonl`, log.map((l) => JSON.stringify(l)).join('\n') + '\n');
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);

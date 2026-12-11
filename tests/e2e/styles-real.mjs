// Real-browser checks for global styles (ROADMAP 4-1): the Styles section in the body settings (palette, defaults, web
// font), palette swatches in every color picker, new blocks taking the defaults, "Apply to existing blocks" (one undo step),
// the export (<link> hidden from Outlook, allowed hosts only), and the swatches at 390px touch. NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4443/] [CHROME=/path] [SHOTS=docs/images/styles] node tests/e2e/styles-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4443`)
// Writes one JSON line per check to $OUT/results.jsonl.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4443/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-styles';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const log = [];
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  log.push({ ts: new Date().toISOString(), suite: 'styles-real', name, ok: !!ok, info });
  if (!ok) fails++;
};
const tick = (p, ms = 150) => p.waitForTimeout(ms);
const shot = async (p, n, doc) => { await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS && doc) await p.screenshot({ path: `${SHOTS}/${doc}.png` }); };
const STYLES = { palette: [{ name: 'Navy', color: '#1e3a5f' }, { name: 'Coral', color: '#ff6b5a' }], heading: { color: '#1e3a5f' }, button: { backgroundColor: '#ff6b5a', borderRadius: 20 } };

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

// ---------------------------------------------------------------- S1 the Styles section: palette, defaults, swatches
{
  const { p, ctx, errors } = await fresh();
  await toBody(p); await tick(p);
  await p.evaluate(() => { const s = document.querySelector('details.mc-section:last-of-type'); s?.scrollIntoView(); });
  const sec = p.locator('.mc-panel details.mc-section', { hasText: 'Styles' });
  check('S1 body settings have a Styles section', await sec.count() === 1);
  await p.locator('[data-palette-add]').click(); await tick(p, 200);
  await p.locator('[data-palette-add]').click(); await tick(p, 200);
  const rows = p.locator('.mc-pal-row');
  await rows.nth(0).locator('input[type=text]').fill('Navy'); await tick(p);
  await rows.nth(0).locator('input[type=color]').evaluate((el) => { el.value = '#1e3a5f'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await rows.nth(1).locator('input[type=color]').evaluate((el) => { el.value = '#ff6b5a'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await tick(p, 300);
  const st = (await design(p)).body.styles;
  check('S1 palette edits land in body.styles', JSON.stringify(st?.palette) === JSON.stringify([{ name: 'Navy', color: '#1e3a5f' }, { name: '', color: '#ff6b5a' }]), st);
  await toBody(p); await tick(p, 200);
  const sw = await p.evaluate(() => [...document.querySelectorAll('.mc-panel .mc-swatch')].map((s) => s.dataset.color));
  check('S1 every color field of the body settings shows the palette swatches', sw.length >= 4 && sw.includes('#1e3a5f') && sw.includes('#ff6b5a'), sw);
  await shot(p, 's1-styles', 'styles-section');
  // defaults: button color from a swatch in the Styles section
  const btnField = p.locator('.mc-panel label.mc-field', { hasText: 'Button color' });
  await btnField.locator('.mc-swatch[data-color="#ff6b5a"]').click(); await tick(p, 200);
  check('S1 a swatch sets the button default', (await design(p)).body.styles?.button?.backgroundColor === '#ff6b5a');
  // a new button takes it
  await p.locator('[data-block-type="button"]').click(); await tick(p, 300);
  const nb = (await blocks(p)).filter((x) => x.type === 'button').at(-1);
  check('S1 a new button takes the default color', nb?.backgroundColor === '#ff6b5a', nb?.backgroundColor);
  // the block's own color field has the swatches too, and they apply
  const own = p.locator('.mc-panel label.mc-field', { hasText: /^Background/ }).first();
  const ownSw = await own.locator('.mc-swatch').count();
  await own.locator('.mc-swatch[data-color="#1e3a5f"]').click(); await tick(p, 200);
  const nb2 = (await blocks(p)).find((x) => x.id === nb.id);
  check('S1 block color fields show the palette; a swatch click sets the color', ownSw === 2 && nb2.backgroundColor === '#1e3a5f', { ownSw, bg: nb2.backgroundColor });
  check('S1 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- S2 apply to existing blocks (one undo), export, web font
{
  const { p, ctx, errors } = await fresh();
  await p.evaluate((s) => { const d = window.mailcraftEditor.getDesign(); d.body.styles = s; window.mailcraftEditor.loadDesign(d); }, STYLES);
  await tick(p, 300);
  await toBody(p); await tick(p, 200);
  const before = (await blocks(p)).filter((x) => x.type === 'heading').map((x) => x.color);
  await p.locator('[data-styles-apply]').click(); await tick(p, 300);
  const after = await blocks(p);
  const heads = after.filter((x) => x.type === 'heading').map((x) => x.color);
  const said = await p.evaluate(() => [...document.querySelectorAll('[aria-live]')].map((n) => n.textContent).join(' | '));
  // the white heading on the dark hero keeps its color (navy there would fail contrast); the others take the default
  const ok = heads.every((c, i) => (before[i] === '#ffffff' ? c === '#ffffff' : c === '#1e3a5f')) && after.filter((x) => x.type === 'button').every((x) => x.borderRadius === 20);
  check('S2 "Apply to existing blocks" restyles headings and buttons, keeping colors that would fail contrast (and says so)', ok && /kept their color for contrast/.test(said), { before, heads, said });
  await p.keyboard.press('Control+z'); await tick(p, 300);
  const undone = (await blocks(p)).filter((x) => x.type === 'heading').map((x) => x.color);
  check('S2 one undo step restores them', JSON.stringify(undone) === JSON.stringify(before), { undone, before });
  // web font
  await toBody(p); await tick(p, 200);
  await p.locator('[data-field="styles.font.family"]').fill('Inter');
  await p.locator('[data-field="styles.font.url"]').fill('https://evil.test/inter.css');
  await p.locator('[data-field="styles.font.url"]').press('Tab'); await tick(p, 200);
  const msg = await p.locator('.mc-font-msg').textContent();
  check('S2 a web font from a host that is not allowed is explained and not saved', /Not loaded/.test(msg ?? '') && !(await design(p)).body.styles?.fonts, msg);
  await p.locator('[data-field="styles.font.url"]').fill('https://fonts.googleapis.com/css2?family=Inter&display=swap');
  await p.locator('[data-field="styles.font.url"]').press('Tab'); await tick(p, 300);
  const opts = await p.evaluate(() => [...document.querySelectorAll('.mc-panel select option')].map((o) => o.textContent));
  check('S2 the font menu offers the web font', opts.some((o) => /Inter \(web font\)/.test(o ?? '')), opts.slice(0, 3));
  await p.locator('.mc-panel select').first().selectOption({ label: 'Inter (web font)' }); await tick(p, 300);
  const html = await p.evaluate(() => window.mailcraftEditor.exportHtml());
  const mso = (html.match(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g) ?? []).join('');
  check('S2 export: <link> hidden from Outlook, Outlook stacks without the web font, no @import', html.includes('<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Inter&amp;display=swap" rel="stylesheet" type="text/css"><!--<![endif]-->') && !mso.includes('Inter') && !/@import/.test(html), { mso: mso.slice(0, 200) });
  // the canvas renders with the font stack (the editor itself does not load remote fonts)
  check('S2 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- S3 390 touch: swatches are big enough to tap
{
  const { p, ctx, errors } = await fresh({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
  await p.evaluate((s) => { const d = window.mailcraftEditor.getDesign(); d.body.styles = s; window.mailcraftEditor.loadDesign(d); }, STYLES);
  await tick(p, 300);
  const btn = (await blocks(p)).find((x) => x.type === 'button');
  await p.evaluate((id) => document.querySelector(`.mc-block[data-id="${id}"]`)?.scrollIntoView({ block: 'center' }), btn.id); await tick(p, 200);
  const bb = await p.locator(`.mc-block[data-id="${btn.id}"]`).boundingBox();
  await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + 6); await tick(p, 600);
  const sizes = await p.evaluate(() => [...document.querySelectorAll('.mc-panel .mc-swatch')].map((s) => { const r = s.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
  check('S3 swatches are 36px on touch', sizes.length > 0 && sizes.every(([w, h]) => w >= 36 && h >= 36), sizes.slice(0, 2));
  await shot(p, 's3-touch', 'styles-touch');
  check('S3 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- S4 the Styles section in Japanese and in dark mode
for (const [q, name, word] of [['?lang=ja', 'styles-section-ja', 'スタイル'], ['?lang=en&mode=dark', 'styles-section-dark', 'Styles']]) {
  const { p, ctx, errors } = await fresh(undefined, {}, q);
  await p.evaluate((s) => { const d = window.mailcraftEditor.getDesign(); d.body.styles = s; window.mailcraftEditor.loadDesign(d); }, STYLES);
  await tick(p, 300);
  await toBody(p); await tick(p, 250);
  const sec = p.locator('.mc-panel details.mc-section', { hasText: word });
  await sec.last().evaluate((el) => { el.open = true; el.scrollIntoView({ block: 'start' }); }); await tick(p, 250);
  check(`S4 ${q}: Styles section with the palette swatches`, (await sec.count()) >= 1 && (await p.locator('.mc-panel .mc-pal-row').count()) === 2, await sec.count());
  await shot(p, `s4-${name}`, name);
  check(`S4 ${q}: no page errors`, errors.length === 0, errors);
  await ctx.close();
}

await b.close();
writeFileSync(`${OUT}/results.jsonl`, log.map((l) => JSON.stringify(l)).join('\n') + '\n');
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);

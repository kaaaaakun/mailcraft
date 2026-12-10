// Real-browser checks for saved sections: save a row (keyboard), find it in the inserter "My sections" tab (thumbnail),
// insert it (fresh ids, one undo step), slash `/name`, the Rows palette (insert / rename / delete), the 390px bottom sheet,
// persistence (demo localStorage adapter), and the embed proxy (adapter in the host, editor in an iframe). NOT part of `npm test`.
// Usage: npm run build && npm run build:lib && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/sections] node tests/e2e/sections-real.mjs
// Starts a static server on the repo root at http://localhost:4628 (demo: /dist-demo/, embed: /examples/embed.html).
// Every check is appended to $OUT/sections-real.jsonl (JSON Lines).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4628);
const OUT = process.env.OUT ?? '/tmp/mailcraft-sections'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'sections-real.jsonl'); writeFileSync(LOG, '');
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
  // built-in patterns off: they are covered by patterns-real.mjs (a pattern named "Hero" would rank before the section)
  await p.goto(`${BASE}/dist-demo/index.html${q}${q.includes('?') ? '&' : '?'}patterns=0`);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(250);
  return { p, ctx: c, errors };
}
const rows = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.mc-canvas .mc-row')).map((r) => r.dataset.id));
const selectRow = async (p, i) => {
  await p.locator('.mc-canvas .mc-row').nth(i).locator('.mc-block').first().click();
  await p.waitForTimeout(150);
  await p.click('.mc-statusbar [data-crumb=row]');
  await p.waitForTimeout(150);
};

// ---------------------------------------------------------------- 1. save (keyboard) -> inserter -> insert -> undo
section = 'desktop';
{
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  // runs in every frame, also the sandboxed (opaque-origin) thumbnails where storage throws: guard it
  await ctx.addInitScript(() => { try { if (window === window.top && !sessionStorage.getItem('seeded')) { localStorage.clear(); sessionStorage.setItem('seeded', '1'); } } catch { /* sandboxed frame */ } });
  const { p, errors } = await fresh({ ctx });
  check('demo seeds one example section', (await p.$$('[data-tab="rows"]')).length === 1);
  await selectRow(p, 1);
  await p.focus('.mc-panel [data-sec-save]');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.mc-sec-dialog');
  const d = await p.evaluate(() => { const dl = document.querySelector('.mc-sec-dialog'); return { modal: dl.getAttribute('aria-modal'), role: dl.getAttribute('role'), focus: document.activeElement?.classList.contains('mc-sec-input'), checked: Array.from(dl.querySelectorAll('.mc-sec-row input')).filter((c) => c.checked).length }; });
  check('dialog: modal, focus in name, the selected row is checked', d.modal === 'true' && d.role === 'dialog' && d.focus && d.checked === 1, d);
  await p.keyboard.press('Enter'); // empty name
  check('empty name is refused with a message', /Enter a name/.test(await p.textContent('.mc-sec-err')));
  await p.keyboard.type('Hero <b>promo</b>');
  await p.keyboard.press('Tab'); await p.keyboard.type('Heroes');
  // also include the next row (Tab to the 3rd checkbox, Space)
  await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Space');
  await shot(p, '01-save-dialog');
  let trapped = true;
  for (let i = 0; i < 20; i++) { await p.keyboard.press('Tab'); trapped &&= await p.evaluate(() => !!document.activeElement?.closest('.mc-sec-dialog')); }
  check('Tab stays in the dialog', trapped);
  await p.click('[data-sec-action="save"]');
  await p.waitForSelector('.mc-sec-dialog', { state: 'detached' });
  check('saved: announced, focus back on "Save as section"', /Section saved: Hero <b>promo<\/b>/.test(await p.textContent('.mc-live')) && await p.evaluate(() => document.activeElement?.hasAttribute('data-sec-save')));
  // inserter: Patterns tab = My sections
  const before = await rows(p);
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').click();
  await p.click('.mc-ins-tab[data-ins-tab="patterns"]');
  await p.waitForTimeout(500);
  const tiles = await p.$$eval('.mc-ins-grid-sections .mc-ins-opt', (o) => o.map((x) => ({ label: x.querySelector('.mc-ins-opt-label').textContent, frame: !!x.querySelector('iframe[sandbox=""]'), inert: x.querySelector('.mc-sec-thumb')?.hasAttribute('inert') })));
  check('inserter "My sections": the saved section (text name, sandboxed inert thumbnail) and the example', tiles.length === 2 && tiles[0].label === 'Hero <b>promo</b>' && tiles[0].frame && tiles[0].inert, tiles);
  check('no markup from the name', !(await p.$('.mc-ins-pop b')));
  await shot(p, '02-inserter-my-sections');
  await p.click('.mc-ins-grid-sections .mc-ins-opt >> nth=0');
  await p.waitForTimeout(300);
  const after = await rows(p);
  const added = after.filter((id) => !before.includes(id));
  check('insert: 2 new rows with fresh ids at the end, first selected', added.length === 2 && after.slice(-2).join() === added.join() && await p.evaluate((id) => document.querySelector('.mc-row.selected')?.dataset.id === id, added[0]), { added });
  check('one undo step "Insert section: …"', (await p.getAttribute('[data-action=undo]', 'aria-label')) === 'Undo: Insert section: Hero <b>promo</b>');
  await p.click('[data-action=undo]');
  await p.waitForTimeout(200);
  check('undo removes both rows', (await rows(p)).join() === before.join());
  // slash
  await p.locator('.mc-canvas .mc-block:has([data-editable])').first().click();
  await p.waitForTimeout(200);
  await p.keyboard.press('Control+End');
  await p.keyboard.press('Enter');
  await p.keyboard.type('/hero');
  await p.waitForTimeout(250);
  const slash = await p.$$eval('.mc-ins-inline .mc-ins-opt', (o) => o.map((x) => x.textContent));
  check('slash "/hero" lists the section with its category', slash.some((t) => /Hero <b>promo<\/b>.*Heroes/.test(t)), slash);
  const n0 = (await rows(p)).length;
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  check('slash Enter inserts the section rows (one undo step)', (await rows(p)).length === n0 + 2 && /Insert section/.test(await p.getAttribute('[data-action=undo]', 'aria-label')));
  // palette: rename + delete
  await p.click('[data-tab="rows"]');
  await p.waitForTimeout(500);
  check('Rows palette lists "My sections" with thumbnails', (await p.$$('.mc-sec-list .mc-sec-insert')).length === 2 && (await p.$$('.mc-sec-list iframe[sandbox=""]')).length >= 1);
  await shot(p, '03-palette-my-sections');
  await p.click('[data-sec-action="rename"] >> nth=0');
  await p.fill('.mc-sec-rename input >> nth=0', 'Hero banner');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(250);
  check('rename', (await p.$$eval('.mc-sec-name', (e) => e.map((x) => x.textContent))).includes('Hero banner'));
  await p.reload(); await p.waitForSelector('.mc-root'); await p.click('[data-tab="rows"]'); await p.waitForTimeout(400);
  check('persisted across reloads (localStorage demo adapter)', (await p.$$eval('.mc-sec-name', (e) => e.map((x) => x.textContent))).includes('Hero banner'));
  await p.click('[data-sec-action="delete"] >> nth=0');
  check('delete asks first (focus on Keep)', await p.evaluate(() => document.activeElement?.dataset.secAction === 'delete-keep'));
  await p.click('[data-sec-action="delete-yes"]');
  await p.waitForTimeout(250);
  check('deleted', !(await p.$$eval('.mc-sec-name', (e) => e.map((x) => x.textContent))).includes('Hero banner'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. 390px: the dialog is a bottom sheet
section = '390';
for (const mode of ['light', 'dark']) {
  const { p, ctx, errors } = await fresh({ vp: { width: 390, height: 844 }, touch: true, q: `?lang=en&mode=${mode}` });
  await p.locator('.mc-canvas .mc-block').nth(1).tap();
  await p.waitForTimeout(250);
  await p.locator('.mc-statusbar [data-crumb=row]').tap();
  await p.waitForTimeout(300);
  const btn = p.locator('.mc-panel [data-sec-save]');
  await btn.scrollIntoViewIfNeeded();
  await btn.tap();
  await p.waitForSelector('.mc-sec-dialog');
  const r = await p.evaluate(() => { const l = document.querySelector('.mc-sec-layer'); const d = document.querySelector('.mc-sec-dialog').getBoundingClientRect(); return { sheet: l.classList.contains('mc-sec-sheet'), left: d.left, right: d.right, bottom: Math.round(d.bottom) }; });
  check(`bottom sheet (${mode})`, r.sheet && r.left >= 0 && r.right <= 390 && r.bottom >= 840, r);
  await p.fill('.mc-sec-input >> nth=0', 'Mobile section');
  await shot(p, `04-390-save-sheet-${mode}`);
  await p.locator('[data-sec-action="save"]').tap();
  await p.waitForSelector('.mc-sec-dialog', { state: 'detached' });
  check(`saved from the sheet (${mode})`, /Section saved/.test(await p.textContent('.mc-live')));
  check(`no h-scroll, no page errors (${mode})`, !(await p.evaluate(() => document.documentElement.scrollWidth > 390)) && errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. without an adapter: hidden
section = 'off';
{
  const { p, ctx, errors } = await fresh({ q: '?lang=en&sections=0' });
  await selectRow(p, 1);
  check('no "Save as section" without an adapter', !(await p.$('[data-sec-save]')));
  await p.click('[data-tab="rows"]');
  check('no "My sections" in the palette', !(await p.$('.mc-sec-group')));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 4. embed: adapter in the host, editor in an iframe
section = 'embed';
{
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/examples/embed.html?mode=iframe&sections=1`);
  await p.waitForFunction(() => window.__log?.some((l) => l.event === 'editor:ready'));
  await p.waitForTimeout(300);
  const fr = p.frameLocator('#editor-container iframe');
  const logs = () => p.evaluate(() => window.__log.map((l) => l.event));
  check('the frame lists through the host adapter', (await logs()).includes('sections:list'));
  await fr.locator('.mc-canvas .mc-row').nth(1).locator('.mc-block').first().click();
  await p.waitForTimeout(150);
  await fr.locator('.mc-statusbar [data-crumb=row]').click();
  await fr.locator('.mc-panel [data-sec-save]').click();
  await fr.locator('.mc-sec-input').first().fill('From the frame');
  await fr.locator('[data-sec-action="save"]').click();
  await p.waitForTimeout(500);
  const saved = await p.evaluate(() => window.__log.find((l) => l.event === 'sections:save'));
  check('save crosses to the host adapter (rows validated on the host)', saved && saved.name === 'From the frame' && saved.rows === 1, saved);
  await fr.locator('[data-tab="rows"]').click();
  await p.waitForTimeout(400);
  check('the frame palette shows it', (await fr.locator('.mc-sec-name').allTextContents()).includes('From the frame'));
  const n0 = await fr.locator('.mc-canvas .mc-row').count();
  await fr.locator('.mc-sec-insert').first().click();
  await p.waitForTimeout(300);
  check('insert in the frame', (await fr.locator('.mc-canvas .mc-row').count()) === n0 + 1);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

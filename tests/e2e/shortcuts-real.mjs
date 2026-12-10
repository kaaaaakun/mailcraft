// Real-browser checks for the shortcut registry (shortcuts.ts): the help dialog (?, Ctrl+/ / ⌘/, toolbar button; search,
// focus trap, Esc, focus return, ⌘ labels on a Mac UA) and the command palette (Ctrl+K / ⌘K, toolbar button; combobox +
// listbox, typing, ↑↓, Enter runs, Esc, focus return, insert / preview dark / gallery commands; bottom sheet at 390 px), and
// that Ctrl+K while editing text is still "link". NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4731/] [CHROME=/path] [SHOTS=docs/images/shortcuts] node tests/e2e/shortcuts-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4731 --strictPort`)
// Every check is also appended to $OUT/shortcuts-real.jsonl (one JSON object per line) for later analysis.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4731/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-shortcuts';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/shortcuts-real.jsonl`;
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
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

async function fresh({ vp = { width: 1400, height: 1000 }, q = '?lang=en', mac = false } = {}) {
  const ctx = await b.newContext({ viewport: vp, ...(mac ? { userAgent: MAC_UA } : {}) });
  if (mac) await ctx.addInitScript(() => { Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }); Object.defineProperty(navigator, 'userAgentData', { get: () => ({ platform: 'macOS' }) }); });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); localStorage.removeItem('mailcraft:preview'); } catch { /* storage unavailable: nothing to clear */ } });
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(200);
  return { p, ctx, errors };
}
const shot = async (p, n, doc) => { await p.waitForTimeout(200); await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS && doc) await p.screenshot({ path: `${SHOTS}/${doc}.png` }); };
const active = (p) => p.evaluate(() => { const a = document.activeElement; return { cls: a?.className ?? '', id: a?.closest?.('[data-id]')?.dataset.id ?? null, role: a?.getAttribute?.('role') ?? null }; });
const blockCount = (p) => p.locator('.mc-canvas .mc-block').count();
const selectFirst = async (p) => { const blk = p.locator('.mc-canvas .mc-block').first(); await blk.click({ position: { x: 4, y: 4 } }); await p.keyboard.press('Escape'); await p.waitForTimeout(100); const sel = p.locator('.mc-canvas .mc-block.selected'); if (await sel.count()) await sel.focus(); return p.evaluate(() => document.querySelector('.mc-block.selected')?.dataset.id ?? null); };

// 1. help dialog
{
  section = '1 help';
  const { p, ctx, errors } = await fresh();
  const id = await selectFirst(p);
  await p.keyboard.press('Shift+?');
  check('? opens the shortcuts dialog (aria-modal)', (await p.locator('.mc-sc-dialog[role=dialog][aria-modal=true]').count()) === 1);
  check('focus is in the search box', (await active(p)).cls.includes('mc-sc-search'));
  const groups = await p.locator('.mc-sc-group h3').allTextContents();
  check('four groups: History / Navigation / Text editing / Blocks and rows', JSON.stringify(groups) === JSON.stringify(['History', 'Navigation', 'Text editing', 'Blocks and rows']), groups);
  await shot(p, '1-help', 'shortcuts-help');
  await p.keyboard.type('palette');
  await p.waitForTimeout(100);
  const vis = await p.locator('.mc-sc-row:not([hidden]) dt').allTextContents();
  check('search filters to the matching shortcut', JSON.stringify(vis) === JSON.stringify(['Command palette']), vis);
  await shot(p, '1-help-search', 'shortcuts-help-search');
  let escaped = false;
  for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); if (!(await p.evaluate(() => !!document.activeElement?.closest('.mc-sc-dialog')))) escaped = true; }
  check('Tab stays inside the dialog', !escaped);
  await p.keyboard.press('Escape');
  check('Esc closes and focus returns to the block', (await p.locator('.mc-sc-dialog').count()) === 0 && (await active(p)).id === id, await active(p));
  await p.keyboard.press('Control+/');
  check('Ctrl+/ opens it too', (await p.locator('.mc-sc-dialog').count()) === 1);
  await p.keyboard.press('Escape');
  await p.locator('.mc-toolbar [data-action="shortcuts"]').click();
  check('toolbar keyboard button opens it', (await p.locator('.mc-sc-dialog').count()) === 1);
  await p.keyboard.press('Escape');
  check('toolbar undo tooltip says Ctrl+Z (registry)', /\(Ctrl\+Z\)$/.test((await p.locator('.mc-toolbar [data-action="undo"]').getAttribute('title')) ?? ''));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 2. Mac labels
{
  section = '2 mac';
  const { p, ctx, errors } = await fresh({ mac: true });
  await selectFirst(p);
  await p.keyboard.press('Meta+/');
  check('⌘/ opens help on a Mac', (await p.locator('.mc-sc-dialog').count()) === 1);
  const kb = await p.locator('.mc-sc-dialog kbd').allTextContents();
  check('keys are shown as ⌘ / ⇧ / ⌥', kb.includes('⌘') && kb.includes('⇧') && kb.includes('⌥') && !kb.includes('Ctrl'), kb.slice(0, 8));
  await shot(p, '2-help-mac');
  await p.keyboard.press('Escape');
  check('palette button tooltip says ⌘K', ((await p.locator('.mc-toolbar [data-action="palette"]').getAttribute('title')) ?? '').endsWith('(⌘K)'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 3. palette
{
  section = '3 palette';
  const { p, ctx, errors } = await fresh();
  const id = await selectFirst(p);
  await p.keyboard.press('Control+k');
  const input = p.locator('.mc-cp-input');
  check('Ctrl+K opens the palette with focus in the combobox', (await input.count()) === 1 && (await active(p)).role === 'combobox');
  const lb = await input.getAttribute('aria-controls');
  check('combobox controls a listbox with Insert / Actions groups', (await p.locator(`#${lb}[role=listbox] [role=group]`).count()) === 2);
  await shot(p, '3-palette', 'command-palette');
  await p.keyboard.press('Escape');
  check('Esc closes, focus back on the block', (await p.locator('.mc-cp-dialog').count()) === 0 && (await active(p)).id === id);
  const n0 = await blockCount(p);
  await p.keyboard.press('Control+k');
  await p.keyboard.type('image');
  await p.waitForTimeout(100);
  const act = await p.evaluate(() => document.getElementById(document.querySelector('.mc-cp-input').getAttribute('aria-activedescendant'))?.dataset.cmd);
  check('typing "image" makes "Insert Image" active', act === 'insert:image', act);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  check('Enter inserts the block and selects it', (await blockCount(p)) === n0 + 1 && (await p.evaluate(() => document.querySelector('.mc-block.selected .mc-img-ph, .mc-block.selected img') !== null)));
  // ↑↓
  await p.keyboard.press('Control+k');
  const a0 = await input.getAttribute('aria-activedescendant');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('ArrowUp');
  const a1 = await input.getAttribute('aria-activedescendant');
  check('↓↓↑ moves the active option by one', a0 !== a1 && a1?.endsWith('o1'), { a0, a1 });
  // dark preview
  await input.fill('dark');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(400);
  check('"Preview in dark mode" opens the preview with dark on', (await p.locator('.mc-pv').count()) >= 1 && ((await p.locator('[data-action="dark"]').getAttribute('aria-pressed')) === 'true'), await p.locator('[data-action="dark"]').getAttribute('aria-pressed').catch(() => 'n/a'));
  await shot(p, '3-preview-dark');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(200);
  // gallery (the demo passes templates)
  await p.locator('.mc-toolbar [data-action="palette"]').click();
  await input.fill('template');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(600);
  check('"Start from a template" opens the gallery', (await p.locator('.mc-gl').count()) === 1);
  await p.keyboard.press('Escape');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 4. Ctrl+K while editing text = link (not the palette)
{
  section = '4 link';
  const { p, ctx, errors } = await fresh();
  const ed = p.locator('.mc-canvas [data-editable]').first();
  await ed.click();
  await p.keyboard.press('End');
  await p.keyboard.press('Shift+Home');
  await p.keyboard.press('Control+k');
  await p.waitForTimeout(200);
  check('palette did not open', (await p.locator('.mc-cp-dialog').count()) === 0);
  check('link popover opened', (await p.locator('.mc-tt-link:not([hidden])').count()) === 1);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 5. 390 px: bottom sheet
{
  section = '5 sheet';
  const { p, ctx, errors } = await fresh({ vp: { width: 390, height: 844 } });
  await p.locator('.mc-toolbar [data-action="palette"]').click().catch(async () => { await selectFirst(p); await p.keyboard.press('Control+k'); });
  await p.waitForTimeout(200);
  check('palette is a bottom sheet', (await p.locator('.mc-cp-overlay.mc-cp-sheet').count()) === 1);
  const r = await p.locator('.mc-cp-dialog').boundingBox();
  check('sheet spans the width and sits at the bottom', r && Math.round(r.width) === 390 && Math.round(r.y + r.height) === 844, r);
  await shot(p, '5-sheet', 'command-palette-390');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
console.log(fails ? `${fails} FAILED` : `ALL PASS (log: ${LOG})`);
process.exit(fails ? 1 : 0);

// Real-browser checks for special links (6-2): suggestions in the link popover (selection and no selection), in the
// button's link field (panel), keyboard use, ja labels, the export keeping the tag, and the pre-send check
// `link-required-missing` (demo `?requireunsub=1`). NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4441/] [CHROME=/path] [SHOTS=docs/images/special-links] node tests/e2e/special-links-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4441`)
// Writes one JSON line per check to $OUT/results.jsonl.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4441/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-special-links';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const log = [];
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  log.push({ ts: new Date().toISOString(), suite: 'special-links-real', name, ok: !!ok, info });
  if (!ok) fails++;
};
const tick = (p, ms = 150) => p.waitForTimeout(ms);
const shot = async (p, n, doc) => { await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS && doc) await p.screenshot({ path: `${SHOTS}/${doc}.png` }); };

const pad = (t, r, bo, l) => ({ top: t, right: r, bottom: bo, left: l });
const DESIGN = {
  version: 1,
  body: { backgroundColor: '#eef0f3', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', preheader: 'News' },
  rows: [{
    id: 'r0', ratios: [1], backgroundColor: '', padding: pad(0, 0, 0, 0), stackOnMobile: true,
    columns: [{ id: 'c0', blocks: [
      { id: 'h0', type: 'heading', text: 'Our news', level: 2, color: '#111111', fontSize: 24, align: 'left', padding: pad(10, 20, 10, 20) },
      { id: 't0', type: 'text', html: '<p style="margin:0">Leave the list any time.</p>', color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left', padding: pad(10, 20, 10, 20) },
      { id: 'b0', type: 'button', text: 'Visit us', href: 'https://shop.test/', backgroundColor: '#4f46e5', color: '#ffffff', fontSize: 15, borderRadius: 6, innerPaddingY: 12, innerPaddingX: 24, align: 'left', padding: pad(10, 20, 10, 20) },
    ] }],
  }],
};

async function fresh(q = '', locale = 'en-US') {
  const ctx = await b.newContext({ locale, viewport: { width: 1400, height: 1000 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.addInitScript((d) => { try { if (!sessionStorage.getItem('__kept')) localStorage.setItem('mailcraft-demo-design', JSON.stringify(d)); sessionStorage.setItem('__kept', '1'); } catch { /* sandboxed preview frame */ } }, DESIGN);
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  await tick(p, 250);
  return { p, ctx, errors };
}
const blockById = (p, id) => p.evaluate((id) => window.mailcraftEditor.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((x) => x.id === id), id);
const required = (p) => p.evaluate(() => window.mailcraftEditor.audit().filter((i) => i.code === 'link-required-missing').map((i) => i.message));
/** Select the text block and select its first `n` characters with real mouse + keyboard. */
async function selectStart(p, id, n) {
  await p.locator(`.mc-block[data-id="${id}"]`).click({ position: { x: 4, y: 4 } }); await tick(p);
  const ed = p.locator(`.mc-block[data-id="${id}"] [data-editable]`);
  const bb = await ed.boundingBox();
  await p.mouse.click(bb.x + 6, bb.y + bb.height / 2); await tick(p, 80);
  await p.keyboard.press('Home');
  for (let i = 0; i < n; i++) await p.keyboard.press('Shift+ArrowRight');
  await tick(p, 200);
}

// ---------------------------------------------------------------- L1 link popover: the selection becomes the special link
{
  const { p, ctx, errors } = await fresh('?requireunsub=1');
  check('L1 required unsubscribe reported before (link-required-missing)', (await required(p)).some((m) => m.includes('"Unsubscribe"')), await required(p));
  await selectStart(p, 't0', 5);
  await p.keyboard.press('Control+k'); await tick(p, 200);
  const chips = await p.locator('.mc-tt-link .mc-sl-chip').allTextContents();
  check('L1 the link popover lists the special links', JSON.stringify(chips) === JSON.stringify(['Unsubscribe', 'Email preferences', 'Website']), chips);
  await shot(p, 'L1-popover', 'popover-en');
  await p.locator('.mc-tt-link .mc-sl-chip', { hasText: 'Unsubscribe' }).click(); await tick(p, 300);
  const t0 = await blockById(p, 't0');
  check('L1 a click links the selection to the tag as is', /<a href="\{\{unsubscribe_url\}\}"[^>]*>Leave<\/a>/.test(t0.html), t0.html);
  check('L1 the popover closes', await p.locator('.mc-tt-link').isHidden());
  check('L1 the required-link check clears', (await required(p)).length === 0, await required(p));
  const html = await p.evaluate(() => window.mailcraftEditor.exportHtml());
  check('L1 the export keeps the tag href', html.includes('href="{{unsubscribe_url}}"'));
  check('L1 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- L2 keyboard only, nothing selected: the label is inserted
{
  const { p, ctx, errors } = await fresh();
  await selectStart(p, 't0', 0);
  await p.keyboard.press('End'); await p.keyboard.type(' '); await tick(p, 100);
  await p.keyboard.press('Control+k'); await tick(p, 200);
  // Tab from the URL box: Apply, "Open in new tab", then the first suggestion (the suggestions come last: #125 review M2)
  await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab');
  const focused = await p.evaluate(() => document.activeElement?.textContent);
  check('L2 the suggestions are reachable with Tab', focused === 'Unsubscribe', focused);
  await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await tick(p, 300); // "Email preferences"
  const t0 = await blockById(p, 't0');
  check('L2 Enter on a suggestion inserts its label as a link', /<a href="\{\{preferences_url\}\}"[^>]*>Email preferences<\/a>/.test(t0.html), t0.html);
  check('L2 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- L3 the button's link field (panel), ja
{
  const { p, ctx, errors } = await fresh('?lang=ja', 'ja-JP');
  await p.locator('.mc-block[data-id="b0"]').click({ position: { x: 4, y: 4 } }); await tick(p, 250);
  const group = p.locator('.mc-panel .mc-sl');
  check('L3 the link field offers them (ja labels, group label)', (await group.getAttribute('aria-label')) === '特殊リンク' && JSON.stringify(await group.locator('.mc-sl-chip').allTextContents()) === JSON.stringify(['配信停止', '配信設定', 'Web サイト']));
  await group.locator('.mc-sl-chip', { hasText: '配信停止' }).click(); await tick(p, 250);
  const b0 = await blockById(p, 'b0');
  check('L3 a click sets the button link', b0.href === '{{unsubscribe_url}}', b0.href);
  check('L3 the URL box shows it and the chip is pressed', (await p.locator('.mc-panel .mc-sl').evaluate((g) => g.parentElement.querySelector('input').value)) === '{{unsubscribe_url}}' && (await group.locator('.mc-sl-chip', { hasText: '配信停止' }).getAttribute('aria-pressed')) === 'true');
  await group.scrollIntoViewIfNeeded();
  await shot(p, 'L3-panel-ja', 'panel-ja');
  check('L3 no page errors', errors.length === 0, errors);
  await ctx.close();
}

writeFileSync(`${OUT}/results.jsonl`, log.map((l) => JSON.stringify(l)).join('\n') + '\n');
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);

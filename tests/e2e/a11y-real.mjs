// Real-browser checks for the accessibility checks PR: 44px panel fields with touch (pointer: coarse), unchanged desktop
// fields, and the new audit codes in the preview's Checks tab (en / ja). NOT part of `npm test`.
// Writes one JSON line per check to $OUT/a11y-real.jsonl.
// Usage: OUT=/dir [BASE_URL=http://localhost:4471/] [CHROME=/path] [SHOTS=dir] node tests/e2e/a11y-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2`, `npm run build:lib` and
//    `npm run build && npx vite preview --outDir dist-demo --port 4471`)
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createSampleDesign, createRow, createBlock, auditDesign } from '../../dist/mailcraft.js';
const BASE = process.env.BASE_URL ?? 'http://localhost:4471/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-a11y';
const SHOTS = process.env.SHOTS ?? OUT;
mkdirSync(OUT, { recursive: true }); mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/a11y-real.jsonl`; writeFileSync(LOG, '');
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const tick = (p, ms = 150) => p.waitForTimeout(ms);
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png` });

/** The sample plus one of each new problem: a file-name alt, an H1 → H3 jump, a Japanese generic link, a small button, a white card in dark mode. */
function flawed(lang = 'en') {
  const d = createSampleDesign(lang);
  d.body.dark = { ...(d.body.dark ?? {}), contentBackgroundColor: '#111111' };
  const row = createRow([1]);
  const img = createBlock('image'); img.src = 'https://img.example.com/hero.png'; img.alt = 'IMG_1234.jpg';
  const h1 = createBlock('heading'); h1.level = 1; h1.text = lang === 'ja' ? '秋の新作' : 'Autumn picks';
  const h = createBlock('heading'); h.level = 3; h.text = lang === 'ja' ? '小見出し' : 'Small heading';
  const t = createBlock('text'); t.html = '<p>New arrivals: <a href="https://shop.test/new">詳しくはこちら</a></p>';
  const btn = createBlock('button'); btn.text = lang === 'ja' ? '購入する' : 'Buy now'; btn.href = 'https://shop.test/buy'; btn.innerPaddingY = 6;
  const html = createBlock('html'); html.html = '<table><tr><td bgcolor="#ffffff" style="padding:12px">White card</td></tr></table>';
  row.columns[0].blocks.push(img, h1, h, t, btn, html);
  d.rows.splice(1, 0, row);
  return d;
}
async function fresh({ design, touch = false, vp = { width: 1400, height: 950 }, q = '?lang=en', locale = 'en-US' } = {}) {
  const ctx = await b.newContext({ locale, viewport: vp, hasTouch: touch, isMobile: touch && vp.width < 500, deviceScaleFactor: touch ? 2 : 1 });
  await ctx.route('https://*.example.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64') }));
  await ctx.route((u) => u.origin !== new URL(BASE).origin && /^https?:$/.test(u.protocol) && !u.hostname.endsWith('.example.com'), (r) => r.abort());
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript((json) => { try { if (json) localStorage.setItem('mailcraft-demo-design', json); else localStorage.removeItem('mailcraft-demo-design'); localStorage.removeItem('mailcraft:preview'); } catch { /* storage blocked */ } }, design ? JSON.stringify(design) : '');
  await p.goto(BASE + q); await p.waitForSelector('.mc-root'); await tick(p, 400);
  return { p, ctx, errors };
}
/** Heights of the visible panel fields (select / single-line inputs). */
const fieldHeights = (p) => p.$$eval('.mc-field select, .mc-field input[type=text], .mc-field input[type=number], .mc-field input[type=url]', (els) =>
  els.filter((e) => e.getClientRects().length).map((e) => ({ tag: e.tagName.toLowerCase(), type: e.getAttribute('type') ?? '', h: Math.round(e.getBoundingClientRect().height * 10) / 10 })));

// ---------------------------------------------------------------- 1 panel fields: 44px with touch, unchanged with a mouse
for (const [name, opts] of [['desktop mouse', {}], ['desktop touch', { touch: true }], ['phone touch', { touch: true, vp: { width: 390, height: 844 } }]]) {
  const design = createSampleDesign('en');
  const btnId = design.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((x) => x.type === 'heading').id; // the heading panel has a select (level) and inputs
  const { p, ctx, errors } = await fresh({ design, ...opts });
  const coarse = await p.evaluate(() => matchMedia('(pointer: coarse)').matches);
  await p.locator(`.mc-block[data-id="${btnId}"]`).click(); await tick(p, 500);
  const hs = await fieldHeights(p);
  const selects = hs.filter((x) => x.tag === 'select');
  if (opts.touch) {
    check(`1 ${name}: pointer is coarse`, coarse);
    check(`1 ${name}: every visible panel select / input is >= 44px`, selects.length > 0 && hs.every((x) => x.h >= 44), { n: hs.length, min: Math.min(...hs.map((x) => x.h)), selects: selects.length });
  } else {
    check(`1 ${name}: pointer is fine`, !coarse);
    check(`1 ${name}: panel fields keep their desktop height (< 44px)`, selects.length > 0 && hs.every((x) => x.h < 44), { n: hs.length, selects: selects.map((x) => x.h), heights: [...new Set(hs.map((x) => x.h))] });
  }
  await shot(p, `01-panel-${name.replace(/ /g, '-')}`);
  check(`1 ${name}: no page errors`, errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2 Checks tab lists the new codes (en / ja), go-to-block works
for (const lang of ['en', 'ja']) {
  const d = flawed(lang);
  const expected = auditDesign(d, { locale: lang }).map((i) => i.code);
  const want = ['image-alt-filename', 'heading-skip', 'link-text-generic', 'tap-target-small', 'dark-html-own-bg'];
  check(`2 ${lang}: auditDesign reports each new code`, want.every((c) => expected.includes(c)), expected);
  const { p, ctx, errors } = await fresh({ design: d, q: `?lang=${lang}`, locale: lang === 'ja' ? 'ja-JP' : 'en-US' });
  await p.click('[data-checks-badge]'); await p.waitForSelector('.mc-ck'); await tick(p, 300);
  const items = await p.$$eval('.mc-ck-item', (els) => els.map((e) => e.dataset.code));
  check(`2 ${lang}: the Checks tab shows every new code`, want.every((c) => items.includes(c)), items);
  const hint = await p.$eval('.mc-ck-item[data-code="tap-target-small"]', (e) => e.textContent);
  check(`2 ${lang}: tap-target-small has its message and fix hint`, lang === 'ja' ? hint.includes('約 31px') && hint.includes('直し方') : hint.includes('about 31px') && hint.includes('How to fix'), hint);
  await shot(p, `02-checks-${lang}`);
  await p.click('.mc-ck-item[data-code="tap-target-small"]'); await tick(p, 700);
  const sel = await p.evaluate(() => document.querySelector('.mc-block.selected')?.dataset.id ?? null);
  check(`2 ${lang}: clicking the item selects the small button`, sel === d.rows[1].columns[0].blocks[4].id, sel);
  check(`2 ${lang}: no page errors`, errors.length === 0, errors);
  await ctx.close();
}

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);

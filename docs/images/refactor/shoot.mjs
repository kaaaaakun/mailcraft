// Usage: OUT=dir BASE_URL=http://localhost:4173/ node docs/images/refactor/shoot.mjs  (playwright-core + vite preview of dist-demo). Deterministic screenshots of key editor states (light/dark) for before/after comparison.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const OUT = process.env.OUT; mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL;
const b = await chromium.launch({ executablePath: process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell' });
const states = [
  ['wide', { width: 1400, height: 900 }, '', null],
  ['block-selected', { width: 1400, height: 900 }, '', async (p) => { await p.locator('.mc-block').nth(2).click(); }],
  ['row-selected', { width: 1400, height: 900 }, '', async (p) => { await p.locator('.mc-row-gutter').nth(1).click({ force: true }); }],
  ['rows-tab', { width: 1400, height: 900 }, '', async (p) => { await p.locator('.mc-tab[data-tab=rows]').click(); }],
  ['preview-mobile', { width: 1400, height: 900 }, '', async (p) => { await p.locator('.mc-tb-btn').nth(3).click(); await p.locator('.mc-tb-text').click(); }],
  ['compact', { width: 1000, height: 850 }, '', async (p) => { await p.locator('.mc-block').nth(1).click(); }],
  ['stacked', { width: 420, height: 900 }, '', null],
];
for (const mode of ['light', 'dark']) for (const [name, vp, q, act] of states) {
  const ctx = await b.newContext({ viewport: vp, locale: 'en-US', reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.addInitScript(() => localStorage.removeItem('mailcraft-demo-design'));
  await p.goto(`${BASE}?lang=en&mode=${mode}${q}`);
  await p.waitForTimeout(300);
  if (act) await act(p);
  await p.mouse.move(0, 0);
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/${mode}-${name}.png` });
  await ctx.close();
}
await b.close();
console.log('done');

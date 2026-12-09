// UX audit driver (see docs/ROADMAP.md §3.1). Usage: copy to the repo root (so playwright-core resolves), then
//   OUT=dir [CHROME=/path/to/chrome] node audit-tmp.mjs   (dev server on http://localhost:5199/)
// Without CHROME, playwright-core's own Chromium is used (`npx playwright-core install chromium`).
import { chromium } from 'playwright-core';
import { mkdirSync, appendFileSync } from 'node:fs';
const OUT = process.env.OUT; mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:5199/';
const LOG = `${OUT}/audit-log.jsonl`;
const log = (step, data = {}) => { const r = { ts: new Date().toISOString(), step, ...data }; appendFileSync(LOG, JSON.stringify(r) + '\n'); console.log(JSON.stringify(r)); };
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const mk = async (vp, q = '', locale = 'ja-JP', keep = false) => {
  const ctx = await b.newContext({ viewport: vp, locale });
  const p = await ctx.newPage();
  const errs = []; p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', (e) => errs.push(String(e)));
  if (!keep) await p.addInitScript(() => localStorage.removeItem('mailcraft-demo-design'));
  await p.goto(BASE + q); await p.waitForTimeout(500); p._errs = errs; return p;
};
const shot = (p, n, full = false) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full });
const count = (p, sel) => p.evaluate((s) => document.querySelectorAll(s).length, sel);

// 1. first run (ja + en)
let p = await mk({ width: 1440, height: 900 }, '?lang=ja');
await shot(p, '01-first-run-ja');
log('first-run', { rows: await count(p, '.mc-row'), blocks: await count(p, '.mc-block'), paletteItems: await count(p, '.mc-item'), panelView: await p.evaluate(() => document.querySelector('.mc-panel')?.dataset.view), toolbarButtons: await count(p, '.mc-toolbar button') });
log('palette-labels', { labels: await p.$$eval('.mc-item', (els) => els.map((e) => e.textContent.trim())) });
log('toolbar', { labels: await p.$$eval('.mc-toolbar button', (els) => els.map((e) => (e.getAttribute('aria-label') || e.title || e.textContent).trim())) });

// empty canvas state: delete everything via loadDesign through demo? use localStorage empty design
const ctxE = await b.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' }); let pe = await ctxE.newPage();
await pe.addInitScript(() => localStorage.setItem('mailcraft-demo-design', JSON.stringify({ version: 1, body: { backgroundColor: '#f4f4f5', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', preheader: '' }, rows: [] })));
await pe.goto(BASE + '?lang=ja'); await pe.waitForTimeout(500);
await shot(pe, '02-empty-canvas'); log('empty-canvas', { emptyText: await pe.evaluate(() => document.querySelector('.mc-empty-canvas')?.textContent?.trim()) });
// 3. add block by click on empty canvas
await pe.click('.mc-item[data-block-type="text"]'); await pe.waitForTimeout(300);
await shot(pe, '03-add-text-click');
log('add-by-click', { rows: await count(pe, '.mc-row'), blocks: await count(pe, '.mc-block'), selected: await pe.evaluate(() => document.querySelector('.mc-panel')?.dataset.view) });
// try '/' slash insert inside text (Gutenberg habit)
const ed = await pe.$('[data-editable]');
if (ed) { await ed.click(); await pe.waitForTimeout(150); await (await pe.$('[data-editable]')).click(); await pe.waitForTimeout(150); log('edit-state', { active: await pe.evaluate(() => document.activeElement?.getAttribute('data-editable') ?? document.activeElement?.className), ce: await pe.evaluate(() => document.querySelector('[data-editable]')?.getAttribute('contenteditable')) }); await pe.keyboard.press('End'); await pe.keyboard.press('Enter'); await pe.keyboard.type('/画像'); await pe.waitForTimeout(300); await shot(pe, '04-slash-attempt'); log('slash-insert', { popup: await count(pe, '[role=listbox],[role=menu]'), html: await pe.evaluate(() => document.querySelector('[data-editable]')?.innerHTML.slice(-120)) }); }
await pe.context().close();

// 5. drag and drop a button between blocks
p = await mk({ width: 1440, height: 900 }, '?lang=ja');
const src = await p.$('.mc-item[data-block-type="button"]'); const tgt = (await p.$$('.mc-block'))[1];
if (src && tgt) {
  const sb = await src.boundingBox(); const tb = await tgt.boundingBox();
  await p.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2); await p.mouse.down();
  await p.mouse.move(tb.x + tb.width / 2, tb.y + tb.height * 0.75, { steps: 12 }); await p.waitForTimeout(200);
  await shot(p, '05-dnd-indicator');
  await p.mouse.up(); await p.waitForTimeout(300); await shot(p, '06-dnd-dropped');
  log('dnd', { blocks: await count(p, '.mc-block') });
}
// 7. select text block & edit
const tb = await p.$('.mc-block [data-editable]');
if (tb) { await tb.click(); await p.waitForTimeout(200); await shot(p, '07-text-selected'); await (await p.$('.mc-block [data-editable]')).click(); await p.waitForTimeout(150); await shot(p, '08-text-editing'); log('text-select', { panelFormatButtons: await count(p, '.mc-rich, .mc-tool-btn'), panel: await p.evaluate(() => document.querySelector('.mc-panel')?.dataset.view) }); }
// 9. select image block
const img = await p.$('.mc-block img');
if (img) { await img.click(); await p.waitForTimeout(200); await shot(p, '09-image-selected'); log('image-panel', { fields: await p.$$eval('.mc-panel .mc-field-label', (els) => els.map((e) => e.textContent.trim())) }); }
// 10. select button
const btn = await p.$('.mc-block a'); if (btn) { await btn.click(); await p.waitForTimeout(200); await shot(p, '10-button-selected'); log('button-panel', { fields: await p.$$eval('.mc-panel .mc-field-label', (els) => els.map((e) => e.textContent.trim())) }); }
// 11. body settings
await p.keyboard.press('Escape'); await p.waitForTimeout(200); await shot(p, '11-body-settings');
log('body-panel', { fields: await p.$$eval('.mc-panel .mc-field-label', (els) => els.map((e) => e.textContent.trim())) });
// 12. mobile preview
const mob = await p.$('.mc-toolbar [aria-label*="モバイル"], .mc-toolbar [title*="モバイル"], .mc-toolbar [aria-label*="Mobile"]');
if (mob) { await mob.click(); await p.waitForTimeout(300); await shot(p, '12-mobile-preview-mode'); }
const prev = await p.$('.mc-toolbar .mc-tb-text'); if (prev) { await prev.click(); await p.waitForTimeout(300); await shot(p, '13-preview'); }
log('errors', { errs: p._errs });
await p.context().close();

// 14. narrow widths
for (const [w, h, n] of [[1024, 768, '14-compact-1024'], [768, 1024, '15-stacked-768'], [390, 844, '16-phone-390']]) {
  const q = await mk({ width: w, height: h }, '?lang=ja'); await shot(q, n, true);
  log('viewport', { w, layout: await q.evaluate(() => document.querySelector('.mc-root')?.dataset.layout), hscroll: await q.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), docHeight: await q.evaluate(() => document.documentElement.scrollHeight) });
  if (w === 390) { await q.click('.mc-item[data-block-type="image"]'); await q.waitForTimeout(300); await shot(q, '17-phone-after-add'); log('phone-add', { scrollY: await q.evaluate(() => scrollY), panelTop: await q.evaluate(() => document.querySelector('.mc-panel')?.getBoundingClientRect().top) }); }
  await q.context().close();
}
// 18. dark mode editor chrome
const d = await mk({ width: 1440, height: 900 }, '?lang=ja&mode=dark'); await shot(d, '18-dark-chrome'); await d.context().close();
// 19. exported HTML size and features
const e = await mk({ width: 1440, height: 900 }, '?lang=ja');
const html = await e.evaluate(async () => { const m = await import('/src/index.ts'); return m.renderHtml(m.createSampleDesign('ja')); });
log('export', { bytes: html.length, mso: html.includes('<!--[if mso'), vml: html.includes('v:roundrect'), colorScheme: html.includes('color-scheme'), langJa: html.includes('lang="ja"'), imgPxWidth: /<img[^>]+width="\d+"/.test(html) });
await e.context().close();
await b.close();

// Real-browser checks for the template gallery (ROADMAP 4-4): keyboard-only flow from the empty canvas, sandboxed lazy
// thumbnails, confirm-before-replace + undo, Tab trap / inert background, 390px bottom sheet, host-supplied templates.
// NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4391/] [CHROME=/path] node tests/e2e/gallery-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2`, `npm run build && npm run build:lib`,
//    and `npx vite preview --outDir dist-demo --port 4391`)
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const BASE = process.env.BASE_URL ?? 'http://localhost:4391/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-gallery';
mkdirSync(OUT, { recursive: true });
const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info)); if (!ok) fails++; };
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
const tick = (p, ms = 150) => p.waitForTimeout(ms);
const EMPTY = JSON.stringify({ version: 1, body: { backgroundColor: '#f3f4f6', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, Helvetica, sans-serif', preheader: '' }, rows: [] });

/** `empty`: start from an empty design (else the demo's sample). */
async function fresh({ vp = { width: 1400, height: 1000 }, locale = 'en-US', empty = false, q = '' } = {}) {
  const ctx = await b.newContext({ locale, viewport: vp, hasTouch: vp.width < 500, isMobile: vp.width < 500 });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  await p.addInitScript(([empty, design]) => {
    try { if (!sessionStorage.getItem('__kept')) { if (empty) localStorage.setItem('mailcraft-demo-design', design); else localStorage.removeItem('mailcraft-demo-design'); } sessionStorage.setItem('__kept', '1'); } catch {}
  }, [empty, EMPTY]);
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  return { p, ctx };
}
const active = (p) => p.evaluate(() => { const a = document.activeElement; return a ? (a.dataset.action || a.dataset.tpl || a.className || a.tagName) : null; });
const insideDialog = (p) => p.evaluate(() => !!document.activeElement?.closest('.mc-gl'));
const rows = (p) => p.$$eval('.mc-canvas .mc-row', (r) => r.length);

// ---------------------------------------------------------------- 1 keyboard-only flow from the empty canvas
{
  const { p, ctx } = await fresh({ empty: true });
  check('1 empty canvas offers "Start from a template"', await p.isVisible('.mc-gl-cta'));
  await shot(p, '01-empty-cta');
  await p.focus('.mc-root');
  let reached = false;
  for (let i = 0; i < 80 && !reached; i++) { await p.keyboard.press('Tab'); reached = (await active(p)) === 'templates'; }
  check('1 the CTA is reachable with Tab', reached);
  await p.keyboard.press('Enter');
  await p.waitForSelector('.mc-gl .mc-gl-card');
  await tick(p, 400);
  check('1 dialog opens with focus in the search box', (await active(p))?.includes('mc-gl-search'));
  const aria = await p.$eval('.mc-gl', (d) => ({ role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), label: document.getElementById(d.getAttribute('aria-labelledby'))?.textContent }));
  check('1 role=dialog aria-modal, labelled "Templates"', aria.role === 'dialog' && aria.modal === 'true' && aria.label === 'Templates', aria);
  const inert = await p.evaluate(() => ['.mc-toolbar', '.mc-main'].map((s) => !!document.querySelector(s)?.closest('[inert]')));
  check('1 the editor behind is inert', inert.every(Boolean), inert);
  // thumbnails: sandboxed, cross-origin (no allow-same-origin), scaled to the card
  const th = await p.$$eval('.mc-gl-thumb', (ts) => ts.map((t) => { const f = t.querySelector('iframe'); const r = f?.getBoundingClientRect(); return { has: !!f, sandbox: f?.getAttribute('sandbox'), cross: f ? f.contentDocument === null : null, fw: r ? Math.round(r.width) : 0, tw: Math.round(t.getBoundingClientRect().width), vis: t.getBoundingClientRect().top < innerHeight }; }));
  const vis = th.filter((x) => x.vis);
  check('1 visible thumbnails are built, sandbox="" and cross-origin', vis.length > 0 && vis.every((x) => x.has && x.sandbox === '' && x.cross), vis);
  check('1 thumbnails are scaled to the card width', vis.every((x) => Math.abs(x.fw - x.tw) <= 2), vis.map((x) => [x.fw, x.tw]));
  console.log('   thumbnails built / cards:', th.filter((x) => x.has).length, '/', th.length);
  await shot(p, '02-dialog-desktop');
  // search -> ArrowDown into the list -> Enter -> "Use this template"
  await p.keyboard.type('password');
  await tick(p, 300);
  const found = await p.$$eval('.mc-gl-card', (c) => c.map((x) => x.dataset.tpl));
  check('1 search narrows the list', found.length >= 1 && found.includes('password-reset'), found);
  check('1 the count is announced (role=status)', /template/.test(await p.textContent('.mc-gl-count[role="status"]')));
  await p.keyboard.press('ArrowDown');
  check('1 ArrowDown moves into the list', (await active(p)) === found[0]);
  await p.keyboard.press('Enter');
  check('1 Enter on a card goes to "Use this template"', (await active(p)) === 'use');
  await shot(p, '03-search');
  await p.keyboard.press('Enter');
  await tick(p, 300);
  check('1 applying an empty design needs no confirm: dialog closes', !(await p.$('.mc-gl')));
  check('1 the template is on the canvas', (await rows(p)) > 0 && /password/i.test(await p.textContent('.mc-canvas')));
  check('1 focus is back in the editor', await p.evaluate(() => !!document.activeElement?.closest('.mc-root')));
  check('1 background no longer inert', await p.evaluate(() => !document.querySelector('.mc-root [inert]')));
  const undoTitle = await p.getAttribute('.mc-toolbar [data-action="undo"]', 'title') ?? await p.getAttribute('.mc-toolbar [data-action="undo"]', 'aria-label');
  check('1 undo step is labeled "Apply template: …"', /Apply template: /.test(undoTitle ?? ''), undoTitle);
  await p.keyboard.press('Control+z');
  await tick(p, 300);
  check('1 Ctrl+Z restores the empty email (one step)', (await rows(p)) === 0 && await p.isVisible('.mc-gl-cta'));
  await ctx.close();
}

// ---------------------------------------------------------------- 2 non-empty email: confirm, Esc steps back, Replace, undo
{
  const { p, ctx } = await fresh();
  const before = await p.textContent('.mc-canvas');
  check('2 no CTA on a non-empty canvas', !(await p.$('.mc-gl-cta')));
  await p.click('#btn-templates');
  await p.waitForSelector('.mc-gl .mc-gl-card');
  await tick(p, 300);
  await p.click('.mc-gl-card[data-tpl="event-invitation"]');
  await tick(p, 300);
  check('2 clicking a card previews it', (await p.textContent('.mc-gl-pane-title'))?.length > 0 && (await p.getAttribute('.mc-gl-card[data-tpl="event-invitation"]', 'aria-selected')) === 'true');
  const pf = await p.$eval('.mc-gl-frame', (f) => ({ sandbox: f.getAttribute('sandbox'), cross: f.contentDocument === null, w: f.getBoundingClientRect().width, wrap: f.parentElement.clientWidth }));
  check('2 large preview: sandboxed, fills the pane width', pf.sandbox === '' && pf.cross && Math.abs(pf.w - pf.wrap) <= 2, pf);
  await p.click('.mc-gl-dev[data-device="mobile"]');
  await tick(p, 300);
  const mob = await p.$eval('.mc-gl-frame-wrap', (w) => ({ dev: w.dataset.device, w: w.getBoundingClientRect().width }));
  check('2 mobile toggle narrows the preview', mob.dev === 'mobile' && mob.w <= 302, mob);
  check('2 the toggle keeps focus', (await active(p)) === 'mc-gl-dev');
  await shot(p, '04-preview-mobile');
  await p.click('.mc-gl-dev[data-device="desktop"]');
  await p.click('[data-action="use"]');
  await tick(p);
  check('2 non-empty email: asks first, focus on Replace', !!(await p.$('.mc-gl-confirm')) && (await active(p)) === 'replace');
  await shot(p, '05-confirm');
  await p.keyboard.press('Escape');
  await tick(p);
  check('2 Esc steps back from the question (dialog stays, email kept)', !(await p.$('.mc-gl-confirm')) && !!(await p.$('.mc-gl')) && (await p.textContent('.mc-canvas')) === before);
  // Tab trap
  let out = 0;
  const frames = [];
  const seen = new Set();
  // the whole cycle, both ways: focus never lands in a thumbnail / preview iframe (keydown would no longer reach the dialog)
  const where = () => p.evaluate(() => { const a = document.activeElement; return { tag: a?.tagName, cls: a?.className ?? '', id: a?.dataset?.action || a?.dataset?.tpl || a?.dataset?.cat || a?.className }; });
  for (let i = 0; i < 60; i++) { await p.keyboard.press('Tab'); if (!(await insideDialog(p))) out++; const w = await where(); seen.add(w.id); if (w.tag === 'IFRAME') frames.push(w.cls); }
  for (let i = 0; i < 30; i++) { await p.keyboard.press('Shift+Tab'); if (!(await insideDialog(p))) out++; const w = await where(); if (w.tag === 'IFRAME') frames.push(w.cls); }
  check('2 Tab / Shift+Tab stay in the dialog', out === 0, out);
  check('2 focus never enters a thumbnail or the preview iframe (full Tab cycle both ways)', frames.length === 0, frames);
  check('2 the Tab cycle reaches Use and the close button', seen.has('use') && seen.has('close'), [...seen]);
  // a click inside the preview frame does not strand focus there: Esc still works
  await p.click('.mc-gl-frame', { position: { x: 30, y: 30 } });
  await tick(p);
  check('2 clicking inside the preview keeps focus in the dialog (on Use)', (await active(p)) === 'use');
  // editor shortcuts never act behind the dialog
  await p.keyboard.press('Control+z');
  check('2 Ctrl+Z inside the dialog does not touch the email', (await p.textContent('.mc-canvas')) === before);
  await p.click('[data-action="use"]');
  await p.click('[data-action="replace"]');
  await tick(p, 300);
  const after = await p.textContent('.mc-canvas');
  check('2 Replace applies the template', !(await p.$('.mc-gl')) && after !== before);
  await p.click('.mc-toolbar [data-action="undo"]');
  await tick(p, 300);
  check('2 one undo restores the previous email', (await p.textContent('.mc-canvas')) === before);
  await p.click('.mc-toolbar [data-action="redo"]');
  await tick(p, 300);
  check('2 redo re-applies it', (await p.textContent('.mc-canvas')) === after);
  // close button + Esc restore focus to the opener
  await p.click('#btn-templates');
  await p.waitForSelector('.mc-gl');
  await p.keyboard.press('Escape');
  await tick(p);
  check('2 Esc closes and returns focus to the opener', !(await p.$('.mc-gl')) && (await p.evaluate(() => document.activeElement?.id)) === 'btn-templates');
  await ctx.close();
}

// ---------------------------------------------------------------- 3 390px: bottom sheet, list -> preview -> back, apply
{
  const { p, ctx } = await fresh({ vp: { width: 390, height: 844 }, locale: 'ja-JP' });
  await p.click('#btn-templates');
  await p.waitForSelector('.mc-gl .mc-gl-card');
  await tick(p, 500);
  const g = await p.evaluate(() => { const d = document.querySelector('.mc-gl').getBoundingClientRect(); const r = document.querySelector('.mc-root').getBoundingClientRect(); return { sheet: document.querySelector('.mc-gl').classList.contains('mc-gl-sheet'), bottom: Math.round(r.bottom - d.bottom), left: Math.round(d.left - r.left), w: Math.round(d.width), rw: Math.round(r.width), title: document.querySelector('.mc-gl-title').textContent }; });
  check('3 390px: a bottom sheet across the editor, docked at the bottom', g.sheet && Math.abs(g.bottom) <= 1 && Math.abs(g.left) <= 1 && Math.abs(g.w - g.rw) <= 1, g);
  check('3 ja: title テンプレート', g.title === 'テンプレート');
  const pane = await p.isVisible('.mc-gl-pane');
  check('3 the list fills the sheet (no side preview)', !pane);
  const cards = await p.$$eval('.mc-gl-card', (c) => c.map((x) => Math.round(x.getBoundingClientRect().width)));
  check('3 two cards per row, readable width', cards[0] >= 140, cards);
  await shot(p, '06-sheet-390');
  await p.tap('.mc-gl-card[data-tpl="welcome"]');
  await tick(p, 400);
  check('3 tapping a card shows its preview with a back button', await p.isVisible('.mc-gl-pane') && !(await p.isVisible('.mc-gl-list')) && await p.isVisible('[data-action="back"]'));
  const btn = await p.$eval('[data-action="use"]', (x) => Math.round(x.getBoundingClientRect().height));
  check('3 "Use" button is a 44px touch target', btn >= 44, btn);
  await shot(p, '07-sheet-preview');
  await p.keyboard.press('Escape');
  await tick(p);
  check('3 Esc in the preview goes back to the list (sheet stays)', await p.isVisible('.mc-gl-list') && !!(await p.$('.mc-gl')));
  await p.tap('.mc-gl-card[data-tpl="welcome"]');
  await tick(p, 300);
  await p.tap('[data-action="use"]');
  await tick(p);
  check('3 confirm question in Japanese', /置き換えますか/.test(await p.textContent('.mc-gl-confirm')));
  await shot(p, '08-sheet-confirm');
  await p.tap('[data-action="replace"]');
  await tick(p, 400);
  check('3 applied: sheet closed', !(await p.$('.mc-gl')));
  const undo = await p.getAttribute('.mc-toolbar [data-action="undo"]', 'title') ?? '';
  check('3 ja undo label テンプレートを適用', /テンプレートを適用/.test(undo), undo);
  await ctx.close();
}

// ---------------------------------------------------------------- 4 host-supplied templates (library build, loader option)
{
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  await p.route('**/__lib/**', (r) => {
    const name = new URL(r.request().url()).pathname.split('/__lib/')[1];
    r.fulfill({ body: readFileSync(DIST + name), contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript' });
  });
  await p.route('**/__host.html', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><link rel="stylesheet" href="/__lib/mailcraft.css"></head><body style="margin:0"><div id="ed" style="height:860px"></div>
<script type="module">
import { createEditor, createDesign, createRow, createBlock } from '/__lib/mailcraft.js';
const d = createDesign(); const r = createRow([1]); const t = createBlock('text'); t.html = 'ACME house style'; r.columns[0].blocks.push(t); d.rows.push(r);
const hostTemplates = [
  { id: 'acme', name: { en: 'Acme announcement', ja: 'Acme のお知らせ' }, description: 'Our brand template', category: 'brand', design: d },
  { id: 'acme-2', name: 'Acme <b>digest</b>', category: 'brand', create: () => d },
];
window.loads = 0;
window.ed = createEditor(document.getElementById('ed'), { locale: 'en', templates: async () => { window.loads++; await new Promise((r) => setTimeout(r, 300)); return hostTemplates; } });
</script></body></html>` }));
  await p.goto(BASE + '__host.html');
  await p.waitForSelector('.mc-root');
  check('4 the loader is not called before the gallery opens', (await p.evaluate(() => window.loads)) === 0);
  await p.click('.mc-gl-cta');
  check('4 loading state while the loader runs', /Loading templates/.test(await p.textContent('.mc-gl-msg')));
  await p.waitForSelector('.mc-gl-card');
  await tick(p, 300);
  const names = await p.$$eval('.mc-gl-name', (n) => n.map((x) => x.textContent));
  check('4 host templates listed, text as text (no markup)', names.join('|') === 'Acme announcement|Acme <b>digest</b>' && !(await p.$('.mc-gl-name b')), names);
  check('4 unknown category shown as given', (await p.textContent('.mc-gl-tag')) === 'brand');
  await shot(p, '09-host-templates');
  await p.click('[data-action="use"]');
  await tick(p, 300);
  check('4 host template applied', /ACME house style/.test(await p.textContent('.mc-canvas')));
  await p.evaluate(() => window.ed.openTemplateGallery());
  await p.waitForSelector('.mc-gl-card');
  check('4 loader result cached (called once)', (await p.evaluate(() => window.loads)) === 1);
  await p.keyboard.press('Escape');
  await p.evaluate(() => window.ed.undo());
  await tick(p);
  check('4 undo after apply restores the empty canvas', !!(await p.$('.mc-gl-cta')));
  await ctx.close();
}

// ---------------------------------------------------------------- 5 200 host templates: live thumbnail iframes stay capped
{
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  await p.route('**/__lib/**', (r) => {
    const name = new URL(r.request().url()).pathname.split('/__lib/')[1];
    r.fulfill({ body: readFileSync(DIST + name), contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript' });
  });
  await p.route('**/__many.html', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><link rel="stylesheet" href="/__lib/mailcraft.css"></head><body style="margin:0"><div id="ed" style="height:860px"></div>
<script type="module">
import { createEditor, createDesign, createRow, createBlock } from '/__lib/mailcraft.js';
const tpl = (i) => { const d = createDesign(); const r = createRow([1]); const t = createBlock('text'); t.html = 'Template ' + i; r.columns[0].blocks.push(t); d.rows.push(r); return { id: 't' + i, name: 'Template ' + i, design: d }; };
window.ed = createEditor(document.getElementById('ed'), { locale: 'en', templates: Array.from({ length: 200 }, (_, i) => tpl(i)) });
</script></body></html>` }));
  await p.goto(BASE + '__many.html');
  await p.waitForSelector('.mc-root');
  await p.click('.mc-gl-cta');
  await p.waitForSelector('.mc-gl-card');
  await tick(p, 400);
  let max = 0;
  for (let i = 0; i < 40; i++) {
    await p.$eval('.mc-gl-grid', (g) => { g.scrollTop += 600; });
    await tick(p, 60);
    max = Math.max(max, await p.$$eval('.mc-gl-thumb iframe', (f) => f.length));
  }
  const atEnd = await p.$$eval('.mc-gl-thumb iframe', (f) => f.length);
  const lastBuilt = await p.$eval('.mc-gl-card:last-child .mc-gl-thumb', (t) => !!t.querySelector('iframe'));
  check('5 200 templates: at most 24 live thumbnail iframes while scrolling', max <= 24 && atEnd <= 24, { max, atEnd });
  check('5 thumbnails at the end of the list are built', lastBuilt);
  check('5 count text', (await p.textContent('.mc-gl-count')) === '200 templates');
  await p.fill('.mc-gl-search', 'Template 199');
  await tick(p);
  check('5 one result: singular "1 template"', (await p.textContent('.mc-gl-count')) === '1 template');
  await ctx.close();
}

await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);

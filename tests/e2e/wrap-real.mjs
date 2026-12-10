// Real-browser checks for issue #70: long URLs / words in narrow columns wrap instead of widening the column, on the
// editor canvas and in the exported email (desktop 1400 and phone 390 wide), and selecting a block does not move any
// other block (no layout shift); and (PR #74 review) the starter templates at 375 / 320 look exactly as before the fix.
// NOT part of `npm test`; needs `npm run build:lib` too (dist/mailcraft.js, dist/templates.js).
// Usage: OUT=/dir [BASE_URL=http://localhost:4731/] [CHROME=/path] [SHOTS=docs/images/wrap] node tests/e2e/wrap-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4731 --strictPort`)
// Every check is also appended to $OUT/wrap-real.jsonl (one JSON object per line) for later analysis.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4731/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-wrap';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/wrap-real.jsonl`;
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

const URL_ = 'https://example.com/a/very/long/path/that/never/breaks/' + 'x'.repeat(120) + '?utm_source=newsletter&utm_campaign=' + 'y'.repeat(60);
const WORD = 'Donaudampfschifffahrtsgesellschaftskapitaenswitwe'.repeat(3);
const col = (i) => ({ id: `c${i}`, blocks: [
  { id: `t${i}`, type: 'text', html: `<p style="margin:0">See <a href="${URL_}">${URL_}</a></p>` },
  { id: `h${i}`, type: 'heading', text: WORD, level: 2 },
  { id: `b${i}`, type: 'button', text: WORD, href: 'https://example.com' },
  { id: `x${i}`, type: 'html', html: `<p>${URL_}</p>` },
] });
const design = { rows: [
  { id: 'r1', ratios: [1, 1, 1], columns: [col(1), col(2), col(3)] },
  { id: 'r2', ratios: [1], columns: [{ id: 'c9', blocks: [{ id: 'tail', type: 'text', html: '<p style="margin:0">Last block</p>' }] }] },
] };

async function fresh(vp) {
  const ctx = await b.newContext({ viewport: vp });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript((d) => { try { localStorage.setItem('mailcraft-demo-design', d); } catch { /* storage unavailable */ } }, JSON.stringify(design));
  await p.goto(BASE + '?lang=en');
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(300);
  return { p, ctx, errors };
}
/** Every block's content fits its box (nothing wider than the block), and the 3 columns share the row equally. */
const canvasFit = (p) => p.evaluate(() => {
  const over = Array.from(document.querySelectorAll('.mc-canvas .mc-block')).map((el) => {
    const c = el.querySelector('.mc-block-content') ?? el;
    return { id: el.dataset.id, sw: c.scrollWidth, cw: c.clientWidth };
  }).filter((x) => x.sw > x.cw + 1);
  const r1 = document.querySelector('.mc-canvas [data-id="t1"]')?.closest('.mc-row, [data-row-id], [data-kind="row"]');
  const widths = ['t1', 't2', 't3'].map((id) => Math.round(document.querySelector(`.mc-canvas .mc-block[data-id="${id}"]`).getBoundingClientRect().width));
  return { over, widths, rowFound: !!r1 };
});
const exportHtml = (p) => p.evaluate(() => { document.getElementById('btn-html').click(); const v = document.getElementById('out').value; document.getElementById('dlg').close(); return v; });

for (const vp of [{ width: 1400, height: 1000 }, { width: 390, height: 860 }]) {
  section = `canvas ${vp.width}`;
  const { p, ctx, errors } = await fresh(vp);
  const fit = await canvasFit(p);
  check('no block content wider than its block', fit.over.length === 0, fit.over.slice(0, 4));
  check('the three columns keep equal widths', Math.max(...fit.widths) - Math.min(...fit.widths) <= 2, fit.widths);
  await p.locator('.mc-canvas .mc-block[data-id="t2"]').scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${OUT}/canvas-${vp.width}.png` });
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/canvas-${vp.width}.png` });

  section = `selection ${vp.width}`;
  // positions relative to the first block (selecting may scroll the canvas: that is not a layout shift)
  const rects = () => p.evaluate(() => {
    const o = document.querySelector('.mc-canvas .mc-block').getBoundingClientRect();
    return Object.fromEntries(Array.from(document.querySelectorAll('.mc-canvas .mc-block')).map((el) => { const r = el.getBoundingClientRect(); return [el.dataset.id, [Math.round(r.x - o.x), Math.round(r.y - o.y), Math.round(r.width), Math.round(r.height)]]; }));
  });
  const before = await rects();
  await p.locator('.mc-canvas .mc-block[data-id="h2"]').click({ position: { x: 4, y: 4 } });
  await p.waitForTimeout(250);
  const after = await rects();
  const moved = Object.keys(before).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  check('selecting a block moves no block (zero layout shift)', moved.length === 0, moved.map((k) => [k, before[k], after[k]]));

  section = `export ${vp.width}`;
  const html = await exportHtml(p);
  check('block cells carry overflow-wrap:break-word (never anywhere)', (html.match(/overflow-wrap:break-word;/g) ?? []).length === 13 && !/overflow-wrap:anywhere|word-break:break-word/.test(html));
  check('the long runs (3 × URL text, heading, button, HTML block URL) are wrapped in break-all spans', (html.match(/<span style="word-break:break-all;">/g) ?? []).length === 12);
  const ep = await ctx.newPage();
  await ep.setViewportSize(vp.width < 600 ? vp : { width: 700, height: 1000 });
  await ep.setContent(html);
  await ep.waitForTimeout(200);
  const m = await ep.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, wide: Array.from(document.querySelectorAll('td')).filter((td) => td.scrollWidth > td.clientWidth + 1).length }));
  check('exported email is not wider than the viewport', m.sw <= m.iw, m);
  check('no table cell overflows', m.wide === 0, m);
  await ep.screenshot({ path: `${OUT}/export-${vp.width}.png`, fullPage: false });
  if (SHOTS) await ep.screenshot({ path: `${SHOTS}/export-${vp.width}.png` });
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// PR #74 review: the starter templates (order receipt amounts, newsletter header, merge tags) must look exactly like before
// the fix at phone widths. Baseline = the same export with this PR's additions removed (the cell declaration and the spans),
// which is byte-identical to main's renderHtml for these templates (goldens). Both are rendered and compared pixel by pixel.
{
  const lib = await import(new URL('../../dist/mailcraft.js', import.meta.url).href);
  const { starterTemplates } = await import(new URL('../../dist/templates.js', import.meta.url).href);
  const strip = (h) => h.replaceAll('overflow-wrap:break-word;', '').replace(/<span style="word-break:break-all;">([^<]*)<\/span>/g, '$1');
  const money = (lang) => (lang === 'ja' ? '¥1,234,567' : '$12,345.67');
  const fill = (h, lang) => h.replace(/\{\{([a-z_]+)\}\}/g, (m, n) => (/total|subtotal|price|amount|tax|shipping|discount/.test(n) ? money(lang) : m));
  const ctx = await b.newContext({ viewport: { width: 375, height: 800 } });
  const pg = await ctx.newPage();
  const shotOf = async (html, width) => { await pg.setViewportSize({ width, height: 800 }); await pg.setContent(html); await pg.waitForTimeout(50); return pg.screenshot({ fullPage: true }); };
  for (const tpl of starterTemplates) {
    for (const lang of ['en', 'ja']) {
      const html = lib.renderHtml(tpl.create({ locale: lang }));
      for (const variant of ['raw tags', 'filled']) {
        const pr = variant === 'filled' ? fill(html, lang) : html;
        for (const width of [375, 320]) {
          section = `templates ${width}`;
          const a = await shotOf(pr, width);
          const base = await shotOf(strip(pr), width);
          const same = Buffer.compare(a, base) === 0;
          if (!same) { writeFileSync(`${OUT}/tpl-${tpl.id}-${lang}-${width}-pr.png`, a); writeFileSync(`${OUT}/tpl-${tpl.id}-${lang}-${width}-base.png`, base); }
          check(`${tpl.id} ${lang} (${variant}) is pixel-identical to the pre-fix render`, same);
        }
      }
    }
  }
  // the amounts in the receipt stay on one line at 320
  section = 'receipt amounts';
  const receipt = starterTemplates.find((t) => /receipt/.test(t.id));
  if (!receipt) throw new Error('order receipt template not found');
  for (const width of [375, 320]) {
    await pg.setViewportSize({ width, height: 800 });
    await pg.setContent(fill(lib.renderHtml(receipt.create({ locale: 'en' })), 'en'));
    // each text node "$12,345.67": the number of line boxes it occupies
    const lines = await pg.evaluate(() => {
      const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.includes('$12,345.67')) { const r = document.createRange(); r.selectNodeContents(n); out.push(new Set(Array.from(r.getClientRects()).map((x) => Math.round(x.top))).size); }
      return out;
    });
    check(`every "$12,345.67" amount stays on one line at ${width}`, lines.length > 0 && lines.every((n) => n === 1), lines);
  }
  // canvas: `anywhere` there must not change how short tokens wrap (canvas columns have fixed widths): every text node of
  // the receipt / newsletter wraps the same as with `overflow-wrap:break-word`
  section = 'canvas templates';
  for (const id of ['order-receipt', 'newsletter']) {
    const tpl = starterTemplates.find((t) => t.id.includes(id));
    for (const vp of [{ width: 390, height: 860 }, { width: 1400, height: 1000 }]) {
      const c2 = await b.newContext({ viewport: vp });
      const p2 = await c2.newPage();
      await p2.addInitScript((d) => { try { localStorage.setItem('mailcraft-demo-design', d); } catch { /* storage unavailable */ } }, JSON.stringify(tpl.create({ locale: 'en' })));
      await p2.goto(BASE + '?lang=en');
      await p2.waitForSelector('.mc-canvas .mc-block');
      await p2.waitForTimeout(300);
      const measure = () => p2.evaluate(() => {
        const out = []; const w = document.createTreeWalker(document.querySelector('.mc-canvas'), NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim()) { const r = document.createRange(); r.selectNodeContents(n); out.push(new Set(Array.from(r.getClientRects()).map((x) => Math.round(x.top))).size); }
        return out;
      });
      const any = await measure();
      await p2.addStyleTag({ content: '.mc-block-content{overflow-wrap:break-word!important;word-break:normal!important}' });
      await p2.waitForTimeout(100);
      const bw = await measure();
      const diff = any.map((n, i) => [i, n, bw[i]]).filter(([, x, y]) => x !== y);
      check(`${tpl.id} ${vp.width}: every text node wraps the same as with break-word`, any.length > 10 && diff.length === 0, { nodes: any.length, diff: diff.slice(0, 5) });
      await c2.close();
    }
  }

  // long-words still fits at 375 / 320 in the export
  section = 'long-words';
  const lw = lib.renderHtml(design);
  for (const width of [375, 320]) {
    await pg.setViewportSize({ width, height: 800 });
    await pg.setContent(lw);
    const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
    check(`long URLs / words fit at ${width}`, sw <= width, sw);
  }
  await ctx.close();
}

await b.close();
console.log(fails ? `${fails} FAILED` : `ALL PASS (log: ${LOG})`);
process.exit(fails ? 1 : 0);

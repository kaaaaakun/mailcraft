// Real-browser checks for the render matrix (examples/render-matrix.html): every case renders at 600 / 320 px in light
// and dark (the page applies the email's prefers-color-scheme:dark rules; one pass also emulates the real media query), with no horizontal overflow
// on mobile, stacked columns at 320 px, dark backgrounds applied when the design has dark colors, and images loaded
// with their width. NOT part of `npm test`.
// Usage: npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/render-matrix] node tests/e2e/render-matrix-real.mjs
// Results: $OUT/render-matrix-real.jsonl (JSON Lines: one line per check).
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4631);
const OUT = process.env.OUT ?? '/tmp/mailcraft-render-matrix'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'render-matrix-real.jsonl'); writeFileSync(LOG, '');

const vite = await createServer({ root: ROOT, configFile: false, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
await vite.listen();
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
/**
 * Known low-contrast text per case (count of elements under 3:1), asserted exactly like KNOWN in tests/render-matrix.test.ts:
 * fixes must shrink it. Text / heading blocks with only a light-mode color get a derived dark color (autoDarkText; this
 * was 20 elements per all-blocks case). Left: the fixture's Custom HTML block paints its own light background
 * (`bgcolor="#fef3c7"`) around uncolored text, which takes the dark-mode default (#ffffff) of the dark content area: the
 * exporter cannot see backgrounds inside author HTML (limitation, documented; give such text its own color).
 */
const FIXTURE_DARK = { light: 0, dark: 1 };
const KNOWN_LOW_CONTRAST = { 'fixture/all-blocks': FIXTURE_DARK, 'fixture/all-blocks/minify': FIXTURE_DARK, 'fixture/rtl': FIXTURE_DARK };
let fails = 0;
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};

try {
  const page = await b.newPage({ viewport: { width: 1700, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // no network for the email images: answer every cdn.example.com request with a 1200×600 PNG-sized SVG-free stub
  await page.route('https://cdn.example.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64') }));
  await page.goto(`http://localhost:${PORT}/examples/render-matrix.html`);
  await page.waitForSelector('#cases button');
  const ids = await page.$$eval('#cases button', (bs) => bs.map((x) => x.getAttribute('data-id')));
  const summary = await page.textContent('#summary');
  check('page lists every case', ids.length > 40, { cases: ids.length, summary });
  check('no lint errors in any case', / 0 errors/.test(summary ?? ''), summary);

  for (const id of ids) {
    await page.click(`#cases button[data-id="${id}"]`);
    await page.waitForFunction((want) => document.querySelector('#detail h2')?.textContent === want, id);
    await page.waitForFunction(() => [...document.querySelectorAll('#detail iframe')].every((f) => f.contentDocument?.readyState === 'complete' && f.contentDocument.body?.childElementCount));
    const m = await page.$$eval('#detail iframe', (frames) => frames.map((f) => {
      const d = f.contentDocument;
      const w = d.defaultView;
      const bg = (el) => (el ? w.getComputedStyle(el).backgroundColor : '');
      const cols = [...d.querySelectorAll('.mc-col')];
      return {
        width: f.clientWidth,
        dark: f.classList.contains('dark'),
        overflow: d.documentElement.scrollWidth - d.documentElement.clientWidth,
        bodyBg: bg(d.body),
        containerBg: bg(d.querySelector('.mc-container')),
        // a stacked column takes the full content width of its row cell
        stacked: cols.every((c) => {
          const td = c.parentElement;
          const cs = w.getComputedStyle(td);
          const inner = td.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
          return Math.abs(c.getBoundingClientRect().width - inner) < 2;
        }),
        colW: cols.map((c) => Math.round(c.getBoundingClientRect().width)),
        cols: cols.length,
        hasDark: !!d.querySelector('[class*="mc-dk"]'),
        // text readable on its background: WCAG contrast of every element with its own text (low = under 3:1)
        lowContrast: (() => {
          const rgb = (c) => (c.match(/[\d.]+/g) ?? []).map(Number);
          const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
          const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(w.getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.5) return c; const a = e.getAttribute('bgcolor'); if (a) return rgb(a.replace(/^#(..)(..)(..)$/, (_, r, g, b) => `${parseInt(r, 16)},${parseInt(g, 16)},${parseInt(b, 16)}`)); } return [255, 255, 255]; };
          const low = [];
          for (const el of d.body.querySelectorAll('*')) {
            if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
            const r = el.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0) || w.getComputedStyle(el).visibility === 'hidden') continue; // hidden preheader: zero size
            const a = lum(rgb(w.getComputedStyle(el).color)), b2 = lum(bgOf(el));
            const ratio = (Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05);
            if (ratio < 3) low.push(`${el.textContent.trim().slice(0, 24)} ${ratio.toFixed(2)}`);
          }
          return low;
        })(),
        imgs: [...d.images].map((i) => ({ w: i.getBoundingClientRect().width, attr: Number(i.getAttribute('width')) })),
      };
    }));
    const [l600, d600, l320, d320] = m;
    check(`${id}: no horizontal overflow at 600 / 320 px`, m.every((x) => x.overflow <= 0), m.map((x) => x.overflow));
    if (l600.hasDark) check(`${id}: dark-mode CSS changes the background`, d600.bodyBg !== l600.bodyBg || d600.containerBg !== l600.containerBg, { light: [l600.bodyBg, l600.containerBg], dark: [d600.bodyBg, d600.containerBg] });
    else check(`${id}: light-only output ignores dark mode`, d600.bodyBg === l600.bodyBg && d600.containerBg === l600.containerBg);
    const low = { light: l600.lowContrast, dark: d600.lowContrast };
    const knownLow = KNOWN_LOW_CONTRAST[id] ?? { light: 0, dark: 0 };
    check(`${id}: text contrast ≥ 3:1 (known exceptions: ${JSON.stringify(knownLow)})`, low.light.length === knownLow.light && low.dark.length === knownLow.dark, { light: low.light.slice(0, 6), dark: low.dark.slice(0, 6), n: [low.light.length, low.dark.length] });
    if (l320.cols > 1 || d320.cols > 1) check(`${id}: columns stack at 320 px`, l320.stacked && d320.stacked, l320.colW);
    check(`${id}: images fit their frame`, m.every((x) => x.imgs.every((i) => i.w <= x.width)), m.map((x) => x.imgs.length));
  }
  check('no page errors', errors.length === 0, errors);

  // the forced-dark preview matches what a browser in dark mode really shows
  {
    const html = await page.evaluate(async () => (await import('/tests/fixtures/render-matrix.ts')).renderCase((await import('/tests/fixtures/render-matrix.ts')).matrixCases().find((c) => c.id === 'template/newsletter/en')));
    const real = await b.newPage({ viewport: { width: 600, height: 900 }, colorScheme: 'dark' });
    await real.setContent(html);
    const forced = await b.newPage({ viewport: { width: 600, height: 900 }, colorScheme: 'light' });
    await forced.setContent(html.replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, 'all'));
    // the elements the dark rules target (UA defaults differ: color-scheme:light dark changes the canvas in real dark mode)
    const colors = (p) => p.$$eval('[class*="mc-dk"]:not(body)', (els) => els.map((e) => { const s = getComputedStyle(e); return `${s.color}|${s.backgroundColor}|${s.borderTopColor}`; }));
    const light = await b.newPage({ viewport: { width: 600, height: 900 }, colorScheme: 'light' });
    await light.setContent(html);
    const [a, c, l] = [await colors(real), await colors(forced), await colors(light)];
    check("forced dark = real prefers-color-scheme:dark", a.length > 10 && a.join() === c.join() && a.join() !== l.join(), { n: a.length, real: a.slice(0, 3), forced: c.slice(0, 3), light: l.slice(0, 3) });
  }

  if (SHOTS) {
    for (const [id, name] of [['template/newsletter/en', '01-newsletter'], ['template/welcome/ja', '02-welcome-ja'], ['fixture/all-blocks', '03-all-blocks'], ['fixture/hostile', '04-hostile']]) {
      await page.goto(`http://localhost:${PORT}/examples/render-matrix.html?case=${encodeURIComponent(id)}`);
      await page.waitForFunction(() => [...document.querySelectorAll('#detail iframe')].every((f) => f.contentDocument?.body?.childElementCount));
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOTS, `${name}.png`), clip: { x: 0, y: 0, width: 1700, height: 1000 } });
    }
  }
} finally {
  await b.close();
  await vite.close();
}
console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
process.exitCode = fails ? 1 : 0;

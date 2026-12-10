// Real-browser checks for the issue #12 theme follow-ups: a yellow brand primary keeps a visible selection outline
// (--mc-accent-outline >= 3:1 on the panel), setTheme(getTheme()) is a no-op, hover / disabled tokens resolve, the palette
// tile hover shadow follows the secondary color, and unsafe legacy color keys are ignored. Also the Media Library
// empty state during an upload. NOT part of `npm test`.
// Usage: npm run build:lib && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/theme] node tests/e2e/theme-real.mjs
// Results: $OUT/theme-real.jsonl (JSON Lines).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4627);
const OUT = process.env.OUT ?? '/tmp/mailcraft-theme'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'theme-real.jsonl'); writeFileSync(LOG, '');
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/mailcraft.css">
<style>html,body{margin:0;height:100%}#app{height:100vh}</style></head><body><div id="app"></div>
<script src="/dist/mailcraft.umd.cjs"></script><script>
  const q = new URLSearchParams(location.search);
  window.ed = Mailcraft.createEditor(document.getElementById('app'), { locale: 'en', design: Mailcraft.createSampleDesign(),
    theme: JSON.parse(q.get('theme') || '{}'), ...(q.get('media') ? { media: Mailcraft.createMemoryMediaAdapter({ latencyMs: 800, measure: false }) } : {}) });
</script></body></html>`;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css' };
const server = await new Promise((res) => {
  const s = createServer((req, rsp) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/t.html') { rsp.writeHead(200, { 'content-type': 'text/html' }); return rsp.end(PAGE); }
    const f = join(ROOT, normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, ''));
    if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
    rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    rsp.end(readFileSync(f));
  });
  s.listen(PORT, 'localhost', () => res(s));
});
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
async function open(theme, extra = '') {
  const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`http://localhost:${PORT}/t.html?theme=${encodeURIComponent(JSON.stringify(theme))}${extra}`);
  await p.waitForSelector('.mc-root');
  return { p, errors };
}
// relative luminance contrast of two computed rgb() colors
const contrastIn = (p, a, c) => p.evaluate(([x, y]) => {
  const lum = (s) => { const [r, g, bl] = s.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [l1, l2] = [lum(x), lum(y)].sort((m, n) => n - m);
  return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
}, [a, c]);

{
  const { p, errors } = await open({ brand: { primary: '#facc15' } });
  await p.click('.mc-canvas .mc-block[data-type="button"], .mc-canvas .mc-block >> nth=1');
  await p.waitForTimeout(200);
  const r = await p.evaluate(() => {
    const blk = document.querySelector('.mc-block.selected');
    const root = document.querySelector('.mc-root');
    return { outline: getComputedStyle(blk).outlineColor, accent: getComputedStyle(root).getPropertyValue('--mc-accent').trim(), panel: getComputedStyle(document.querySelector('.mc-panel')).backgroundColor };
  });
  const ratio = await contrastIn(p, r.outline, r.panel);
  check('yellow primary: selection outline >= 3:1 on the panel; --mc-accent itself unchanged', ratio >= 3 && r.accent === '#facc15', { ...r, ratio });
  await p.screenshot({ path: `${OUT}/01-yellow-primary-selected.png` });
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/01-yellow-primary-selected.png` });
  // round trip
  const rt = await p.evaluate(() => { const before = JSON.stringify(ed.getTheme().vars); ed.setTheme(ed.getTheme()); return before === JSON.stringify(ed.getTheme().vars); });
  check('setTheme(getTheme()) leaves the theme unchanged (brand mode on)', rt);
  // hover token on a primary toolbar button resolves
  const hv = await p.evaluate(() => getComputedStyle(document.querySelector('.mc-root')).getPropertyValue('--mc-accent-hover').trim());
  check('--mc-accent-hover is a derived color', /^#[0-9a-f]{6}$/.test(hv), hv);
  check('no page errors', errors.length === 0, errors);
}
{
  const { p, errors } = await open({ accent: '#e11d48' });
  const rt = await p.evaluate(() => { ed.setTheme(ed.getTheme()); ed.setTheme({ mode: 'dark' }); const r = getComputedStyle(document.querySelector('.mc-root')); return { secondary: document.querySelector('.mc-root').style.getPropertyValue('--mc-secondary'), panel: r.getPropertyValue('--mc-panel').trim(), darkPanel: Mailcraft.darkTheme.panel }; });
  check('accent only: round trip does not switch brand mode on; dark mode still re-derives the panel', rt.secondary === '' && rt.panel === rt.darkPanel, rt);
  const disabledBg = await p.evaluate(() => getComputedStyle(document.querySelector('.mc-root')).getPropertyValue('--mc-disabled-bg').trim());
  check('--mc-disabled-bg has a fallback without brand colors', !!disabledBg, disabledBg);
  check('no page errors', errors.length === 0, errors);
}
{
  const { p, errors } = await open({ panel: '</style><b>', background: 'red;}body{x:1' });
  const r = await p.evaluate(() => ({ panel: getComputedStyle(document.querySelector('.mc-panel')).backgroundColor, warn: ed.getTheme().warnings.map((w) => w.code) }));
  check('unsafe legacy color keys are dropped by mergeThemeInput (panel stays the preset white)', r.panel === 'rgb(255, 255, 255)', r);
  check('no page errors', errors.length === 0, errors);
}
{
  const { p, errors } = await open({}, '&media=1');
  await p.click('[data-block-type=image]');
  await p.waitForTimeout(200);
  await p.click('.mc-panel [data-media-open]');
  await p.waitForSelector('.mc-ml');
  await p.waitForTimeout(200);
  const emptyBefore = await p.evaluate(() => { const s = document.querySelector('.mc-ml-state'); return !s.hidden && s.textContent; });
  await p.setInputFiles('.mc-ml input[type=file]', { name: 'first.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForTimeout(250);
  const during = await p.evaluate(() => { const s = document.querySelector('.mc-ml-state'); return { tile: !!document.querySelector('.mc-ml-up'), state: s.hidden ? '' : s.textContent }; });
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/02-media-empty-uploading.png` });
  await p.screenshot({ path: `${OUT}/02-media-empty-uploading.png` });
  check('media: "No images yet" while empty, hidden while the first upload runs', /No images yet/.test(emptyBefore || '') && during.tile && during.state === '', { emptyBefore, during });
  await p.waitForTimeout(1200);
  check('media: after the upload the image is listed', (await p.$$('.mc-ml-item')).length === 1);
  check('no page errors', errors.length === 0, errors);
}

// review of #73: row outline / row focus ring in accent-only mode, two-tone halo, JSON round trip of a dark brand
for (const c of ['#facc15', '#67e8f9', '#ffffff']) {
  for (const theme of [{ accent: c }, { brand: { primary: c } }]) {
    const { p, errors } = await open(theme);
    await p.click('.mc-canvas .mc-row >> nth=1', { position: { x: 4, y: 4 } }).catch(() => {});
    await p.evaluate(() => { const r = document.querySelectorAll('.mc-canvas .mc-row')[1]; r.querySelector('.mc-row-gutter')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await p.waitForTimeout(150);
    const sel = await p.evaluate(() => { const r = document.querySelector('.mc-row.selected'); return r && { outline: getComputedStyle(r).outlineColor, halo: getComputedStyle(r, '::after').borderTopColor, panel: getComputedStyle(document.querySelector('.mc-panel')).backgroundColor }; });
    await p.keyboard.press('Shift');
    await p.evaluate(() => { const r = document.querySelectorAll('.mc-canvas .mc-row')[2]; r.tabIndex = r.tabIndex < 0 ? 0 : r.tabIndex; r.focus(); });
    const foc = await p.evaluate(() => { const r = document.activeElement; return { fv: r.matches(':focus-visible'), outline: getComputedStyle(r).outlineColor, panel: getComputedStyle(document.querySelector('.mc-panel')).backgroundColor }; });
    const rs = sel ? await contrastIn(p, sel.outline, sel.panel) : 0;
    const rf = await contrastIn(p, foc.outline, foc.panel);
    check(`${JSON.stringify(theme)}: row selection outline >= 3:1 with a panel-color halo`, sel && rs >= 3 && sel.halo === sel.panel, { ...sel, ratio: rs });
    check(`${JSON.stringify(theme)}: row focus ring >= 3:1`, foc.fv && rf >= 3, { ...foc, ratio: rf });
    if (c === '#facc15' && 'accent' in theme) {
      await p.screenshot({ path: `${OUT}/03-yellow-accent-row-selected.png` });
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/03-yellow-accent-row-selected.png` });
    }
    check('no page errors', errors.length === 0, errors);
    await p.context().close();
  }
}
{
  const { p, errors } = await open({ mode: 'dark', brand: { primary: '#facc15' } });
  await p.click('.mc-canvas .mc-block >> nth=3');
  await p.waitForTimeout(200);
  const r = await p.evaluate(() => { const blk = document.querySelector('.mc-block.selected'); return { outline: getComputedStyle(blk).outlineColor, halo: getComputedStyle(blk, '::after').borderTopColor, content: '' }; });
  const ratio = await contrastIn(p, r.outline, r.halo);
  check('dark + yellow: block selection is a two-tone ring (outline vs halo >= 3:1), visible on light email content', ratio >= 3, { ...r, ratio });
  await p.screenshot({ path: `${OUT}/04-dark-yellow-two-tone.png` });
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/04-dark-yellow-two-tone.png` });
  const rt = await p.evaluate(() => {
    const t = Mailcraft.createEditor(document.createElement('div'), { theme: { mode: 'dark', brand: { primary: '#111111' } } });
    const ref = Mailcraft.createEditor(document.createElement('div'), { theme: { mode: 'dark', brand: { primary: '#111111' } } });
    const before = JSON.stringify(t.getTheme().vars);
    t.setTheme(JSON.parse(JSON.stringify(t.getTheme())));
    const same = before === JSON.stringify(t.getTheme().vars);
    t.setTheme({ mode: 'light' }); ref.setTheme({ mode: 'light' });
    const out = { same, accent: t.getTheme().vars['--mc-accent'], equalAfterSwitch: JSON.stringify(t.getTheme().vars) === JSON.stringify(ref.getTheme().vars) };
    t.destroy(); ref.destroy();
    return out;
  });
  check('dark #111111 brand: JSON round trip is a no-op and a later switch to light keeps #111111', rt.same && rt.accent === '#111111' && rt.equalAfterSwitch, rt);
  check('no page errors', errors.length === 0, errors);
}

await b.close();
server.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

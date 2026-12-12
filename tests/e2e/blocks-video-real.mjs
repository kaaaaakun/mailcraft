// Real-browser checks for the first-party "mailcraft/video" block (`mailcraft/blocks`, ROADMAP 3-5) in the demo:
// palette tile + click to add, the canvas placeholder, a YouTube link -> the checks show the exact i.ytimg.com URL ->
// pasting it shows the thumbnail (i.ytimg.com and the photo CDN are served locally by a route), one undo step, play
// prompts (button / caption / none), ⌘K in Japanese, the exported email at 600 / 320px, each light + dark (image fits, no
// overflow, readable button), 390px touch, and the email linter. NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4731/] [CHROME=/path] [SHOTS=docs/images/blocks-video] node tests/e2e/blocks-video-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4731 --strictPort`)
// Every check is also appended to $OUT/blocks-video-real.jsonl (one JSON object per line) for later analysis.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { lintEmail } from '../../scripts/email-lint.mjs';

const BASE = process.env.BASE_URL ?? 'http://localhost:4731/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-blocks-video';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/blocks-video-real.jsonl`;
writeFileSync(LOG, '');
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), suite: 'blocks-video-real', section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const TYPE = 'mailcraft/video';
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const YT_THUMB = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg';
const imageRequests = [];
/** A 480x360 thumbnail-like PNG (drawn once in the browser: dark frame, red play mark), served for i.ytimg.com. */
let THUMB_PNG = null;
async function thumbPng() {
  if (THUMB_PNG) return THUMB_PNG;
  const ctx = await b.newContext();
  const p = await ctx.newPage();
  const data = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 480; c.height = 360; const g = c.getContext('2d'); g.fillStyle = '#1f2937'; g.fillRect(0, 0, 480, 360); g.fillStyle = '#374151'; g.fillRect(0, 45, 480, 270); g.fillStyle = '#cc0000'; g.beginPath(); g.roundRect(195, 150, 90, 60, 14); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(228, 165); g.lineTo(228, 195); g.lineTo(255, 180); g.fill(); return c.toDataURL('image/png').split(',')[1]; });
  await ctx.close();
  THUMB_PNG = Buffer.from(data, 'base64');
  return THUMB_PNG;
}

async function fresh({ q = '?lang=en', vp = { width: 1400, height: 1000 }, scheme = 'light', touch = false } = {}) {
  const ctx = await b.newContext({ viewport: vp, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  const png = await thumbPng();
  await ctx.route('https://i.ytimg.com/**', (r) => { imageRequests.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'image/png', body: png }); });
  await ctx.route('https://cdn.example.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png }));
  // a web page pasted as the thumbnail: answered locally (never the network), as an HTML page
  await ctx.route('https://en.wikipedia.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Video</title>' }));
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { try { localStorage.clear(); } catch { /* storage blocked */ } });
  await p.goto(BASE + q);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(150);
  return { p, ctx, errors };
}
const shot = async (p, n, docName) => {
  await p.waitForTimeout(250);
  await p.screenshot({ path: `${OUT}/${n}.png` });
  if (SHOTS && docName) await p.screenshot({ path: `${SHOTS}/${docName}.png` });
};
const design = (p) => p.evaluate(() => window.mailcraftEditor.getDesign());
const videos = (d) => (d?.rows ?? []).flatMap((r) => r.columns.flatMap((c) => c.blocks)).filter((x) => x.type === TYPE);
const exportHtml = (p) => p.evaluate(() => window.mailcraftEditor.exportHtml());


// 1. add -> placeholder -> YouTube link -> exact thumbnail URL in the checks -> paste -> thumbnail; one undo step
let exported;
{
  section = '1 add + YouTube';
  const { p, ctx, errors } = await fresh();
  const tile = p.locator(`.mc-palette [data-block-type="${TYPE}"]`);
  check('palette tile "Video" with an svg icon', (await tile.count()) === 1 && (await tile.textContent()).includes('Video') && (await tile.locator('svg').count()) === 1);
  await tile.click();
  await p.waitForTimeout(300);
  const id = videos(await design(p)).at(-1)?.id;
  const el = p.locator(`.mc-canvas .mc-block[data-id="${id}"]`);
  check('canvas placeholder until there is a thumbnail', (await el.textContent()).includes('▶ Video thumbnail') && (await el.locator('img').count()) === 0);
  await p.locator('.mc-panel input[data-attr="url"]').fill(YT);
  await p.locator('.mc-panel input[data-attr="alt"]').fill('Autumn collection film');
  await p.waitForTimeout(200);
  const audit = await p.evaluate(() => window.mailcraftEditor.audit());
  const hint = audit.find((i) => i.code === 'block-custom' && i.message.includes('i.ytimg.com'));
  check('the checks show the exact YouTube thumbnail URL', !!hint && hint.message.includes(YT_THUMB), hint?.message);
  check('nothing loaded from i.ytimg.com implicitly', imageRequests.length === 0, imageRequests);
  check('export has no i.ytimg URL until it is stored', !(await exportHtml(p)).includes('i.ytimg.com'));
  check('the panel hint mentions the i.ytimg URL pattern', (await p.locator('.mc-panel').textContent()).includes('https://i.ytimg.com/vi/<video id>/hqdefault.jpg'));
  const steps = await p.evaluate(() => window.mailcraftEditor.getHistory().entries.length);
  await p.locator('.mc-panel input[data-attr="thumbnail"]').fill(YT_THUMB);
  await p.waitForTimeout(400);
  const img = await el.locator('img').evaluateAll((l) => l.map((i) => ({ src: i.getAttribute('src'), alt: i.alt, ok: i.complete && i.naturalWidth === 480 })));
  check('pasting it shows the thumbnail (served locally), with the alt text', img.length === 1 && img[0].src === YT_THUMB && img[0].ok && img[0].alt === 'Autumn collection film', img);
  check('the thumbnail is one undo step', (await p.evaluate(() => window.mailcraftEditor.getHistory().entries.length)) === steps + 1);
  const audit2 = await p.evaluate((id) => window.mailcraftEditor.audit().filter((i) => i.blockId === id), id);
  check('no video warnings once link, thumbnail and alt are set', audit2.length === 0, audit2);
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(250);
  check('Ctrl+Z removes the thumbnail again', (await el.locator('img').count()) === 0);
  await p.keyboard.press('Control+Shift+z');
  await p.waitForTimeout(250);
  await p.locator('.mc-panel input[data-attr="title"]').fill('Behind the seams');
  await p.locator('.mc-panel input[data-attr="duration"]').fill('3:12');
  await p.waitForTimeout(300);
  check('canvas: thumbnail, title and button', (await el.locator('img').count()) === 1 && (await el.textContent()).includes('Behind the seams') && (await el.textContent()).includes('▶ Watch the video (3:12)'));
  await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await shot(p, '1-panel-en', 'panel-en');
  exported = await exportHtml(p);
  check('export: linked thumbnail + button to the video', exported.includes(`src="${YT_THUMB}"`) && exported.includes(`href="${YT.replace('&', '&amp;')}"`) && exported.includes('▶ Watch the video (3:12)'));
  const lint = lintEmail(exported);
  check('export passes the email linter (0 errors)', lint.errors === 0, lint.findings.filter((f) => f.severity === 'error'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 2. prompts (caption / none), ⌘K in Japanese
{
  section = '2 prompts + find (ja)';
  const { p, ctx, errors } = await fresh({ q: '?lang=ja' });
  check('ja: palette title 動画', (await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).textContent()).includes('動画'));
  await p.locator('.mc-canvas .mc-block').first().click({ position: { x: 4, y: 4 } });
  await p.keyboard.press('Escape');
  await p.waitForTimeout(100);
  if (await p.locator('.mc-canvas .mc-block.selected').count()) await p.locator('.mc-canvas .mc-block.selected').first().focus();
  await p.keyboard.press('Control+k');
  await p.locator('.mc-cp-input').fill('ユーチューブ');
  await p.waitForTimeout(150);
  const act = (await p.locator('.mc-cp-list [aria-selected="true"]').first().textContent()) ?? '';
  check('⌘K "ユーチューブ" (keyword): the active command inserts 動画', act.includes('動画'), act);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const id = videos(await design(p)).at(-1)?.id;
  const el = p.locator(`.mc-canvas .mc-block[data-id="${id}"]`);
  const inserted = videos(await design(p)).at(-1)?.attrs ?? {};
  check('ja editor: a new block gets the Japanese prompt (createVideoBlock({ buttonText }))', inserted.buttonText === '▶ 動画を見る', inserted);
  await p.locator('.mc-panel input[data-attr="url"]').fill(YT);
  // the thumbnail is an image URL field: the YouTube page pasted there gets the reason under the field
  const thumbIn = p.locator('.mc-panel input[data-attr="thumbnail"]');
  await thumbIn.fill('https://en.wikipedia.org/wiki/Video');
  await thumbIn.press('Enter');
  await p.waitForTimeout(250);
  const why = (await p.locator(`#${await thumbIn.evaluate((n) => (n.getAttribute('aria-describedby') ?? '').split(' ').find((x) => x.startsWith('mc-imgurl-')))}`).textContent()) ?? '';
  check('thumbnail field: a web page URL gets the image-URL reason (image: true)', why.includes('Web ページ'), why);
  await thumbIn.fill('ｈｔｔｐｓ：／／ｃｄｎ．ｅｘａｍｐｌｅ．ｃｏｍ/film.png');
  await thumbIn.press('Enter');
  await p.waitForTimeout(250);
  const stored = videos(await design(p)).at(-1)?.attrs.thumbnail;
  check('thumbnail field: full-width URL changed to half-width and kept', stored === 'https://cdn.example.com/film.png', stored);
  await p.locator('.mc-panel input[data-attr="alt"]').fill('秋の新作ムービー');
  const prompt = p.locator('.mc-panel .mc-field', { hasText: /^案内/ }).locator('select');
  if (!(await prompt.isVisible())) await p.locator('.mc-panel summary', { hasText: '再生の案内' }).click();
  await prompt.selectOption('caption');
  await p.waitForTimeout(250);
  check('caption: a text link instead of the button', (await el.locator('a', { hasText: '▶ 動画を見る' }).count()) === 1 && (await el.locator('table a, .mc-btn').count()) <= 1);
  await prompt.selectOption('none');
  await p.waitForTimeout(250);
  const audit = await p.evaluate((id) => window.mailcraftEditor.audit().filter((i) => i.blockId === id).map((i) => i.message), id);
  check('none: no prompt; the checks ask to say it is a video only when alt/title do not', !(await el.textContent()).includes('動画を見る') && audit.length === 0, audit);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 3. the exported email: 600 / 320px, light / dark
{
  section = '3 export view';
  for (const [w, scheme] of [[600, 'light'], [600, 'dark'], [320, 'light'], [320, 'dark']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 800 }, colorScheme: scheme });
    const png = await thumbPng();
    await ctx.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png }));
    const p = await ctx.newPage();
    await p.setContent(exported, { waitUntil: 'load' });
    const m = await p.evaluate((src) => {
      const img = document.querySelector(`img[src="${src}"]`);
      const cell = img?.closest('td');
      const btn = Array.from(document.querySelectorAll('a')).find((a) => a.textContent.includes('Watch the video'));
      const s = btn ? getComputedStyle(btn) : null;
      const bg = (() => { let n = btn; while (n) { const c = getComputedStyle(n).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)') return c; n = n.parentElement; } return ''; })();
      return { overflow: document.documentElement.scrollWidth - window.innerWidth, imgW: Math.round(img?.getBoundingClientRect().width ?? 0), cellW: Math.round(cell?.getBoundingClientRect().width ?? 0), loaded: !!img && img.complete && img.naturalWidth > 0, fg: s?.color, bg };
    }, YT_THUMB);
    check(`${w}px ${scheme}: no horizontal overflow`, m.overflow <= 0, m);
    check(`${w}px ${scheme}: the thumbnail loads and fits its cell`, m.loaded && m.imgW > 0 && m.imgW <= m.cellW, m);
    check(`${w}px ${scheme}: button text differs from its fill`, m.fg && m.bg && m.fg !== m.bg, m);
    await p.evaluate((src) => document.querySelector(`img[src="${src}"]`)?.scrollIntoView({ block: 'center' }), YT_THUMB);
    await shot(p, `3-export-${w}-${scheme}`, `export-${w}-${scheme}`);
    await ctx.close();
  }
}

// 4. 390px touch, ja
{
  section = '4 touch 390';
  const { p, ctx, errors } = await fresh({ q: '?lang=ja', vp: { width: 390, height: 844 }, touch: true });
  await p.evaluate(([t, yt, th]) => { const d = window.mailcraftEditor.getDesign(); d.rows[0].columns[0].blocks.unshift({ id: 'vx', type: t, padding: { top: 10, right: 10, bottom: 10, left: 10 }, attrs: { url: yt, thumbnail: th, alt: '秋の新作ムービー', title: '職人の手しごと', duration: '3:12', buttonText: '▶ 動画を見る' } }); window.mailcraftEditor.loadDesign(d); }, [TYPE, YT, YT_THUMB]);
  await p.waitForTimeout(400);
  const el = p.locator('.mc-canvas .mc-block[data-id="vx"]');
  const m = await el.evaluate((n) => { const img = n.querySelector('img'); return { img: Math.round(img?.getBoundingClientRect().width ?? 0), block: Math.round(n.getBoundingClientRect().width), loaded: !!img && img.complete && img.naturalWidth > 0 }; });
  check('the thumbnail fits the 390px canvas and loads', m.loaded && m.img > 0 && m.img <= m.block, m);
  const btn = await el.locator('a', { hasText: '▶ 動画を見る' }).boundingBox();
  check('the button is at least 24px high', btn && btn.height >= 24, btn);
  await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await shot(p, '4-touch-ja', 'touch-ja-390');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);

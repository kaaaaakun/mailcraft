// Real-browser checks for the repeatable list field of a plugin block's panel (CustomListField, docs/PLUGINS.md):
// cards, add / remove within min / max, reorder by buttons, keyboard (grip arrows / Home / End, Alt+Arrow), mouse drag and
// touch drag (with the drop indicator, Escape cancels), focus after each action, one undo step per action, aria-live
// announcements en / ja, and canvas + export following the list. NOT part of `npm test`.
// Usage: npm run build:lib && OUT=/dir [SHOTS=docs/images/plugins] [CHROME=/path] node tests/e2e/list-field-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2`). Serves the library build (dist/) and an inline harness page on a free
//   port of its own. Every check is also appended to $OUT/list-field-real.jsonl (one JSON object per line).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = process.env.OUT ?? '/tmp/mailcraft-list-field';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/list-field-real.jsonl`;
writeFileSync(LOG, '');
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};

// ---- harness: the library build + a block with a list attribute ----
const HARNESS = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/mailcraft.css">
<style>html,body{margin:0;height:100%}#app{height:100vh}</style></head><body><div id="app"></div>
<script type="module">
import { createEditor, defineBlocks } from '/dist/mailcraft.js';
const q = new URLSearchParams(location.search);
const links = {
  type: 'acme/links', title: { en: 'Link list', ja: 'リンク一覧' },
  attributes: {
    links: { type: 'list', min: 1, max: 5, item: { label: { type: 'string', maxLength: 40 }, url: { type: 'url', default: 'https://example.com/' } },
      default: [{ label: 'Shop', url: 'https://example.com/shop' }, { label: 'Blog', url: 'https://example.com/blog' }, { label: 'Help', url: 'https://example.com/help' }] },
  },
  panel: [{ id: 'links', title: { en: 'Links', ja: 'リンク' }, fields: [
    { kind: 'list', key: 'links', label: { en: 'Links', ja: 'リンク' }, itemLabel: { en: 'Link', ja: 'リンク' }, titleKey: 'label', fields: [
      { kind: 'text', key: 'label', label: { en: 'Text', ja: 'テキスト' } },
      { kind: 'url', key: 'url', label: 'URL' },
    ] },
  ] }],
  render: (a, ctx) => ctx.html\`<p style="margin:0;text-align:center;font-family:Arial,sans-serif;font-size:15px">\${a.links.map((l, i) => ctx.html\`\${i ? ' · ' : ''}<a href="\${ctx.url(l.url)}" style="color:#4f46e5">\${l.label}</a>\`)}</p>\`,
};
const pad = { top: 16, right: 20, bottom: 16, left: 20 };
const design = { body: { width: 600 }, rows: [{ id: 'r1', ratios: [1], columns: [{ id: 'c1', blocks: [{ id: 'b1', type: 'acme/links', padding: pad, attrs: {} }] }] }] };
window.ed = createEditor(document.getElementById('app'), { design, blocks: defineBlocks([links]), locale: q.get('lang') === 'ja' ? 'ja' : 'en' });
document.querySelector('.mc-block[data-id="b1"]').click();
window.ready = true;
</script></body></html>`;
const MIME = { '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, rsp) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/harness.html') { rsp.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return rsp.end(HARNESS); }
  const f = join(ROOT, normalize(decodeURIComponent(path)).replace(/^([/\\])+/, ''));
  if (!f.startsWith(join(ROOT, 'dist')) || !existsSync(f) || statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
  rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
  rsp.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r)); // a free port of our own
const BASE = `http://127.0.0.1:${server.address().port}/harness.html`;

const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });

async function fresh({ lang = 'en', touch = false, vp = { width: 1280, height: 900 } } = {}) {
  const ctx = await b.newContext({ viewport: vp, hasTouch: touch, isMobile: false });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}?lang=${lang}`);
  await p.waitForFunction(() => window.ready === true);
  await p.waitForSelector('.mc-panel .mc-list-item');
  return { p, ctx, errors };
}
const labels = (p) => p.evaluate(() => window.ed.getDesign().rows[0].columns[0].blocks[0].attrs.links.map((l) => l.label));
const canvasText = (p) => p.locator('.mc-block[data-id="b1"]').innerText();
const steps = (p) => p.evaluate(() => window.ed.getHistory().index);
const live = (p) => p.evaluate(() => (document.querySelector('.mc-live')?.textContent ?? '').replace(/​/g, ''));
const focused = (p) => p.evaluate(() => { const a = document.activeElement; const it = a?.closest('.mc-list-item'); return { act: a?.getAttribute('data-list-act') ?? a?.getAttribute('data-attr') ?? a?.className, index: it ? Number(it.dataset.index) : null }; });
const grip = (p, i) => p.locator(`.mc-panel .mc-list-item[data-index="${i}"] [data-list-act="grip"]`);
const act = (p, i, a) => p.locator(`.mc-panel .mc-list-item[data-index="${i}"] [data-list-act="${a}"]`);
const shot = async (p, n, docName, el = null) => {
  await p.waitForTimeout(120);
  const target = el ?? p;
  await target.screenshot({ path: `${OUT}/${n}.png` });
  if (SHOTS && docName) await target.screenshot({ path: `${SHOTS}/${docName}.png` });
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 1. cards
{
  section = '1 cards';
  const { p, ctx, errors } = await fresh();
  check('3 cards from the default list', (await p.locator('.mc-panel .mc-list-item').count()) === 3);
  check('numbered title with the item text', (await p.locator('.mc-panel .mc-list-item').nth(1).locator('.mc-list-title').innerText()) === 'Link 2 · Blog');
  check('count / max', (await p.locator('.mc-panel .mc-list-count').innerText()) === '3 / 5');
  check('first up / last down disabled', await act(p, 0, 'up').isDisabled() && await act(p, 2, 'down').isDisabled());
  const r = await grip(p, 0).boundingBox();
  check('grip target at least 24px', r && r.width >= 24 && r.height >= 24, r);
  await shot(p, '01-cards', 'list-field', p.locator('.mc-panel'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 2. buttons + keyboard: order, focus, announcements, one undo step each
{
  section = '2 buttons + keyboard';
  const { p, ctx, errors } = await fresh();
  const s0 = await steps(p);
  await act(p, 0, 'down').click();
  check('down: order', eq(await labels(p), ['Blog', 'Shop', 'Help']));
  check('down: focus stays on the moved item\'s down arrow', eq(await focused(p), { act: 'down', index: 1 }), await focused(p));
  check('down: announced', (await live(p)) === 'Shop moved to position 2 of 3.', await live(p));
  check('canvas follows', (await canvasText(p)).replace(/\s+/g, ' ').includes('Blog · Shop · Help'), await canvasText(p));
  await grip(p, 1).focus();
  await p.keyboard.press('End');
  check('grip End: to the bottom, focus on its grip', eq(await labels(p), ['Blog', 'Help', 'Shop']) && eq(await focused(p), { act: 'grip', index: 2 }));
  await p.keyboard.press('ArrowUp');
  check('grip ArrowUp', eq(await labels(p), ['Blog', 'Shop', 'Help']) && eq(await focused(p), { act: 'grip', index: 1 }));
  await act(p, 1, 'remove').focus();
  await p.keyboard.press('Alt+ArrowUp');
  check('Alt+ArrowUp in the card', eq(await labels(p), ['Shop', 'Blog', 'Help']));
  await p.locator('.mc-panel .mc-list-item[data-index="0"] [data-attr="label"]').focus();
  await p.keyboard.press('Alt+ArrowDown');
  check('Alt+ArrowDown while typing: no move', eq(await labels(p), ['Shop', 'Blog', 'Help']));
  check('4 moves = 4 undo steps', (await steps(p)) - s0 === 4, { steps: (await steps(p)) - s0 });
  await p.locator('.mc-panel .mc-list-item[data-index="2"] [data-attr="label"]').fill('Support');
  check('typing in an item writes it (canvas)', (await canvasText(p)).includes('Support'));
  check('typing = 1 more step', (await steps(p)) - s0 === 5);
  await p.evaluate(() => window.ed.undo());
  await p.evaluate(() => window.ed.undo());
  check('undo: one move per step', eq(await labels(p), ['Blog', 'Shop', 'Help']), await labels(p));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 3. add / remove within min / max
{
  section = '3 add / remove';
  const { p, ctx, errors } = await fresh();
  const add = p.locator('.mc-panel .mc-list-add');
  await add.click();
  check('add: default item', eq(await labels(p), ['Shop', 'Blog', 'Help', '']));
  check('add: focus in its first field', eq(await focused(p), { act: 'label', index: 3 }), await focused(p));
  check('add: announced', (await live(p)) === 'Link 4 added (4 in the list).', await live(p));
  await p.keyboard.type('Contact');
  await add.click();
  check('max 5: add disabled + note', await add.isDisabled() && (await p.locator('.mc-panel .mc-list-limit').innerText()) === 'Maximum reached (5).');
  await shot(p, '03-full', '', p.locator('.mc-panel'));
  for (const i of [4, 3, 2, 1]) await act(p, i, 'remove').click();
  check('remove down to min 1', eq(await labels(p), ['Shop']));
  check('min: remove disabled + note', await act(p, 0, 'remove').isDisabled() && (await p.locator('.mc-panel .mc-list-limit').innerText()) === 'Minimum reached (1).');
  check('remove at the minimum: focus on the remaining item\'s grip (its remove is disabled)', eq(await focused(p), { act: 'grip', index: 0 }), await focused(p));
  check('remove: announced', (await live(p)) === 'Blog removed (1 left).', await live(p));
  const html = await p.evaluate(() => window.ed.exportHtml());
  check('export follows the list', html.includes('https://example.com/shop') && !html.includes('https://example.com/blog'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 4. mouse drag (drop indicator; Escape cancels)
{
  section = '4 mouse drag';
  const { p, ctx, errors } = await fresh();
  const s0 = await steps(p);
  const g = await grip(p, 0).boundingBox();
  const last = await p.locator('.mc-panel .mc-list-item').nth(2).boundingBox();
  await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await p.mouse.down();
  await p.mouse.move(g.x + g.width / 2, g.y + 30, { steps: 4 });
  await p.mouse.move(g.x + g.width / 2, last.y + last.height * 0.75, { steps: 8 });
  check('dragging card lifted', await p.locator('.mc-panel .mc-list-item.mc-list-dragging').count() === 1);
  check('drop indicator after the last card', await p.locator('.mc-panel .mc-list-item[data-index="2"].mc-list-drop-after').count() === 1);
  await shot(p, '04-dragging', 'list-field-drag', p.locator('.mc-panel'));
  await p.mouse.up();
  check('dropped: moved to the end', eq(await labels(p), ['Blog', 'Help', 'Shop']), await labels(p));
  check('one undo step', (await steps(p)) - s0 === 1);
  check('focus on the moved grip', eq(await focused(p), { act: 'grip', index: 2 }), await focused(p));
  check('announced', (await live(p)) === 'Shop moved to position 3 of 3.', await live(p));
  // Escape cancels
  const g2 = await grip(p, 2).boundingBox();
  await p.mouse.move(g2.x + g2.width / 2, g2.y + g2.height / 2);
  await p.mouse.down();
  await p.mouse.move(g2.x + g2.width / 2, g2.y - 150, { steps: 8 });
  await p.keyboard.press('Escape');
  await p.mouse.up();
  check('Escape: no move, marks cleared', eq(await labels(p), ['Blog', 'Help', 'Shop']) && await p.locator('.mc-panel .mc-list-dragging, .mc-panel .mc-list-drop-before, .mc-panel .mc-list-drop-after').count() === 0);
  check('a click on the grip is no move', await (async () => { await grip(p, 0).click(); return eq(await labels(p), ['Blog', 'Help', 'Shop']); })());
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 5. touch drag (CDP touch events -> pointer events; touch-action:none on the grip)
{
  section = '5 touch drag';
  const { p, ctx, errors } = await fresh({ touch: true });
  const cdp = await ctx.newCDPSession(p);
  const g = await grip(p, 2).boundingBox();
  const first = await p.locator('.mc-panel .mc-list-item').nth(0).boundingBox();
  const x = g.x + g.width / 2;
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', g.y + g.height / 2);
  for (let y = g.y + g.height / 2; y > first.y + first.height * 0.25; y -= 12) await touch('touchMove', y);
  await touch('touchMove', first.y + first.height * 0.25);
  check('drop indicator before the first card', await p.locator('.mc-panel .mc-list-item[data-index="0"].mc-list-drop-before').count() === 1);
  await touch('touchEnd');
  await p.waitForTimeout(50);
  check('touch drop: Help to the top', eq(await labels(p), ['Help', 'Shop', 'Blog']), await labels(p));
  const panelScroll = await p.evaluate(() => document.querySelector('.mc-panel .mc-panel-scroll')?.scrollTop ?? 0);
  check('the panel did not scroll during the drag', panelScroll === 0, panelScroll);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 6. Japanese
{
  section = '6 ja';
  const { p, ctx, errors } = await fresh({ lang: 'ja' });
  check('add button', (await p.locator('.mc-panel .mc-list-add').innerText()) === 'リンクを追加');
  check('aria labels', (await act(p, 1, 'up').getAttribute('aria-label')) === 'Blogを上へ移動' && (await grip(p, 0).getAttribute('aria-label')) === 'Shopの並べ替え: ドラッグ、または上下の矢印キー');
  await act(p, 1, 'up').click();
  check('move announced', (await live(p)) === 'Blogを 3 件中 1 番目に移動しました。', await live(p));
  await act(p, 0, 'remove').click();
  check('remove announced', (await live(p)) === 'Blogを削除しました。残り 2 件です。', await live(p));
  await p.locator('.mc-panel .mc-list-add').click();
  check('add announced', (await live(p)) === 'リンク 3を追加しました。全 3 件です。', await live(p));
  await shot(p, '06-ja', 'list-field-ja', p.locator('.mc-panel'));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

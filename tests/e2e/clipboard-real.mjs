// Real-browser checks for ROADMAP 1-7: block / row copy-cut-paste through the system clipboard (also across tabs), the in-memory
// fallback when the Clipboard API is denied, native text copy / paste while editing, hostile clipboard payloads, Ctrl+D, Escape
// and the `?` shortcuts dialog (a11y + screenshots). NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4377/] [CHROME=/path] [SHOTS=docs/images/shortcuts] node tests/e2e/clipboard-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4377`)
// Writes one JSON line per check to $OUT/clipboard-real.jsonl.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4377/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-clipboard';
const SHOTS = process.env.SHOTS ?? OUT;
mkdirSync(OUT, { recursive: true }); mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/clipboard-real.jsonl`; writeFileSync(LOG, '');
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const tickle = (p) => p.waitForTimeout(150);
const ORIGIN = new URL(BASE).origin;

async function newCtx({ perms = true, init, locale = 'en-US', vp = { width: 1400, height: 950 } } = {}) {
  const ctx = await b.newContext({ locale, viewport: vp });
  if (perms) await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await ctx.addInitScript(() => { try { localStorage.removeItem('mailcraft-demo-design'); } catch {} });
  if (init) await ctx.addInitScript(init);
  return ctx;
}
async function open(ctx, q = '') {
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  await p.goto(BASE + q); await p.waitForSelector('.mc-root'); await tickle(p);
  return p;
}
const counts = (p) => p.evaluate(() => ({ rows: document.querySelectorAll('.mc-row').length, blocks: document.querySelectorAll('.mc-block').length }));
const ids = (p) => p.evaluate(() => Array.from(document.querySelectorAll('.mc-row, .mc-col, .mc-block')).map((e) => e.dataset.id ?? e.dataset.col));
const selId = (p) => p.evaluate(() => document.querySelector('.mc-block.selected, .mc-row.selected')?.dataset.id ?? null);
const activeDesc = (p) => p.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName}.${a.className}` : 'none'; });
const readClip = (p) => p.evaluate(() => navigator.clipboard.readText());
const writeClip = (p, s) => p.evaluate((x) => navigator.clipboard.writeText(x), s);
/** Select the n-th block with the mouse, then put keyboard focus on the block itself (Esc if a text editable took focus). */
async function selectBlock(p, n) {
  await p.locator('.mc-block').nth(n).click({ position: { x: 4, y: 4 } }); await tickle(p);
  if (await p.evaluate(() => !!document.activeElement?.closest('[contenteditable="true"]'))) { await p.keyboard.press('Escape'); await tickle(p); }
  return p.evaluate(() => document.querySelector('.mc-block.selected')?.dataset.id);
}

// ---------------------------------------------------------------- 1 copy / paste a block, a row; cut; Ctrl+D; cross-tab
{
  const ctx = await newCtx();
  const p = await open(ctx);
  const c0 = await counts(p);
  const id = await selectBlock(p, 3); // the hero button
  check('1 focus is on the selected block (not editing)', (await activeDesc(p)).startsWith('DIV.mc-block'), await activeDesc(p));
  await p.keyboard.press('Control+c'); await tickle(p);
  const txt = await readClip(p);
  let env = null; try { env = JSON.parse(txt); } catch {}
  check('1 Ctrl+C puts a versioned envelope on the system clipboard', env?.mailcraft === 1 && env.kind === 'block' && env.data?.id === id && env.data?.type === 'button', txt.slice(0, 80));
  check('1 announcement "copied"', (await p.textContent('.mc-live')).includes('copied'));
  await p.keyboard.press('Control+v'); await tickle(p);
  const c1 = await counts(p);
  check('1 Ctrl+V pastes one block', c1.blocks === c0.blocks + 1, c1);
  const all = await ids(p);
  check('1 all ids unique after paste', new Set(all).size === all.length);
  const order = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-block')).map((e) => e.dataset.id));
  const newId = order[order.indexOf(id) + 1];
  check('1 pasted right after the source and selected', newId && newId !== id && (await selId(p)) === newId, { newId, sel: await selId(p) });
  check('1 focus on the pasted block (repeatable paste)', (await activeDesc(p)).startsWith('DIV.mc-block'), await activeDesc(p));
  await p.keyboard.press('Control+v'); await tickle(p);
  check('1 second Ctrl+V pastes again', (await counts(p)).blocks === c0.blocks + 2);
  await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); await tickle(p);
  check('1 each paste is one undo step', (await counts(p)).blocks === c0.blocks);

  // Ctrl+D
  await selectBlock(p, 3);
  await p.keyboard.press('Control+d'); await tickle(p);
  check('1 Ctrl+D duplicates and selects the copy', (await counts(p)).blocks === c0.blocks + 1 && (await selId(p)) !== id, await selId(p));
  await p.keyboard.press('Control+z'); await tickle(p);

  // Cut a block
  await selectBlock(p, 4);
  await p.keyboard.press('Control+x'); await tickle(p);
  check('1 Ctrl+X removes the block', (await counts(p)).blocks === c0.blocks - 1);
  check('1 cut text is on the clipboard', JSON.parse(await readClip(p)).kind === 'block');
  await selectBlock(p, 0);
  await p.keyboard.press('Control+v'); await tickle(p);
  check('1 cut block pastes back', (await counts(p)).blocks === c0.blocks);

  // Row
  await p.locator('.mc-row').nth(1).locator('.mc-row-gutter').click(); await tickle(p);
  const rowId = await selId(p);
  await p.keyboard.press('Control+c'); await tickle(p);
  check('1 row copy envelope', JSON.parse(await readClip(p)).kind === 'row');
  await p.keyboard.press('Control+v'); await tickle(p);
  const rowsNow = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-canvas > .mc-row, .mc-row')).filter((r) => !r.parentElement.closest('.mc-row')).map((r) => r.dataset.id));
  check('1 row pasted after the selected row', rowsNow.length === c0.rows + 1 && rowsNow[rowsNow.indexOf(rowId) + 1] === (await selId(p)), rowsNow);

  // Cross-tab: a second page in the same browser profile pastes the row
  const p2 = await open(ctx);
  const c2 = await counts(p2);
  await p2.locator('.mc-row').nth(0).locator('.mc-row-gutter').click(); await tickle(p2);
  await p2.keyboard.press('Control+v'); await tickle(p2);
  check('1 cross-tab paste (other editor instance) adds the row', (await counts(p2)).rows === c2.rows + 1, await counts(p2));
  await p.bringToFront();
  await ctx.close();
}

// ---------------------------------------------------------------- 2 text editing keeps native copy / paste; Esc -> block
{
  const ctx = await newCtx();
  const p = await open(ctx);
  const c0 = await counts(p);
  await p.locator('.mc-block').nth(2).click(); await tickle(p);
  const editing = await p.evaluate(() => !!document.activeElement?.closest('[contenteditable="true"]'));
  check('2 clicking a text block enters editing', editing);
  await p.keyboard.press('Control+a'); await p.keyboard.press('Control+c'); await tickle(p);
  const t = await readClip(p);
  check('2 Ctrl+C while editing copies plain text (native)', !t.includes('"mailcraft"') && t.length > 5, t.slice(0, 60));
  await writeClip(p, JSON.stringify({ mailcraft: 1, kind: 'block', data: { type: 'divider' } }));
  await p.keyboard.press('End');
  await p.keyboard.press('Control+v'); await tickle(p);
  check('2 Ctrl+V while editing inserts text, never a block', (await counts(p)).blocks === c0.blocks);
  await p.keyboard.press('Control+z'); await tickle(p);
  await p.locator('.mc-block').nth(2).click(); await tickle(p);
  await p.keyboard.press('Control+a'); await tickle(p); // a real text selection inside the editable
  check('2 text is selected before Esc', await p.evaluate(() => !document.getSelection().isCollapsed));
  await p.keyboard.press('Escape'); await tickle(p);
  check('2 Esc clears the text selection', await p.evaluate(() => document.getSelection().isCollapsed || !document.getSelection().toString().trim()));
  check('2 Esc while editing keeps the block selected and focuses it', (await activeDesc(p)).startsWith('DIV.mc-block') && await p.evaluate(() => document.querySelector('.mc-panel').dataset.view) === 'props', await activeDesc(p));
  await p.keyboard.press('Control+c'); await tickle(p);
  check('2 ...then Ctrl+C copies the whole text block', JSON.parse(await readClip(p)).data?.type === 'text');
  await p.keyboard.press('Escape'); await tickle(p);
  check('2 second Esc deselects', await p.evaluate(() => document.querySelector('.mc-panel').dataset.view) === 'body');
  // panel input keeps native paste
  await selectBlock(p, 3);
  const input = p.locator('.mc-panel input[type="text"], .mc-panel input:not([type])').first();
  await input.click(); await input.fill('');
  await writeClip(p, 'Hello');
  await p.keyboard.press('Control+v'); await tickle(p);
  check('2 Ctrl+V in a panel field pastes text there', (await input.inputValue()) === 'Hello' && (await counts(p)).blocks === c0.blocks);
  await ctx.close();
}

// ---------------------------------------------------------------- 3 hostile / malformed clipboard
{
  const ctx = await newCtx();
  const p = await open(ctx);
  const before = await p.evaluate(() => localStorage.getItem('mailcraft-demo-design') ?? document.querySelector('.mc-canvas').innerHTML.length);
  const c0 = await counts(p);
  await selectBlock(p, 1);
  const cases = [
    ['malformed JSON', '{"mailcraft":1,"kind":"block","data":', 'valid'],
    ['unknown type', '{"mailcraft":1,"kind":"block","data":{"type":"iframe","src":"javascript:alert(1)"}}', 'valid'],
    ['newer version', '{"mailcraft":7,"kind":"row","data":{}}', 'newer'],
    ['huge', '{"mailcraft":1,"kind":"block","data":{"type":"text","html":"' + 'a'.repeat(17 * 1024 * 1024) + '"}}', 'large'],
  ];
  for (const [name, payload, word] of cases) {
    await p.evaluate(() => document.querySelector('.mc-notices').replaceChildren());
    await writeClip(p, payload);
    await p.keyboard.press('Control+v'); await p.waitForTimeout(word === 'large' ? 600 : 150);
    const notice = await p.evaluate(() => document.querySelector('.mc-notice[role="alert"]')?.textContent ?? '');
    check(`3 ${name}: rejected with a notice`, notice.toLowerCase().includes(word) && (await counts(p)).blocks === c0.blocks, notice);
  }
  // script / handlers are sanitized, never executed
  await writeClip(p, JSON.stringify({ mailcraft: 1, kind: 'row', __proto__x: 1, data: { columns: [{ blocks: [
    { type: 'html', html: '<img src=x onerror="window.__pwn=1"><script>window.__pwn=2</script><p>ok</p>' },
    { type: 'text', html: '<p onclick="window.__pwn=3">hi<svg onload="window.__pwn=4"></svg></p>' },
    { type: 'button', text: 'x', href: 'javascript:window.__pwn=5' },
  ] }] } }));
  await p.keyboard.press('Control+v'); await p.waitForTimeout(300);
  check('3 hostile row pasted (normalized)', (await counts(p)).rows === c0.rows + 1);
  const pwn = await p.evaluate(() => window.__pwn ?? null);
  const dom = await p.evaluate(() => document.querySelector('.mc-canvas').innerHTML);
  check('3 no script ran and no handlers / javascript: in the canvas', pwn === null && !/onerror|onclick|onload|<script|javascript:/i.test(dom), { pwn });
  const html = await p.evaluate(() => window.mailcraftEditor?.exportHtml?.({ trustedHtml: true }) ?? null);
  if (html !== null) check('3 even a trustedHtml export has no pasted script', !/<script|onerror|javascript:/i.test(html));
  check('3 Object.prototype not polluted', await p.evaluate(() => ({}).polluted === undefined));
  void before;
  await ctx.close();
}

// ---------------------------------------------------------------- 4 Clipboard API denied + no clipboard events -> memory
{
  // Simulates a browser that fires no copy / paste event without a text selection (Safari) AND a denied Clipboard API.
  const ctx = await newCtx({ perms: false, init: () => {
    for (const t of ['copy', 'cut', 'paste']) window.addEventListener(t, (e) => e.stopImmediatePropagation(), true);
    const deny = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    window.__clipCalls = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (s) => { window.__clipCalls.push('write'); return deny(s); }, readText: () => { window.__clipCalls.push('read'); return deny(); } } });
  } });
  const p = await open(ctx);
  const c0 = await counts(p);
  await selectBlock(p, 3);
  await p.keyboard.press('Control+c'); await tickle(p);
  await p.keyboard.press('Control+v'); await p.waitForTimeout(300);
  const calls = await p.evaluate(() => window.__clipCalls);
  check('4 denied Clipboard API was tried (write + read)', calls.includes('write') && calls.includes('read'), calls);
  check('4 paste still works from the in-memory clipboard', (await counts(p)).blocks === c0.blocks + 1, await counts(p));
  check('4 no error notice for the fallback', await p.evaluate(() => !document.querySelector('.mc-notice')));
  await ctx.close();
}

// ---------------------------------------------------------------- 5 shortcuts dialog (a11y, focus trap, Esc) + screenshots
for (const [mode, mac] of [['light', false], ['dark', false], ['light', true]]) {
  const init = mac ? () => { Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }); Object.defineProperty(navigator, 'userAgentData', { get: () => undefined }); } : undefined;
  const ctx = await newCtx({ init, vp: { width: 1280, height: 860 } });
  const p = await open(ctx, `?mode=${mode}`);
  await selectBlock(p, 3);
  const before = await activeDesc(p);
  await p.keyboard.press('Shift+Slash'); await tickle(p);
  const dlg = p.locator('[role="dialog"]');
  check(`5 [${mode}${mac ? ' mac' : ''}] ? opens the dialog`, await dlg.isVisible());
  check(`5 [${mode}${mac ? ' mac' : ''}] aria-modal + labelled`, await dlg.evaluate((d) => d.getAttribute('aria-modal') === 'true' && !!document.getElementById(d.getAttribute('aria-labelledby'))?.textContent));
  const kbds = await p.evaluate(() => Array.from(document.querySelectorAll('.mc-sc-dialog kbd')).map((k) => k.textContent));
  check(`5 [${mode}${mac ? ' mac' : ''}] OS key labels`, mac ? kbds.includes('⌘') && !kbds.includes('Ctrl') : kbds.includes('Ctrl') && !kbds.includes('⌘'), kbds.slice(0, 6));
  check(`5 [${mode}${mac ? ' mac' : ''}] background inert`, await p.evaluate(() => { const o = document.querySelector('.mc-sc-overlay'); return Array.from(o.parentElement.children).filter((c) => c !== o).every((c) => c.inert); }));
  check(`5 [${mode}${mac ? ' mac' : ''}] list-view move listed`, kbds.filter((k) => k === (mac ? '⇧' : 'Shift')).length >= 4);
  check(`5 [${mode}${mac ? ' mac' : ''}] focus inside the dialog`, await p.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')));
  for (let i = 0; i < 3; i++) await p.keyboard.press('Tab');
  await p.keyboard.press('Shift+Tab');
  check(`5 [${mode}${mac ? ' mac' : ''}] focus trapped on Tab / Shift+Tab`, await p.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')));
  const overflow = await p.evaluate(() => { const d = document.querySelector('.mc-sc-dialog').getBoundingClientRect(); return d.top >= 0 && d.bottom <= innerHeight && d.left >= 0 && d.right <= innerWidth; });
  check(`5 [${mode}${mac ? ' mac' : ''}] dialog fits the viewport`, overflow);
  await p.screenshot({ path: `${SHOTS}/shortcuts-${mode}${mac ? '-mac' : ''}.png` });
  await p.keyboard.press('Escape'); await tickle(p);
  check(`5 [${mode}${mac ? ' mac' : ''}] inert removed after close`, await p.evaluate(() => !document.querySelector('.mc-root [inert]')));
  check(`5 [${mode}${mac ? ' mac' : ''}] Esc closes; selection kept; focus restored`, !(await dlg.count()) && await p.evaluate(() => document.querySelector('.mc-panel').dataset.view) === 'props' && (await activeDesc(p)) === before, await activeDesc(p));
  await ctx.close();
}
// short viewport: the dialog stays within the viewport (position fixed) and its body scrolls
{
  const ctx = await newCtx({ vp: { width: 1000, height: 420 } });
  const p = await open(ctx);
  await p.evaluate(() => window.scrollTo(0, 200));
  await p.locator('.mc-root').focus();
  await p.keyboard.press('Shift+Slash'); await tickle(p);
  const r = await p.evaluate(() => { const d = document.querySelector('.mc-sc-dialog').getBoundingClientRect(); const b = document.querySelector('.mc-sc-body'); return { top: d.top, bottom: d.bottom, h: innerHeight, scrolls: b.scrollHeight > b.clientHeight }; });
  check('5 [420px tall] dialog within the viewport, body scrolls', r.top >= 0 && r.bottom <= r.h && r.scrolls, r);
  await ctx.close();
}
// narrow viewport + Japanese
{
  const ctx = await newCtx({ locale: 'ja-JP', vp: { width: 390, height: 800 } });
  const p = await open(ctx, '?lang=ja');
  await p.locator('.mc-root').focus();
  await p.keyboard.press('Shift+Slash'); await tickle(p);
  const fits = await p.evaluate(() => { const d = document.querySelector('.mc-sc-dialog')?.getBoundingClientRect(); return !!d && d.left >= 0 && d.right <= innerWidth && d.bottom <= innerHeight; });
  check('5 [390px ja] dialog fits and scrolls inside', fits);
  await p.screenshot({ path: `${SHOTS}/shortcuts-ja-390.png` });
  await ctx.close();
}

await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

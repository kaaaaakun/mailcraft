// Real-browser checks for merge tags (6-1): chips on the canvas, the picker (typed `{{`, IME `｛｛`, text toolbar `{ }`,
// panel `{ }`), delete as one unit, caret movement around chips, copy / paste, heading, export (raw tag text, no chip markup),
// preview sample values, attribute injection through tag values, ja labels. NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4441/] [CHROME=/path] [SHOTS=docs/images/merge-tags] node tests/e2e/merge-tags-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4441`)
// Writes one JSON line per check to $OUT/results.jsonl.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4441/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-merge-tags';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
const log = [];
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, info === '' ? '' : JSON.stringify(info));
  log.push({ ts: new Date().toISOString(), suite: 'merge-tags-real', name, ok: !!ok, info });
  if (!ok) fails++;
};
const tick = (p, ms = 150) => p.waitForTimeout(ms);
const shot = async (p, n, doc) => { await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS && doc) await p.screenshot({ path: `${SHOTS}/${doc}.png` }); };

const pad = (t, r, bo, l) => ({ top: t, right: r, bottom: bo, left: l });
const DESIGN = {
  version: 1,
  body: { backgroundColor: '#eef0f3', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', preheader: 'Hi {{first_name}}, your order shipped' },
  rows: [{
    id: 'r0', ratios: [1], backgroundColor: '', padding: pad(0, 0, 0, 0), stackOnMobile: true,
    columns: [{ id: 'c0', blocks: [
      { id: 'h0', type: 'heading', text: 'Hello {{first_name}}', level: 2, color: '#111111', fontSize: 24, align: 'left', padding: pad(10, 20, 10, 20) },
      { id: 't0', type: 'text', html: '<p style="margin:0">Dear {{first_name}}, your order {{order_number}} is on its way.</p>', color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left', padding: pad(10, 20, 10, 20) },
      { id: 't1', type: 'text', html: '<p style="margin:0">Plain paragraph without tags.</p>', color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left', padding: pad(10, 20, 10, 20) },
      { id: 'b0', type: 'button', text: 'View order', href: 'https://shop.test/orders', backgroundColor: '#4f46e5', color: '#ffffff', fontSize: 15, borderRadius: 6, innerPaddingY: 12, innerPaddingX: 24, align: 'left', padding: pad(10, 20, 10, 20) },
    ] }],
  }],
};

async function fresh(q = '', vp = { width: 1400, height: 1000 }, locale = 'en-US') {
  const ctx = await b.newContext({ locale, viewport: vp });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.addInitScript((d) => { try { if (!sessionStorage.getItem('__kept')) localStorage.setItem('mailcraft-demo-design', JSON.stringify(d)); sessionStorage.setItem('__kept', '1'); } catch { /* sandboxed preview frame */ } }, DESIGN);
  await p.goto(BASE + (q.includes('autosave=') ? q : (q ? q + '&' : '?') + 'autosave=0')); // (#92: the demo autosaves on its own schedule; the checks read the stored design)
  await p.waitForSelector('.mc-root');
  await tick(p, 250);
  return { p, ctx, errors };
}
// The editor's current design (window.mailcraftEditor, set by the demo). Not the demo's localStorage copy: since autosave
// (#92) the demo writes it only after a quiet time / on page hide, so it lags behind an edit.
const stored = (p) => p.evaluate(() => window.mailcraftEditor.getDesign());
const blockById = async (p, id) => (await stored(p)).rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((x) => x.id === id);
const exportHtml = (p) => p.evaluate(() => window.mailcraftEditor.exportHtml());
const picker = (p) => p.evaluate(() => {
  const pop = document.querySelector('.mc-mt-pop');
  return { open: !!pop && !pop.hidden, mode: pop?.dataset.mode ?? null, options: [...(pop?.querySelectorAll('[role="option"]') ?? [])].map((o) => o.dataset.mtValue), active: pop?.querySelector('[aria-selected="true"]')?.dataset.mtValue ?? null };
});
const chips = (p, sel) => p.evaluate((sel) => [...document.querySelectorAll(`${sel} .mc-mt`)].map((c) => ({ v: c.dataset.mergeTag, ce: c.getAttribute('contenteditable'), text: c.textContent })), sel);
/** Select a block and put the caret at the end of its editable (real clicks + End). */
async function editEnd(p, id) {
  await p.locator(`.mc-block[data-id="${id}"]`).click({ position: { x: 4, y: 4 } }); await tick(p);
  const ed = p.locator(`.mc-block[data-id="${id}"] :is([data-editable],[data-heading-editable])`);
  const bb = await ed.boundingBox();
  await p.mouse.click(bb.x + bb.width - 4, bb.y + bb.height - 4); await tick(p, 80); // (bottom right: clear of the block toolbar)
  await p.keyboard.press('Control+End'); await tick(p, 80);
  return ed;
}
const caret = (p) => p.evaluate(() => { const s = getSelection(); const n = s.anchorNode; return { inChip: !!n?.parentElement?.closest('.mc-mt'), before: n?.nodeType === 3 ? n.data.slice(0, s.anchorOffset) : null, prevChip: (n?.nodeType === 3 ? n.previousSibling : n?.childNodes[s.anchorOffset - 1])?.classList?.contains('mc-mt') ?? false }; });

// ---------------------------------------------------------------- M1 chips render, export stays raw
{
  const { p, ctx, errors } = await fresh();
  const c = await chips(p, '.mc-block[data-id="t0"]');
  check('M1 tags in a text block render as non-editable chips', c.length === 2 && c.every((x) => x.ce === 'false') && c.map((x) => x.v).join() === '{{first_name}},{{order_number}}', c);
  check('M1 tags in a heading render as chips', (await chips(p, '.mc-block[data-id="h0"]')).length === 1);
  const html = await exportHtml(p);
  check('M1 export contains the raw tags and no chip markup', html.includes('Dear {{first_name}}, your order {{order_number}}') && html.includes('Hello {{first_name}}') && !/mc-mt|data-merge-tag|contenteditable/.test(html));
  const d = await blockById(p, 't0');
  check('M1 design untouched by rendering', d.html === DESIGN.rows[0].columns[0].blocks[1].html, d.html);
  await p.locator('.mc-block[data-id="t0"]').click({ position: { x: 4, y: 4 } }); await tick(p);
  await shot(p, '01-chips', 'chips');
  check('M1 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- M2 typed {{ trigger, filter, Enter, export
{
  const { p, ctx } = await fresh();
  await editEnd(p, 't1');
  await p.keyboard.type(' Hi {');
  check('M2 a single { does not open the picker', !(await picker(p)).open);
  await p.keyboard.type('{'); await tick(p);
  let pk = await picker(p);
  check('M2 typing {{ opens the picker at the caret (typed mode, focus stays in the text)', pk.open && pk.mode === 'typed' && (await p.evaluate(() => !!document.activeElement?.matches('[data-editable]'))), pk);
  const pos = await p.evaluate(() => { const r = document.querySelector('.mc-mt-pop').getBoundingClientRect(); const s = getSelection().getRangeAt(0).getClientRects(); const c = s[s.length - 1]; return { dy: r.top - c.bottom, dx: Math.abs(r.left - c.left) }; });
  check('M2 picker sits just below the caret', pos.dy >= 0 && pos.dy < 16 && pos.dx < 40, pos);
  check('M2 combobox wiring: aria-controls / aria-activedescendant on the editable', await p.evaluate(() => { const e = document.activeElement; return !!document.getElementById(e.getAttribute('aria-controls'))?.matches('[role="listbox"]') && !!document.getElementById(e.getAttribute('aria-activedescendant'))?.matches('[role="option"]'); }));
  await shot(p, '02-typed-picker', 'typed-picker');
  await p.keyboard.type('ord tot'); await tick(p);
  pk = await picker(p);
  check('M2 query filters (name search, "ord tot" -> Order total first)', pk.options[0] === '{{order_total}}', pk.options.slice(0, 4));
  await p.keyboard.press('Enter'); await tick(p, 250);
  check('M2 Enter inserts a chip and closes the picker', !(await picker(p)).open && (await chips(p, '.mc-block[data-id="t1"]')).some((x) => x.v === '{{order_total}}'));
  const t1 = (await blockById(p, 't1')).html;
  check('M2 design stores the raw tag (typed text replaced, no chip markup)', t1.includes('Hi {{order_total}}') && !t1.includes('{{ord tot') && !/mc-mt|data-merge-tag|contenteditable/.test(t1), t1);
  check('M2 caret lands after the chip', (await caret(p)).prevChip || (await caret(p)).before === '', await caret(p));
  await p.keyboard.type('!'); await tick(p, 200);
  check('M2 typing continues after the chip', (await blockById(p, 't1')).html.includes('{{order_total}}!'), (await blockById(p, 't1')).html);
  check('M2 export has the raw tag', (await exportHtml(p)).includes('Hi {{order_total}}!'));
  // Esc: closes, keeps the typed text and the block / editing
  await p.keyboard.type(' {{'); await tick(p);
  await p.keyboard.press('Escape'); await tick(p);
  check('M2 Esc closes the picker, keeps "{{" and stays in the text', !(await picker(p)).open && (await p.evaluate(() => !!document.activeElement?.matches('[data-editable]'))) && (await p.locator('.mc-block.selected[data-id="t1"]').count()) === 1);
  await p.keyboard.type('x'); await tick(p, 200);
  check('M2 after Esc, typing does not reopen the picker mid-token', !(await picker(p)).open);
  // query that matches nothing: Enter is a normal Enter
  await p.keyboard.type(' {{zzzzz'); await tick(p);
  pk = await picker(p);
  check('M2 no matches -> "No matching merge tags"', pk.open && pk.options.length === 0 && (await p.isVisible('.mc-mt-empty')));
  await p.keyboard.type('}}'); await tick(p);
  check('M2 typing the closing delimiter ends the picker', !(await picker(p)).open);
  // mouse pick
  await p.keyboard.type(' {{'); await tick(p);
  await p.locator('.mc-mt-opt[data-mt-value="{{email}}"]').click(); await tick(p, 200);
  check('M2 clicking an option inserts it', (await chips(p, '.mc-block[data-id="t1"]')).some((x) => x.v === '{{email}}') && !(await picker(p)).open);
  await ctx.close();
}

// ---------------------------------------------------------------- M3 IME (full-width ｛｛ from a Japanese IME)
{
  const { p, ctx } = await fresh('?lang=ja', undefined, 'ja-JP');
  const cdp = await ctx.newCDPSession(p);
  await editEnd(p, 't1');
  await cdp.send('Input.imeSetComposition', { text: '｛', selectionStart: 1, selectionEnd: 1 }); await tick(p, 120);
  await cdp.send('Input.imeSetComposition', { text: '｛｛', selectionStart: 2, selectionEnd: 2 }); await tick(p, 120);
  check('M3 nothing opens while composing', !(await picker(p)).open);
  await p.keyboard.press('ArrowDown'); await tick(p, 80); // (inside the IME: not a picker key)
  check('M3 keys during composition are left to the IME', !(await picker(p)).open);
  await cdp.send('Input.insertText', { text: '｛｛' }); await tick(p, 250);
  const pk = await picker(p);
  check('M3 committing ｛｛ opens the picker', pk.open && pk.mode === 'typed', pk);
  check('M3 ja labels', (await p.getAttribute('.mc-mt-list', 'aria-label')) === '差し込みタグ');
  // Japanese query through the IME
  await cdp.send('Input.imeSetComposition', { text: 'ちゅうもん', selectionStart: 5, selectionEnd: 5 }); await tick(p, 120);
  check('M3 still open while the query is being composed', (await picker(p)).open);
  await cdp.send('Input.insertText', { text: '注文' }); await tick(p, 250); // (the IME's Enter commits the candidate)
  check('M3 composing never inserted anything', (await chips(p, '.mc-block[data-id="t1"]')).length === 0);
  const pk2 = await picker(p);
  check('M3 Japanese query filters (注文 -> order tags)', pk2.open && pk2.options.length > 0 && pk2.options.slice(0, 7).every((v) => /order_/.test(v)), pk2.options);
  await p.keyboard.press('ArrowDown'); await tick(p, 60);
  const want = (await picker(p)).active;
  await p.keyboard.press('Enter'); await tick(p, 250);
  const t1 = (await blockById(p, 't1')).html;
  check('M3 Enter inserts the active tag replacing ｛｛注文', t1.includes(want) && !t1.includes('｛') && !t1.includes('注文'), { want, t1 });
  await shot(p, '03-ime-ja', null);
  await ctx.close();
}

// ---------------------------------------------------------------- M4 delete as one unit, caret movement
{
  const { p, ctx } = await fresh();
  await editEnd(p, 't0');
  // "... is on its way." -> put the caret right after the {{order_number}} chip
  await p.evaluate(() => {
    const chip = document.querySelector('.mc-block[data-id="t0"] .mc-mt[data-merge-tag="{{order_number}}"]');
    const r = document.createRange(); r.setStartAfter(chip); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r);
  });
  await p.keyboard.press('Backspace'); await tick(p, 200);
  let html = (await blockById(p, 't0')).html;
  check('M4 one Backspace deletes the whole chip', !html.includes('order_number') && !html.includes('{{') === false && html.includes('{{first_name}}') && !/\{\{order|_number\}\}|number/.test(html), html);
  check('M4 the rest of the text is intact', html.includes('your order  is on its way.') || html.includes('your order&nbsp; is on its way.') || html.includes('your order &nbsp;is on its way.'), html);
  await p.keyboard.press('Control+z'); await tick(p, 250);
  check('M4 undo brings the tag back (and the chip)', (await blockById(p, 't0')).html.includes('{{order_number}}') && (await chips(p, '.mc-block[data-id="t0"]')).length === 2);
  // Delete forward, from right before the first chip
  await p.locator('.mc-block[data-id="t0"] [data-editable]').click(); await tick(p);
  await p.evaluate(() => {
    const chip = document.querySelector('.mc-block[data-id="t0"] .mc-mt');
    const r = document.createRange(); r.setStartBefore(chip); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r);
  });
  await p.keyboard.press('Delete'); await tick(p, 200);
  html = (await blockById(p, 't0')).html;
  check('M4 one Delete removes the chip ahead as a unit', !html.includes('first_name') && html.includes('{{order_number}}'), html);
  await p.keyboard.press('Control+z'); await tick(p, 250);
  // ArrowRight steps over a chip in one press; typing lands after it
  await p.locator('.mc-block[data-id="t0"] [data-editable]').click(); await tick(p);
  await p.evaluate(() => {
    const chip = document.querySelector('.mc-block[data-id="t0"] .mc-mt');
    const r = document.createRange(); r.setStartBefore(chip); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r);
  });
  await p.keyboard.press('ArrowRight'); await tick(p, 80);
  await p.keyboard.type('#'); await tick(p, 200);
  html = (await blockById(p, 't0')).html;
  check('M4 ArrowRight jumps over the chip (typing lands right after it)', html.includes('Dear {{first_name}}#,'), html);
  check('M4 the caret is never inside a chip', !(await caret(p)).inChip);
  await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await tick(p, 80);
  await p.keyboard.type('@'); await tick(p, 200);
  html = (await blockById(p, 't0')).html;
  check('M4 ArrowLeft jumps back over the chip', html.includes('Dear @{{first_name}}#,'), html);
  await ctx.close();
}

// ---------------------------------------------------------------- M5 copy / paste keeps chips
{
  const { p, ctx } = await fresh();
  await editEnd(p, 't0');
  await p.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.mc-block[data-id="t0"] [data-editable] p')); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await p.keyboard.press('Control+c'); await tick(p, 120);
  await editEnd(p, 't1');
  await p.keyboard.type(' ');
  await p.keyboard.press('Control+v'); await tick(p, 300);
  const c = await chips(p, '.mc-block[data-id="t1"]');
  check('M5 pasted text with tags becomes chips right away', c.length === 2 && c.every((x) => x.ce === 'false'), c);
  const t1 = (await blockById(p, 't1')).html;
  check('M5 design gets the raw tags (no chip markup)', t1.includes('{{first_name}}') && t1.includes('{{order_number}}') && !/mc-mt|data-merge-tag|contenteditable/.test(t1), t1);
  // plain-text paste (e.g. from another app)
  await p.evaluate(() => navigator.clipboard.writeText('From clipboard {{email}}'));
  await p.keyboard.press('Control+End');
  await p.keyboard.press('Control+v'); await tick(p, 300);
  check('M5 plain-text paste: tag becomes a chip', (await chips(p, '.mc-block[data-id="t1"]')).some((x) => x.v === '{{email}}'));
  await ctx.close();
}

// ---------------------------------------------------------------- M6 text toolbar { } (search mode), heading
{
  const { p, ctx } = await fresh();
  await p.locator('.mc-block[data-id="t1"]').click({ position: { x: 4, y: 4 } }); await tick(p);
  const ed = p.locator('.mc-block[data-id="t1"] [data-editable]');
  const box = await ed.boundingBox();
  await p.mouse.dblclick(box.x + 12, box.y + 10); await tick(p, 250); // selects "Plain"
  const btn = p.locator('.mc-tt [data-tt="item-merge-tag"]');
  check('M6 text toolbar has the { } button', await btn.isVisible() && (await btn.getAttribute('aria-label')) === 'Insert merge tag');
  await btn.click(); await tick(p);
  let pk = await picker(p);
  check('M6 { } opens the picker with a focused search box', pk.open && pk.mode === 'search' && (await p.evaluate(() => document.activeElement?.classList.contains('mc-mt-search'))), pk);
  check('M6 groups shown while browsing', (await p.locator('.mc-mt-group').count()) >= 3);
  await shot(p, '04-toolbar-picker', 'toolbar-picker');
  await p.keyboard.type('first'); await tick(p);
  await p.keyboard.press('Enter'); await tick(p, 250);
  const t1 = (await blockById(p, 't1')).html;
  check('M6 pick replaces the selected word with the tag', t1.includes('{{first_name}} paragraph without tags.'), t1);
  check('M6 focus is back in the text after picking', await p.evaluate(() => !!document.activeElement?.matches('[data-editable]')));
  // Esc in the search box returns to the text, selection kept
  await p.mouse.dblclick(box.x + 140, box.y + 10); await tick(p, 250);
  const selected = await p.evaluate(() => getSelection().toString());
  await p.locator('.mc-tt [data-tt="item-merge-tag"]').click(); await tick(p);
  await p.keyboard.press('Escape'); await tick(p);
  check('M6 Esc closes the picker and restores the text selection', !(await picker(p)).open && (await p.evaluate(() => getSelection().toString())) === selected && (await p.evaluate(() => !!document.activeElement?.matches('[data-editable]'))), selected);
  // keyboard only: Alt+F10 -> End (last button = { }) -> Enter -> ArrowDown -> Enter
  await p.keyboard.press('ArrowRight'); await tick(p, 80);
  await p.keyboard.press('Alt+F10'); await tick(p);
  await p.keyboard.press('End'); await tick(p, 60);
  check('M6 Alt+F10 / End reaches { }', await p.evaluate(() => document.activeElement?.dataset.tt === 'item-merge-tag'));
  await p.keyboard.press('Enter'); await tick(p);
  await p.keyboard.press('ArrowDown'); await tick(p, 60);
  const want = (await picker(p)).active;
  await p.keyboard.press('Enter'); await tick(p, 250);
  check('M6 keyboard-only insertion works', (await blockById(p, 't1')).html.includes(want), want);
  // heading via {{
  await editEnd(p, 'h0');
  await p.keyboard.type(' {{recipient em'); await tick(p);
  await p.keyboard.press('Enter'); await tick(p, 250);
  const h0 = (await blockById(p, 'h0')).text.replace(/\u00a0/g, ' ');
  check('M6 heading: {{ + Enter inserts (stored as plain text, no newline)', h0 === 'Hello {{first_name}} {{email}}', h0);
  check('M6 heading panel Text field follows', (await p.inputValue('[data-heading-text="h0"]')).replace(/\u00a0/g, ' ') === 'Hello {{first_name}} {{email}}');
  await ctx.close();
}

// ---------------------------------------------------------------- M7 panel { } buttons (button label / link URL / preheader)
{
  const { p, ctx } = await fresh();
  await p.locator('.mc-block[data-id="b0"]').click(); await tick(p);
  const fields = p.locator('.mc-panel .mc-input-tag');
  check('M7 button block: { } next to Label and Link URL', (await fields.count()) === 2);
  const label = fields.nth(0).locator('input');
  await label.click(); await p.keyboard.press('End'); await p.keyboard.type(', ');
  await fields.nth(0).locator('.mc-mt-ins').click(); await tick(p);
  check('M7 panel { } opens the search picker (aria-expanded)', (await picker(p)).mode === 'search' && (await fields.nth(0).locator('.mc-mt-ins').getAttribute('aria-expanded')) === 'true');
  await shot(p, '05-panel-picker', 'panel-picker');
  await p.keyboard.type('first'); await p.keyboard.press('Enter'); await tick(p, 250);
  check('M7 tag inserted at the caret of the Label field', (await blockById(p, 'b0')).text === 'View order, {{first_name}}', (await blockById(p, 'b0')).text);
  check('M7 focus back in the field', await p.evaluate(() => document.activeElement?.matches('.mc-panel input')));
  const url = fields.nth(1).locator('input');
  await url.fill('');
  await fields.nth(1).locator('.mc-mt-ins').click(); await tick(p);
  await p.keyboard.type('order det'); await p.keyboard.press('Enter'); await tick(p, 250);
  const html = await exportHtml(p);
  check('M7 link URL tag survives export (href="{{order_url}}")', html.includes('href="{{order_url}}"'), html.match(/href="[^"]*order[^"]*"/)?.[0]);
  check('M7 button label tag in export', html.includes('View order, {{first_name}}'));
  // Esc in the panel picker returns to the button
  await fields.nth(1).locator('.mc-mt-ins').click(); await tick(p);
  await p.keyboard.press('Escape'); await tick(p);
  check('M7 Esc returns focus to the { } button, block stays selected', (await p.evaluate(() => document.activeElement?.classList.contains('mc-mt-ins'))) && (await p.locator('.mc-block.selected[data-id="b0"]').count()) === 1);
  // preheader (body panel)
  await p.keyboard.press('Escape'); await tick(p); await p.mouse.click(1000, 950); await tick(p);
  check('M7 body panel: preheader has a { } button', await p.locator('.mc-panel [data-field="body.preheader"] + .mc-mt-ins').count() === 1);
  await ctx.close();
}

// ---------------------------------------------------------------- M8 preview: sample values
{
  const { p, ctx } = await fresh();
  await p.click('.mc-toolbar [data-action="preview"]'); await tick(p, 400);
  const btn = p.locator('.mc-pv [data-action="samples"]');
  check('M8 preview has a "Sample values" toggle, on by default', (await btn.count()) === 1 && (await btn.getAttribute('aria-pressed')) === 'true');
  let doc = await p.evaluate(() => document.querySelector('.mc-pv-frame').srcdoc);
  check('M8 preview shows sample values', doc.includes('Dear Alex, your order #10482') && !doc.includes('{{first_name}}'), doc.match(/Dear[^<]{0,60}/)?.[0]);
  check('M8 inbox line uses the sample too', (await p.textContent('.mc-pv-preheader')).includes('Hi Alex'));
  await shot(p, '06-preview-samples', 'preview-samples');
  await btn.click(); await tick(p, 300);
  doc = await p.evaluate(() => document.querySelector('.mc-pv-frame').srcdoc);
  check('M8 toggle off shows the raw tags', doc.includes('Dear {{first_name}}') && (await p.getAttribute('.mc-pv [data-action="samples"]', 'aria-pressed')) === 'false');
  await p.keyboard.press('Escape'); await tick(p);
  check('M8 export never contains samples', !(await exportHtml(p)).includes('Alex'));
  await ctx.close();
}

// ---------------------------------------------------------------- M9 hostile tag values / names (no markup, no attribute injection)
{
  const { p, ctx, errors } = await fresh();
  await p.evaluate(() => window.mailcraftEditor.setMergeTags([
    { name: '<img src=x onerror="window.__pwned=1">Evil', value: '{{x"><img src=x onerror=window.__pwned=2>}}', sample: '<script>window.__pwned=3</script>' },
    { name: 'Quote', value: `{{ name | default: "there" }}`, sample: '"q"' },
  ]));
  await tick(p, 200);
  await editEnd(p, 't1');
  await p.keyboard.type(' {{'); await tick(p);
  check('M9 hostile names are shown as text', (await p.locator('.mc-mt-pop img').count()) === 0 && (await p.textContent('.mc-mt-pop')).includes('<img src=x'));
  await p.keyboard.press('Enter'); await tick(p, 250);
  await p.keyboard.type(' {{'); await tick(p); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await tick(p, 250);
  check('M9 no element injected into the canvas', (await p.locator('.mc-canvas img[src="x"]').count()) === 0 && !(await p.evaluate(() => window.__pwned)));
  const html = await exportHtml(p);
  check('M9 export escapes the value (no live <img>)', !/<img src=x/i.test(html), html.match(/\{\{x[^}]*\}\}/)?.[0]);
  await p.click('.mc-toolbar [data-action="preview"]'); await tick(p, 400);
  const doc = await p.evaluate(() => document.querySelector('.mc-pv-frame').srcdoc);
  check('M9 samples are escaped in the preview', !doc.includes('<script>window.__pwned') && doc.includes('&lt;script&gt;window.__pwned=3'), '');
  await p.keyboard.press('Escape');
  check('M9 no page errors / nothing ran', errors.length === 0 && !(await p.evaluate(() => window.__pwned)), errors);
  await ctx.close();
}

// ---------------------------------------------------------------- M10 390px (touch) and dark
{
  const { p, ctx } = await fresh('?mode=dark', { width: 390, height: 844 });
  await editEnd(p, 't1');
  await p.keyboard.type(' {{'); await tick(p, 250);
  const r = await p.evaluate(() => { const b = document.querySelector('.mc-mt-pop').getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; });
  check('M10 390px: picker fully on screen', r.l >= 0 && r.r <= 390 && r.t >= 0 && r.b <= 844, r);
  await shot(p, '07-390-dark', 'phone-dark');
  await ctx.close();
}

// ---------------------------------------------------------------- M11 review follow-ups: one list at a time, ARIA, chip clicks, preview URLs
{
  const { p, ctx, errors } = await fresh();
  const aria = (id) => p.evaluate((id) => { const e = document.querySelector(`.mc-block[data-id="${id}"] [data-editable]`); return Object.fromEntries(['aria-autocomplete', 'aria-expanded', 'aria-controls', 'aria-activedescendant', 'role'].map((k) => [k, e.getAttribute(k)])); }, id);
  const slashOpen = () => p.evaluate(() => [...document.querySelectorAll('[class*="mc-ins"][role="listbox"], .mc-ins-pop:not([hidden]) [role="listbox"]')].some((l) => l.offsetParent !== null));
  // typed mode sets the textbox-with-autocomplete attributes, and Esc clears them all
  await editEnd(p, 't1');
  await p.keyboard.type(' {{'); await tick(p);
  const a1 = await aria('t1');
  check('M11 typed picker: aria-autocomplete=list, aria-expanded, aria-controls -> listbox, active option', a1['aria-autocomplete'] === 'list' && a1['aria-expanded'] === 'true' && !!a1['aria-controls'] && (await p.evaluate((id) => !!document.getElementById(id), a1['aria-controls'])) && !!a1['aria-activedescendant'] && a1.role === 'textbox', a1);
  await p.keyboard.press('Escape'); await tick(p);
  const a2 = await aria('t1');
  check('M11 Esc: every attribute the picker set is removed', !a2['aria-autocomplete'] && !a2['aria-expanded'] && !a2['aria-controls'] && !a2['aria-activedescendant'], a2);
  // `/` then `{{` on an empty line: the slash list stays the only list and keeps its ARIA
  await p.keyboard.press('Enter'); await p.keyboard.type('/'); await tick(p, 250);
  const s1 = await aria('t1');
  await p.keyboard.type('{{'); await tick(p, 250);
  const s2 = await aria('t1');
  const pk = await picker(p);
  check('M11 "/" then "{{": the merge picker does not open while the slash list is open', s1['aria-controls'] && !pk.open && s2['aria-controls'] === s1['aria-controls'] && s2['aria-expanded'] === 'true' && s2['aria-autocomplete'] === 'list', { s1, s2, pk });
  await p.keyboard.press('Escape'); await tick(p);
  // clicking a chip puts the caret after it (right half) / before it (left half); a double-click does not eat the next key
  await editEnd(p, 't0');
  const chipBox = await p.locator('.mc-block[data-id="t0"] .mc-mt').first().boundingBox();
  await p.mouse.click(chipBox.x + chipBox.width - 3, chipBox.y + chipBox.height / 2); await tick(p);
  await p.keyboard.type('X'); await tick(p, 400);
  let html = (await blockById(p, 't0')).html;
  check('M11 click on a chip (right half) + typing inserts right after the chip', html.includes('{{first_name}}X,'), html);
  await p.keyboard.press('Control+z'); await tick(p, 300);
  const box2 = await p.locator('.mc-block[data-id="t0"] .mc-mt').nth(1).boundingBox();
  await p.mouse.click(box2.x + 3, box2.y + box2.height / 2); await tick(p);
  await p.keyboard.type('Y'); await tick(p, 400);
  html = (await blockById(p, 't0')).html;
  check('M11 click on a chip (left half) + typing inserts right before the chip', html.includes('order Y{{order_number}}'), html);
  await p.keyboard.press('Control+z'); await tick(p, 300);
  await p.mouse.dblclick(chipBox.x + chipBox.width - 3, chipBox.y + chipBox.height / 2); await tick(p);
  const inChip = await caret(p);
  await p.keyboard.type('Z'); await tick(p, 400);
  html = (await blockById(p, 't0')).html;
  check('M11 double-click on a chip: no selection inside it, the next key is typed after it', !inChip.inChip && html.includes('{{first_name}}Z,'), { inChip, html });
  const names = await p.evaluate(() => [...document.querySelectorAll('.mc-block[data-id="t0"] .mc-mt')].map((c) => [c.getAttribute('role'), c.getAttribute('aria-label')]));
  check('M11 chip accessible name is the friendly label (role=img, aria-label "Merge tag: …")', names.length === 2 && names.every(([r, l]) => r === 'img' && /^Merge tag: \S/.test(l) && !/[{}]/.test(l)), names);
  check('M11 no page errors', errors.length === 0, errors);
  await ctx.close();
}
// preview: a sample like `javascript:` is never substituted into a URL
{
  const { p, ctx } = await fresh();
  await p.evaluate(() => window.mailcraftEditor.setMergeTags([{ name: 'Evil', value: '{{evil}}', sample: 'javascript:window.__x=5' }, { name: 'Site', value: '{{site}}', sample: 'https://site.test' }, { name: 'Id', value: '{{id}}', sample: 'a b&c' }]));
  await p.evaluate(() => window.mailcraftEditor.loadDesign({ ...window.mailcraftEditor.getDesign(), rows: [{ id: 'r', ratios: [1], backgroundColor: '', padding: { top: 0, right: 0, bottom: 0, left: 0 }, stackOnMobile: true, columns: [{ id: 'c', blocks: [
    { id: 'b1', type: 'button', text: 'Evil', href: '{{evil}}', backgroundColor: '#4f46e5', color: '#ffffff', fontSize: 15, borderRadius: 6, innerPaddingY: 12, innerPaddingX: 24, align: 'left', padding: { top: 10, right: 20, bottom: 10, left: 20 } },
    { id: 'b2', type: 'button', text: 'Site', href: '{{site}}', backgroundColor: '#4f46e5', color: '#ffffff', fontSize: 15, borderRadius: 6, innerPaddingY: 12, innerPaddingX: 24, align: 'left', padding: { top: 10, right: 20, bottom: 10, left: 20 } },
    { id: 't', type: 'text', html: '<p><a href="https://x.test/?u={{id}}">link</a></p>', color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left', padding: { top: 10, right: 20, bottom: 10, left: 20 } }] }] }] }));
  await tick(p, 300);
  await p.click('.mc-toolbar [data-action="preview"]'); await tick(p, 500);
  const doc = await p.evaluate(() => document.querySelector('.mc-pv-frame').srcdoc);
  const hrefs = [...doc.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  check('M11 preview samples: javascript: sample keeps the tag, a whole-URL sample is used, a sample inside a URL is encoded', hrefs.includes('{{evil}}') && hrefs.includes('https://site.test') && hrefs.includes('https://x.test/?u=a%20b%26c') && !doc.includes('javascript:'), hrefs);
  await ctx.close();
}

// ---------------------------------------------------------------- M12 the demo offers every tag the starter patterns use (social links from #81)
{
  const { p, ctx } = await fresh();
  const values = await p.evaluate(() => window.mailcraftEditor && [...document.querySelectorAll('.mc-mt-pop [role="option"]')].length);
  await editEnd(p, 't1');
  await p.keyboard.type(' {{'); await tick(p);
  const all = (await picker(p)).options;
  await p.keyboard.type('insta'); await tick(p);
  const f = await picker(p);
  await p.keyboard.press('Enter'); await tick(p, 400);
  const html = (await blockById(p, 't1')).html;
  check('M12 social link tags are offered (instagram_url / x_url / linkedin_url) and insert as tag text', ['{{instagram_url}}', '{{x_url}}', '{{linkedin_url}}'].every((v) => all.includes(v)) && f.options[0] === '{{instagram_url}}' && html.includes('{{instagram_url}}'), { values, n: all.length, f: f.options.slice(0, 3), html });
  await ctx.close();
}

// ---------------------------------------------------------------- M13 button labels show chips (merge-tags-2)
{
  const { p, ctx, errors } = await fresh();
  await p.evaluate(() => { const d = window.mailcraftEditor.getDesign(); const b = d.rows[0].columns[0].blocks.find((x) => x.id === 'b0'); b.text = 'Hi {{first_name}}'; window.mailcraftEditor.loadDesign(d); });
  await tick(p, 300);
  const c = await chips(p, '.mc-block[data-id="b0"]');
  const look = await p.evaluate(() => { const ch = document.querySelector('.mc-block[data-id="b0"] .mc-mt'); const a = ch?.closest('a'); return ch && { color: getComputedStyle(ch).color, aColor: getComputedStyle(a).color, w: ch.getBoundingClientRect().width, label: ch.getAttribute('aria-label') }; });
  const html = await exportHtml(p);
  check('M13 button label: the tag is a chip on the canvas (same color as the label), the export keeps the tag text', c.length === 1 && c[0].v === '{{first_name}}' && look?.color === look?.aColor && look.w > 10 && /^Merge tag: /.test(look.label) && html.includes('Hi {{first_name}}') && !html.includes('data-merge-tag'), { c, look });
  await p.locator('.mc-block[data-id="b0"]').click(); await tick(p, 250);
  const field = await p.evaluate(() => [...document.querySelectorAll('.mc-panel input')].map((i) => i.value).find((v) => v.startsWith('Hi ')) ?? null);
  check('M13 the label field still holds the plain tag text', field === 'Hi {{first_name}}', { field });
  await shot(p, 'm13-button-chip');
  check('M13 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- M14 checks: unknown / unbalanced tags with a one-click fix (merge-tags-2)
{
  const { p, ctx, errors } = await fresh();
  await p.evaluate(() => { const d = window.mailcraftEditor.getDesign(); const blocks = d.rows[0].columns[0].blocks; blocks.find((x) => x.id === 't1').html = '<p style="margin:0">Dear {{frist_name}}, thanks.</p>'; d.body.preheader = 'Hi {{first_name}'; window.mailcraftEditor.loadDesign(d); });
  await tick(p, 700);
  const issues = await p.evaluate(() => window.mailcraftEditor.audit().filter((i) => i.code.startsWith('merge-tag')).map((i) => [i.code, i.fix?.replace ?? null]));
  check('M14 audit reports the misspelled tag and the broken delimiter with fixes', JSON.stringify(issues) === JSON.stringify([['merge-tag-unbalanced', '{{first_name}}'], ['merge-tag-unknown', '{{first_name}}']]), issues);
  await p.click('[data-checks-badge]'); await tick(p, 500);
  const btns = await p.evaluate(() => [...document.querySelectorAll('.mc-ck-apply')].map((b) => b.textContent));
  await shot(p, 'm14-checks-fix');
  await p.locator('.mc-ck-apply[data-fix="merge-tag-unknown"]').click(); await tick(p, 300);
  const after = (await blockById(p, 't1')).html;
  const focusOk = await p.evaluate(() => !!document.activeElement?.closest('.mc-pv'));
  check('M14 "Change to {{first_name}}" fixes the text; focus stays in the dialog', btns.includes('Change to {{first_name}}') && after.includes('Dear {{first_name}},') && focusOk, { btns, after, focusOk });
  await p.locator('.mc-ck-apply[data-fix="merge-tag-unbalanced"]').click(); await tick(p, 300);
  const pre = (await stored(p)).body.preheader;
  const left = await p.evaluate(() => document.querySelectorAll('.mc-ck-apply').length);
  check('M14 the preheader fix applies too and the list has no fix buttons left', pre === 'Hi {{first_name}}' && left === 0, { pre, left });
  await p.keyboard.press('Escape'); await tick(p, 300);
  await p.evaluate(() => window.mailcraftEditor.undo()); await tick(p, 300);
  check('M14 each fix is one undo step', (await stored(p)).body.preheader === 'Hi {{first_name}' && (await blockById(p, 't1')).html.includes('{{first_name}}'), {});
  check('M14 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- M15 other syntaxes in link URLs survive the export; {{x}}javascript: does not (merge-tags-2)
{
  const { p, ctx } = await fresh();
  await p.evaluate(() => { const d = window.mailcraftEditor.getDesign(); const blocks = d.rows[0].columns[0].blocks; blocks.find((x) => x.id === 'b0').href = '*|UNSUB|*'; blocks.find((x) => x.id === 't1').html = '<p><a href="{{site_url}}/blog">blog</a> <a href="{{x}}javascript:alert(1)">bad</a> <a href="%%view_url%%">view</a></p>'; window.mailcraftEditor.loadDesign(d); });
  await tick(p, 300);
  const html = await exportHtml(p);
  check('M15 export keeps *|UNSUB|*, {{site_url}}/blog and %%view_url%% hrefs and drops {{x}}javascript:', html.includes('href="*|UNSUB|*"') && html.includes('href="{{site_url}}/blog"') && html.includes('href="%%view_url%%"') && !html.includes('javascript:'), { hrefs: [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]) });
  await ctx.close();
}

// ---------------------------------------------------------------- M16 #80 review nits: modified arrows do not move the option; Alt+F10 closes the {{ list first
{
  const { p, ctx, errors } = await fresh();
  await editEnd(p, 't1');
  await p.keyboard.type(' {{'); await tick(p);
  const a0 = (await picker(p)).active;
  for (const k of ['Alt+ArrowDown', 'Control+ArrowDown', 'Meta+ArrowDown', 'Alt+ArrowUp']) { await p.keyboard.press(k); await tick(p, 60); }
  const a1 = await picker(p);
  await p.keyboard.press('ArrowDown'); await tick(p, 60);
  const a2 = (await picker(p)).active;
  check('M16 Alt / Ctrl / Meta + arrows never move the option (plain ArrowDown still does)', a1.open ? a1.active === a0 && a2 !== a0 : a0 !== null, { a0, a1, a2 });
  // fresh list, then Alt+F10
  await p.keyboard.press('Escape'); await tick(p, 60);
  await p.keyboard.type(' {{'); await tick(p);
  const before = (await picker(p)).open;
  await p.keyboard.press('Alt+F10'); await tick(p, 200);
  const after = await picker(p);
  const st = await p.evaluate(() => ({ tt: document.activeElement?.closest('.mc-tt') ? true : false, owner: document.querySelector('.mc-block[data-id="t1"] [data-editable]')?.getAttribute('aria-expanded') }));
  const html = (await blockById(p, 't1')).html;
  check('M16 Alt+F10 closes the {{ list (typed text kept) and moves focus into the text toolbar', before && !after.open && st.tt && st.owner !== 'true' && html.includes('{{'), { before, after: after.open, st, html });
  check('M16 no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- M17 with the demo's autosave on (the default since #92)
{
  const { p, ctx, errors } = await fresh('?autosave=1');
  await editEnd(p, 't1');
  await p.keyboard.type(' {{'); await tick(p, 250);
  await p.keyboard.press('Enter'); await tick(p, 300);
  const html = await p.evaluate(() => window.mailcraftEditor.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((x) => x.id === 't1').html);
  check('M17 autosave on: {{ + Enter stores a raw tag in the design', /\{\{[a-z_]+\}\}/.test(html) && !html.includes('mc-mt'), html);
  check('M17 autosave on: the export keeps it', /\{\{[a-z_]+\}\}/.test(await exportHtml(p)));
  check('M17 no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
writeFileSync(`${OUT}/results.jsonl`, log.map((l) => JSON.stringify(l)).join('\n') + '\n');
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);

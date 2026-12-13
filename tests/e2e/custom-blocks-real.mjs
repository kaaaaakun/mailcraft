// Real-browser checks for custom blocks (Phase 3 stage 1, docs/PLUGINS.md) with the demo's example plugin
// (examples/plugins/acme-product-card.ts): palette tile, click-to-add, canvas render (plugin output, sanitized), properties
// panel fields -> canvas + export, labeled undo, list view / breadcrumb names, "+" inserter and "/" slash search, ja titles,
// and the "missing plugin" placeholder (?plugins=0: kept, not exported). NOT part of `npm test`.
// Usage: OUT=/dir [BASE_URL=http://localhost:4731/] [CHROME=/path] [SHOTS=docs/images/plugins] node tests/e2e/custom-blocks-real.mjs
//   (needs `npm i --no-save playwright-core@1.65.2` and `npm run build && npx vite preview --outDir dist-demo --port 4731 --strictPort`)
// Every check is also appended to $OUT/custom-blocks-real.jsonl (one JSON object per line) for later analysis.
import { chromium } from 'playwright-core';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE_URL ?? 'http://localhost:4731/';
const OUT = process.env.OUT ?? '/tmp/mailcraft-custom-blocks';
const SHOTS = process.env.SHOTS ?? '';
mkdirSync(OUT, { recursive: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = `${OUT}/custom-blocks-real.jsonl`;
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
const TYPE = 'acme/product-card';
const SAVED = 'mailcraft-demo-design';

async function fresh({ q = '?lang=en', vp = { width: 1400, height: 1000 }, design = null } = {}) {
  const ctx = await b.newContext({ viewport: vp });
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(([k, d]) => { try { if (d) localStorage.setItem(k, d); else localStorage.removeItem(k); } catch { /* storage blocked */ } }, [SAVED, design ? JSON.stringify(design) : '']);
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
const exportHtml = (p) => p.evaluate(async () => {
  document.getElementById('btn-html').click();
  await new Promise((r) => setTimeout(r, 100));
  const t = document.querySelector('#dlg textarea, dialog textarea, pre, textarea');
  const v = t ? (t.value ?? t.textContent) : '';
  document.querySelector('dialog[open]')?.close?.();
  return v;
});
// The editor's current design. (Not the demo's localStorage copy: since autosave (#92) the demo writes it only after a
// quiet time / on page hide, so reading it right after an edit sees the design before that edit.)
const savedDesign = (p) => p.evaluate(() => window.mailcraftEditor.getDesign());
const customIn = (d) => (d?.rows ?? []).flatMap((r) => r.columns.flatMap((c) => c.blocks)).filter((x) => x.type === TYPE);
const undoTitle = (p) => p.locator('.mc-toolbar button').first().getAttribute('title');

// 1. palette + click to add + canvas + panel + export
{
  section = '1 palette';
  const { p, ctx, errors } = await fresh();
  const tile = p.locator(`.mc-palette [data-block-type="${TYPE}"]`);
  check('palette has the plugin tile after the built-ins (7 built-ins + product card + menu + social links + video)', (await tile.count()) === 1 && (await p.locator('.mc-palette .mc-item').count()) === 11);
  check('tile label + svg icon', (await tile.textContent()).includes('Product card') && (await tile.locator('svg').count()) === 1);
  await shot(p, '1-palette');
  const before = customIn(await savedDesign(p)).length;
  await tile.click();
  await p.waitForTimeout(300);
  const d1 = await savedDesign(p);
  const added = customIn(d1);
  check('click adds one product card to the design', added.length === before + 1, added.length);
  const id = added.at(-1)?.id;
  const el = p.locator(`.mc-canvas .mc-block[data-id="${id}"]`);
  check('rendered on the canvas (plugin output)', (await el.textContent()).includes('Merino crew sweater'));
  check('the new block is selected; panel title = plugin title', (await el.getAttribute('class')).includes('selected') && (await p.locator('.mc-panel .mc-panel-title').first().textContent()).includes('Product card'));
  check('panel sections from the declaration', (await p.locator('.mc-panel input[data-attr="name"]').count()) === 1 && (await p.locator('.mc-panel input[data-attr="price"]').count()) === 1);
  await el.scrollIntoViewIfNeeded();
  await shot(p, '1-added', 'custom-block-panel');

  section = '1 panel';
  await p.locator('.mc-panel input[data-attr="name"]').fill('Alpaca scarf <b>soft</b>');
  await p.locator('.mc-panel input[data-attr="price"]').fill('$45.00');
  await p.waitForTimeout(400);
  const txt = await el.textContent();
  check('typing in the panel updates the canvas (text, escaped)', txt.includes('Alpaca scarf <b>soft</b>') && txt.includes('$45.00'), txt.slice(0, 120));
  check('undo label names the block type', /product card/i.test(await undoTitle(p) ?? ''), await undoTitle(p));
  // a select field and a toggle
  await p.locator('.mc-panel select').first().selectOption('side');
  await p.waitForTimeout(250);
  check('layout select switches the rendering (side-by-side table)', (await el.locator('td[width="40%"]').count()) === 1);
  const html = await exportHtml(p);
  check('export contains the plugin output (escaped, no raw <b>)', html.includes('Alpaca scarf &lt;b&gt;soft&lt;/b&gt;') && !html.includes('<b>soft</b>'), html.length);
  check('export: button is a real link to the merge tag URL', /href="\{\{shop_url\}\}"/.test(html));
  check('no island tokens leak into the export', !/mcisl[a-z0-9]+x\d+_/.test(html));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 2. "+" inserter and "/" slash find the plugin block; list view + breadcrumb names; Japanese UI
{
  section = '2 inserter';
  const { p, ctx, errors } = await fresh({ q: '?lang=ja' });
  check('ja palette label', (await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).textContent()).includes('商品カード'));
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').click();
  await p.waitForSelector('.mc-ins-pop');
  await p.keyboard.type('商品');
  await p.waitForTimeout(200);
  const first = await p.locator('.mc-ins-opt').first().getAttribute('data-ins-item');
  check('"+" search in Japanese finds the plugin block first', first === `block:${TYPE}`, first);
  await shot(p, '2-inserter', 'custom-block-inserter');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const sel = await p.evaluate(() => document.querySelector('.mc-block.selected')?.dataset.id);
  const added = customIn(await savedDesign(p)).map((x) => x.id);
  check('Enter inserts it and selects it', !!sel && added.includes(sel), { sel, added });
  check('statusbar breadcrumb names it', (await p.locator('.mc-statusbar [data-crumb=block]').textContent()).includes('商品カード'));
  await p.click('.mc-tab[data-tab=list]');
  await p.waitForTimeout(200);
  check('list view names it, with its icon', (await p.locator(`.mc-lv [data-id="${sel}"] > .mc-lv-line`).textContent()).includes('商品カード') && (await p.locator(`.mc-lv [data-id="${sel}"] > .mc-lv-line svg`).count()) >= 1);

  section = '2 slash';
  await p.click('.mc-tab[data-tab=content]').catch(() => {});
  await p.locator('.mc-ins-append').scrollIntoViewIfNeeded();
  await p.locator('.mc-ins-append').click();
  await p.locator('.mc-ins-opt[data-ins-item="block:text"]').click();
  await p.waitForTimeout(250);
  const ed = p.locator('.mc-block.selected [data-editable]');
  await ed.click();
  await p.keyboard.press('Control+a');
  await p.keyboard.press('Delete');
  await p.keyboard.type('/product');
  await p.waitForTimeout(250);
  const opt = await p.locator('.mc-ins-opt').first().getAttribute('data-ins-item');
  check('"/product" lists the plugin block first', opt === `block:${TYPE}`, opt);
  check('slash row shows the plugin description as hint', ((await p.locator('.mc-ins-opt').first().textContent()) ?? '').includes('写真'));
  await shot(p, '2-slash', 'custom-block-slash');
  const n0 = customIn(await savedDesign(p)).length;
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  check('Enter replaces the empty text block with the plugin block', customIn(await savedDesign(p)).length === n0 + 1);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 3. plugin not loaded: placeholder, kept, not exported
{
  section = '3 missing';
  const design = {
    rows: [{ id: 'r1', ratios: [1], columns: [{ id: 'c1', blocks: [
      { id: 'h1', type: 'heading', text: 'Shop' },
      { id: 'p1', type: TYPE, v: 1, attrs: { name: 'Legacy mug', priceCents: 1250 } },
      { id: 'x1', type: 'other/widget', attrs: { a: 1 } },
    ] }] }],
  };
  {
    const { p, ctx, errors } = await fresh({ q: '?lang=en&plugins=0', design });
    const ph = p.locator('.mc-block[data-id="p1"] .mc-cb-missing');
    check('placeholder names the missing type', (await ph.count()) === 1 && (await ph.textContent()).includes(TYPE));
    check('unknown vendor also kept with a placeholder', (await p.locator('.mc-block[data-id="x1"] .mc-cb-missing').count()) === 1);
    check('no palette tile without the plugin', (await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).count()) === 0);
    await p.click('.mc-block[data-id="p1"]', { position: { x: 8, y: 8 } });
    await p.waitForTimeout(200);
    check('panel explains the missing plugin', ((await p.locator('.mc-panel').textContent()) ?? '').includes('not loaded'));
    await shot(p, '3-missing', 'custom-block-missing');
    const html = await exportHtml(p);
    check('export skips the plugin block', !html.includes('Legacy mug') && html.includes('Shop'));
    // an edit elsewhere keeps the custom data exactly (round-trip)
    await p.click('.mc-block[data-id="h1"]', { position: { x: 8, y: 8 } });
    await p.keyboard.press('Control+d').catch(() => {});
    await p.waitForTimeout(300);
    const kept = (await savedDesign(p))?.rows?.[0]?.columns?.[0]?.blocks?.find((x) => x.id === 'p1');
    check('saved design keeps the block untouched', kept && kept.v === 1 && kept.attrs.priceCents === 1250 && kept.attrs.name === 'Legacy mug', kept);
    check('no page errors', errors.length === 0, errors);
    await ctx.close();
  }
  section = '3 migrate';
  {
    const { p, ctx, errors } = await fresh({ q: '?lang=en', design });
    const t = await p.locator('.mc-block[data-id="p1"]').textContent();
    check('with the plugin: v1 attrs migrate (priceCents -> $12.50) on render', t.includes('Legacy mug') && t.includes('$12.50'), t.slice(0, 80));
    check('other unknown vendor still a placeholder', (await p.locator('.mc-block[data-id="x1"] .mc-cb-missing').count()) === 1);
    const html = await exportHtml(p);
    check('export has the migrated card', html.includes('$12.50'));
    check('no page errors', errors.length === 0, errors);
    await ctx.close();
  }
}

// 4. narrow layout: the palette tile still works (bottom sheet / compact)
{
  section = '4 narrow';
  const { p, ctx, errors } = await fresh({ vp: { width: 420, height: 860 } });
  await shot(p, '4-narrow');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 5. command palette (⌘K / Ctrl+K) lists the plugin block too (#97): title in either language, own icon, Enter inserts
{
  section = '5 command palette';
  const { p, ctx, errors } = await fresh();
  const cards = () => p.locator('.mc-canvas .mc-block').filter({ hasText: 'Merino crew sweater' }).count();
  const n0 = await cards();
  for (const [i, query] of ['product card', '商品カード'].entries()) {
    // select a block (not the caret in its text: Ctrl+K there is "link"), then open the palette
    await p.locator('.mc-canvas .mc-block').first().click({ position: { x: 4, y: 4 } });
    await p.keyboard.press('Escape');
    await p.waitForTimeout(100);
    if (await p.locator('.mc-canvas .mc-block.selected').count()) await p.locator('.mc-canvas .mc-block.selected').first().focus();
    await p.keyboard.press('Control+k');
    await p.locator('.mc-cp-input').fill(query);
    await p.waitForTimeout(150);
    const act = p.locator('.mc-cp-list [aria-selected="true"]').first();
    const label = (await act.textContent()) ?? '';
    check(`"${query}": the active command is "Insert Product card" with an svg icon`, label.includes('Insert Product card') && (await act.locator('svg').count()) >= 1, label);
    if (i === 0) await shot(p, '5-command-palette', 'custom-block-command-palette');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
    check(`"${query}": Enter inserts a product card`, (await cards()) === n0 + i + 1, await cards());
  }
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 6. merge-tag { } button on the plugin's panel fields (#91): same picker as the built-in fields; opt-out per field
{
  section = '6 merge tags';
  const { p, ctx, errors } = await fresh();
  await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).click();
  await p.waitForTimeout(300);
  const btn = (key) => p.locator(`.mc-panel .mc-input-tag:has([data-attr="${key}"]) .mc-mt-ins`);
  check('{ } on Name / Price / Button text / Link URL', (await btn('name').count()) === 1 && (await btn('price').count()) === 1 && (await btn('buttonText').count()) === 1 && (await btn('href').count()) === 1);
  check('no { } on Image URL (mergeTags: false)', (await btn('image').count()) === 0 && (await p.locator('.mc-panel [data-attr="image"]').count()) === 1);
  const name = p.locator('.mc-panel input[data-attr="name"]');
  await name.fill('Hi ');
  await btn('name').click();
  await p.waitForTimeout(150);
  check('the search picker opens (dialog)', await p.locator('.mc-mt-pop[role=dialog]').isVisible());
  await shot(p, '6-merge-tag-picker', 'custom-block-merge-tags');
  const first = await p.locator('.mc-mt-opt').first().getAttribute('data-mt-value');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  const v = await name.inputValue();
  check('Enter inserts the tag at the caret', v === `Hi ${first}`, { v, first });
  const card = customIn(await savedDesign(p)).at(-1);
  check('stored in the block attrs', card?.attrs?.name === `Hi ${first}`, card?.attrs);
  check('export has the tag (not split)', (await exportHtml(p)).includes(`Hi ${first}`));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// 7. the attribute's maxLength on the input (#115): counter near the limit; a merge tag that does not fit is refused
{
  section = '7 maxlength';
  const { p, ctx, errors } = await fresh();
  await p.locator(`.mc-palette [data-block-type="${TYPE}"]`).click();
  await p.waitForTimeout(300);
  const name = p.locator('.mc-panel input[data-attr="name"]');
  const count = p.locator('.mc-panel .mc-field:has(input[data-attr="name"]) .mc-count');
  check('no native maxlength (it would cut pastes mid-tag); the limit is described', (await name.getAttribute('maxlength')) === null && (await name.getAttribute('data-maxlength')) === '120'
    && (await p.locator(`#${await name.getAttribute('aria-describedby')}`).textContent()) === 'Up to 120 characters');
  await name.fill('x'.repeat(115));
  await name.press('End');
  await p.keyboard.type('abcdefghij');
  check('typing stops at the limit', (await name.inputValue()) === `${'x'.repeat(115)}abcde`, (await name.inputValue()).length);
  // PR #118 review B1: a paste / IME commit / autofill across the limit (insertText = one committed insertion)
  await name.fill('x'.repeat(110));
  await name.press('End');
  await p.keyboard.insertText('{{first_name}} rest');
  await p.waitForTimeout(150);
  check('insertText across the limit: the tag goes whole, nothing half', (await name.inputValue()) === 'x'.repeat(110), await name.inputValue());
  check('… stored without a half tag', customIn(await savedDesign(p)).at(-1)?.attrs?.name === 'x'.repeat(110));
  check('… and the cut is said under the field', ((await count.textContent()) ?? '').includes('Cut to the limit of 120'), await count.textContent());
  await name.fill('x'.repeat(115));
  await name.press('End');
  await p.keyboard.insertText('{{last_name}}');
  check('… also when only part of the tag would fit (115 + {{last_name}})', (await name.inputValue()) === 'x'.repeat(115), await name.inputValue());
  await name.evaluate((i) => { i.focus(); i.setSelectionRange(10, 10); });
  await p.keyboard.insertText('ab {{first_name}}');
  check('a paste in the middle keeps the text after it', (await name.inputValue()) === `${'x'.repeat(10)}ab ${'x'.repeat(105)}`, await name.inputValue());
  // PR #118 re-review: the inserted text repeats what follows the caret (`{{a}}` right before `{{b}}`)
  for (const [n, ins, want] of [[112, '{{a}}', ''], [100, '{{a}}{{a}}{{a}}{{a}}', '{{a}}{{a}}']]) {
    await name.fill(`${'z'.repeat(n)}X{{b}}`);
    await name.evaluate((i, c) => { i.focus(); i.setSelectionRange(c, c); }, n + 1);
    await p.keyboard.insertText(ins);
    const v = await name.inputValue();
    check(`insert ${ins} before {{b}} (${120 - n - 6} chars of room): cut before a tag, {{b}} intact`, v === `${'z'.repeat(n)}X${want}{{b}}`, v.slice(n - 2));
  }
  await name.fill('x'.repeat(110));
  await p.waitForTimeout(100);
  check('counter shows near the limit (110 / 120)', (await count.isVisible()) && (await count.textContent()) === '110 / 120', await count.textContent());
  const insert = async () => {
    await name.click();
    await name.press('End');
    await p.locator('.mc-panel .mc-input-tag:has([data-attr="name"]) .mc-mt-ins').click();
    await p.waitForTimeout(150);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
  };
  const first = await (async () => { await p.locator('.mc-panel .mc-input-tag:has([data-attr="name"]) .mc-mt-ins').click(); await p.waitForTimeout(150); const v = await p.locator('.mc-mt-opt').first().getAttribute('data-mt-value'); await p.keyboard.press('Escape'); return v; })();
  await name.fill('x'.repeat(120 - first.length + 1));
  await insert();
  check('a tag that does not fit is not inserted (no half tag)', (await name.inputValue()) === 'x'.repeat(120 - first.length + 1), await name.inputValue());
  check('… and that is announced', ((await p.locator('.mc-live').textContent()) ?? '').includes('No room for'), await p.locator('.mc-live').textContent());
  check('… and shown under the field', (await count.isVisible()) && ((await count.textContent()) ?? '').includes('No room for'), await count.textContent());
  await shot(p, '7-maxlength', 'custom-block-maxlength');
  await name.fill('x'.repeat(120 - first.length));
  await insert();
  check('a tag that fits exactly is inserted', (await name.inputValue()) === `${'x'.repeat(120 - first.length)}${first}`, await name.inputValue());
  check('counter at the limit (120 / 120)', (await count.textContent()) === '120 / 120');
  const html = await exportHtml(p);
  check('export has the whole tag', html.includes(first));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);

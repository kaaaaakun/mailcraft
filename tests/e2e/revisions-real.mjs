// Real-browser checks for autosave, draft recovery and saved versions (ROADMAP 1-9): the status in the status bar, the
// recovery banner after a "crash", the Versions dialog (save / preview / restore = one undo step / delete), the 390px
// bottom sheet (en, ja + dark), persistence (demo localStorage), and the embed proxy (hooks in the host, editor in an
// iframe). NOT part of `npm test`.
// Usage: npm run build && npm run build:lib && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/revisions] node tests/e2e/revisions-real.mjs
// Starts a static server on the repo root at http://localhost:4631. Every check is appended to $OUT/revisions-real.jsonl.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4631);
const OUT = process.env.OUT ?? '/tmp/mailcraft-revisions'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'revisions-real.jsonl'); writeFileSync(LOG, '');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = await new Promise((res) => {
  const s = createServer((req, rsp) => {
    let f = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, ''));
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!f.startsWith(ROOT) || !existsSync(f)) { rsp.writeHead(404); return rsp.end(); }
    rsp.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    rsp.end(readFileSync(f));
  });
  s.listen(PORT, 'localhost', () => res(s));
});
const BASE = `http://localhost:${PORT}`;
const exe = process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe });
let fails = 0;
let section = '';
const check = (name, ok, info = '') => {
  console.log(ok ? 'PASS' : 'FAIL', `[${section}]`, name, info === '' ? '' : JSON.stringify(info));
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), section, name, ok: !!ok, info }) + '\n');
  if (!ok) fails++;
};
const shot = async (p, n) => { await p.waitForTimeout(300); await p.screenshot({ path: `${OUT}/${n}.png` }); if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
async function fresh({ vp = { width: 1400, height: 900 }, q = '?lang=en', touch = false, ctx = null, init = null } = {}) {
  const c = ctx ?? await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, locale: 'en-US' });
  const p = await c.newPage(); p.setDefaultTimeout(6000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  // (init scripts also run in the sandboxed preview frames, where storage throws: guarded)
  if (init) await p.addInitScript(`try { (${init.fn.toString()})(${JSON.stringify(init.arg ?? null)}); } catch { /* sandboxed frame */ }`);
  await p.goto(`${BASE}/dist-demo/index.html${q}`);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(250);
  return { p, ctx: c, errors };
}

const status = (p) => p.evaluate(() => { const s = document.querySelector('.mc-save'); return s ? { state: s.dataset.state, text: s.textContent, hidden: s.hidden } : null; });
const editText = async (p, text) => {
  const id = await p.evaluate(() => window.mailcraftEditor.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.type === 'text').id);
  await p.locator(`.mc-canvas .mc-block[data-id="${id}"]`).click();
  await p.locator('.mc-block.selected [contenteditable=true]').click();
  await p.keyboard.press('End');
  await p.keyboard.type(text);
  await p.locator('.mc-canvas-wrap').click({ position: { x: 10, y: 10 } });
};
const designText = (p) => p.evaluate(() => JSON.stringify(window.mailcraftEditor.getDesign()));

// ---------------------------------------------------------------- 1. autosave status (demo: localStorage)
section = 'autosave';
{
  const { p, ctx, errors } = await fresh({ init: { fn: () => { if (!sessionStorage.getItem('x')) { localStorage.clear(); sessionStorage.setItem('x', '1'); } }, arg: undefined } });
  check('status hidden before the first change', (await status(p))?.hidden === true, await status(p));
  await editText(p, ' AUTOSAVED');
  const s1 = await status(p);
  check('after an edit: Unsaved changes / Saving…', s1 && !s1.hidden && ['pending', 'saving'].includes(s1.state), s1);
  await p.waitForFunction(() => document.querySelector('.mc-save')?.dataset.state === 'saved', null, { timeout: 5000 });
  const s2 = await status(p);
  check('then "Saved hh:mm"', /^Saved /.test(s2.text), s2);
  const draft = await p.evaluate(() => localStorage.getItem('mailcraft-demo-draft'));
  check('the idle save wrote the demo draft', !!draft && draft.includes('AUTOSAVED'));
  await shot(p, '01-saved-status');
  await p.evaluate(() => window.mailcraftEditor.saveNow());
  check('saveNow (manual) promotes it to the saved design and clears the draft', await p.evaluate(() => !localStorage.getItem('mailcraft-demo-draft') && localStorage.getItem('mailcraft-demo-design').includes('AUTOSAVED')));
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. draft recovery after a "crash"
section = 'recovery';
for (const [lang, dark] of [['en', false], ['ja', true]]) {
  const seed = () => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); } };
  const { p, ctx, errors } = await fresh({ q: `?lang=${lang}${dark ? '&mode=dark' : ''}`, init: { fn: seed, arg: undefined } });
  // build the draft from the current design + a change, store it, reload
  await p.evaluate(() => {
    const d = window.mailcraftEditor.getDesign();
    d.body.preheader = 'RECOVERED DRAFT';
    localStorage.setItem('mailcraft-demo-draft', JSON.stringify({ design: d, savedAt: Date.now() - 5 * 60_000 }));
  });
  await p.reload();
  await p.waitForSelector('.mc-draft');
  const banner = await p.evaluate(() => { const b = document.querySelector('.mc-draft'); return { role: b.getAttribute('role'), text: b.textContent, above: b.nextElementSibling?.classList.contains('mc-canvas-wrap') }; });
  check(`${lang}: banner offers the draft (region above the canvas)`, banner.role === 'region' && banner.above, banner);
  await shot(p, `02-draft-banner-${lang}${dark ? '-dark' : ''}`);
  await p.click('[data-action="draft-restore"]');
  await p.waitForTimeout(200);
  check(`${lang}: Restore applies the draft`, (await designText(p)).includes('RECOVERED DRAFT'));
  check(`${lang}: banner gone, focus not lost`, await p.evaluate(() => !document.querySelector('.mc-draft') && document.activeElement !== document.body));
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(200);
  check(`${lang}: one undo step reverts it`, !(await designText(p)).includes('RECOVERED DRAFT'));
  check(`${lang}: no page errors`, errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. versions dialog (desktop, keyboard)
section = 'versions';
{
  const { p, ctx, errors } = await fresh({ init: { fn: () => { if (!sessionStorage.getItem('x')) { localStorage.clear(); sessionStorage.setItem('x', '1'); } }, arg: undefined } });
  await p.click('[data-action=history]');
  await p.click('[data-action=versions]');
  await p.waitForSelector('.mc-rv');
  check('opens from History → Versions… (empty state)', (await p.locator('.mc-rv').textContent()).length > 0);
  await p.click('[data-action="save-version"]');
  await p.fill('.mc-rv-input', 'Before launch');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.mc-rv-item');
  check('Save version lists it', (await p.locator('.mc-rv-name').allTextContents())[0] === 'Before launch');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.mc-rv', { state: 'detached' });
  await editText(p, ' AFTER');
  await p.evaluate(() => window.mailcraftEditor.openRevisions());
  await p.waitForSelector('.mc-rv-item');
  await p.click('[data-action="save-version"]');
  await p.fill('.mc-rv-input', 'With AFTER');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelectorAll('.mc-rv-item').length === 2);
  await p.locator('.mc-rv-item').first().focus();
  await p.keyboard.press('ArrowDown');
  await p.waitForTimeout(500);
  const pane = await p.evaluate(() => ({ sel: document.querySelector('.mc-rv-item[aria-selected=true] .mc-rv-name')?.textContent, sandbox: document.querySelector('.mc-gl-pane iframe')?.getAttribute('sandbox'), after: (document.querySelector('.mc-gl-pane iframe')?.getAttribute('srcdoc') ?? '').includes('AFTER') }));
  check('arrow keys select; preview is a sandboxed frame of that version', pane.sel === 'Before launch' && pane.sandbox === '' && !pane.after, pane);
  await shot(p, '03-versions-dialog');
  let trapped = true;
  for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); trapped &&= await p.evaluate(() => !!document.activeElement?.closest('.mc-rv')); }
  check('Tab stays in the dialog', trapped);
  await p.click('[data-action="restore"]');
  await p.waitForSelector('.mc-rv', { state: 'detached' });
  check('Restore applies the version', !(await designText(p)).includes('AFTER'));
  const label = await p.evaluate(() => window.mailcraftEditor.getHistory().entries.at(-1).label);
  check('… as one undo step labelled with the version', label === 'Restore version: Before launch', label);
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(200);
  check('undo brings the edit back', (await designText(p)).includes('AFTER'));
  await p.evaluate(() => window.mailcraftEditor.openRevisions());
  await p.waitForSelector('.mc-rv-item');
  await p.click('[data-action="delete"]');
  await p.waitForSelector('.mc-gl-confirm');
  await shot(p, '04-delete-confirm');
  await p.click('[data-action="delete-yes"]');
  await p.waitForFunction(() => document.querySelectorAll('.mc-rv-item').length === 1);
  check('delete (confirmed) removes one', true);
  await p.reload();
  await p.waitForSelector('.mc-root');
  await p.evaluate(() => window.mailcraftEditor.openRevisions());
  await p.waitForSelector('.mc-rv-item');
  check('versions persist in the demo (localStorage)', (await p.locator('.mc-rv-item').count()) === 1);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3b. the demo keeps the latest work across a reload
// (an edit, then a reload before the 1.5 s idle save: the page-hide save writes the saved design; no draft banner)
section = 'reload';
{
  const { p, ctx, errors } = await fresh({ init: { fn: () => { if (sessionStorage.getItem('r')) return; sessionStorage.setItem('r', '1'); localStorage.clear(); }, arg: undefined } });
  const count = () => p.evaluate(() => window.mailcraftEditor.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).length);
  const n0 = await count();
  await p.click('.mc-palette [data-block-type="divider"]');
  await p.waitForTimeout(200);
  check('an edit is not saved yet (status: unsaved)', await p.evaluate(() => window.mailcraftEditor.getSaveState().status === 'pending'));
  await p.reload();
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(300);
  check('reload right after an edit restores the edit', (await count()) === n0 + 1, { n0, now: await count() });
  check('… with no draft banner to decide', (await p.locator('.mc-draft').count()) === 0);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 4. 390px: bottom sheet, list → detail → back
section = 'sheet';
for (const [lang, dark] of [['en', false], ['ja', true]]) {
  const { p, ctx, errors } = await fresh({ vp: { width: 390, height: 844 }, touch: true, q: `?lang=${lang}${dark ? '&mode=dark' : ''}`, init: { fn: () => {
    if (sessionStorage.getItem('x')) return;
    sessionStorage.setItem('x', '1');
    localStorage.clear();
  }, arg: undefined } });
  await p.evaluate(async () => { const d = window.mailcraftEditor.getDesign(); localStorage.setItem('mailcraft-demo-versions', JSON.stringify([{ id: 'v1', createdAt: Date.now() - 3600_000, label: 'Monday', design: d }, { id: 'v2', createdAt: Date.now() - 60_000, design: d }])); });
  await p.reload();
  await p.waitForSelector('.mc-root');
  await p.evaluate(() => window.mailcraftEditor.openRevisions());
  await p.waitForSelector('.mc-rv-item');
  const r = await p.evaluate(() => { const d = document.querySelector('.mc-rv').getBoundingClientRect(); return { sheet: document.querySelector('.mc-rv').classList.contains('mc-gl-sheet'), left: Math.round(d.left), right: Math.round(d.right), w: innerWidth }; });
  check(`${lang}: a full-width bottom sheet`, r.sheet && r.left <= 1 && r.right >= r.w - 1, r);
  await shot(p, `05-sheet-list-${lang}${dark ? '-dark' : ''}`);
  await p.locator('.mc-rv-item').nth(1).tap();
  await p.waitForTimeout(500);
  check(`${lang}: tap opens the detail with Restore`, await p.locator('[data-action="restore"]').isVisible());
  await shot(p, `06-sheet-detail-${lang}${dark ? '-dark' : ''}`);
  await p.locator('.mc-gl-back').tap();
  await p.waitForTimeout(300);
  check(`${lang}: Back returns to the list`, await p.locator('.mc-rv-item').first().isVisible());
  check(`${lang}: no page errors`, errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 5. embed: hooks in the host, editor in an iframe
section = 'embed';
{
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/examples/embed.html?mode=iframe&revisions=1`);
  await p.waitForFunction(() => window.__log?.some((l) => l.event === 'editor:ready'));
  await p.waitForTimeout(500);
  const logs = () => p.evaluate(() => window.__log.map((l) => l.event));
  check('the frame asks the host for a draft', (await logs()).includes('autosave:recover'));
  await p.evaluate(() => window.editor.saveNow());
  const saved = await p.evaluate(() => window.__log.find((l) => l.event === 'autosave:save'));
  check('saveNow crosses to the host (reason manual)', saved?.reason === 'manual', saved);
  check('save:status reaches the host', (await p.evaluate(() => window.__log.filter((l) => l.event === 'save:status').map((l) => l.status))).includes('saved'));
  await p.evaluate(() => window.editor.openRevisions());
  const fr = p.frameLocator('#editor-container iframe');
  await fr.locator('[data-action="save-version"]').click();
  await fr.locator('.mc-rv-input').fill('From the frame');
  await fr.locator('.mc-rv-input').press('Enter');
  await p.waitForTimeout(600);
  const sv = await p.evaluate(() => window.__log.find((l) => l.event === 'revisions:save'));
  check('Save version crosses to the host adapter', sv?.label === 'From the frame', sv);
  check('the frame lists it', (await fr.locator('.mc-rv-name').allTextContents()).includes('From the frame'));
  await fr.locator('.mc-rv').press('Escape');
  await p.evaluate(() => window.editor.openRevisions()); // reopened: the preview is fetched again
  await p.waitForTimeout(600);
  check('load crosses for the preview', (await logs()).includes('revisions:load'));
  check('… and the preview shows in the frame', (await fr.locator('.mc-gl-pane iframe[sandbox=""]').count()) === 1);
  // host page leaves right after an edit (before the 1.5 s autosave): the host SDK saves the frame's latest design itself
  await fr.locator('.mc-rv').press('Escape');
  await p.evaluate(() => localStorage.removeItem('mailcraft-embed-draft'));
  const blocks0 = await fr.locator('.mc-canvas .mc-block').count();
  await fr.locator('[data-block-type="divider"]').first().click();
  await p.waitForTimeout(600); // design:updated (300 ms) has reached the host; the frame's own idle save (1.5 s) has not run
  await p.goto('about:blank');
  await p.goto(`${BASE}/examples/embed.html?nothing=1`);
  const stored = await p.evaluate(() => { try { return JSON.parse(localStorage.getItem('mailcraft-embed-draft')); } catch { return null; } });
  const n = stored ? stored.design.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).length : -1;
  check('iframe: leaving the host page saves the latest design (host-side pagehide save)', n === blocks0 + 1, { n, blocks0 });
  check("… under the frame's save id for that design (dedupable with the frame's own save, #98)", !!stored && typeof stored.id === 'string' && !stored.id.startsWith('host-'), stored?.id);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

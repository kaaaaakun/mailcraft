// Real-browser checks for "Send test" (ROADMAP 6-4): the toolbar button, the dialog (validation, focus trap, Esc, focus
// return), sending through the demo's mock (normalized recipients, merge tags replaced by samples), the 10 s cooldown,
// recipients kept in memory only, the 390px bottom sheet (en, ja + dark), and the embed proxy (hooks in the host, allowed
// domains). NOT part of `npm test`.
// Usage: npm run build && npm run build:lib && npm i --no-save playwright-core@1.65.2 && OUT=/dir [SHOTS=docs/images/send-test] node tests/e2e/send-test-real.mjs
// Starts a static server on the repo root at http://localhost:4633. Every check is appended to $OUT/send-test-real.jsonl.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT ?? 4633);
const OUT = process.env.OUT ?? '/tmp/mailcraft-send-test'; mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS ?? ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'send-test-real.jsonl'); writeFileSync(LOG, '');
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
async function fresh({ vp = { width: 1400, height: 900 }, q = '?lang=en', touch = false, ctx = null } = {}) {
  const c = ctx ?? await b.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, locale: 'en-US' });
  const p = await c.newPage(); p.setDefaultTimeout(6000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/dist-demo/index.html${q}`);
  await p.waitForSelector('.mc-root');
  await p.waitForTimeout(250);
  return { p, ctx: c, errors };
}

const sent = (p) => p.evaluate(() => window.mailcraftSentTests ?? []);
const dlgInfo = (p) => p.evaluate(() => {
  const d = document.querySelector('.mc-st-dialog');
  return d ? { modal: d.getAttribute('aria-modal'), to: d.querySelector('[data-st=to]').value, subject: d.querySelector('[data-st=subject]').value, samples: d.querySelector('[data-st=samples]')?.checked ?? null, focus: document.activeElement?.dataset.st ?? null, sheet: d.closest('.mc-sec-layer').classList.contains('mc-sec-sheet') } : null;
});

// ---------------------------------------------------------------- 1. desktop: open, validate, send, cooldown, close
section = 'desktop';
{
  const { p, ctx, errors } = await fresh();
  check('toolbar shows "Send test"', await p.locator('[data-action="send-test"]').isVisible());
  await p.click('[data-action="send-test"]');
  await p.waitForSelector('.mc-st-dialog');
  const d = await dlgInfo(p);
  check('dialog: modal, subject from the host, samples on, focus in To', d.modal === 'true' && d.subject.length > 0 && d.samples === true && d.focus === 'to', d);
  await shot(p, '01-dialog');
  await p.fill('[data-st=to]', 'qa@example.com, nope');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(150);
  const err = await p.locator('.mc-sec-err').textContent();
  check('invalid address named in the error (role=alert), nothing sent', err.includes('nope') && (await sent(p)).length === 0, err);
  await shot(p, '02-invalid');
  await p.fill('[data-st=to]', 'qa@example.com, Lead@Example.COM');
  let trapped = true;
  for (let i = 0; i < 10; i++) { await p.keyboard.press('Tab'); trapped &&= await p.evaluate(() => !!document.activeElement?.closest('.mc-st-dialog')); }
  check('Tab stays in the dialog', trapped);
  await p.click('[data-st=send]');
  await p.waitForFunction(() => (window.mailcraftSentTests ?? []).length === 1, null, { timeout: 4000 });
  const s = (await sent(p))[0];
  check('sent: normalized recipients, samples used (no raw {{first_name}})', JSON.stringify(s.to) === '["qa@example.com","Lead@example.com"]' && s.sampleData === true && s.firstName === false, s);
  await p.waitForTimeout(100);
  const after = await p.evaluate(() => ({ status: document.querySelector('.mc-st-status')?.textContent, disabled: document.querySelector('[data-st=send]').disabled, label: document.querySelector('[data-st=send]').textContent }));
  check('"Sent to …" shown; Send is in its cooldown', after.status.includes('qa@example.com') && after.disabled && /\d/.test(after.label), after);
  await shot(p, '03-sent');
  await p.click('[data-st=send]', { force: true });
  await p.waitForTimeout(600);
  check('a second click in the cooldown sends nothing', (await sent(p)).length === 1);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.mc-st-dialog', { state: 'detached' });
  check('Esc closes; focus back on the toolbar button', await p.evaluate(() => document.activeElement?.dataset.action === 'send-test'));
  await p.click('[data-action="send-test"]');
  await p.waitForSelector('.mc-st-dialog');
  check('the session remembers the last recipients (memory only)', (await dlgInfo(p)).to === 'qa@example.com, Lead@example.com');
  const stored = await p.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))).includes('qa@example.com'));
  check('no address written to localStorage', !stored);
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 2. 390px: bottom sheet (en, ja + dark)
section = 'sheet';
for (const [lang, dark] of [['en', false], ['ja', true]]) {
  const { p, ctx, errors } = await fresh({ vp: { width: 390, height: 844 }, touch: true, q: `?lang=${lang}${dark ? '&mode=dark' : ''}` });
  await p.locator('[data-action="send-test"]').tap();
  await p.waitForSelector('.mc-st-dialog');
  const d = await dlgInfo(p);
  const r = await p.evaluate(() => { const b = document.querySelector('.mc-st-dialog').getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), w: innerWidth }; });
  check(`${lang}: bottom sheet, full width`, d.sheet && r.left <= 1 && r.right >= r.w - 1, { d, r });
  await shot(p, `04-sheet-${lang}${dark ? '-dark' : ''}`);
  check(`${lang}: no page errors`, errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------- 3. embed: hooks in the host, editor in an iframe
section = 'embed';
{
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/examples/embed.html?mode=iframe&sendtest=1`);
  await p.waitForFunction(() => window.__log?.some((l) => l.event === 'editor:ready'));
  await p.waitForTimeout(400);
  const fr = p.frameLocator('#editor-container iframe');
  await fr.locator('[data-action="send-test"]').click();
  await fr.locator('.mc-st-dialog').waitFor();
  check('defaults come from the host (proxied)', (await fr.locator('[data-st=to]').inputValue()) === 'me@example.com');
  check('the allowed domains are shown', (await fr.locator('.mc-st-hint').textContent()).includes('example.com'));
  await fr.locator('[data-st=to]').fill('x@evil.org');
  await fr.locator('[data-st=send]').click();
  await p.waitForTimeout(200);
  check('a disallowed domain is refused in the frame', (await fr.locator('.mc-sec-err').textContent()).includes('x@evil.org') && !(await p.evaluate(() => window.__log.some((l) => l.event === 'sendTest:send'))));
  await fr.locator('[data-st=to]').fill('me@example.com');
  await fr.locator('[data-st=send]').click();
  await p.waitForFunction(() => window.__log.some((l) => l.event === 'sendTest:remember'), null, { timeout: 4000 });
  const s = await p.evaluate(() => window.__log.find((l) => l.event === 'sendTest:send'));
  check('send crosses to the host (recipients re-checked there), then rememberRecipients', JSON.stringify(s.to) === '["me@example.com"]' && s.html > 1000 && /^[A-Za-z0-9_-]{8,}$/.test(s.key), s);
  await shot(p, '05-embed');
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
}

await b.close();
server.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS', `(log: ${LOG})`);
process.exit(fails ? 1 : 0);

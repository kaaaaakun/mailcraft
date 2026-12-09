// Screenshots of the exported email HTML (golden outputs) in Chromium at desktop / mobile widths. NOT part of `npm test`.
// Usage: npm i --no-save playwright-core && [OUT=docs/images/export] [CHROME=/path/to/chrome] node tests/e2e/export-shots.mjs
// Reads tests/golden/__output__/*.html (run `npm test` first). Remote images on img.example.com are replaced by local
// placeholder SVGs (size taken from the "-WxH" file name), so the shots are deterministic and need no network.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.env.OUT ?? 'docs/images/export';
const SRC = 'tests/golden/__output__';
// Golden outputs to shoot (ONLY=a,b overrides). Every default entry must exist in tests/golden/__output__.
const ONLY = (process.env.ONLY ?? 'sample-en,multi-column,buttons,images,dark-mode,dark-partial-forced').split(',');
// 700 = desktop reading pane (wider than the 620px stacking breakpoint), 600 = breakpoint side, 375 = phone
const WIDTHS = [700, 600, 375];
mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({
  executablePath: process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell',
});
const placeholder = (url) => {
  const m = /-(\d+)x(\d+)\./.exec(url) ?? [0, 600, 300];
  const [w, h] = [Number(m[1]), Number(m[2])];
  const label = url.split('/').pop().replace(/[^a-z0-9.-]/gi, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#c7d2fe"/><path d="M0 0L${w} ${h}M${w} 0L0 ${h}" stroke="#818cf8" stroke-width="2"/><text x="50%" y="50%" font-family="sans-serif" font-size="${Math.max(12, Math.round(h / 10))}" text-anchor="middle" dominant-baseline="middle" fill="#312e81">${label} (${w}x${h})</text></svg>`;
};
for (const n of ONLY) if (!existsSync(join(SRC, `${n}.html`))) throw new Error(`no golden output ${n}.html`);
const files = readdirSync(SRC).filter((f) => f.endsWith('.html') && ONLY.includes(f.replace(/\.html$/, '')));
for (const f of files) {
  // golden files are pretty-printed (newline before every <tr / <!--[if); undo it to render the exact export output
  const html = readFileSync(join(SRC, f), 'utf8').replace(/\n(?=<tr|<!--\[if)/g, '');
  for (const w of WIDTHS) {
    for (const scheme of f.startsWith('dark') ? ['light', 'dark'] : ['light']) {
      const ctx = await b.newContext({ viewport: { width: w, height: 800 }, colorScheme: scheme });
      const p = await ctx.newPage();
      await p.route('https://img.example.com/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: placeholder(r.request().url()) }));
      await p.route(/^(?!https:\/\/img\.example\.com|about:|data:)/, (r) => r.abort());
      await p.setContent(html, { waitUntil: 'load' });
      const name = `${f.replace(/\.html$/, '')}-${w}${scheme === 'dark' ? '-dark' : ''}.png`;
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await p.screenshot({ path: join(OUT, name), fullPage: true });
      console.log(`${name}${overflow > 0 ? `  WARN horizontal overflow ${overflow}px` : ''}`);
      await ctx.close();
    }
  }
}
await b.close();

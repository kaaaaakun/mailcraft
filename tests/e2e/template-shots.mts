// @ts-nocheck -- run with tsx (Node types are not part of the project)
// Screenshots of every starter template (exported HTML) in Chromium: desktop (640px viewport, 600px email) and phone (375px), light and dark. NOT part of `npm test`.
// Usage: npm i --no-save playwright-core && [OUT=docs/images/templates] [CHROME=/path/to/chrome] npx tsx tests/e2e/template-shots.mts
// Merge tags are replaced by sample values first ({{first_name}} -> "Alex" ...) so the shots look like a real email;
// the templates themselves keep the tags. No network: every request except about:/data: is aborted.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderHtml } from '../../src/core/render.js';
import { starterTemplates } from '../../src/templates/index.js';

const OUT = process.env.OUT ?? 'docs/images/templates';
// English: desktop + mobile, light + dark. Japanese: desktop light only (keeps the committed images small); ALL=1 shoots every variant.
const ALL = process.env.ALL === '1';
const wanted = (lang: string, label: string, scheme: string) => ALL || lang === 'en' || (label === 'desktop' && scheme === 'light');
const SAMPLE: Record<'en' | 'ja', Record<string, string>> = {
  en: {
    first_name: 'Alex', company_name: 'Northwind', company_address: '500 Market Street, San Francisco, CA 94105', email: 'alex@example.com',
    order_number: '#10482', order_date: 'October 3, 2026', shipping_name: 'Alex Morgan', shipping_address: '42 Elm Road, Portland, OR 97205',
    card_last4: '4242', event_address: '88 Harbor Way, San Francisco', request_time: 'October 3, 2026, 9:41 am (UTC)',
    request_device: 'Chrome on macOS', request_location: 'Lisbon, Portugal', reset_url: 'https://northwind.test/reset/7f3a9c',
  },
  ja: {
    first_name: 'さくら', company_name: 'Northwind', company_address: '〒100-0005 東京都千代田区丸の内1-1-1', email: 'sakura@example.com',
    order_number: '#10482', order_date: '2026年10月3日', shipping_name: '佐藤 さくら', shipping_address: '〒150-0001 東京都渋谷区神宮前1-2-3',
    card_last4: '4242', event_address: '東京都港区海岸1-2-3', request_time: '2026年10月3日 9:41(日本時間)',
    request_device: 'macOS の Chrome', request_location: '東京都', reset_url: 'https://northwind.test/reset/7f3a9c',
  },
};

mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({
  executablePath: process.env.CHROME ?? process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell',
});
const index: string[] = [];
for (const t of starterTemplates) {
  for (const lang of ['en', 'ja'] as const) {
    const html = renderHtml(t.create({ locale: lang }), { title: t.name[lang] }).replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (m, k: string) =>
      SAMPLE[lang][k] ?? (k.endsWith('_url') ? 'https://northwind.test' : m),
    );
    // 640 = desktop (the 600px email with room around it; a 600px viewport would hit the <=620px stacking breakpoint), 375 = phone
    for (const [w, label] of [[640, 'desktop'], [375, 'mobile']] as const) {
      for (const scheme of ['light', 'dark'] as const) {
        if (!wanted(lang, label, scheme)) continue;
        const ctx = await b.newContext({ viewport: { width: w, height: 800 }, colorScheme: scheme });
        const p = await ctx.newPage();
        await p.route(/^(?!about:|data:)/, (r) => r.abort());
        await p.setContent(html, { waitUntil: 'load' });
        const name = `${t.id}-${lang}-${label}${scheme === 'dark' ? '-dark' : ''}.png`;
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        await p.screenshot({ path: join(OUT, name), fullPage: true });
        console.log(`${name}${overflow > 0 ? `  WARN horizontal overflow ${overflow}px` : ''}`);
        index.push(name);
        await ctx.close();
      }
    }
  }
}
writeFileSync(join(OUT, 'index.txt'), index.join('\n') + '\n');
await b.close();

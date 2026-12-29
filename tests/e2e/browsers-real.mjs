// NFR-5 (docs/requirements/non-functional.md): add a block, type, export and undo, in Chromium (Chrome and Edge), Firefox and
// WebKit (the engine of Safari; on Linux it only stands in for the real Safari). NOT part of `npm test`.
// Each release of playwright-core brings its own three browsers, so its version decides which browsers run. The two releases to
// check are in browser-versions.json: the last one that is at least 30 months old (NFR-5 promises everything newer), and the newest.
// Usage: npm run build && npm i --no-save playwright-core@<version> && [BROWSERS=chromium,firefox,webkit] node tests/e2e/browsers-real.mjs
//   (needs the browsers of that version, as in the image mcr.microsoft.com/playwright:v<version>-noble; CI: docs/WORKFLOW.md §9)
import * as playwright from 'playwright-core';
import { preview } from 'vite';

const TEXT = 'NFR5こんにちは'; // no space: while typing, browsers differ in when they write one as &nbsp;
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } }); // dist-demo
const base = server.resolvedUrls.local[0];
let fails = 0;

for (const name of (process.env.BROWSERS ?? 'chromium,firefox,webkit').split(',')) {
  let browser;
  try {
    browser = await playwright[name].launch();
    console.log(`${name} ${browser.version()}`);
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(15_000);
    // No network: the images of the sample design must not decide whether this passes.
    await page.route((url) => url.origin !== new URL(base).origin && url.protocol.startsWith('http'), (route) => route.abort());
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const check = (what, ok) => { console.log(ok ? '  PASS' : '  FAIL', what); if (!ok) fails++; };
    const design = () => page.evaluate(() => JSON.stringify(window.mailcraftEditor.getDesign()));
    const exported = async () => {
      await page.click('#btn-html');
      const html = await page.inputValue('#out');
      await page.click('#btn-close');
      return html;
    };

    await page.goto(base);
    const blocks = page.locator('.mc-canvas .mc-block');
    await blocks.first().waitFor();
    const before = await design();
    const count = await blocks.count();

    await page.click('.mc-palette [data-block-type="text"]');
    const added = await design();
    check('a click in the palette adds a block', (await blocks.count()) === count + 1 && added !== before);

    await page.click('.mc-canvas .mc-block.selected [data-editable]');
    await page.keyboard.type(TEXT);
    check('typed text is on the canvas', (await page.innerText('.mc-canvas .mc-block.selected')).includes(TEXT));
    check('typed text is in the design', (await design()).includes(TEXT));

    const html = await exported();
    check('the exported mail is a whole document with the typed text', /^<!doctype html/i.test(html) && html.trimEnd().endsWith('</html>') && html.includes(TEXT));

    await page.click('[data-action="undo"]');
    check('undo takes the typing back', (await design()) === added);
    await page.click('[data-action="undo"]');
    check('undo again takes the block back', (await design()) === before && (await blocks.count()) === count);
    check('the exported mail follows', !(await exported()).includes(TEXT));
    check(`no script error${errors.length ? `: ${errors.join(' / ')}` : ''}`, !errors.length);
  } catch (e) {
    console.log(`  FAIL ${name} stopped: ${e.message}`);
    fails++;
  } finally {
    await browser?.close();
  }
}
await server.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exitCode = fails ? 1 : 0;

// Smoke test of the BUILT `mailcraft/react` (run after `npm run build:lib`): the ESM and CJS files load in plain Node
// (no DOM, like a Next.js / Remix server render) and render the empty container. `npm run check:react-ssr`.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const expected = '<div data-mailcraft-react="" style="display:flex;flex-direction:column;min-height:500px"></div>';
const esm = await import('mailcraft/react');
const cjs = require('mailcraft/react');
for (const [name, mod] of [['esm', esm], ['cjs', cjs]]) {
  const html = renderToString(createElement(mod.MailcraftEditor, {}));
  if (html !== expected) {
    console.error(`react-ssr-smoke: ${name} rendered ${html}`);
    process.exit(1);
  }
}
console.log('react-ssr-smoke: ESM + CJS render on the server without a DOM');

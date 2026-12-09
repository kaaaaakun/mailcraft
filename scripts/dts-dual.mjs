// Post-processes the declarations emitted by `tsc -p tsconfig.build.json` (part of `npm run build:lib`, issue #48):
// 1. Drops side-effect CSS imports (`import './styles/index.css';`) from the .d.ts files. Types do not need them, and
//    TypeScript cannot resolve a .css file from a .d.ts (attw "internal resolution error"; TS 7 also reports TS2882).
// 2. Writes a CommonJS twin `X.d.cts` next to every `X.d.ts`, with relative specifiers `./a.js` -> `./a.cjs`. The package
//    is `"type": "module"`, so a .d.ts is read as ESM; `require` consumers (module/moduleResolution node16 + .cts) need
//    CJS-format declarations, wired through `exports[...].require.types` in package.json.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? 'dist';
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.d.ts')) files.push(p);
  }
})(root);

const CSS_IMPORT = /^import\s+['"][^'"]+\.css['"];?\s*\n/gm;
// from './x.js' | import('./x.js') | import './x.js' -- relative specifiers only
const REL_JS = /((?:from|import)\s*\(?\s*)(['"])(\.{1,2}\/[^'"]*?)\.js\2/g;

let cts = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const esm = src.replace(CSS_IMPORT, '');
  if (esm !== src) writeFileSync(f, esm);
  writeFileSync(f.replace(/\.d\.ts$/, '.d.cts'), esm.replace(REL_JS, (_m, pre, q, path) => `${pre}${q}${path}.cjs${q}`));
  cts++;
}
console.log(`dts-dual: ${files.length} .d.ts processed, ${cts} .d.cts written`);

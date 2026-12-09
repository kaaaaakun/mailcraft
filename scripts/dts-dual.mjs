// Post-processes the declarations emitted by `tsc -p tsconfig.build.json` (part of `npm run build:lib`, issue #48):
// 1. Drops side-effect CSS imports (`import './styles/index.css';`) from the .d.ts files. Types do not need them, and
//    TypeScript cannot resolve a .css file from a .d.ts (attw "internal resolution error"; TS 7 also reports TS2882).
// 2. Writes a CommonJS twin `X.d.cts` next to every `X.d.ts`, with relative specifiers `./a.js` -> `./a.cjs`. The package
//    is `"type": "module"`, so a .d.ts is read as ESM; `require` consumers (module/moduleResolution node16 + .cts) need
//    CJS-format declarations, wired through `exports[...].require.types` in package.json.
// 3. Fails (exit 1) if any relative specifier in the .d.cts output does not end in .cjs.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CSS_IMPORT = /^import\s+['"][^'"]+\.css['"];?\s*\n/gm;
// from './x.js' | import('./x.js') | import './x.js' -- relative specifiers only
const REL_JS = /((?:from|import)\s*\(?\s*)(['"])(\.{1,2}\/[^'"]*?)\.js\2/g;
// Every relative specifier left in a .d.cts (from / import / import() / export … from) must point at a .cjs twin:
// an extensionless './a', a './a.ts' or a './a.json' would resolve to ESM declarations or fail under node16 (PR #51 review).
const REL_ANY = /(?:from|import)\s*\(?\s*(['"])(\.{1,2}\/[^'"]*)\1/g;

/** One .d.ts → the cleaned .d.ts, its .d.cts twin and the relative specifiers of the twin that do not end in .cjs. */
export function dualDts(src) {
  const dts = src.replace(CSS_IMPORT, '');
  const cts = dts.replace(REL_JS, (_m, pre, q, path) => `${pre}${q}${path}.cjs${q}`);
  const bad = [...cts.matchAll(REL_ANY)].map((m) => m[2]).filter((s) => !s.endsWith('.cjs'));
  return { dts, cts, bad };
}

function main(root) {
  const files = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.d.ts')) files.push(p);
    }
  })(root);
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    const r = dualDts(src);
    if (r.dts !== src) writeFileSync(f, r.dts);
    const out = f.replace(/\.d\.ts$/, '.d.cts');
    writeFileSync(out, r.cts);
    for (const s of r.bad) bad.push(`${out}: '${s}'`);
  }
  if (bad.length) {
    console.error(`dts-dual: ${bad.length} relative specifier(s) in .d.cts output do not end in .cjs:\n  ${bad.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`dts-dual: ${files.length} .d.ts processed, ${files.length} .d.cts written`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv[2] ?? 'dist');

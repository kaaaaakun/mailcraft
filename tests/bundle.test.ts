// @vitest-environment node
/**
 * Tree-shaking regression test (PR #34 review): apps that only render or only embed the editor must not ship the
 * starter-template copy. Bundles small entries from the sources with Vite (Rolldown) + minify and looks for template text.
 * Also a size budget for the renderHtml-only bundle (PR #39 review, gzip since issue #59): the block registry must not
 * pull editor-only data (panel declarations, JSON Schema text) into server-side renderers (see RENDER_ONLY_GZIP_BASELINE).
 */
import { describe, expect, it } from 'vitest';
import { build, minifySync, type Plugin } from 'vite';
import * as blocksEntry from '../src/blocks';

async function gzipSize(s: string): Promise<number> {
  const stream = new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'));
  return (await new Response(stream).arrayBuffer()).byteLength;
}

const root = new URL('..', import.meta.url).pathname;
async function bundle(entry: string): Promise<string> {
  const out = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { write: false, minify: true, lib: { entry: `${root}tests/fixtures/bundle/${entry}.ts`, formats: ['es'], fileName: entry } },
  });
  const res = (Array.isArray(out) ? out[0] : out) as { output: { type: string; code?: string }[] };
  return res.output.filter((o) => o.type === 'chunk').map((o) => o.code ?? '').join('\n');
}

// One phrase per template (en) + the sample's hero.
const COPY = ['Reset your password', 'Welcome aboard', 'How small teams plan calmer sprints', 'A little thank-you', 'Product Night 2026', 'Thanks for your order', 'We miss you', 'The autumn collection is here'];

describe('bundle size: starter templates tree-shake', () => {
  it('renderHtml only: no template copy', async () => {
    const code = await bundle('render-only');
    for (const c of COPY) expect(code, c).not.toContain(c);
  }, 60_000);

  // Size budget for the renderHtml-only bundle, in gzip bytes of really minified code (issue #59). Vite's lib `es` output
  // keeps whitespace / indentation even with `minify: true`, and Rolldown adds a cwd-relative `// <module path>` comment
  // per module, so raw bytes overstate changes (PR #54: +4,693 B raw was +1,410 B gzip). The code is therefore
  // path-comment-stripped, minified again with Vite's own `minifySync` (Oxc; compress + mangle, like esbuild / terser)
  // and gzipped with the platform `CompressionStream('gzip')` (default level, so ~zlib -6).
  //
  // Re-measure: `npx vitest run tests/bundle.test.ts` prints `render-only: … B minified, … B gzip` (stdout; also the
  // assertion message when it fails); take the value on
  // the commit you baseline against (from the repo root), and note the reason below. Raise it only on purpose (a
  // renderer feature), never because editor-only data (panel declarations, schema text, templates) leaked in; the content
  // checks below catch those too. Re-measure when bumping Vite / Rolldown / Oxc.
  //
  // Baseline = main 9370a5b: 35,450 B minified / 13,313 B gzip (after #54, which brought in core/color.ts for the
  // painted-luminance dark defaults). Issue #59 (`inherits` + per-block `inheritsColor`) adds ~250 B gzip, within the
  // tolerance (13,559 B at 2c8dd82 + #60).
  //
  // #82 alone (before #74; the 3 % tolerance was used up: 2 B left): main 847a7b6 and 1fae9a9 (#68) measure 13,597 B gzip; #82 adds
  // F12 `ImageBlock.assetId` (`optStr` reader + its message, +113 B) and the control / bidi-override check that keeps
  // the normalizer, the JSON Schema `pattern` and the editor's `cleanAssetId` in agreement (+14 B) = 36,546 B minified /
  // 13,724 B gzip. Since 13,313: #59 `inherits` ~+250 B, later render fixes to 13,597, #82 +127 B. The content checks
  // below (no panel declarations / schema text) are unchanged and still pass.
  //
  // Re-baselined in PR #74 (issue #70, long URLs / words): render/wrap.ts scans each block's output and wraps only the long
  // unbroken runs in a break-all span (a cell-wide `overflow-wrap:anywhere` would be smaller but broke amounts / merge tags
  // in narrow two-column rows, see the PR review), with a linear scanner (no regex backtracking on unclosed markup).
  // Measured on main 1fae9a9 + this PR: 37,326 B minified / 14,127 B gzip (main alone: 36,208 B / 13,597 B, so +530 B gzip).
  //
  // Re-baselined on purpose (PR #62, Phase 3 custom blocks): the render path keeps plugin blocks ("vendor/name") in
  // normalizeDesign and hands them to `opts.blocks` in render / plain text / audit / `inherits`; the plugin machinery
  // itself (`defineBlocks`, ctx helpers, island builder, icon parser) is NOT in this bundle (checked below).
  // Measured on main 1a13180 + this PR: 37,709 B minified / 14,291 B gzip (main alone: 37,326 B / 14,127 B, so +164 B gzip).
  //
  // Re-measured on the merged tree (main 88352ba with #74 + #62, plus #82): 38,047 B minified / 14,421 B gzip = main's
  // 14,291 B + #82's ImageBlock.assetId reader and the control / bidi check (+130 B gzip).
  // #94 / #96 (PR #95): merge tags atomic in wrap.ts (presets, `{{{x}}}`, `{{{{raw}}}}`, custom delimiters via
  // `mergeTagSyntax`, found with indexOf), no unbounded regex loops: main bd9605e 38,047 B / 14,421 B gzip -> 39,061 B / 14,781 B (+360 B gzip).
  // Re-baselined on purpose (render-matrix PR B, autoDarkText): text / heading blocks with only a light-mode color get a
  // derived dark color where dark mode darkens their background (WCAG check in the renderer, shared with auditDesign).
  // It brings `contrastRatio` / `toHex` from core/color.ts into the render path: main 35d3d8b 39,061 B / 14,781 B gzip
  // -> 39,882 B / 15,079 B (+298 B gzip).
  //
  // Re-baselined in the global-styles PR (ROADMAP 4-1): renderHtml reads only `body.styles.fonts` (validate.ts
  // `normalizeForExport` -> styles.ts `exportStyles`; the palette / block-default validator and the editor parts stay out,
  // since the defaults are written into blocks at insert time; "Apply to existing" lives in core/restyle.ts, editor only),
  // emits the web-font `<link>` (https + host allow-list, `webFontUrl`) hidden from Outlook, and leaves the web font out of
  // Outlook's font stacks (`withoutWebFonts`). Measured on main 56c520b + this PR: 41,209 B minified / 15,608 B gzip
  // (main alone 15,079 B, so +529 B): validating the font entries, the host check, the `<link>` and the Outlook stack.
  //
  // PR #89 (merge tags 2): URL safety for merge-tag-led URLs moved from "starts with {{" to a real rule in safe.ts (the
  // tags, `{{{x}}}`, what may follow them, "any tag may render empty"), and block helpers (Handlebars / Mustache /
  // Mailchimp if / else / each) are checked branch by branch (#89 review N1, a security fix that also covers main's hole).
  // The reason codes for `link-unsupported` (safe.ts `urlRejection`) share that code path (+69 B).
  // Measured on main 976e575 + this PR: 43,954 B minified / 16,549 B gzip (main alone: 42,022 B / 15,755 B, so +794 B gzip).
  //
  // Re-baselined in the display-conditions PR (ROADMAP 6-3): renderHtml reads `row.condition` (validate.ts) and wraps a
  // conditioned row in the host's code (core/conditions.ts: id lookup + the comment-safety rules). Measured on main f4d3989
  // + this PR: 45,076 B minified / 17,004 B gzip (main alone: 16,606 B gzip, so +398 B gzip).
  //
  // Re-baselined in the accessibility-checks PR: the VML button height moved into an exported `buttonHeight()`
  // (blocks/button.ts) so `auditDesign`'s `tap-target-small` uses the same formula. Measured on main a4fde01 + this PR:
  // 45,087 B minified / 17,012 B gzip (main alone: 45,076 B / 17,004 B, so +8 B gzip).
  const RENDER_ONLY_GZIP_BASELINE = 17_012;
  const TOLERANCE = 1.03;
  it(`renderHtml only: gzip(minified) at most baseline + 3% (${Math.floor(RENDER_ONLY_GZIP_BASELINE * TOLERANCE)} B), no editor-only data`, async () => {
    const code = (await bundle('render-only')).replace(/^\/\/ .*\n/gm, '');
    // the plugin machinery (defineBlocks, ctx helpers, icon parser) stays out of render-only bundles (Phase 3 custom blocks)
    for (const c of ['secStyle', 'fFontSize', 'Rich-text HTML; sanitized on render', 'defineBlocks', 'mailcraft: SafeHtml']) expect(code, c).not.toContain(c);
    const min = minifySync('render-only.js', code, { compress: true, mangle: true }).code;
    const gz = await gzipSize(min);
    const msg = `render-only: ${new TextEncoder().encode(min).length} B minified, ${gz} B gzip (budget ${Math.floor(RENDER_ONLY_GZIP_BASELINE * TOLERANCE)})`;
    // vitest swallows console output of passing tests; write to stdout directly (no @types/node: reached via globalThis).
    (globalThis as { process?: { stdout?: { write(s: string): void } } }).process?.stdout?.write(`${msg}\n`);
    expect(gz, msg).toBeLessThanOrEqual(Math.floor(RENDER_ONLY_GZIP_BASELINE * TOLERANCE));
  }, 60_000);

  it('createEditor only: no template copy', async () => {
    const code = await bundle('editor-only');
    for (const c of COPY) expect(code, c).not.toContain(c);
  }, 60_000);

  it('positive control: the templates entry contains them', async () => {
    const code = await bundle('templates');
    for (const c of COPY) expect(code, c).toContain(c);
  }, 60_000);
});

// What npm gets is already one built file, in which a bundler sees a call at the top level (`createListBlock()`) as
// something that may have effects, unless it is marked `/* @__PURE__ */`. So this builds twice: as `npm run build:lib`
// does, then an app that imports one block from the result.
describe('bundle size: mailcraft/blocks tree-shakes from the built package', () => {
  const NAMES = Object.entries(blocksEntry).flatMap(([name, v]) => (typeof v === 'object' && 'render' in v ? [[name, v.type] as const] : []));
  const code = async (entry: string, plugins: Plugin[] = []): Promise<string> => {
    const out = await build({ root, configFile: false, logLevel: 'silent', plugins, build: { write: false, minify: plugins.length > 0, lib: { entry, formats: ['es'], fileName: 'x' } } });
    const res = (Array.isArray(out) ? out[0] : out) as { output: { type: string; code?: string }[] };
    return res.output.map((o) => o.code ?? '').join('\n');
  };

  it('importing one block leaves the others out', async () => {
    const built = await code(`${root}src/blocks/index.ts`);
    expect(NAMES.length).toBeGreaterThan(1);
    for (const [, t] of NAMES) expect(built).toContain(t);
    for (const [name] of NAMES) {
      // (the app's file is a stand-in: its content is given here)
      const file = `${root}tests/fixtures/bundle/render-only.ts`;
      const app = await code(file, [{
        name: 'app', enforce: 'pre',
        resolveId: (id) => (id === 'built-blocks' ? '\0built-blocks' : null),
        load: (id) => (id === file ? `export { ${name} } from 'built-blocks';` : id === '\0built-blocks' ? built : null),
      }]);
      expect(NAMES.filter(([, t]) => app.includes(t)).map(([n]) => n), name).toEqual([name]);
    }
  }, 60_000);
});

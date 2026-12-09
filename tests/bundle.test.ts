// @vitest-environment node
/**
 * Tree-shaking regression test (PR #34 review): apps that only render or only embed the editor must not ship the
 * starter-template copy. Bundles small entries from the sources with Vite (Rolldown) + minify and looks for template text.
 * Also a size ceiling for the renderHtml-only bundle (PR #39 review): the block registry must not pull editor-only
 * data (panel declarations, JSON Schema text) into server-side renderers (see RENDER_ONLY_BASELINE).
 */
import { describe, expect, it } from 'vitest';
import { build } from 'vite';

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

  // Size ceiling for the renderHtml-only bundle (minified). Rolldown keeps a `// <module path>` comment per module even
  // when minifying, and those paths are relative to the cwd, so they are stripped before measuring (otherwise the size
  // depends on where the repo is checked out).
  // Baseline = main ef2808f, before the block registry: 37,067 B raw from the repo root = 36,657 B without the path
  // comments. The registry (PR #39) adds about 0.9 KB (37,951 B raw / 37,616 B stripped, +2.4% / +2.6%) for the
  // definition objects and lookups; the tolerance is +3%. Raise the baseline only on purpose (a renderer feature), never
  // because editor-only data (panel declarations, schema text) leaked in. Re-measure the baseline when bumping the bundler.
  // Re-based on purpose for a renderer feature (Phase 3 custom blocks, feat/custom-blocks): main d2460c6 measured
  // 37,616 B stripped; keeping plugin blocks in normalizeDesign (never dropping them) and dispatching `{ blocks }` to the
  // registry adds 472 B (38,088 B). The plugin machinery itself (`defineBlocks`, helpers, icon parser) is NOT in this
  // bundle (checked below).
  const RENDER_ONLY_BASELINE = 37_616;
  const TOLERANCE = 1.03;
  it(`renderHtml only: at most main + 3% (${Math.floor(RENDER_ONLY_BASELINE * TOLERANCE)} bytes without path comments)`, async () => {
    const code = (await bundle('render-only')).replace(/^\/\/ .*\n/gm, '');
    expect(new TextEncoder().encode(code).length).toBeLessThanOrEqual(Math.floor(RENDER_ONLY_BASELINE * TOLERANCE));
    for (const c of ['secStyle', 'fFontSize', 'Rich-text HTML; sanitized on render', 'defineBlocks', 'mailcraft: SafeHtml']) expect(code, c).not.toContain(c);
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

// @vitest-environment node
/**
 * Tree-shaking regression test (PR #34 review): apps that only render or only embed the editor must not ship the
 * starter-template copy. Bundles small entries from the sources with Vite (Rolldown) + minify and looks for template text.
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

  it('createEditor only: no template copy', async () => {
    const code = await bundle('editor-only');
    for (const c of COPY) expect(code, c).not.toContain(c);
  }, 60_000);

  it('positive control: the templates entry contains them', async () => {
    const code = await bundle('templates');
    for (const c of COPY) expect(code, c).toContain(c);
  }, 60_000);
});

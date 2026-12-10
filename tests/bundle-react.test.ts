// @vitest-environment node
/**
 * `mailcraft/react` costs nothing to non-React users and duplicates nothing for React users:
 * - the renderHtml-only and createEditor-only bundles do not reference React;
 * - the React entry, built like `npm run build:lib` (mode `lib-react`: `mailcraft` / `react` external), imports the core
 *   from the package and contains none of it (no editor / renderer code), and stays small.
 * `build:lib` builds the React entry in its own mode, so it cannot change the other outputs (checked when the entry was
 * added: the 196 non-React dist files were byte-identical; later core changes such as `setOptions` are ordinary features).
 */
import { describe, expect, it } from 'vitest';
import { build, type InlineConfig } from 'vite';

const root = new URL('..', import.meta.url).pathname;
async function code(cfg: InlineConfig['build']): Promise<string> {
  const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: true, ...cfg } });
  const res = (Array.isArray(out) ? out[0] : out) as { output: { type: string; code?: string }[] };
  return res.output.filter((o) => o.type === 'chunk').map((o) => o.code ?? '').join('\n');
}
async function gzipSize(s: string): Promise<number> {
  const stream = new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'));
  return (await new Response(stream).arrayBuffer()).byteLength;
}

describe('bundle: mailcraft/react', () => {
  for (const entry of ['render-only', 'editor-only']) {
    it(`${entry}: no React`, async () => {
      const c = await code({ lib: { entry: `${root}tests/fixtures/bundle/${entry}.ts`, formats: ['es'], fileName: entry } });
      expect(c).not.toMatch(/from\s*["']react(?:-dom)?["'/]|require\(["']react|useImperativeHandle|data-mailcraft-react/);
    }, 60_000);
  }

  it('the React entry imports the core from "mailcraft" and contains none of it', async () => {
    const c = await code({
      lib: { entry: `${root}src/react/index.ts`, formats: ['es'], fileName: 'react' },
      rollupOptions: { external: (id: string) => id === 'mailcraft' || id === 'react' || id.startsWith('react/') },
    });
    expect(c).toMatch(/from\s*["']mailcraft["']/);
    expect(c).toMatch(/from\s*["']react["']/);
    // core / editor code would bring these along
    for (const s of ['mc-root', 'mso-line-height-rule', 'prefers-color-scheme', 'data-block-type']) expect(c, s).not.toContain(s);
    const gz = await gzipSize(c.replace(/^\/\/ .*\n/gm, ''));
    // a guard against the core leaking in (that would be tens of KB), not a tight budget: 3,550 B with the `blocks` prop (PR #62); about 3.9 KB with the autosave / revisions props (1-9); about 4.05 KB with the `sendTest` prop (6-4)
    expect(gz, `react entry: ${gz} B gzip`).toBeLessThan(4500);
  }, 60_000);
});

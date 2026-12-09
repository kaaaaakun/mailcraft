// @vitest-environment node
/** scripts/dts-dual.mjs (issue #48, PR #51 review): .d.cts twins, and a failing build on unrewritten relative specifiers. */
import { describe, expect, it } from 'vitest';
import { dualDts } from '../scripts/dts-dual.mjs';

// The repo has no @types/node: Node built-ins are loaded untyped, only for the CLI test.
type SpawnSync = (cmd: string, args: string[], o: { encoding: 'utf8' }) => { status: number | null; stdout: string; stderr: string };
const node = async <T>(id: string): Promise<T> => (await import(/* @vite-ignore */ `node:${id}`)) as T;

describe('scripts/dts-dual.mjs', () => {
  it('rewrites ./x.js to ./x.cjs in every specifier form and drops CSS imports from the .d.ts', () => {
    const r = dualDts(`import './styles/index.css';\nimport { A } from './a.js';\nexport * from "../b/c.js";\nexport type T = import('./t.js').T;\nimport type { P } from 'pkg';\nexport { A, P };\n`);
    expect(r.dts).not.toContain('.css');
    expect(r.cts).toBe(`import { A } from './a.cjs';\nexport * from "../b/c.cjs";\nexport type T = import('./t.cjs').T;\nimport type { P } from 'pkg';\nexport { A, P };\n`);
    expect(r.bad).toEqual([]);
  });

  it('reports relative specifiers that would stay non-.cjs', () => {
    const r = dualDts(`export { A } from './ok.js';\nexport type { B } from './a';\nimport x from "./a.ts";\nexport * from '../d.json';\ntype M = import('../x/index.mjs').M;\nimport y from 'pkg/sub';\n`);
    expect(r.bad).toEqual(['./a', './a.ts', '../d.json', '../x/index.mjs']);
  });

  it('CLI: exits 1 and names the file + specifier; exits 0 on clean output', async () => {
    const { spawnSync } = await node<{ spawnSync: SpawnSync }>('child_process');
    const fs = await node<{ mkdtempSync(p: string): string; mkdirSync(p: string, o: object): void; writeFileSync(p: string, s: string): void; readFileSync(p: string, e: string): string; rmSync(p: string, o: object): void }>('fs');
    const { tmpdir } = await node<{ tmpdir(): string }>('os');
    const { execPath } = (globalThis as unknown as { process: { execPath: string } }).process;
    const script = new URL('../scripts/dts-dual.mjs', import.meta.url).pathname;
    const dir = fs.mkdtempSync(`${tmpdir()}/dts-dual-`);
    try {
      fs.mkdirSync(`${dir}/sub`, { recursive: true });
      fs.writeFileSync(`${dir}/index.d.ts`, `export * from './sub/m.js';\n`);
      let r = spawnSync(execPath, [script, dir], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      expect(fs.readFileSync(`${dir}/index.d.cts`, 'utf8')).toBe(`export * from './sub/m.cjs';\n`);
      fs.writeFileSync(`${dir}/sub/m.d.ts`, `export type { B } from './b';\n`);
      r = spawnSync(execPath, [script, dir], { encoding: 'utf8' });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`m.d.cts: './b'`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

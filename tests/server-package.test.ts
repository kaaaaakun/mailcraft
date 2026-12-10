// @vitest-environment node
/**
 * The reference media server (`server/`, ROADMAP 5-2) is its own package with node:test tests and no dependencies.
 * Run them from the root suite so CI covers them without a workflow change (#52). The MinIO end-to-end check
 * (`cd server && npm run e2e:minio`) needs Docker and is not part of this.
 */
import { describe, expect, it } from 'vitest';

interface Spawn { (cmd: string, args: string[], o: { cwd: string; env: Record<string, string | undefined> }): { stdout: { on(e: 'data', f: (b: unknown) => void): void }; stderr: { on(e: 'data', f: (b: unknown) => void): void }; on(e: 'close', f: (code: number) => void): void } }
const proc = (globalThis as unknown as { process: { execPath: string; env: Record<string, string | undefined> } }).process;

describe('server/ (reference media server)', () => {
  it('node --test server/test passes', async () => {
    const { spawn } = await import('node:child' + '_process') as { spawn: Spawn };
    const cwd = new URL('../server/', import.meta.url).pathname;
    const out: string[] = [];
    const code = await new Promise<number>((resolve) => {
      const p = spawn(proc.execPath, ['--test', '--test-reporter=tap', 'test/server.test.js'], { cwd, env: { ...proc.env, NODE_OPTIONS: '' } });
      p.stdout.on('data', (b) => out.push(String(b)));
      p.stderr.on('data', (b) => out.push(String(b)));
      p.on('close', resolve);
    });
    const text = out.join('');
    expect(code, text.slice(-4000)).toBe(0);
    expect(text).toMatch(/# fail 0/);
    expect(Number(/# pass (\d+)/.exec(text)?.[1])).toBeGreaterThanOrEqual(20);
  }, 120_000);
});

// @vitest-environment node
/** scripts/email-lint.mjs as a CLI (issue #113): JSON Lines, exit code, and a script path with "#" / "?" / spaces. */
import { describe, expect, it } from 'vitest';

type SpawnSync = (cmd: string, args: string[], o: { encoding: 'utf8' }) => { status: number | null; stdout: string; stderr: string };
interface Fs { mkdtempSync(p: string): string; mkdirSync(p: string): void; copyFileSync(a: string, b: string): void; writeFileSync(p: string, s: string): void; rmSync(p: string, o: { recursive: boolean; force: boolean }): void }
const proc = (globalThis as unknown as { process: { execPath: string; cwd(): string } }).process;
const doc = (body: string) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>T</title></head><body>${body}</body></html>`;

describe('email-lint CLI', () => {
  it('prints one finding per line, exits 1 on errors, and runs from a path with "#" / "?" / spaces', async () => {
    const { spawnSync } = await import('node:child' + '_process') as { spawnSync: SpawnSync };
    const fs = await import('node:' + 'fs') as Fs;
    const { tmpdir } = await import('node:' + 'os') as { tmpdir(): string };
    const dir = fs.mkdtempSync(`${tmpdir()}/email-lint-`);
    try {
      const sub = `${dir}/a #1? b`; // the old `new URL('file://' + argv[1])` check never matched such a path: no output at all
      fs.mkdirSync(sub);
      fs.copyFileSync(`${proc.cwd()}/scripts/email-lint.mjs`, `${sub}/email-lint.mjs`);
      fs.writeFileSync(`${sub}/bad.html`, doc('<a href="&#106;avascript:x">x</a>'));
      fs.writeFileSync(`${sub}/ok.html`, doc(''));
      const run = (file: string) => spawnSync(proc.execPath, [`${sub}/email-lint.mjs`, `${sub}/${file}`], { encoding: 'utf8' });
      const bad = run('bad.html');
      expect(bad.status, bad.stderr).toBe(1);
      expect(bad.stdout.trim().split('\n').map((l) => JSON.parse(l) as unknown)).toEqual([expect.objectContaining({ rule: 'link-href', severity: 'error' })]);
      const ok = run('ok.html');
      expect(ok.status, ok.stderr).toBe(0);
      expect(ok.stdout).toBe('');
      expect(ok.stderr).toMatch(/0 errors, 0 warnings/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

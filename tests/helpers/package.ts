/**
 * The package as npm delivers it, in a temporary folder: built with the commands of `npm run build:lib` (so a missing one
 * shows here), under `node_modules/mailcraft`, next to small programs that use it. For what only the built package can
 * show: loading it in Node, its types, and what ends up in an app. (No @types/node here, hence the casts.)
 */
interface Out { on(e: 'data', f: (b: unknown) => void): void }
interface Child { spawn(cmd: string, args: string[], o: { cwd: string; env: object }): { stdout: Out; stderr: Out; on(e: 'close', f: (code: number | null) => void): void } }
interface Fs { mkdtemp(prefix: string): Promise<string>; mkdir(p: string, o: { recursive: true }): Promise<unknown>; writeFile(p: string, s: string): Promise<void>; readFile(p: string, enc: 'utf8'): Promise<string>; rm(p: string, o: { recursive: true; force: true }): Promise<void> }
const load = <T>(name: string) => import(/* @vite-ignore */ `node:${name}`) as Promise<T>;
const { execPath, env } = (globalThis as unknown as { process: { execPath: string; env: Record<string, string | undefined> } }).process;
const root = (import.meta as unknown as { dirname: string }).dirname.replace(/[\\/]tests[\\/]helpers$/, '');
const bin = { vite: `${root}/node_modules/vite/bin/vite.js`, tsc: `${root}/node_modules/typescript/bin/tsc` };

export interface Ran { code: number | null; out: string; err: string }

async function node(cwd: string, args: string[]): Promise<Ran> {
  const { spawn } = await load<Child>('child_process');
  // (vitest sets NODE_ENV=test, with which Vite builds differently)
  const { NODE_ENV: _e, NODE_OPTIONS: _o, VITEST: _v, ...clean } = env;
  return new Promise((resolve) => {
    const r: Ran = { code: null, out: '', err: '' };
    const p = spawn(execPath, args, { cwd, env: clean });
    p.stdout.on('data', (b) => { r.out += String(b); });
    p.stderr.on('data', (b) => { r.err += String(b); });
    p.on('close', (code) => resolve({ ...r, code }));
  });
}
async function must(cwd: string, args: string[]): Promise<Ran> {
  const r = await node(cwd, args);
  if (r.code !== 0) throw new Error(`node ${args.join(' ')} failed (${r.code}):\n${r.out}\n${r.err}`);
  return r;
}

export interface Packed {
  /** Write `files` (name -> content) next to the package's `node_modules`. */
  write(files: Record<string, string>): Promise<void>;
  /** Run Node with these arguments there. */
  node(...args: string[]): Promise<Ran>;
  tsc(...args: string[]): Promise<Ran>;
  /** All the JavaScript of an app with this content, bundled and minified by Vite. */
  app(name: string, content: string): Promise<string>;
  /** A file of the package. */
  read(file: string): Promise<string>;
  remove(): Promise<void>;
}

/** Build the package for the given entries (`lib`, which builds all ES entries, always runs). */
export async function packPackage(entries: readonly string[]): Promise<Packed> {
  const fs = await load<Fs>('fs/promises');
  const { tmpdir } = await load<{ tmpdir(): string }>('os');
  const dir = await fs.mkdtemp(`${tmpdir()}/mailcraft-package-`);
  const pkg = `${dir}/node_modules/mailcraft`;
  const remove = () => fs.rm(dir, { recursive: true, force: true });
  try {
    await fs.mkdir(pkg, { recursive: true });
    const manifest = await fs.readFile(`${root}/package.json`, 'utf8');
    await fs.writeFile(`${pkg}/package.json`, manifest);
    await fs.writeFile(`${dir}/package.json`, '{"type":"module"}');
    const steps = (JSON.parse(manifest) as { scripts: Record<string, string> }).scripts['build:lib'].split(' && ');
    const step = (s: string, ...more: string[]) => {
      if (!steps.includes(s)) throw new Error(`npm run build:lib has no "${s}"`);
      const [cmd, ...args] = s.split(' ');
      return must(root, [...(cmd === 'node' ? [] : [bin[cmd as keyof typeof bin]]), ...args, ...more]);
    };
    await step('vite build --mode lib', '--outDir', `${pkg}/dist`); // first: it empties the folder
    await Promise.all([
      ...entries.map((e) => step(`vite build --mode lib-${e}`, '--outDir', `${pkg}/dist`)),
      step('tsc -p tsconfig.build.json', '--outDir', `${pkg}/dist`).then(() => step('node scripts/dts-dual.mjs', `${pkg}/dist`)),
    ]);
  } catch (e) { await remove(); throw e; }
  const write: Packed['write'] = async (files) => { for (const [name, s] of Object.entries(files)) await fs.writeFile(`${dir}/${name}`, s); };
  return {
    write, remove,
    node: (...args) => node(dir, args),
    tsc: (...args) => node(dir, [bin.tsc, ...args]),
    read: (file) => fs.readFile(`${pkg}/${file}`, 'utf8'),
    async app(name, content) {
      await write({
        [`${name}.js`]: content,
        [`${name}.config.js`]: `export default { logLevel: 'warn', build: { outDir: 'out-${name}', modulePreload: false, rollupOptions: { input: '${name}.js', output: { codeSplitting: false, entryFileNames: 'app.js' } } } };`,
      });
      await must(dir, [bin.vite, 'build', '--config', `${name}.config.js`]);
      return fs.readFile(`${dir}/out-${name}/app.js`, 'utf8');
    },
  };
}

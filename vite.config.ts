import { defineConfig } from 'vite';

/** UMD only: also expose the global as lowercase `window.mailcraft` (Unlayer-style `mailcraft.init(...)`). */
const UMD_ALIAS = 'if(typeof window!=="undefined"&&window.Mailcraft&&!window.mailcraft)window.mailcraft=window.Mailcraft;';

/** Test files that measure how long something takes (`test.projects`); tests/timing-tests.test.ts keeps the list complete. */
const TIMING_TESTS = [
  'audit', 'color-redos', 'email-lint-perf', 'embed', 'lock', 'media-http', 'media-stage2', 'merge-tags', 'number-redos', 'plaintext',
  'plaintext-perf', 'text-cut', 'vml-merge-label', 'wrap',
].map((name) => `tests/${name}.test.ts`);

export default defineConfig(({ mode }) => ({
  base: './',
  build:
    mode === 'lib'
      ? {
          // ES: one build with both entries, so the code they share (core/defaults, the sample template and its kit) is a
          // single chunk (`dist/shared-<name>.js`, named after its first module; not a fixed name so that a second shared chunk cannot collide) instead of a copy inside each entry file.
          lib: { entry: { mailcraft: 'src/index.ts', templates: 'src/templates/index.ts', blocks: 'src/blocks/index.ts' }, formats: ['es'], fileName: (_format: string, name: string) => `${name}.js`, cssFileName: 'mailcraft' },
          emptyOutDir: true,
          rollupOptions: { output: { chunkFileNames: 'shared-[name].js' } },
        }
      : mode === 'lib-umd'
      ? {
          // UMD (script tag / require('mailcraft')): one self-contained file; UMD cannot have several entries.
          lib: { entry: 'src/index.ts', name: 'Mailcraft', fileName: 'mailcraft', formats: ['umd'], cssFileName: 'mailcraft' },
          emptyOutDir: false,
          rollupOptions: { output: { footer: UMD_ALIAS } },
        }
      : mode === 'lib-react'
      ? {
          // `mailcraft/react` (ES + CJS): React bindings only. `mailcraft` itself is external (imported from the package, so
          // the core is never duplicated and the main bundle does not change); React is a peer dependency.
          lib: { entry: 'src/react/index.ts', formats: ['es', 'cjs'], fileName: (format: string) => (format === 'es' ? 'react.js' : 'react.cjs') },
          emptyOutDir: false,
          rollupOptions: {
            external: (id: string) => id === 'mailcraft' || id === 'react' || id === 'react-dom' || id.startsWith('react/') || id.startsWith('react-dom/'),
            // Next.js App Router: the component uses effects / refs, so the module is a client module.
            output: { banner: "'use client';" },
          },
        }
      : mode === 'lib-templates'
      ? {
          // CJS `require('mailcraft/templates')`: self-contained (it cannot share a chunk with the UMD file).
          lib: { entry: 'src/templates/index.ts', fileName: () => 'templates.cjs', formats: ['cjs'] },
          emptyOutDir: false,
        }
      : mode === 'lib-blocks'
      ? {
          // CJS `require('mailcraft/blocks')`: first-party blocks (plain definition objects; they import only types from
          // the core, plus the import-free alt-text check, so this file holds no other core code).
          lib: { entry: 'src/blocks/index.ts', fileName: () => 'blocks.cjs', formats: ['cjs'] },
          emptyOutDir: false,
        }
      : { outDir: 'dist-demo' },
  test: {
    environment: 'jsdom',
    setupFiles: ['tests/setup/editor-registry.ts'], // every editor must be destroyed by the end of its test file
    // `mailcraft/react` imports the core as the package `mailcraft` (external in its build); tests use the sources.
    alias: [{ find: /^mailcraft$/, replacement: new URL('./src/index.ts', import.meta.url).pathname }],
    // Editor tests mount the real editor in jsdom, where one canvas re-render costs ~0.2 ms per element (the sample design
    // is ~1,000 canvas elements). Such a test takes 1-3 s alone, and 3-4x that when the files run in parallel on a busy
    // machine (several agents / CI), which tripped the 5 s default. 15 s keeps a real hang failing fast while ending
    // load-dependent flakes. Tests that are slow by design set their own (security fuzz: 120 s).
    testTimeout: 15_000,
    // Tests that measure time run last and one file at a time: next to other files their timings measure the machine's
    // load, not our code (a linear run showed as "growth exponent 1.74" on CI).
    projects: [
      { extends: true, test: { name: 'main', include: ['tests/**/*.test.ts'], exclude: TIMING_TESTS } },
      { extends: true, test: { name: 'timing', include: TIMING_TESTS, fileParallelism: false, sequence: { groupOrder: 1 } } },
    ],
  },
}));

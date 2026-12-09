import { defineConfig } from 'vite';

/** UMD only: also expose the global as lowercase `window.mailcraft` (Unlayer-style `mailcraft.init(...)`). */
const UMD_ALIAS = 'if(typeof window!=="undefined"&&window.Mailcraft&&!window.mailcraft)window.mailcraft=window.Mailcraft;';

export default defineConfig(({ mode }) => ({
  base: './',
  build:
    mode === 'lib-templates'
      ? {
          // Second library entry `mailcraft/templates` (ES + CJS; UMD supports one entry only). Runs after `--mode lib`.
          lib: { entry: 'src/templates/index.ts', fileName: (format: string) => (format === 'es' ? 'templates.js' : 'templates.cjs'), formats: ['es', 'cjs'] },
          emptyOutDir: false,
        }
      : mode === 'lib'
      ? {
          lib: { entry: 'src/index.ts', name: 'Mailcraft', fileName: 'mailcraft', formats: ['es', 'umd'] },
          emptyOutDir: true,
          rollupOptions: { output: { footer: (chunk: { fileName: string }) => (chunk.fileName.includes('.umd.') ? UMD_ALIAS : '') } },
        }
      : { outDir: 'dist-demo' },
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts'] },
}));

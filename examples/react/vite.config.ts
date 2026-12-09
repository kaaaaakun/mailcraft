import { defineConfig } from 'vite';

// Resolve the package's public entry points to this repository's sources (an app would use the installed package).
const src = (p: string) => new URL(`../../src/${p}`, import.meta.url).pathname;
export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  base: './',
  resolve: {
    alias: [
      { find: /^mailcraft\/react$/, replacement: src('react/index.ts') },
      { find: /^mailcraft\/style\.css$/, replacement: src('editor/styles/index.css') },
      { find: /^mailcraft$/, replacement: src('index.ts') },
    ],
  },
  build: { outDir: 'dist', emptyOutDir: true },
});

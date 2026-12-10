// ESLint flat config for mailcraft. Lives in tools/lint/ with its own node_modules (see package.json there):
// typed linting needs the TypeScript 6 API, the project builds with TypeScript 7. Run from the repo root: `npm run lint`.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Raw HTML sinks. Everything the editor shows comes from untrusted designs, so markup may only be inserted on the few
 * audited paths (sanitizer, renderer, preview documents); each of those carries an `eslint-disable-next-line` with the
 * reason. Reading `innerHTML` is fine.
 */
const HTML_SINKS = [
  { selector: "AssignmentExpression[left.type='MemberExpression'][left.property.name=/^(innerHTML|outerHTML)$/]", message: 'Raw HTML sink: build nodes with h() / textContent, or go through sanitizeRichText on an allowlisted path (eslint-disable-next-line with the reason).' },
  { selector: "CallExpression[callee.property.name='insertAdjacentHTML']", message: 'Raw HTML sink (insertAdjacentHTML): build nodes instead, or justify with eslint-disable-next-line.' },
  { selector: "CallExpression[callee.object.name='document'][callee.property.name=/^write(ln)?$/]", message: 'document.write is not allowed.' },
];

export default tseslint.config(
  { ignores: ['**/node_modules/**', 'dist/**', 'dist-demo/**', 'coverage/**', 'tests/fixtures/**', 'tests/golden/__output__/**', 'examples/**', 'tools/**'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: root },
      globals: { ...globals.browser, ...globals.node },
    },
    // 'warn' until the fix PRs drop the one stale directive (src/react/index.ts: react-hooks/exhaustive-deps); then 'error'
    linterOptions: { reportUnusedDisableDirectives: 'warn' },
    rules: {
      'no-restricted-syntax': ['error', ...HTML_SINKS],
      'no-console': 'error',
      // TypeScript checks undefined names itself (and knows DOM / Node types); the core rule misreads type-only globals
      'no-undef': 'off',
      // NBSP / zero-width characters in strings, regexes and templates are deliberate test data and sanitizer tables
      'no-irregular-whitespace': ['error', { skipStrings: true, skipRegExps: true, skipTemplates: true, skipComments: true }],
      // `() => void x` / `onclick = () => doThing()` callbacks are the house style for DOM handlers
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true, ignoreVoidOperator: true }],
      // numbers in template strings (sizes, counts, px) are intended; objects / undefined / null still are errors
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    // Explicit allowlist of raw HTML sinks (reviewed; keep it short). Anything else must build DOM nodes.
    files: [
      'src/editor/canvas.ts', // block content = renderBlockContent(): the export renderer (coerces fields, sanitizeRichText)
      'src/editor/text-edit.ts', // sanitizeRichText() output / escaped text into a <template> before insertion
      'src/editor/merge-tags.ts', // pasteHtml(): HTML already sanitized / escaped by the paste path, into a <template> to add chips
      'src/editor/icons.ts', // static SVG strings from the icon table (no user data) into a <template>
      'src/editor/checks.ts', // static SVG icon markup (size is a number)
      'src/editor/preview.ts', // static SVG icon markup (size is a number)
      'src/editor/text-toolbar.ts', // static SVG icon markup (size is a number)
      'src/editor/chrome.ts', // static DOTS icon
      'src/editor/history.ts', // static CLOCK icon
    ],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    files: ['src/react/**'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' },
  },
  {
    // tests: fixtures build raw DOM on purpose, poke at private shapes and mock with partial objects
    files: ['tests/**'],
    rules: {
      'no-restricted-syntax': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/unbound-method': 'off',
      '@typescript-eslint/no-unnecessary-type-parameters': 'off',
      '@typescript-eslint/no-floating-promises': 'off',
      // `el.querySelector(...)!` is how a test says "this must exist" (the assertion fails loudly if not)
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    // command-line scripts and real-browser e2e runs report on the console by design
    files: ['scripts/**', 'tests/e2e/**', 'docs/**', 'vite.config.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    ...tseslint.configs.disableTypeChecked,
  },
);

/**
 * Built-in style variations (ROADMAP 4-5) for `createEditor({ styleVariations })`:
 *   import { starterStyleVariations } from 'mailcraft/templates';
 * Every pair meets WCAG AA on a white content background (text 4.5:1, headings 3:1, button labels 4.5:1 on their fill);
 * tests/style-variations.test.ts checks it, and switching never makes a starter template harder to read.
 */
import type { StyleVariation } from '../core/style-variations.js';

export const starterStyleVariations: readonly StyleVariation[] = /* @__PURE__ */ Object.freeze([
  {
    id: 'classic', title: { en: 'Classic', ja: 'クラシック' },
    styles: { palette: [{ name: 'Blue', color: '#1d5bd8' }, { name: 'Ink', color: '#111827' }, { name: 'Mist', color: '#f3f4f6' }], text: { color: '#333333' }, heading: { color: '#111827' }, button: { backgroundColor: '#1d5bd8', color: '#ffffff', borderRadius: 6 } },
  },
  {
    id: 'navy', title: { en: 'Navy', ja: 'ネイビー' },
    styles: { palette: [{ name: 'Navy', color: '#1e3a5f' }, { name: 'Slate', color: '#334155' }, { name: 'Sky', color: '#e0f2fe' }], text: { color: '#334155' }, heading: { color: '#1e3a5f' }, button: { backgroundColor: '#1e3a5f', color: '#ffffff', borderRadius: 4 } },
  },
  {
    id: 'forest', title: { en: 'Forest', ja: 'フォレスト' },
    styles: { palette: [{ name: 'Forest', color: '#166534' }, { name: 'Moss', color: '#14532d' }, { name: 'Mint', color: '#dcfce7' }], text: { color: '#1f2937' }, heading: { color: '#14532d' }, button: { backgroundColor: '#166534', color: '#ffffff', borderRadius: 20 } },
  },
  {
    id: 'sunset', title: { en: 'Sunset', ja: 'サンセット' },
    styles: { palette: [{ name: 'Rust', color: '#c2410c' }, { name: 'Clay', color: '#9a3412' }, { name: 'Sand', color: '#ffedd5' }], text: { color: '#3f3f46' }, heading: { color: '#9a3412' }, button: { backgroundColor: '#c2410c', color: '#ffffff', borderRadius: 8 } },
  },
  {
    id: 'violet', title: { en: 'Violet', ja: 'バイオレット' },
    styles: { palette: [{ name: 'Violet', color: '#6d28d9' }, { name: 'Plum', color: '#4c1d95' }, { name: 'Lilac', color: '#ede9fe' }], text: { color: '#374151' }, heading: { color: '#4c1d95' }, button: { backgroundColor: '#6d28d9', color: '#ffffff', borderRadius: 24 } },
  },
  {
    id: 'mono', title: { en: 'Monochrome', ja: 'モノクロ' },
    styles: { palette: [{ name: 'Black', color: '#111111' }, { name: 'Gray', color: '#525252' }, { name: 'Light', color: '#f5f5f5' }], text: { color: '#262626' }, heading: { color: '#000000' }, button: { backgroundColor: '#111111', color: '#ffffff', borderRadius: 0 } },
  },
]);

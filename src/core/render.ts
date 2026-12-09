/**
 * Public entry of the email renderer. The implementation lives in `./render/*`:
 *   render/document.ts  -> renderHtml (doctype, head, body wrapper)
 *   render/row.ts       -> one row (columns)
 *   render/block.ts     -> renderBlockContent (shared with the editor canvas)
 *   render/blocks/*.ts  -> one file per block type
 * This file only re-exports, so existing imports of `core/render` keep working.
 */
export { esc, safeUrl } from './safe.js';
export { paddingCss } from './render/shared.js';
export type { RenderOptions } from './render/shared.js';
export { renderBlockContent } from './render/block.js';
export { renderHtml } from './render/document.js';

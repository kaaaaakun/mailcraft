/**
 * Public entry of the email renderer. The implementation lives in `./render/*`:
 *   render/document.ts  -> renderHtml (doctype, head, body wrapper)
 *   render/row.ts       -> one row (columns)
 *   render/block.ts     -> renderBlockContent (shared with the editor canvas)
 *   render/blocks/index -> block HTML from the block registry (core/blocks/*.ts: one definition per type)
 *   render/mso.ts       -> Outlook (Word engine) helpers
 *   render/dark.ts      -> dark-mode overrides
 *   render/report.ts    -> renderHtmlWithReport (size / Gmail clipping)
 * This file only re-exports, so existing imports of `core/render` keep working.
 */
export { esc, safeUrl } from './safe.js';
export { paddingCss } from './render/shared.js';
export type { RenderOptions } from './render/shared.js';
export { renderBlockContent } from './render/block.js';
export { renderHtml } from './render/document.js';
export { renderHtmlWithReport, GMAIL_CLIP_BYTES } from './render/report.js';
export type { RenderReport, RenderWarning } from './render/report.js';

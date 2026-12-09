export { createEditor } from './editor/editor.js';
export type { EditorOptions, EditorInstance } from './editor/editor.js';
export { defaultTheme, darkTheme } from './editor/theme.js';
export type { MailcraftTheme } from './editor/theme.js';
export { locales, createI18n } from './i18n/index.js';
export type { Messages, MessageKey, I18n } from './i18n/index.js';
export { renderHtml } from './core/render.js';
export { createDesign, createSampleDesign, createBlock, createRow } from './core/defaults.js';
export type * from './core/types.js';
export { defaultLayout } from './editor/layout.js';
export type { MailcraftLayout, MailcraftLayoutInput, LayoutMode, ResolvedLayout } from './editor/layout.js';
/** @experimental Brand theme helpers and types; the API is under discussion in issue #4 and may change. */
export { deriveTheme, mergeThemeInput } from './editor/theme.js';
export type { BrandColors, BrandPalette, BrandTones, ResolvedTheme, ThemeWarning } from './editor/theme.js';
export { checkContrast, parseColor, normalizeColor } from './editor/color.js';
export type { ContrastResult } from './editor/color.js';

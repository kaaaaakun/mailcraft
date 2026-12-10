/**
 * Properties-panel declarations per block type (editor side of the block registry, roadmap 0-7).
 * Kept out of the core block definitions (src/core/blocks/*) so that apps that only render do not bundle them.
 * `Record<BlockType, ...>`: a block type without an entry is a compile error; tests/block-registry.test.ts also checks
 * that the keys match the registry and that every field key exists on the block.
 */
import type { BlockType } from '../core/types.js';
import type { MessageKey } from '../i18n/index.js';
import type { IconName } from './icons.js';

/** One control in the properties panel. `key` is the block field it edits. */
export type PanelField =
  | { kind: 'text'; key: string; label: MessageKey; multiline?: boolean; /** offer the merge tag `{ }` button */ mergeTags?: boolean; /** attribute set to the block id */ idAttr?: string; /** value shown in the input */ display?: (value: string, t: (k: MessageKey) => string) => string }
  | { kind: 'number'; key: string; label: MessageKey; min: number; max: number; step?: number }
  | { kind: 'color'; key: string; label: MessageKey }
  | { kind: 'align'; key: string }
  | { kind: 'select'; key: string; label: MessageKey; options: [string, string][]; /** store Number(value) */ numeric?: boolean }
  | { kind: 'upload'; key: string }
  | { kind: 'hint'; className: string; icon: IconName; text: MessageKey };

/** A collapsible panel section. `id` also keys the user's collapsed state, so keep ids stable across types. */
export interface PanelSection {
  id: string;
  title: MessageKey;
  fields: PanelField[];
}

/** The spacing (padding) section is added by panel.ts for every block. */
export const BLOCK_PANELS: Record<BlockType, PanelSection[]> = {
  text: [
  // Inline formatting lives in the floating text toolbar on the canvas (text-toolbar.ts); this is only a pointer to it.
  { id: 'format', title: 'secFormat', fields: [{ kind: 'hint', className: 'mc-hint mc-format-hint', icon: 'text', text: 'formatHint' }] },
  { id: 'style', title: 'secStyle', fields: [
    { kind: 'number', key: 'fontSize', label: 'fFontSize', min: 10, max: 48 },
    { kind: 'number', key: 'lineHeight', label: 'fLineHeight', min: 1, max: 3, step: 0.1 },
    { kind: 'color', key: 'color', label: 'fColor' },
    { kind: 'align', key: 'align' },
  ] },
],
  heading: [
  { id: 'content', title: 'secContent', fields: [
    { kind: 'text', key: 'text', label: 'fText', idAttr: 'data-heading-text', mergeTags: true },
    { kind: 'select', key: 'level', label: 'fHeadingLevel', options: [['1', 'H1'], ['2', 'H2'], ['3', 'H3']], numeric: true },
  ] },
  { id: 'style', title: 'secStyle', fields: [
    { kind: 'number', key: 'fontSize', label: 'fFontSize', min: 12, max: 64 },
    { kind: 'color', key: 'color', label: 'fColor' },
    { kind: 'align', key: 'align' },
  ] },
],
  image: [
  { id: 'image', title: 'secImage', fields: [
    { kind: 'text', key: 'src', label: 'fImageUrl', display: (v, t) => (v.startsWith('data:') ? t('uploadedImage') : v) },
    { kind: 'upload', key: 'src' },
    { kind: 'text', key: 'alt', label: 'fAltText', mergeTags: true },
    { kind: 'text', key: 'href', label: 'fLinkUrl', mergeTags: true },
  ] },
  { id: 'style', title: 'secStyle', fields: [
    { kind: 'number', key: 'widthPercent', label: 'fWidthPercent', min: 5, max: 100 },
    { kind: 'align', key: 'align' },
  ] },
],
  button: [
  { id: 'content', title: 'secContent', fields: [
    { kind: 'text', key: 'text', label: 'fLabel', mergeTags: true },
    { kind: 'text', key: 'href', label: 'fLinkUrl', mergeTags: true },
  ] },
  { id: 'style', title: 'secStyle', fields: [
    { kind: 'color', key: 'backgroundColor', label: 'fBackground' },
    { kind: 'color', key: 'color', label: 'fTextColor' },
    { kind: 'number', key: 'fontSize', label: 'fFontSize', min: 10, max: 32 },
    { kind: 'number', key: 'borderRadius', label: 'fCornerRadius', min: 0, max: 40 },
    { kind: 'number', key: 'innerPaddingY', label: 'fInnerPaddingY', min: 0, max: 40 },
    { kind: 'number', key: 'innerPaddingX', label: 'fInnerPaddingX', min: 0, max: 80 },
    { kind: 'align', key: 'align' },
  ] },
],
  divider: [
  { id: 'style', title: 'secStyle', fields: [
    { kind: 'color', key: 'color', label: 'fColor' },
    { kind: 'number', key: 'thickness', label: 'fThickness', min: 1, max: 10 },
  ] },
],
  spacer: [{ id: 'style', title: 'secStyle', fields: [{ kind: 'number', key: 'height', label: 'fHeight', min: 4, max: 200 }] }],
  html: [
  { id: 'content', title: 'secContent', fields: [
    { kind: 'text', key: 'html', label: 'fHtml', multiline: true },
    { kind: 'hint', className: 'mc-warn', icon: 'warn', text: 'htmlWarning' },
  ] },
],
};

/** Design JSON schema. This is the single source of truth: editor edits it, renderer turns it into HTML. */

export type Align = 'left' | 'center' | 'right';

/**
 * Optional colors applied when the reader's mail client is in dark mode (`@media (prefers-color-scheme: dark)`,
 * Outlook.com `[data-ogsc]` / `[data-ogsb]`). Omitted = the client decides (it may keep or auto-invert the light color),
 * except text / heading colors that would be hard to read on the dark background: the export then picks the dark text
 * default (`autoDarkText`, render/dark.ts).
 */
export interface DarkColors {
  color?: string;
}

import type { Lock } from './lock.js';
export type { Lock } from './lock.js';

export interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface BlockBase {
  id: string;
  padding: Padding;
  /** Content locking (ROADMAP 4-6, core/lock.ts): editor guidance only, never rendered. */
  lock?: Lock;
}

export interface TextBlock extends BlockBase {
  type: 'text';
  /** Sanitized rich-text HTML (b, i, u, a, ul, ol, br, p ...). */
  html: string;
  color: string;
  fontSize: number;
  lineHeight: number;
  align: Align;
  /** Optional text color used when the reader's client is in dark mode. */
  dark?: DarkColors;
}

export interface HeadingBlock extends BlockBase {
  type: 'heading';
  text: string;
  level: 1 | 2 | 3;
  color: string;
  fontSize: number;
  align: Align;
  /** Optional text color used in dark mode. */
  dark?: DarkColors;
}

export interface ImageBlock extends BlockBase {
  type: 'image';
  src: string;
  alt: string;
  href: string;
  /** 1-100, width relative to the column. */
  widthPercent: number;
  align: Align;
  /**
   * Optional: the id of the media-library asset `src` came from (`MediaAsset.id`). Set when an image is chosen from the
   * library, uploaded through a `MediaAdapter` or returned with an id by `onSelectImage`; removed when the URL is typed.
   * Never rendered. Used to tell that an asset is in use before deleting it. At most 200 characters.
   */
  assetId?: string;
}

export interface ButtonBlock extends BlockBase {
  type: 'button';
  text: string;
  href: string;
  backgroundColor: string;
  color: string;
  borderRadius: number;
  fontSize: number;
  innerPaddingY: number;
  innerPaddingX: number;
  align: Align;
  /** Optional button / label colors used in dark mode. */
  dark?: DarkColors & { backgroundColor?: string };
}

export interface DividerBlock extends BlockBase {
  type: 'divider';
  color: string;
  thickness: number;
  /** Optional line color used in dark mode. */
  dark?: DarkColors;
}

export interface SpacerBlock extends BlockBase {
  type: 'spacer';
  height: number;
}

export interface HtmlBlock extends BlockBase {
  type: 'html';
  /**
   * Custom HTML. Sanitized on export and on the canvas with the `html` allow-list profile (tables, basic tags, safe inline
   * styles, `{{merge_tags}}`). Removed: comments incl. MSO conditional comments, `<style>` / `<script>` / `<svg>` ...,
   * `class` / `id` / event handlers, and URLs other than http(s) / mailto / tel / sms / # / `/path` / `{{...}}` (e.g. `cid:`,
   * relative `images/a.png`, `*|UNSUB|*`). `renderHtml(d, { trustedHtml: true })` emits it verbatim (trusted authors only).
   */
  html: string;
}

export type BuiltinBlock = TextBlock | HeadingBlock | ImageBlock | ButtonBlock | DividerBlock | SpacerBlock | HtmlBlock;
/** Types of the built-in blocks (custom blocks use namespaced types such as "acme/countdown"). */
export type BlockType = BuiltinBlock['type'];

/** A namespaced block type: `vendor/name`, lowercase letters, digits and dashes (e.g. "acme/countdown"). */
export type CustomBlockType = `${string}/${string}`;
/** A JSON value stored in a custom block's `attrs`. */
export type AttrValue = string | number | boolean | null | AttrValue[] | { [key: string]: AttrValue };

/**
 * A block from a plugin (`defineBlocks` / `EditorOptions.blocks`). Its own values live in `attrs`, so they never
 * collide with the common fields. A design keeps custom blocks even where no definition is registered (they are
 * preserved as they are, shown as "missing plugin" in the editor and left out of the export).
 */
export interface CustomBlock extends BlockBase {
  type: CustomBlockType;
  /** Version of the block definition the attrs were written with (see `CustomBlockDefinition.version` / `migrate`). */
  v?: number;
  attrs: Record<string, AttrValue>;
}

export type Block = BuiltinBlock | CustomBlock;

export interface Column {
  id: string;
  blocks: Block[];
}

export interface Row {
  id: string;
  /** Content locking (ROADMAP 4-6, core/lock.ts): editor guidance only, never rendered. */
  lock?: Lock;
  /** Relative column widths, e.g. [1,2] => 33% / 67%. columns.length === ratios.length */
  ratios: number[];
  columns: Column[];
  backgroundColor: string; // '' = transparent
  padding: Padding;
  stackOnMobile: boolean;
  /** Optional background used in dark mode. */
  dark?: { backgroundColor?: string };
  /**
   * Display condition (ROADMAP 6-3): the row is sent only when the host's condition with this id is true. Only the id
   * (and the label shown in the editor) is stored; the template code comes from `displayConditions` at render time.
   */
  condition?: RowCondition;
}

export type { RowCondition } from './conditions.js';
import type { RowCondition } from './conditions.js';

/* ---------- global styles (ROADMAP 4-1; validated in core/styles.ts) ---------- */

/** One named color of the palette (shown as a swatch in every color picker). */
export interface PaletteColor {
  name: string;
  color: string;
}

/** A web font: `family` is the name used in the font stack, `url` the stylesheet that defines it (e.g. Google Fonts). */
export interface WebFont {
  family: string;
  url: string;
}

/** `design.body.styles`: a brand palette, defaults for new blocks, web fonts. A design without it renders as before. */
export interface DesignStyles {
  /** Brand colors (at most 16). */
  palette?: PaletteColor[];
  /** Defaults for new text blocks. */
  text?: { color?: string; fontSize?: number; lineHeight?: number };
  /** Defaults for new headings. */
  heading?: { color?: string };
  /** Defaults for new buttons. */
  button?: { backgroundColor?: string; color?: string; borderRadius?: number };
  /** Web fonts loaded in clients that support them (at most 4). Outlook (Word) never loads them and uses the rest of the stack. */
  fonts?: WebFont[];
}

export interface BodySettings {
  backgroundColor: string;
  contentBackgroundColor: string;
  contentWidth: number;
  fontFamily: string;
  preheader: string;
  /**
   * Optional page / content backgrounds used in dark mode, and the default text color in dark mode for text without
   * its own color (e.g. Custom HTML) on areas that are actually dark in dark mode (default #ffffff; light areas keep
   * #000000).
   */
  dark?: { backgroundColor?: string; contentBackgroundColor?: string; color?: string };
  /** Language of the email content (BCP 47, e.g. "en", "ja", "pt-BR"). Exported as `<html lang>`. Default "en". */
  lang?: string;
  /** Text direction of the email content. Default "ltr". */
  dir?: 'ltr' | 'rtl' | 'auto';
  /** Global styles (palette, defaults for new text / heading / button blocks, web fonts). */
  styles?: DesignStyles;
}

export interface Design {
  version: 1;
  body: BodySettings;
  rows: Row[];
}

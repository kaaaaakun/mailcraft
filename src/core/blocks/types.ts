/**
 * Block definitions (internal, roadmap 0-7). One `BlockDefinition` per block type describes everything the
 * library needs at render time: defaults, normalization, HTML / plain-text output, display name and icon.
 * Kept out on purpose (so renderers do not bundle them): the JSON Schema (`<type>Schema` exports, collected in
 * schemas.ts) and the properties panel (editor/block-panels.ts). Core and editor code look a type up in the
 * registry (`registry.ts`) instead of switching on `block.type`.
 *
 * Not public yet: Phase 3 (custom blocks / plugins) will expose a `registerBlock()` built on this shape.
 * Everything here is DOM-free.
 */
import type { MessageKey } from '../../i18n/index.js';
import type { BlockLabels } from '../defaults.js';
import type { Block, BlockType, Padding } from '../types.js';
import type { ExportCtx } from '../render/shared.js';
import type { Delims } from '../render/wrap.js';
import type { FieldReader } from './fields.js';

/** Schema fragments shared by every block (built in schema.ts with the normalizer's LIMITS). */
export interface SchemaParts {
  color: object;
  align: object;
  range(r: readonly [number, number], integer?: boolean): object;
  dark(...keys: string[]): object;
}

/** Helpers the plain-text renderer hands to a block (so definitions do not import the renderer). */
export interface PlainTextEnv {
  /** Line width (0 = no wrapping). */
  width: number;
  /** Sanitize `html` with `profile` and lay it out as wrapped paragraphs / lists / tables. */
  paras(html: string, profile: 'rich' | 'html'): string[];
  /** A heading in the configured style (underline / uppercase / plain). */
  heading(text: string, level: number): string[];
  /** One wrapped line of plain text. */
  line(text: string): string[];
  /** Inline "(url)" or a footnote marker "[1]", depending on the `links` option. */
  link(href: string): string;
  /** How a URL is shown when it is the whole content (button target). */
  showUrl(href: string): string;
  /** Custom merge-tag delimiters (`PlainTextOptions.mergeTagSyntax` as an object), when set. */
  delims?: Delims;
}

/** JSON Schema of a block type: its own properties and a one-line description (id / type / padding are common). */
export type BlockSchema = (s: SchemaParts) => { properties: Record<string, unknown>; description: string };

export interface BlockDefinition<T extends Block = Block> {
  type: T['type'];
  /** i18n key of the display name (palette, canvas tag, panel title, announcements). */
  label: MessageKey;
  /** Name of an icon in editor/icons.ts. */
  icon: string;
  /** A new block with default values (key order = JSON key order of saved designs). */
  create(id: string, labels: BlockLabels): T;
  /** Normalize a raw object: `base` holds the already-validated id / type / padding, `d` the defaults. */
  normalize(f: FieldReader, base: { id: string; type: T['type']; padding: Padding }, d: T): T;
  /**
   * HTML of a normalized block. `x` is only given by the exporter; without it (editor canvas) the plain cross-client
   * markup is returned. `trustedHtml`: the caller opted out of sanitizing custom HTML.
   */
  render(b: T, x: ExportCtx | undefined, trustedHtml: boolean): string;
  /** Lines of the text/plain version ([] = nothing). */
  plainText(b: T, env: PlainTextEnv): string[];
  /**
   * What the exported markup shows WITHOUT its own color, so it inherits the dark-mode defaults (issue #59): `text` =
   * text that takes the inherited color (Custom HTML, image alt text shown when images are blocked), `link` = links
   * without an inline color (judged on the markup as exported, i.e. sanitized). Required, so that a new block type
   * cannot be forgotten; return `{}` when everything carries its own color.
   */
  inheritsColor(b: T): InheritedColors;
}

export interface InheritedColors { text?: boolean; link?: boolean }

/** Helper for authoring a definition with the block type narrowed. */
export const defineBlock = <T extends Block>(def: BlockDefinition<T>): BlockDefinition<T> => def;

export type AnyBlockDefinition = { [K in BlockType]: BlockDefinition<Extract<Block, { type: K }>> }[BlockType];

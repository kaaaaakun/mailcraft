/**
 * Block definitions (internal, roadmap 0-7). One `BlockDefinition` per block type describes everything the
 * library does with that type: defaults, normalization, JSON Schema, HTML / plain-text output and the properties
 * panel. Core and editor code look a type up in the registry (`registry.ts`) instead of switching on `block.type`.
 *
 * Not public yet: Phase 3 (custom blocks / plugins) will expose a `registerBlock()` built on this shape.
 * Everything here is DOM-free; the panel part is a declarative description the editor turns into controls.
 */
import type { MessageKey } from '../../i18n/index.js';
import type { BlockLabels } from '../defaults.js';
import type { Block, BlockType, Padding } from '../types.js';
import type { ExportCtx } from '../render/shared.js';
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
}

/** One control in the properties panel. `key` is the block field it edits. */
export type PanelField =
  | { kind: 'text'; key: string; label: MessageKey; multiline?: boolean; /** attribute set to the block id */ idAttr?: string; /** value shown in the input */ display?: (value: string, t: (k: MessageKey) => string) => string }
  | { kind: 'number'; key: string; label: MessageKey; min: number; max: number; step?: number }
  | { kind: 'color'; key: string; label: MessageKey }
  | { kind: 'align'; key: string }
  | { kind: 'select'; key: string; label: MessageKey; options: [string, string][]; /** store Number(value) */ numeric?: boolean }
  | { kind: 'upload'; key: string }
  | { kind: 'hint'; className: string; icon: string; text: MessageKey };

/** A collapsible panel section. `id` also keys the user's collapsed state, so keep ids stable across types. */
export interface PanelSection {
  id: string;
  title: MessageKey;
  fields: PanelField[];
}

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
  /** JSON Schema: the type-specific properties and a one-line description. */
  schema(s: SchemaParts): { properties: Record<string, unknown>; description: string };
  /**
   * HTML of a normalized block. `x` is only given by the exporter; without it (editor canvas) the plain cross-client
   * markup is returned. `trustedHtml`: the caller opted out of sanitizing custom HTML.
   */
  render(b: T, x: ExportCtx | undefined, trustedHtml: boolean): string;
  /** Lines of the text/plain version ([] = nothing). */
  plainText(b: T, env: PlainTextEnv): string[];
  /** Properties panel sections (the spacing section is added by the panel for every block). */
  panel: PanelSection[];
}

/** Helper for authoring a definition with the block type narrowed. */
export const defineBlock = <T extends Block>(def: BlockDefinition<T>): BlockDefinition<T> => def;

export type AnyBlockDefinition = { [K in BlockType]: BlockDefinition<Extract<Block, { type: K }>> }[BlockType];

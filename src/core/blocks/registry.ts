/**
 * Internal block registry (roadmap 0-7): block type -> definition. Core (normalize, schema, HTML / plain text) and
 * the editor (palette labels / icons, properties panel) look types up here instead of switching on `block.type`.
 *
 * Adding a built-in block type = one file in this folder + one entry in BUILTIN_BLOCKS (+ the type in core/types.ts
 * and its i18n label). The order of BUILTIN_BLOCKS is the order of the palette, the JSON Schema `oneOf`, etc.
 * The map is built from a plain array (no side-effect imports, so bundlers cannot drop a registration).
 */
import type { Block, BlockType } from '../types.js';
import { buttonBlock } from './button.js';
import { dividerBlock } from './divider.js';
import { headingBlock } from './heading.js';
import { htmlBlock } from './html.js';
import { imageBlock } from './image.js';
import { spacerBlock } from './spacer.js';
import { textBlock } from './text.js';
import type { AnyBlockDefinition, BlockDefinition } from './types.js';

/** Built-in blocks, in palette / schema order. A const tuple so that typed views (the JSON Schema `oneOf`) keep one entry per type. */
export const BUILTIN_BLOCKS = [textBlock, headingBlock, imageBlock, buttonBlock, dividerBlock, spacerBlock, htmlBlock] as const satisfies readonly AnyBlockDefinition[];

const registry = new Map<string, BlockDefinition>(BUILTIN_BLOCKS.map((d) => [d.type, d as unknown as BlockDefinition]));
const types: readonly BlockType[] = Object.freeze<BlockType[]>(BUILTIN_BLOCKS.map((d) => d.type));

/** All registered block types, in registration order. */
export const blockTypes = (): readonly BlockType[] => types;

/** The definition of a type (`undefined` for unknown types). */
export function getBlockDef<T extends BlockType>(type: T): BlockDefinition<Extract<Block, { type: T }>>;
export function getBlockDef(type: string): BlockDefinition | undefined;
export function getBlockDef(type: string): BlockDefinition | undefined {
  return registry.get(type);
}

/** Not built in: a plugin's block (`vendor/name`), or a type of a newer version that a design brought (core/keep.ts). */
export const isForeignType = (type: string): boolean => !registry.has(type);

/** Definitions in registration order. */
export const blockDefs = (): readonly BlockDefinition[] => [...registry.values()];

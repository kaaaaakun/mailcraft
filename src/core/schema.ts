/**
 * JSON Schema (draft 2020-12) for the design JSON. Ranges come from the same `LIMITS` the normalizer uses.
 * The schema describes what is accepted WITHOUT any correction; `normalizeDesign` is more lenient (it fixes
 * numeric strings, missing fields, out-of-range numbers, ...).
 */
import { STYLE_LIMITS } from './styles.js';
import { COLOR_PATTERN } from './safe.js';
import type { BlockRegistry } from './blocks/custom-types.js';
import type { AttributeSpec } from './blocks/custom.js';
import { listBounds, tableBounds } from './blocks/list-bounds.js';
import { pickText } from './localize.js';
import { CUSTOM_TYPE_RE } from './validate.js';
import { blockTypes, type BUILTIN_BLOCKS } from './blocks/registry.js';
import { BLOCK_SCHEMAS } from './blocks/schemas.js';
import { ALIGNS, DIRS, LANG_RE, LIMITS } from './validate.js';

const range = (r: readonly [number, number], integer = true) => ({ type: integer ? 'integer' : 'number', minimum: r[0], maximum: r[1] });
const color = { type: 'string', pattern: COLOR_PATTERN, description: 'Hex (#rgb, #rgba, #rrggbb, #rrggbbaa), rgb()/rgba()/hsl()/hsla() or a basic color name.' };
const align = { enum: [...ALIGNS] };
const dark = (...keys: string[]) => ({
  type: 'object',
  description: 'Optional colors used when the mail client is in dark mode.',
  properties: Object.fromEntries(keys.map((k) => [k, color])),
  additionalProperties: false,
});
const padding = {
  type: 'object',
  properties: { top: range(LIMITS.padding), right: range(LIMITS.padding), bottom: range(LIMITS.padding), left: range(LIMITS.padding) },
};
const lock = {
  type: 'object',
  additionalProperties: false,
  description: "Content locking (editor guidance, not a security boundary; never rendered): move = keeps its place, remove = cannot be deleted, edit 'content' = only its content (text / image / link) changes, 'none' = does not change. A row's 'content' also fixes its columns and blocks.",
  properties: { move: { const: true }, remove: { const: true }, edit: { enum: ['content', 'none'] } },
};
const blockBase = { id: { type: 'string', pattern: '^[A-Za-z0-9_:.-]{1,64}$', description: 'Unique within the design; generated when missing.' }, padding, lock };
const block = (type: string, props: Record<string, unknown>, description: string) => ({
  type: 'object',
  description,
  required: ['type'],
  properties: { type: { const: type }, ...blockBase, ...props },
});

type PerEntry<T, V> = { readonly [K in keyof T]: V }; // homomorphic: a tuple in, a tuple out
type BlockSchemas = PerEntry<typeof BUILTIN_BLOCKS, ReturnType<typeof block>>;

/** Shared fragments handed to each block definition's `schema()`. */
const parts = { color, align, range, dark };

export const designJsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://github.com/kaaaaakun/mailcraft/design.schema.json',
  title: 'Mailcraft design',
  type: 'object',
  required: ['rows'],
  properties: {
    version: { const: 1 },
    body: { $ref: '#/$defs/body' },
    rows: { type: 'array', items: { $ref: '#/$defs/row' } },
  },
  $defs: {
    body: {
      type: 'object',
      properties: {
        backgroundColor: color,
        contentBackgroundColor: color,
        contentWidth: range(LIMITS.contentWidth),
        fontFamily: { type: 'string', minLength: 1, maxLength: 200, pattern: "^[^;{}()\\\\<>&:/@!*=\\[\\]`|^~$%#+?\\u0000-\\u001f\\u007f-\\u009f]+$", description: 'Font stack: letters, digits, spaces, commas, quotes, dashes, dots only.' },
        preheader: { type: 'string' },
        dark: dark('backgroundColor', 'contentBackgroundColor', 'color'),
        lang: { type: 'string', pattern: LANG_RE.source, description: 'BCP 47 language tag of the content, exported as <html lang>. Default "en".' },
        dir: { enum: [...DIRS], description: 'Text direction of the content. Default "ltr".' },
        styles: {
          type: 'object',
          description: 'Global styles: brand palette (color-picker swatches), defaults for new blocks, web fonts. Optional.',
          properties: {
            palette: { type: 'array', maxItems: STYLE_LIMITS.palette, items: { type: 'object', required: ['color'], properties: { name: { type: 'string', maxLength: STYLE_LIMITS.name }, color } } },
            text: { type: 'object', properties: { color, fontSize: range(LIMITS.fontSize), lineHeight: range(LIMITS.lineHeight, false) } },
            heading: { type: 'object', properties: { color } },
            button: { type: 'object', properties: { backgroundColor: color, color, borderRadius: range(LIMITS.borderRadius) } },
            fonts: {
              type: 'array',
              maxItems: STYLE_LIMITS.fonts,
              description: 'Web fonts loaded with <link> (https, allowed hosts only: RenderOptions.fontHosts, default fonts.googleapis.com). Put the family first in body.fontFamily, followed by fallbacks.',
              items: { type: 'object', required: ['family', 'url'], properties: { family: { type: 'string', maxLength: STYLE_LIMITS.name, pattern: "^[^,'\";{}()\\\\<>&:/@!*=\\[\\]`|^~$%#+?\\u0000-\\u001f\\u007f-\\u009f]+$" }, url: { type: 'string', pattern: '^https://', maxLength: STYLE_LIMITS.url } } },
            },
          },
        },
      },
    },
    row: {
      type: 'object',
      description: 'A horizontal band with 1-12 columns. columns.length must equal ratios.length.',
      properties: {
        id: blockBase.id,
        lock,
        ratios: { type: 'array', minItems: LIMITS.columns[0], maxItems: LIMITS.columns[1], items: range(LIMITS.ratio, false) },
        columns: { type: 'array', minItems: LIMITS.columns[0], maxItems: LIMITS.columns[1], items: { $ref: '#/$defs/column' } },
        backgroundColor: { type: 'string', pattern: `^$|${COLOR_PATTERN}`, description: "'' means transparent." },
        padding,
        stackOnMobile: { type: 'boolean' },
        dark: dark('backgroundColor'),
        condition: {
          type: 'object',
          description: "Display condition: the row is sent only when the host's condition with this id is true (the template code comes from the host's displayConditions at render time, never from the design).",
          required: ['id'],
          additionalProperties: false,
          properties: { id: { type: 'string', pattern: '^[A-Za-z0-9_:.-]{1,64}$' }, label: { type: 'string', maxLength: 120 } },
        },
      },
    },
    column: {
      type: 'object',
      properties: { id: blockBase.id, blocks: { type: 'array', items: { $ref: '#/$defs/block' } } },
    },
    block: {
      // one entry per registered block type (typed as a tuple with one element per built-in block)
      oneOf: blockTypes().map((type) => { const { properties, description } = BLOCK_SCHEMAS[type](parts); return block(type, properties, description); }) as unknown as BlockSchemas,
    },
  },
} as const;

const attrSchema = (s: AttributeSpec): object => {
  switch (s.type) {
    case 'list': {
      const { min, max } = listBounds(s);
      return {
        type: 'array', maxItems: max, ...(min ? { minItems: min } : {}),
        items: { type: 'object', properties: Object.fromEntries(Object.entries(s.item).map(([k, a]) => [k, attrSchema(a)])) },
      };
    }
    case 'table': {
      const { maxRows, maxColumns } = tableBounds(s);
      return { type: 'array', maxItems: maxRows, items: { type: 'array', maxItems: maxColumns, items: attrSchema({ type: 'string', maxLength: s.maxLength }) } };
    }
    case 'number': return { type: 'number', ...(s.min !== undefined ? { minimum: s.min } : {}), ...(s.max !== undefined ? { maximum: s.max } : {}) };
    case 'boolean': return { type: 'boolean' };
    case 'color': return { type: 'string', pattern: s.allowEmpty ? `^$|${COLOR_PATTERN}` : COLOR_PATTERN };
    case 'enum': return { enum: [...s.options] };
    case 'string': return { type: 'string', ...(s.maxLength ? { maxLength: s.maxLength } : {}) };
    default: return { type: 'string' };
  }
};

/**
 * The Design JSON Schema including custom blocks (Phase 3). `designJsonSchema` describes the built-in blocks only; this
 * adds one entry per block of `blocks` (`defineBlocks`, with its declared attrs) and one for plugin blocks whose plugin
 * is not known here (any `vendor/name` type, attrs kept as they are). A fresh object on every call.
 */
export function getDesignJsonSchema(blocks?: BlockRegistry): typeof designJsonSchema {
  const s = structuredClone(designJsonSchema) as unknown as { $defs: { block: { oneOf: object[] } } };
  const known = blocks?.types() ?? [];
  const v = { type: 'integer', minimum: 1, description: 'Version of the plugin definition the attrs were written with.' };
  for (const type of known) {
    const def = blocks?.get(type);
    if (!def) continue;
    s.$defs.block.oneOf.push(block(type, { v, attrs: { type: 'object', properties: Object.fromEntries(Object.entries(def.attributes).map(([k, a]) => [k, attrSchema(a)])) } }, `Custom block (plugin): ${pickText(def.title, 'en') || type}.`));
  }
  s.$defs.block.oneOf.push({
    type: 'object', required: ['type'], description: 'A plugin block whose plugin is not known here: kept as it is.',
    properties: { type: { type: 'string', pattern: CUSTOM_TYPE_RE.source, ...(known.length ? { not: { enum: known } } : {}) }, ...blockBase, v, attrs: { type: 'object' } },
  });
  return s as unknown as typeof designJsonSchema;
}

/**
 * JSON Schema fragment per block type, used only by `designJsonSchema` (schema.ts). Separate from the definitions
 * so that renderHtml / the editor do not bundle the schema text. `Record<BlockType, ...>`: a missing entry does not compile.
 */
import type { BlockType } from '../types.js';
import { buttonSchema } from './button.js';
import { dividerSchema } from './divider.js';
import { headingSchema } from './heading.js';
import { htmlSchema } from './html.js';
import { imageSchema } from './image.js';
import { spacerSchema } from './spacer.js';
import { textSchema } from './text.js';
import type { BlockSchema } from './types.js';

export const BLOCK_SCHEMAS: Record<BlockType, BlockSchema> = { text: textSchema, heading: headingSchema, image: imageSchema, button: buttonSchema, divider: dividerSchema, spacer: spacerSchema, html: htmlSchema };

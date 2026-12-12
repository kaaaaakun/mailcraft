import { getBlockDef } from '../../blocks/registry.js';
import type { Block, CustomBlock } from '../../types.js';
import type { BlockRegistry } from '../../blocks/custom-types.js';
import type { ExportCtx } from '../shared.js';
import type { Delims } from '../wrap.js';

/**
 * Block markup for an already-normalized block (see `normalizeBlock`), from the block's definition (core/blocks/*.ts).
 * `x` is only given by the exporter; without it (editor canvas) the plain cross-client markup is returned. `delims`: the
 * custom merge-tag delimiters for the canvas (the export has them in `x.delims`).
 */
export function renderNormalizedBlock(b: Block, trustedHtml: boolean, x?: ExportCtx, blocks?: BlockRegistry, delims?: Delims): string {
  return getBlockDef(b.type as string)?.render(b, x, trustedHtml) ?? blocks?.get(b.type)?.html(b as CustomBlock, x, undefined, delims) ?? '';
}

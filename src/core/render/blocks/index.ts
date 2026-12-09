import { getBlockDef } from '../../blocks/registry.js';
import type { Block } from '../../types.js';
import type { ExportCtx } from '../shared.js';

/**
 * Block markup for an already-normalized block (see `normalizeBlock`), from the block's definition (core/blocks/*.ts).
 * `x` is only given by the exporter; without it (editor canvas) the plain cross-client markup is returned.
 */
export function renderNormalizedBlock(b: Block, trustedHtml: boolean, x?: ExportCtx): string {
  return getBlockDef(b.type as string)?.render(b, x, trustedHtml) ?? '';
}

import { newCtx, normalizeBlock } from '../validate.js';
import type { Block } from '../types.js';
import { renderNormalizedBlock } from './blocks/index.js';
import type { RenderOptions } from './shared.js';
import { customDelims } from './wrap.js';

/**
 * Inner HTML of a block (without the surrounding padding cell). Shared by the exporter and the editor canvas.
 * Every field is coerced / validated first (see `normalizeBlock`), `text` HTML and the `html` block are sanitized.
 * `mergeTagSyntax` as in the export: custom delimiters keep such tags whole when a plugin attribute is cut to its maxLength.
 */
export function renderBlockContent(b: Block, opts: Pick<RenderOptions, 'trustedHtml' | 'blocks' | 'mergeTagSyntax'> = {}): string {
  const nb = normalizeBlock(b, newCtx());
  return nb ? renderNormalizedBlock(nb, !!opts.trustedHtml, undefined, opts.blocks, customDelims(opts.mergeTagSyntax)) : '';
}

import type { Block } from '../../types.js';
import type { ExportCtx } from '../shared.js';
import { renderButton } from './button.js';
import { renderDivider } from './divider.js';
import { renderHeading } from './heading.js';
import { renderHtmlBlock } from './html.js';
import { renderImage } from './image.js';
import { renderSpacer } from './spacer.js';
import { renderText } from './text.js';

/**
 * Block markup for an already-normalized block (see `normalizeBlock`).
 * `x` is only given by the exporter; without it (editor canvas) the plain cross-client markup is returned.
 */
export function renderNormalizedBlock(b: Block, trustedHtml: boolean, x?: ExportCtx): string {
  switch (b.type) {
    case 'text':
      return renderText(b, x);
    case 'heading':
      return renderHeading(b, x);
    case 'image':
      return renderImage(b, x);
    case 'button':
      return renderButton(b, x);
    case 'divider':
      return renderDivider(b, x);
    case 'spacer':
      return renderSpacer(b, x);
    case 'html':
      return renderHtmlBlock(b, trustedHtml);
  }
}

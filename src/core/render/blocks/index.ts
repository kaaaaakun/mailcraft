import type { Block } from '../../types.js';
import { renderButton } from './button.js';
import { renderDivider } from './divider.js';
import { renderHeading } from './heading.js';
import { renderHtmlBlock } from './html.js';
import { renderImage } from './image.js';
import { renderSpacer } from './spacer.js';
import { renderText } from './text.js';

/** Block markup for an already-normalized block (see `normalizeBlock`). */
export function renderNormalizedBlock(b: Block, trustedHtml: boolean): string {
  switch (b.type) {
    case 'text':
      return renderText(b);
    case 'heading':
      return renderHeading(b);
    case 'image':
      return renderImage(b);
    case 'button':
      return renderButton(b);
    case 'divider':
      return renderDivider(b);
    case 'spacer':
      return renderSpacer(b);
    case 'html':
      return renderHtmlBlock(b, trustedHtml);
  }
}

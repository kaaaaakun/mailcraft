import { esc } from '../../safe.js';
import { sanitizeHtml } from '../../sanitize-html.js';
import type { TextBlock } from '../../types.js';
import { MSO_FONT_CLASS } from '../mso.js';

export const renderText = (b: TextBlock): string =>
  `<div class="${MSO_FONT_CLASS}" style="font-size:${b.fontSize}px;line-height:${b.lineHeight};color:${esc(b.color)};text-align:${b.align};">${sanitizeHtml(b.html, 'rich')}</div>`;

import { esc } from '../../safe.js';
import type { HeadingBlock } from '../../types.js';
import { MSO_FONT_CLASS } from '../mso.js';

export const renderHeading = (b: HeadingBlock): string =>
  `<h${b.level} class="${MSO_FONT_CLASS}" style="margin:0;font-size:${b.fontSize}px;line-height:1.3;font-weight:700;color:${esc(b.color)};text-align:${b.align};">${esc(b.text)}</h${b.level}>`;

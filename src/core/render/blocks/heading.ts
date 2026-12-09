import { esc } from '../../safe.js';
import type { HeadingBlock } from '../../types.js';
import { classAttr } from '../dark.js';
import { MSO_FONT_CLASS } from '../mso.js';
import type { ExportCtx } from '../shared.js';

export const renderHeading = (b: HeadingBlock, x?: ExportCtx): string =>
  `<h${b.level}${classAttr(MSO_FONT_CLASS, x?.dark.add({ color: b.dark?.color }))} style="margin:0;font-size:${b.fontSize}px;line-height:1.3;font-weight:700;color:${esc(b.color)};text-align:${b.align};">${esc(b.text)}</h${b.level}>`;

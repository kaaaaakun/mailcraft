import { esc } from '../../safe.js';
import { sanitizeHtml } from '../../sanitize-html.js';
import type { TextBlock } from '../../types.js';
import { classAttr } from '../dark.js';
import { MSO_FONT_CLASS } from '../mso.js';
import type { ExportCtx } from '../shared.js';

export const renderText = (b: TextBlock, x?: ExportCtx): string =>
  `<div${classAttr(MSO_FONT_CLASS, x?.dark.add({ color: b.dark?.color }))} style="font-size:${b.fontSize}px;line-height:${b.lineHeight};color:${esc(b.color)};text-align:${b.align};">${sanitizeHtml(b.html, 'rich')}</div>`;

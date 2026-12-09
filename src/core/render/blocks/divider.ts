import { esc } from '../../safe.js';
import type { DividerBlock } from '../../types.js';
import { classAttr } from '../dark.js';
import type { ExportCtx } from '../shared.js';

export const renderDivider = (b: DividerBlock, x?: ExportCtx): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td${classAttr(x?.dark.add({ borderColor: b.dark?.color }))} style="border-top:${b.thickness}px solid ${esc(b.color)};font-size:0;line-height:0;">&nbsp;</td></tr></table>`;

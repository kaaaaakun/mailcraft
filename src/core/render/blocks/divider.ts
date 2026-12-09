import { esc } from '../../safe.js';
import type { DividerBlock } from '../../types.js';

export const renderDivider = (b: DividerBlock): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:${b.thickness}px solid ${esc(b.color)};font-size:0;line-height:0;">&nbsp;</td></tr></table>`;

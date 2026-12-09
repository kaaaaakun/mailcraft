import type { SpacerBlock } from '../../types.js';
import type { ExportCtx } from '../shared.js';

/** Spacer. The export uses a table cell with `height` because Outlook ignores the height of a `<div>`. */
export const renderSpacer = (b: SpacerBlock, x?: ExportCtx): string =>
  x
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="${b.height}" style="height:${b.height}px;font-size:0;line-height:${b.height}px;">&nbsp;</td></tr></table>`
    : `<div style="height:${b.height}px;line-height:${b.height}px;font-size:0;">&nbsp;</div>`;

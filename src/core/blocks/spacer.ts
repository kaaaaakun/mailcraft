import { pad } from '../ids.js';
import type { SpacerBlock } from '../types.js';
import { LIMITS } from './fields.js';
import { defineBlock, type BlockSchema } from './types.js';

/** Vertical space. The export uses a table cell with `height` because Outlook ignores the height of a `<div>`. */
export const spacerBlock = defineBlock<SpacerBlock>({
  type: 'spacer',
  label: 'blockSpacer',
  icon: 'spacer',
  create: (id) => ({ id, type: 'spacer', height: 24, padding: pad(0, 0, 0, 0) }),
  normalize: (f, base, d) => ({ ...base, height: f.num('height', LIMITS.spacerHeight, d.height) }),
  render: (b, x) =>
    x
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="${b.height}" style="height:${b.height}px;font-size:0;line-height:${b.height}px;">&nbsp;</td></tr></table>`
      : `<div style="height:${b.height}px;line-height:${b.height}px;font-size:0;">&nbsp;</div>`,
  plainText: () => [],
  inheritsColor: () => ({}),
});

/** JSON Schema of the block (only `designJsonSchema` uses it; a separate export so renderers do not bundle it). */
export const spacerSchema: BlockSchema = (s) => ({ properties: { height: s.range(LIMITS.spacerHeight) }, description: 'Vertical space.' });

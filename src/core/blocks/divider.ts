import { pad } from '../ids.js';
import { classAttr } from '../render/dark.js';
import { esc } from '../safe.js';
import type { DividerBlock } from '../types.js';
import { LIMITS } from './fields.js';
import { defineBlock, type BlockSchema } from './types.js';

/** Horizontal rule. */
export const dividerBlock = defineBlock<DividerBlock>({
  type: 'divider',
  label: 'blockDivider',
  icon: 'divider',
  create: (id) => ({ id, type: 'divider', color: '#e5e7eb', thickness: 1, padding: pad(10, 20, 10, 20) }),
  normalize: (f, base, d) => ({ ...base, color: f.color('color', d.color), thickness: f.num('thickness', LIMITS.thickness, d.thickness), ...f.dark(['color']) }),
  render: (b, x) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td${classAttr(x?.dark.add({ borderColor: b.dark?.color }))} style="border-top:${b.thickness}px solid ${esc(b.color)};font-size:0;line-height:0;">&nbsp;</td></tr></table>`,
  plainText: (_b, env) => ['-'.repeat(env.width > 0 ? Math.min(env.width, 40) : 40)],
  inheritsColor: () => ({}), // a border, no text
});

/** JSON Schema of the block (only `designJsonSchema` uses it; a separate export so renderers do not bundle it). */
export const dividerSchema: BlockSchema = (s) => ({ properties: { color: s.color, thickness: s.range(LIMITS.thickness), dark: s.dark('color') }, description: 'Horizontal rule.' });

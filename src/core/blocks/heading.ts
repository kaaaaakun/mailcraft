import { pad } from '../ids.js';
import { classAttr } from '../render/dark.js';
import { MSO_FONT_CLASS } from '../render/mso.js';
import { esc } from '../safe.js';
import type { HeadingBlock } from '../types.js';
import { ALIGNS, LIMITS } from './fields.js';
import { defineBlock } from './types.js';

/** Plain-text heading (h1-h3). */
export const headingBlock = defineBlock<HeadingBlock>({
  type: 'heading',
  label: 'blockHeading',
  icon: 'heading',
  create: (id, labels) => ({ id, type: 'heading', text: labels.heading ?? 'Your heading', level: 1, color: '#111111', fontSize: 28, align: 'left', padding: pad(10, 20, 10, 20) }),
  normalize: (f, base, d) => ({ ...base, text: f.str('text', d.text), level: f.num('level', LIMITS.level, d.level) as 1 | 2 | 3, color: f.color('color', d.color), fontSize: f.num('fontSize', LIMITS.fontSize, d.fontSize), align: f.enum('align', ALIGNS, d.align), ...f.dark(['color']) }),
  schema: (s) => ({
    properties: { text: { type: 'string' }, level: s.range(LIMITS.level), color: s.color, fontSize: s.range(LIMITS.fontSize), align: s.align, dark: s.dark('color') },
    description: 'Plain-text heading (h1-h3).',
  }),
  render: (b, x) =>
    `<h${b.level}${classAttr(MSO_FONT_CLASS, x?.dark.add({ color: b.dark?.color }))} style="margin:0;font-size:${b.fontSize}px;line-height:1.3;font-weight:700;color:${esc(b.color)};text-align:${b.align};">${esc(b.text)}</h${b.level}>`,
  plainText: (b, env) => env.heading(b.text, b.level),
  panel: [
    { id: 'content', title: 'secContent', fields: [
      { kind: 'text', key: 'text', label: 'fText', idAttr: 'data-heading-text' },
      { kind: 'select', key: 'level', label: 'fHeadingLevel', options: [['1', 'H1'], ['2', 'H2'], ['3', 'H3']], numeric: true },
    ] },
    { id: 'style', title: 'secStyle', fields: [
      { kind: 'number', key: 'fontSize', label: 'fFontSize', min: 12, max: 64 },
      { kind: 'color', key: 'color', label: 'fColor' },
      { kind: 'align', key: 'align' },
    ] },
  ],
});

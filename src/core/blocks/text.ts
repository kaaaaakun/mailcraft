import { pad } from '../ids.js';
import { MSO_FONT_CLASS } from '../render/mso.js';
import { classAttr } from '../render/dark.js';
import { esc } from '../safe.js';
import { sanitizeHtml } from '../sanitize-html.js';
import type { TextBlock } from '../types.js';
import { ALIGNS, LIMITS } from './fields.js';
import { defineBlock } from './types.js';

const escText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Rich text: sanitized HTML (b, i, u, a, lists, br, p ...). */
export const textBlock = defineBlock<TextBlock>({
  type: 'text',
  label: 'blockText',
  icon: 'text',
  create: (id, labels) => ({ id, type: 'text', html: `<p style="margin:0">${escText(labels.text ?? 'Write something great here…')}</p>`, color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left', padding: pad() }),
  normalize: (f, base, d) => ({ ...base, html: f.str('html', d.html), color: f.color('color', d.color), fontSize: f.num('fontSize', LIMITS.fontSize, d.fontSize), lineHeight: f.num('lineHeight', LIMITS.lineHeight, d.lineHeight, false), align: f.enum('align', ALIGNS, d.align), ...f.dark(['color']) }),
  schema: (s) => ({
    properties: { html: { type: 'string', description: 'Rich-text HTML; sanitized on render (allow-list).' }, color: s.color, fontSize: s.range(LIMITS.fontSize), lineHeight: s.range(LIMITS.lineHeight, false), align: s.align, dark: s.dark('color') },
    description: 'Rich text paragraph(s).',
  }),
  render: (b, x) =>
    `<div${classAttr(MSO_FONT_CLASS, x?.dark.add({ color: b.dark?.color }))} style="font-size:${b.fontSize}px;line-height:${b.lineHeight};color:${esc(b.color)};text-align:${b.align};">${sanitizeHtml(b.html, 'rich')}</div>`,
  plainText: (b, env) => env.paras(b.html, 'rich'),
  panel: [
    // Inline formatting lives in the floating text toolbar on the canvas (text-toolbar.ts); this is only a pointer to it.
    { id: 'format', title: 'secFormat', fields: [{ kind: 'hint', className: 'mc-hint mc-format-hint', icon: 'text', text: 'formatHint' }] },
    { id: 'style', title: 'secStyle', fields: [
      { kind: 'number', key: 'fontSize', label: 'fFontSize', min: 10, max: 48 },
      { kind: 'number', key: 'lineHeight', label: 'fLineHeight', min: 1, max: 3, step: 0.1 },
      { kind: 'color', key: 'color', label: 'fColor' },
      { kind: 'align', key: 'align' },
    ] },
  ],
});

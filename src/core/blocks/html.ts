import { pad } from '../ids.js';
import { sanitizeHtml } from '../sanitize-html.js';
import type { HtmlBlock } from '../types.js';
import { defineBlock } from './types.js';

/** Custom HTML: sanitized with the `html` profile unless the caller opted into `trustedHtml`. */
export const htmlBlock = defineBlock<HtmlBlock>({
  type: 'html',
  label: 'blockHtml',
  icon: 'html',
  create: (id) => ({ id, type: 'html', html: '<p style="margin:0">Custom HTML</p>', padding: pad(0, 0, 0, 0) }),
  normalize: (f, base, d) => ({ ...base, html: f.str('html', d.html) }),
  schema: () => ({
    properties: { html: { type: 'string', description: 'Custom HTML; sanitized (tables and inline styles kept) unless renderHtml gets trustedHtml: true.' } },
    description: 'Custom HTML block.',
  }),
  render: (b, _x, trustedHtml) => (trustedHtml ? b.html : sanitizeHtml(b.html, 'html')),
  plainText: (b, env) => env.paras(b.html, 'html'),
  panel: [
    { id: 'content', title: 'secContent', fields: [
      { kind: 'text', key: 'html', label: 'fHtml', multiline: true },
      { kind: 'hint', className: 'mc-warn', icon: 'warn', text: 'htmlWarning' },
    ] },
  ],
});

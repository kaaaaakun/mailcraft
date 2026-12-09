import { pad } from '../ids.js';
import { sanitizeHtml } from '../sanitize-html.js';
import type { HtmlBlock } from '../types.js';
import { defineBlock, type BlockSchema } from './types.js';

/** Custom HTML: sanitized with the `html` profile unless the caller opted into `trustedHtml`. */
export const htmlBlock = defineBlock<HtmlBlock>({
  type: 'html',
  label: 'blockHtml',
  icon: 'html',
  create: (id) => ({ id, type: 'html', html: '<p style="margin:0">Custom HTML</p>', padding: pad(0, 0, 0, 0) }),
  normalize: (f, base, d) => ({ ...base, html: f.str('html', d.html) }),
  render: (b, _x, trustedHtml) => (trustedHtml ? b.html : sanitizeHtml(b.html, 'html')),
  plainText: (b, env) => env.paras(b.html, 'html'),
  // Arbitrary markup: assume text and links without colors.
  inheritsColor: () => ({ text: true, link: true }),
});

/** JSON Schema of the block (only `designJsonSchema` uses it; a separate export so renderers do not bundle it). */
export const htmlSchema: BlockSchema = () => ({
    properties: { html: { type: 'string', description: 'Custom HTML; sanitized (tables and inline styles kept) unless renderHtml gets trustedHtml: true.' } },
    description: 'Custom HTML block.',
  });

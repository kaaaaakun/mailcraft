import { sanitizeHtml } from '../../sanitize-html.js';
import type { HtmlBlock } from '../../types.js';

/** Custom HTML: sanitized with the `html` profile unless the caller opted into `trustedHtml`. */
export const renderHtmlBlock = (b: HtmlBlock, trustedHtml: boolean): string => (trustedHtml ? b.html : sanitizeHtml(b.html, 'html'));

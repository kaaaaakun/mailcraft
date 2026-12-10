import { pad } from '../ids.js';
import { esc, safeImgSrc, safeUrl } from '../safe.js';
import type { ImageBlock } from '../types.js';
import { ALIGNS, LIMITS } from './fields.js';
import { defineBlock, type BlockSchema } from './types.js';

/** Longest `ImageBlock.assetId` kept (= `MEDIA_LIMITS.id`). */
export const ASSET_ID_MAX = 200;

/**
 * Image. With an export context the `<img>` gets a pixel `width` attribute computed from the column width
 * (Outlook ignores percentage widths and would show the image at its natural size), `border="0"`, `display:block`
 * (no baseline gap) and a fluid `width:%; max-width:px; height:auto` style for every other client.
 */
export const imageBlock = defineBlock<ImageBlock>({
  type: 'image',
  label: 'blockImage',
  icon: 'image',
  create: (id) => ({ id, type: 'image', src: '', alt: '', href: '', widthPercent: 100, align: 'center', padding: pad(0, 0, 0, 0) }),
  normalize: (f, base, d) => {
    const assetId = f.optStr('assetId', ASSET_ID_MAX);
    return { ...base, src: f.str('src', ''), alt: f.str('alt', ''), href: f.str('href', ''), widthPercent: f.num('widthPercent', LIMITS.widthPercent, d.widthPercent), align: f.enum('align', ALIGNS, d.align), ...(assetId !== undefined ? { assetId } : {}) };
  },
  render(b, x) {
    const src = safeImgSrc(b.src);
    if (!src) return '';
    const href = safeUrl(b.href);
    const link = (img: string) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">${img}</a>` : img);
    if (!x) {
      const img = `<img src="${esc(src)}" alt="${esc(b.alt)}" width="${b.widthPercent}%" style="display:inline-block;width:${b.widthPercent}%;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;">`;
      return `<div style="text-align:${b.align};font-size:0;line-height:0;">${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${img}</a>` : img}</div>`;
    }
    const px = Math.max(1, Math.round((x.width * b.widthPercent) / 100));
    const margin = b.align === 'center' ? '0 auto' : b.align === 'right' ? '0 0 0 auto' : '0';
    const img = `<img src="${esc(src)}" alt="${esc(b.alt)}" width="${px}" border="0" class="mc-img" style="display:block;width:${b.widthPercent}%;max-width:${px}px;height:auto;margin:${margin};border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic;">`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="${b.align}" style="font-size:0;line-height:0;">${link(img)}</td></tr></table>`;
  },
  plainText(b, env) {
    if (!safeImgSrc(b.src)) return []; // the HTML export drops it too
    const alt = b.alt.replace(/\s+/g, ' ').trim();
    const href = safeUrl(b.href);
    const link = href && href !== '#' ? env.link(href) : '';
    if (!alt && !link) return [];
    return env.line([alt ? `[${alt}]` : '', link].filter(Boolean).join(' '));
  },
  // The alt text is what Outlook / Gmail with images off show: it takes the inherited color, and inside the image
  // link (no inline color) the link color.
  inheritsColor: (b) => ({ text: !!b.alt.trim(), link: !!b.alt.trim() && !!b.href }),
});

/** JSON Schema of the block (only `designJsonSchema` uses it; a separate export so renderers do not bundle it). */
export const imageSchema: BlockSchema = (s) => ({
    properties: { src: { type: 'string' }, alt: { type: 'string' }, href: { type: 'string' }, widthPercent: s.range(LIMITS.widthPercent), align: s.align, assetId: { type: 'string', minLength: 1, maxLength: ASSET_ID_MAX, pattern: '^[^\\u0000-\\u001f\\u007f\\u202a-\\u202e\\u2066-\\u2069]+$', description: 'Media library asset id of src (optional, not rendered).' } },
    description: 'Image; src must be http(s), root-relative, a {{merge_tag}} or a base64 png/jpeg/gif/webp data URL.',
  });

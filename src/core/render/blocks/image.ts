import { esc, safeImgSrc, safeUrl } from '../../safe.js';
import type { ImageBlock } from '../../types.js';
import type { ExportCtx } from '../shared.js';

/**
 * Image block. With an export context the `<img>` gets a pixel `width` attribute computed from the column width
 * (Outlook ignores percentage widths and would show the image at its natural size), `border="0"`, `display:block`
 * (no baseline gap) and a fluid `width:%; max-width:px; height:auto` style for every other client.
 */
export function renderImage(b: ImageBlock, x?: ExportCtx): string {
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
}

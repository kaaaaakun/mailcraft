import { esc, safeImgSrc, safeUrl } from '../../safe.js';
import type { ImageBlock } from '../../types.js';

export function renderImage(b: ImageBlock): string {
  const src = safeImgSrc(b.src);
  if (!src) return '';
  const img = `<img src="${esc(src)}" alt="${esc(b.alt)}" width="${b.widthPercent}%" style="display:inline-block;width:${b.widthPercent}%;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;">`;
  const href = safeUrl(b.href);
  return `<div style="text-align:${b.align};font-size:0;line-height:0;">${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${img}</a>` : img}</div>`;
}

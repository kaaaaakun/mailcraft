import { renderHtml } from './document.js';
import type { RenderOptions } from './shared.js';
import type { Design } from '../types.js';

/** Gmail clips (hides behind "[Message clipped] View entire message") HTML bodies larger than about 102KB. */
export const GMAIL_CLIP_BYTES = 102 * 1024;

export interface RenderWarning {
  code: 'gmail-clip';
  message: string;
}

export interface RenderReport {
  html: string;
  /** UTF-8 size of `html` in bytes (ESPs may add tracking / encoding on top of this). */
  bytes: number;
  warnings: RenderWarning[];
}

/** UTF-8 byte length without `TextEncoder` / `Buffer` (works in every JS runtime). */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/** `renderHtml` plus its size and warnings (currently: Gmail clipping). */
export function renderHtmlWithReport(design: Design, opts: RenderOptions = {}): RenderReport {
  const html = renderHtml(design, opts);
  const bytes = utf8Bytes(html);
  const warnings: RenderWarning[] = [];
  if (bytes > GMAIL_CLIP_BYTES) {
    warnings.push({
      code: 'gmail-clip',
      message: `The HTML is ${Math.ceil(bytes / 1024)}KB; Gmail clips messages over about 102KB (try minify: true, fewer / smaller inline images, or less custom HTML).`,
    });
  }
  return { html, bytes, warnings };
}

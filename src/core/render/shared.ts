import type { Padding } from '../types.js';

export interface RenderOptions {
  title?: string;
  /**
   * Skip sanitization of the custom `html` block only (text blocks are always sanitized). Default false.
   * Enable it only when every design author is trusted: the block is then emitted verbatim.
   */
  trustedHtml?: boolean;
}

export const paddingCss = (p: Padding) => `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px`;

/** Round to 2 decimals (column width percentages). */
export const pct = (n: number) => Math.round(n * 100) / 100;

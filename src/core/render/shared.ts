import type { Padding } from '../types.js';

export interface RenderOptions {
  title?: string;
  /**
   * Skip sanitization of the custom `html` block only (text blocks are always sanitized). Default false.
   * Enable it only when every design author is trusted: the block is then emitted verbatim.
   */
  trustedHtml?: boolean;
}

/**
 * Extra context the exporter passes to block renderers (the editor canvas does not have it, and then gets the
 * plain markup). Enables the email-client specific output: pixel widths for images, VML buttons for Outlook ...
 */
export interface ExportCtx {
  /** Width in px available to the block (column width minus the block's horizontal padding). */
  width: number;
  /** Validated body font stack. */
  fontFamily: string;
}

export const paddingCss = (p: Padding) => `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px`;

/** Round to 2 decimals (column width percentages). */
export const pct = (n: number) => Math.round(n * 100) / 100;

import type { Padding } from '../types.js';
import type { DisplayCondition } from '../conditions.js';
import type { DarkSink } from './dark.js';
import type { Delims } from './wrap.js';
import type { BlockRegistry } from '../blocks/custom-types.js';

export interface RenderOptions {
  /** `<title>` and the `aria-label` of the email wrapper (use the subject line). Default ''. */
  title?: string;
  /** `<html lang>`: BCP 47 tag. Default `design.body.lang`, else "en". Invalid values fall back to the default. */
  lang?: string;
  /** Text direction (`<html dir>`). Default `design.body.dir`, else "ltr". */
  dir?: 'ltr' | 'rtl' | 'auto';
  /** Overrides `design.body.preheader` (hidden inbox preview text). */
  preheader?: string;
  /**
   * `color-scheme` / `supported-color-schemes` meta.
   * - "auto" (default): "light dark" when `design.body.dark` has a background color, otherwise "light".
   * - "light dark": dark overrides are emitted and the light-mode default text / link colors are pinned on the wrapper.
   * - "light" / "light only": no dark overrides are emitted at all (block / row `dark` colors are ignored).
   */
  colorScheme?: 'auto' | 'light' | 'light dark' | 'light only';
  /** Remove the newlines / indentation the renderer adds between its own tags (user content is not touched). Default false. */
  minify?: boolean;
  /**
   * Extra markup appended to `<head>` verbatim (e.g. a web-font `<link>` or ESP-specific tags). **Trusted input only**:
   * it is not sanitized. Never pass data that comes from design authors, end users or an LLM.
   */
  headHtml?: string;
  /**
   * Hosts the web fonts of `design.body.styles.fonts` may be loaded from (https only, exact host names). Default
   * `['fonts.googleapis.com']`; `[]` drops every web-font `<link>` (the rest of the font stack is used).
   */
  fontHosts?: readonly string[];
  /**
   * Skip sanitization of the custom `html` block only (text blocks are always sanitized). Default false.
   * Enable it only when every design author is trusted: the block is then emitted verbatim.
   */
  trustedHtml?: boolean;
  /** Custom blocks (`defineBlocks([...])`), the same registry the editor uses. Custom blocks without a definition are left out. */
  blocks?: BlockRegistry;
  /**
   * The merge-tag syntax of the design (the editor's `mergeTagSyntax`). Only custom delimiters (`{ open, close }`) change
   * the output: long-run wrapping never puts a span inside such a tag (`{{x}}`, `{{{x}}}`, `{% x %}`, `*|X|*`, `%%x%%`
   * are always recognized). The editor's `exportHtml` / preview and the embed SDK pass it.
   */
  mergeTagSyntax?: 'curly' | 'mailchimp' | 'percent' | { open: string; close: string };
  /**
   * The host's display conditions (ROADMAP 6-3). A row whose `condition.id` is in this list is put between the
   * condition's `before` / `after` code (inside HTML comments, see core/conditions.ts); a row naming an id that is not
   * here is rendered without a condition. **Trusted input** (host configuration, like `headHtml`), but code that would
   * break out of the comment is refused. The editor's `exportHtml` / preview and the embed SDK pass it.
   */
  displayConditions?: readonly DisplayCondition[];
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
  /** Collects dark-mode overrides (export only). */
  dark: DarkSink;
  /** Custom merge-tag delimiters (`RenderOptions.mergeTagSyntax` as an object), when set. */
  delims?: Delims;
}

export const paddingCss = (p: Padding) => `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px`;

/** Round to 2 decimals (column width percentages). */
export const pct = (n: number) => Math.round(n * 100) / 100;

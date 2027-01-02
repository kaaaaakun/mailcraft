/**
 * Types of a compiled custom-block registry (`defineBlocks`, custom.ts). Type-only, so the render path (renderHtml,
 * renderPlainText, auditDesign) can accept `{ blocks }` without bundling the plugin machinery.
 */
import type { Ctx } from './fields.js';
import type { ExportCtx } from '../render/shared.js';
import type { Delims } from '../render/wrap.js';
import type { CustomBlock } from '../types.js';
import type { PlainTextEnv } from './types.js';
import type { AttributeSpec, Attrs, CustomPanelSection, LocalizedText } from './custom.js';

/** One allow-listed SVG shape of a custom icon. */
export interface IconShape { tag: string; attrs: Record<string, string> }

export interface CustomAuditFinding { severity: 'error' | 'warning' | 'info'; message: string }

/** A checked, ready-to-use custom block definition. */
export interface CompiledBlock {
  readonly type: string;
  readonly version: number;
  /** The host listed it in `trustedBlocks` (output not sanitized). */
  readonly trusted: boolean;
  readonly title: LocalizedText;
  readonly description?: LocalizedText;
  readonly keywords: readonly string[];
  /** A built-in icon name or allow-listed shapes. */
  readonly icon: string | readonly IconShape[];
  readonly panel: readonly CustomPanelSection[];
  readonly attributes: Readonly<Record<string, AttributeSpec>>;
  create(id: string): CustomBlock;
  /** Migrated + normalized attrs (problems are recorded in `c`). */
  attrs(b: CustomBlock, c?: Ctx, path?: string): Attrs;
  /** Block HTML (sanitized unless trusted). `x` only on export. */
  /** `delims`: custom merge-tag delimiters when `x` (which carries its own) is not given (the editor canvas). */
  html(b: CustomBlock, x: ExportCtx | undefined, canvasWidth?: number, delims?: Delims): string;
  plainText(b: CustomBlock, env: PlainTextEnv): string[];
  /** `env.darkContrast`: the block's dark-mode backdrop check (audit.ts), see `CustomAuditCtx.darkContrast`. */
  audit(b: CustomBlock, locale: string, env?: { darkContrast?(color: string, on?: string): number | null; lightContrast?(color: string, on?: string): number | null }): CustomAuditFinding[];
  /** Inherited colors the output relies on (dark-mode defaults); `{ text: true, link: true }` unless the plugin says otherwise. */
  inheritsColor(b: CustomBlock): { text: boolean; link: boolean };
  /**
   * The plugin's `derive` for a panel edit of `key`: the declared attributes (other than `key`) to set, not yet
   * normalized; null when there is nothing to set (no `derive`, nothing returned, or it threw).
   */
  derive(attrs: Attrs, previous: Attrs, key: string): Attrs | null;
}

/** Custom blocks for one editor / one render call. Create it with `defineBlocks([...])`. */
export interface BlockRegistry {
  get(type: string): CompiledBlock | undefined;
  /** Custom types in definition order. */
  types(): string[];
  readonly __mcRegistry: true;
}

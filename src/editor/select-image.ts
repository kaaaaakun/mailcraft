/**
 * "Choose image" entry point (F13 of docs/requirements/image-storage.md): either the built-in Media Library dialog
 * (`options.media`) or the host's own picker (`options.onSelectImage`, e.g. a CMS asset browser or Cloudinary's widget).
 *
 *   image properties "Choose from library" / empty image placeholder
 *        │
 *        ├─ onSelectImage set ─▶ host picker ─▶ { src, alt?, width?, assetId? } | null (cancel)
 *        │                                        └─ sanitizeSelection ─▶ one undo step on the block
 *        └─ else media set ───▶ Media Library dialog (media-library.ts)
 *
 * With `isolation: 'iframe'` the host's function runs in the host page; the frame calls it over postMessage
 * (select-proxy.ts) and only the sanitized selection crosses back.
 */
import { ASSET_ID_MAX } from '../core/blocks/image.js';
import { findBlock } from '../core/ops.js';
import { safeImgSrc } from '../core/safe.js';
import type { Design } from '../core/types.js';
import type { EditorCtx } from './context.js';
import { columnWidthOf, fitWidthPercent } from './media-library.js';
import { MEDIA_LIMITS } from './media.js';

/** What the editor tells the host picker about the image block being edited. */
export interface SelectImageContext {
  /** The image block's id. */
  blockId: string;
  /** The block's current `src` / `alt` / `assetId` (e.g. to preselect the current image). */
  src: string;
  alt: string;
  assetId?: string;
  /** Content width in px of the block's column (to pick a rendition: there is no point in a wider image than this × 2). */
  columnWidth: number;
  /** Aborted when the editor is destroyed or another pick starts. Close your picker then. */
  signal: AbortSignal;
}

/** The host picker's answer. `src` must be http(s), root-relative, a {{merge_tag}} or an image data URL. */
export interface ImageSelection {
  src: string;
  /** Alt text for the block (default: empty, i.e. the block's alt is cleared). */
  alt?: string;
  /** Natural width in px: an image narrower than the column is shown at its natural size (like the Media Library). */
  width?: number;
  /** Your asset id, kept in the design as `ImageBlock.assetId` (max 200 characters). */
  assetId?: string;
}

/** Host picker. Resolve `null` / `undefined` when the user cancelled. */
export type SelectImageHook = (ctx: SelectImageContext) => ImageSelection | null | undefined | Promise<ImageSelection | null | undefined>;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Validate a picker answer (the host's code, or a frame message: nothing is trusted). `null` = cancelled; throws
 * `TypeError` for an unusable answer (no / unsafe src).
 */
export function sanitizeSelection(v: unknown): ImageSelection | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new TypeError('onSelectImage: expected { src } or null');
  const o = v as Record<string, unknown>;
  const raw = typeof o.src === 'string' && o.src.length <= MEDIA_LIMITS.url ? o.src.trim() : '';
  const src = raw ? safeImgSrc(raw) : '';
  if (!src) throw new TypeError('onSelectImage: src must be an http(s), root-relative, merge-tag or image data URL');
  const out: ImageSelection = { src };
  if (typeof o.alt === 'string') out.alt = o.alt.slice(0, MEDIA_LIMITS.alt);
  if (typeof o.width === 'number' && Number.isFinite(o.width) && o.width >= 1) out.width = Math.min(100_000, Math.round(o.width));
  if (typeof o.assetId === 'string' && o.assetId && o.assetId.length <= ASSET_ID_MAX && !CONTROL.test(o.assetId)) out.assetId = o.assetId;
  return out;
}

/**
 * Put an image into block `id` in one undo step: `src`, `alt`, `assetId` (removed when absent) and, given a natural
 * width, a `widthPercent` that shows it at its natural size (never upscaled). Returns false when the block is gone.
 */
export function applyImage(store: EditorCtx['store'], id: string, sel: ImageSelection): boolean {
  if (findBlock(store.design, id)?.block.type !== 'image') return false;
  const width = sel.width ? fitWidthPercent(sel.width, columnWidthOf(store.design, id)) : undefined;
  store.change((d: Design) => {
    const loc = findBlock(d, id);
    if (!loc || loc.block.type !== 'image') return;
    loc.block.src = sel.src;
    loc.block.alt = (sel.alt ?? '').trim();
    if (sel.assetId) loc.block.assetId = sel.assetId;
    else delete loc.block.assetId;
    if (width !== undefined) loc.block.widthPercent = width;
  }, { label: { key: 'histChooseImage' } });
  return true;
}

export interface ImagePickerDeps {
  /** The built-in Media Library dialog. */
  library: { enabled(): boolean; open(id: string): void };
  announce(msg: string): void;
  showNotice(msgs: string[]): void;
}

/** One "choose image" action for the panel and the canvas placeholder. */
export function createImagePicker(ctx: EditorCtx, deps: ImagePickerDeps, hook: () => SelectImageHook | undefined) {
  const { store } = ctx;
  let current: AbortController | null = null;

  async function viaHook(fn: SelectImageHook, id: string) {
    const loc = findBlock(store.design, id);
    if (!loc || loc.block.type !== 'image') return;
    current?.abort();
    const ac = new AbortController();
    current = ac;
    const b = loc.block;
    let sel: ImageSelection | null;
    try {
      sel = sanitizeSelection(await fn({ blockId: id, src: b.src, alt: b.alt, ...(b.assetId ? { assetId: b.assetId } : {}), columnWidth: Math.round(columnWidthOf(store.design, id)), signal: ac.signal }));
    } catch (e) {
      if (ac.signal.aborted) return;
      console.error(e); // the host's bug or a rejected picker: say so in the console, keep the user's message generic
      deps.showNotice([ctx.t('mediaSelectFailed')]);
      return;
    } finally {
      if (current === ac) current = null;
    }
    if (ac.signal.aborted || !sel) return;
    if (applyImage(store, id, sel)) deps.announce(ctx.t('mediaImageSet'));
  }

  return {
    /** Something to open: the host picker or the Media Library. */
    enabled: () => !!hook() || deps.library.enabled(),
    open(id: string) {
      const fn = hook();
      if (fn) void viaHook(fn, id);
      else deps.library.open(id);
    },
    destroy() { current?.abort(); current = null; },
  };
}
export type ImagePicker = ReturnType<typeof createImagePicker>;

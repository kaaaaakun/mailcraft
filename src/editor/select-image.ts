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
import { keepsField } from './locks.js';
import { findBlock } from '../core/ops.js';
import { safeImgSrc } from '../core/safe.js';
import type { Design } from '../core/types.js';
import type { EditorCtx } from './context.js';
import { columnWidthOf, fitWidthPercent } from './media-library.js';
import { cleanAssetId, MEDIA_LIMITS } from './media.js';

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
  /** Your asset id, kept in the design as `ImageBlock.assetId` (control and bidi-override characters removed, max 200 characters). */
  assetId?: string;
}

/** Host picker. Resolve `null` / `undefined` when the user cancelled. */
export type SelectImageHook = (ctx: SelectImageContext) => ImageSelection | null | undefined | Promise<ImageSelection | null | undefined>;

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
  const assetId = cleanAssetId(o.assetId);
  if (assetId) out.assetId = assetId;
  return out;
}

/**
 * Put an image into block `id` in one undo step: `src`, `alt`, `assetId` (removed when absent) and, given a natural
 * width, a `widthPercent` that shows it at its natural size (never upscaled; not when `keepWidth`: a content lock keeps
 * it). Returns false when the block is gone or a lock refused the change.
 */
export function applyImage(store: EditorCtx['store'], id: string, sel: ImageSelection, keepWidth = false): boolean {
  if (findBlock(store.design, id)?.block.type !== 'image') return false;
  const width = sel.width && !keepWidth ? fitWidthPercent(sel.width, columnWidthOf(store.design, id)) : undefined;
  return store.change((d: Design) => {
    const loc = findBlock(d, id);
    if (loc?.block.type !== 'image') return;
    loc.block.src = sel.src;
    loc.block.alt = (sel.alt ?? '').trim();
    if (sel.assetId) loc.block.assetId = sel.assetId;
    else delete loc.block.assetId;
    if (width !== undefined) loc.block.widthPercent = width;
  }, { label: { key: 'histChooseImage' } });
}

/**
 * True when `active` holds no usable focus: nothing / body, an element that was removed, one inside an `inert`
 * subtree, or one that is not rendered (pickers usually hide their overlay with `display: none`, and the hidden button
 * stays `document.activeElement`). Transparent or off-screen elements still count as focused (skip links, sr-only).
 */
export function focusLost(active: Element | null): boolean {
  if (!active || active === active.ownerDocument.body || !active.isConnected) return true;
  if (active.closest('[inert]')) return true;
  const el = active as Element & { checkVisibility?: (o?: { visibilityProperty?: boolean }) => boolean };
  if (typeof el.checkVisibility === 'function') return !el.checkVisibility({ visibilityProperty: true });
  const win = active.ownerDocument.defaultView;
  for (let n: Element | null = active; n; n = n.parentElement) {
    if (n instanceof HTMLElement && n.hidden) return true;
    const cs = win?.getComputedStyle(n);
    if (cs && (cs.display === 'none' || (n === active && cs.visibility === 'hidden'))) return true;
  }
  return false;
}

/** How long a closing picker may take to give its focus up (a fade-out, a transition to `display: none`). */
export const FOCUS_SETTLE_MS = 300;

/**
 * Resolves as soon as `ok()` holds (checked now, on the active element's focusout, on the next frame), or after
 * FOCUS_SETTLE_MS at the latest: pickers that fade out or become inert release their focus a moment after answering.
 */
export function whenFocusSettles(ok: () => boolean, ms = FOCUS_SETTLE_MS): Promise<void> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || ok()) { resolve(); return; }
    const seen = document.activeElement;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      seen?.removeEventListener('focusout', onOut);
      clearTimeout(timer);
      resolve();
    };
    const onOut = () => { setTimeout(() => { if (ok()) finish(); }, 0); };
    seen?.addEventListener('focusout', onOut);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { if (ok()) finish(); });
    const timer = setTimeout(finish, ms);
  });
}

/**
 * Picks (by their signal) whose host answered `refocus: false`: the host page moved its focus on purpose (isolation
 * 'iframe'), so the frame must not take it back. Set by the select proxy, read by `returnFocus`.
 */
export const hostKeptFocus = new WeakSet<AbortSignal>();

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

  /**
   * After the host's picker closes (pick, cancel or failure), give the keyboard user their place back when the picker
   * left focus nowhere (body, a removed element, or a hidden one, see `focusLost`): the trigger, or the same "choose"
   * button after a re-render, else the image block. Focus deliberately moved to a visible element (a host field, or
   * somewhere in the editor) is left alone. Checked at answer time and again while the picker closes (`whenFocusSettles`).
   * In a frame, the host's own decision wins: `refocus: false` (it moved focus to its page) leaves it there.
   */
  async function returnFocus(id: string, opener: Element | null, ac: AbortController) {
    if (hostKeptFocus.has(ac.signal)) return;
    await whenFocusSettles(() => focusLost(document.activeElement));
    const root = ctx.dom.root;
    if (!root.isConnected || ac.signal.aborted || (current !== null && current !== ac)) return; // a newer pick owns it
    if (!focusLost(document.activeElement)) return;
    const esc = (s: string) => s.replace(/["\\]/g, '\\$&');
    const back = (opener instanceof HTMLElement && opener.isConnected && root.contains(opener) ? opener : null)
      ?? root.querySelector<HTMLElement>(`[data-media-open="${esc(id)}"]:not([tabindex="-1"])`)
      ?? Array.from(ctx.dom.canvas.querySelectorAll<HTMLElement>('.mc-block')).find((b) => b.dataset.id === id);
    back?.focus({ preventScroll: true });
  }

  async function viaHook(fn: SelectImageHook, id: string) {
    const loc = findBlock(store.design, id);
    if (loc?.block.type !== 'image') return;
    current?.abort();
    const ac = new AbortController();
    current = ac;
    const opener = document.activeElement;
    const b = loc.block;
    let sel: ImageSelection | null;
    try {
      sel = sanitizeSelection(await fn({ blockId: id, src: b.src, alt: b.alt, ...(b.assetId ? { assetId: b.assetId } : {}), columnWidth: Math.round(columnWidthOf(store.design, id)), signal: ac.signal }));
    } catch (e) {
      if (ac.signal.aborted) return;
      // eslint-disable-next-line no-console -- the host's own bug: its developer needs the error, the user gets a generic notice
      console.error(e); // the host's bug or a rejected picker: say so in the console, keep the user's message generic
      deps.showNotice([ctx.t('mediaSelectFailed')]);
      void returnFocus(id, opener, ac);
      return;
    } finally {
      if (current === ac) current = null;
    }
    if (ac.signal.aborted) return; // superseded by another pick or the editor went away: that one owns the focus
    if (sel && applyImage(store, id, sel, keepsField(ctx, id, 'widthPercent'))) deps.announce(ctx.t('mediaImageSet'));
    void returnFocus(id, opener, ac);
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

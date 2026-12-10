/**
 * `onSelectImage` over postMessage (isolation 'iframe'). The host's picker runs in the host page; the frame asks for it.
 *
 *   frame (editor)                                       host page
 *   hook({blockId, src, alt, assetId, columnWidth, signal})
 *        ── req image:select {opId, blockId, src, alt, assetId?, columnWidth} ─▶ onSelectImage({…, signal})
 *   signal aborted ── req image:select-abort {opId} ─────────────────────────▶ AbortController.abort()
 *        ◀── res { selection: ImageSelection | null } | { error }                (sanitized on both sides)
 *
 * A picker can stay open for a long time, so the request uses a long timeout (`SELECT_TIMEOUT_MS`) instead of the
 * protocol default. One pick at a time: a new request aborts the previous one.
 */
import { ASSET_ID_MAX } from '../core/blocks/image.js';
import { MEDIA_LIMITS } from '../editor/media.js';
import { focusLost, hostKeptFocus, sanitizeSelection, whenFocusSettles, type ImageSelection, type SelectImageHook } from '../editor/select-image.js';
import { randomId, type Peer } from './protocol.js';

export const SELECT_HOST_METHODS = ['image:select', 'image:select-abort'] as const;
/** How long the frame waits for the host's picker (1 hour). */
export const SELECT_TIMEOUT_MS = 3_600_000;

const OP_RE = /^[A-Za-z0-9_-]{1,64}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * Focus may go back to the frame when the host page's focus is nowhere (body, removed or hidden: `focusLost`) or already
 * on the editor's iframe; never
 * when the host deliberately moved it to one of its own fields.
 */
function frameMayFocus(frame: (() => Element | null | undefined) | undefined): boolean {
  if (typeof document === 'undefined') return false;
  const a = document.activeElement;
  return focusLost(a) || (!!frame && a === frame());
}

/** Host side: run the host's picker for the frame. `frame` is the editor's iframe (for the focus hand-back). */
export function createSelectHost(hook: SelectImageHook, frame?: () => Element | null | undefined) {
  let current: { opId: string; ac: AbortController } | null = null;
  async function handle(method: string, p: Record<string, unknown>): Promise<unknown> {
    if (method === 'image:select-abort') { if (current && current.opId === p.opId) current.ac.abort(); return { ok: true }; }
    if (method !== 'image:select') throw new Error(`unknown method ${method}`);
    if (typeof p.opId !== 'string' || !OP_RE.test(p.opId)) throw new TypeError('opId required');
    current?.ac.abort();
    const op = { opId: p.opId, ac: new AbortController() };
    current = op;
    try {
      const assetId = str(p.assetId, ASSET_ID_MAX);
      const cw = typeof p.columnWidth === 'number' && Number.isFinite(p.columnWidth) ? Math.max(1, Math.min(10_000, Math.round(p.columnWidth))) : 600;
      const sel = await hook({ blockId: str(p.blockId, 64), src: str(p.src, MEDIA_LIMITS.url), alt: str(p.alt, MEDIA_LIMITS.alt), ...(assetId ? { assetId } : {}), columnWidth: cw, signal: op.ac.signal });
      if (op.ac.signal.aborted) return { selection: null };
      await whenFocusSettles(() => frameMayFocus(frame)); // a fading / inert picker gives its focus up a moment later
      return { selection: sanitizeSelection(sel), refocus: frameMayFocus(frame) };
    } catch (e) {
      // eslint-disable-next-line no-console -- the host's own picker failed: report it in the host's console
      if (!op.ac.signal.aborted) console.error(e); // the host's own picker failed: its console, not the frame
      await whenFocusSettles(() => frameMayFocus(frame));
      return { error: 'failed', refocus: frameMayFocus(frame) };
    } finally {
      if (current === op) current = null;
    }
  }
  return { handle, destroy: () => { current?.ac.abort(); current = null; } };
}

/** Frame side: an `onSelectImage` that asks the host. */
export function createSelectProxy(peer: Pick<Peer, 'request'>): SelectImageHook {
  return async (ctx): Promise<ImageSelection | null> => {
    const opId = randomId().slice(0, 32);
    const onAbort = () => { peer.request('image:select-abort', { opId }).catch(() => { /* host gone */ }); };
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    try {
      const answer: unknown = await peer.request('image:select', { opId, blockId: ctx.blockId, src: ctx.src, alt: ctx.alt, assetId: ctx.assetId, columnWidth: ctx.columnWidth }, SELECT_TIMEOUT_MS);
      // the picker ran in the host page. When the host left its focus nowhere (body) or on the editor's iframe, take
      // it back so the editor can restore the keyboard position (the frame's own focus() calls are ignored while
      // another document is focused). Focus the host moved to one of its own fields stays there.
      const r = typeof answer === 'object' && answer !== null ? answer as Record<string, unknown> : null;
      if (!ctx.signal.aborted && r?.refocus === true) { try { window.focus(); } catch { /* not allowed */ } }
      if (r?.refocus === false) hostKeptFocus.add(ctx.signal); // the host moved focus to its page on purpose
      if (!r || 'error' in r) throw new Error('image picker failed');
      return sanitizeSelection(r.selection);
    } finally {
      ctx.signal.removeEventListener('abort', onAbort);
    }
  };
}

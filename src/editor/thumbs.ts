import { h } from './dom.js';

/**
 * Live email thumbnails shared by the template gallery (gallery.ts) and saved sections (sections-ui.ts): the exported HTML
 * (already wrapped by `buildPreviewDoc`, CSP: images only) in a `sandbox=""` iframe that never takes focus. Thumbnails are
 * filled when they are about to scroll into view and emptied again when they scroll away, with at most `max` live frames
 * (oldest dropped first); without IntersectionObserver the first `max` are filled.
 *
 *   pool.observe([thumbEl…], scrollRoot) ── IntersectionObserver ──▶ fill(el): el.append(thumbFrame(doc(el)))
 *                                                                 ◀── release(el) when it leaves / over `max`
 */
export const thumbFrame = (doc: string, cls: string, title = '') =>
  h('iframe', { class: cls, sandbox: '', title, srcdoc: doc, loading: 'lazy', referrerpolicy: 'no-referrer', tabindex: '-1' });

export function createThumbPool(opts: { max: number; frameClass: string; doc(el: HTMLElement): string | null }) {
  let io: IntersectionObserver | null = null;
  /** Thumbnails with a live iframe, oldest first. */
  const live = new Set<HTMLElement>();
  const release = (th: HTMLElement) => { th.replaceChildren(); live.delete(th); };
  const fill = (th: HTMLElement) => {
    if (th.firstChild) return;
    const doc = opts.doc(th);
    if (doc === null) return;
    th.append(thumbFrame(doc, opts.frameClass));
    live.add(th);
    for (const old of live) { if (live.size <= opts.max) break; if (old !== th) release(old); }
  };
  /** Start watching these thumbnail boxes (replaces what was watched before). */
  function observe(thumbs: HTMLElement[], root: HTMLElement | null) {
    disconnect();
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver((entries) => entries.forEach((en) => (en.isIntersecting ? fill : release)(en.target as HTMLElement)), { root, rootMargin: '200px 0px' });
      thumbs.forEach((th) => io!.observe(th));
    } else thumbs.slice(0, opts.max).forEach(fill);
  }
  function disconnect() { io?.disconnect(); io = null; live.clear(); }
  return { observe, disconnect, liveCount: () => live.size };
}

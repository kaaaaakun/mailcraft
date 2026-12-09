import { caretOffset, setCaretOffset } from './richtext.js';
import type { EditorCtx } from './context.js';

// ---------- focus management: a re-render must never strand keyboard focus outside the editor ----------

export const isEditing = (el: Element | null) => !!el?.closest?.('[contenteditable="true"]'); // (jsdom has no `isContentEditable`)
// Focus keys are `kind|id|extra`. `|` cannot appear in ids (validate.ts ID_RE allows `:` and `.`, so `:` must not be the separator).
export const itemKey = (id: string) => `item|${id}`;

const FOCUSABLE = 'button, input, select, textarea, summary, [tabindex]';
interface FocusSnap { el: HTMLElement; key: string | null; caret: number | null }

/**
 * Snapshot the focused element as a stable key before a render and put focus back on the equivalent new element afterwards.
 * `ctx.state.focusOverride` (a focus key) wins over the snapshot for one render.
 */
export function createFocus(ctx: EditorCtx, deps: { getEditable(id: string): HTMLElement | null }) {
  const { store, state } = ctx;
  const { root, canvas, toolbar, sidebar, panel } = ctx.dom;
  const { getEditable } = deps;
  const regions: [string, HTMLElement][] = [['toolbar', toolbar], ['sidebar', sidebar], ['panel', panel]];

  function captureFocus(): FocusSnap | null {
    const a = document.activeElement as HTMLElement | null;
    if (!a || a === root || !root.contains(a)) return null;
    let key: string | null = null;
    let caret: number | null = null;
    const ed = a.closest<HTMLElement>('[data-editable], [data-heading-editable]'); // text or heading editor (text-edit.ts)
    if (ed && canvas.contains(ed) && isEditing(a)) { key = `ed|${ed.dataset.editable ?? ed.dataset.headingEditable}`; caret = caretOffset(ed); }
    else if (canvas.contains(a)) {
      const item = a.closest<HTMLElement>('.mc-block, .mc-row');
      const act = a.closest<HTMLElement>('[data-act]')?.dataset.act;
      if (item?.dataset.id) key = act && a !== item ? `act|${item.dataset.id}|${act}` : itemKey(item.dataset.id);
    } else {
      for (const [name, el] of regions) if (el.contains(a)) key = `r|${name}|${Array.from(el.querySelectorAll(FOCUSABLE)).indexOf(a)}`;
    }
    return { el: a, key, caret };
  }
  function resolveFocusKey(key: string): HTMLElement | null {
    const [kind, a, b] = key.split('|');
    const byId = (id: string) => canvas.querySelector<HTMLElement>(`:is(.mc-block, .mc-row)[data-id="${id}"]`);
    if (kind === 'item') return byId(a);
    if (kind === 'ed') { const e = getEditable(a); return e && isEditing(e) ? e : byId(canvas.querySelector(`[data-editable="${a}"]`)?.closest<HTMLElement>('.mc-block')?.dataset.id ?? a); }
    if (kind === 'act') return byId(a)?.querySelector<HTMLElement>(`:scope > .mc-chrome [data-act="${b}"]`) ?? byId(a);
    if (kind === 'r') {
      const el = regions.find(([n]) => n === a)?.[1];
      const list = el ? Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)) : [];
      return list.length ? list[Math.max(0, Math.min(Number(b), list.length - 1))] : null;
    }
    return null;
  }
  function restoreFocus(snap: FocusSnap | null) {
    const override = state.focusOverride;
    state.focusOverride = null;
    const key = override ?? snap?.key ?? null;
    if (!key) { if (snap && !snap.el.isConnected && !root.contains(document.activeElement)) root.focus({ preventScroll: true }); return; }
    if (!override && snap && snap.el.isConnected) return; // untouched by this render
    let el = resolveFocusKey(key);
    if (el) el.focus({ preventScroll: true });
    if (!el || document.activeElement !== el) { // target gone or not focusable (e.g. a now-disabled button): fall back to the selected item, then the root
      // (never to an unselected block / row: keyboard actions on an invisible, unselected focus target would be surprising)
      const s = store.selection;
      el = s.kind === 'body' ? null : canvas.querySelector<HTMLElement>(`:is(.mc-block, .mc-row)[data-id="${s.id}"]`);
      el?.focus({ preventScroll: true });
      if (!el || document.activeElement !== el) root.focus({ preventScroll: true });
      return;
    }
    if (snap?.caret != null && !override && key.startsWith('ed|')) setCaretOffset(el, snap.caret);
  }
  /** Run a render and keep keyboard focus on the equivalent element. */
  function withFocus(fn: () => void) {
    const snap = captureFocus();
    fn();
    restoreFocus(snap);
  }

  /** The sibling (or parent row) that should receive focus when `id` disappears. */
  function neighborFocusKey(id: string): string | null {
    const el = canvas.querySelector<HTMLElement>(`:is(.mc-block, .mc-row)[data-id="${id}"]`);
    if (!el) return null;
    const isItem = (n: Element | null): n is HTMLElement => !!n && (n.classList.contains('mc-block') || n.classList.contains('mc-row'));
    const near = [el.nextElementSibling, el.previousElementSibling].find(isItem);
    const fallback = el.parentElement?.closest<HTMLElement>('.mc-row');
    const target = near ?? fallback;
    return target?.dataset.id ? itemKey(target.dataset.id) : null;
  }

  return { withFocus, neighborFocusKey };
}
export type Focus = ReturnType<typeof createFocus>;

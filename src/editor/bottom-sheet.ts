import { h } from './dom.js';
import type { EditorCtx } from './context.js';

/** Snap points of the properties bottom sheet. `peek` is the dismissed state: only the handle and the panel title show. */
export type SheetState = 'peek' | 'half' | 'full';
const ORDER: SheetState[] = ['peek', 'half', 'full'];

/** Height of the `peek` state in px (handle + the panel title row). */
export const SHEET_PEEK = 72;
/** A release faster than this (px/ms) snaps one step in the direction of the swipe instead of to the nearest point. */
const FLING = 0.6;
/** Movement (px) under which a pointer press on the handle counts as a tap. */
const TAP_SLOP = 6;

/** The snap heights (px) for a root of `rootH` with a top bar of `topH`. Pure, for tests. */
export function sheetHeights(rootH: number, topH: number): Record<SheetState, number> {
  const full = Math.max(SHEET_PEEK, Math.round(rootH - topH));
  return { peek: SHEET_PEEK, half: Math.max(SHEET_PEEK, Math.min(full, Math.round(rootH * 0.5))), full };
}

/**
 * Where a drag of the sheet ends: a fling moves one step from `from` in its direction (a downward fling from `peek` dismisses),
 * otherwise the nearest snap point to the released height `hgt`. `v` is the release velocity in px/ms (positive = downward).
 */
export function snapSheet(from: SheetState, hgt: number, v: number, hs: Record<SheetState, number>): SheetState | 'dismiss' {
  const i = ORDER.indexOf(from);
  if (v > FLING) return i === 0 ? 'dismiss' : ORDER[i - 1];
  if (v < -FLING) return ORDER[Math.min(ORDER.length - 1, i + 1)];
  if (hgt < hs.peek - 36) return 'dismiss'; // pulled well below the peek height
  return ORDER.reduce((best, s) => (Math.abs(hs[s] - hgt) < Math.abs(hs[best] - hgt) ? s : best), ORDER[0]);
}

/**
 * The properties panel as a bottom sheet on narrow screens (REQUIREMENTS-design O2). Active only while the layout controller says
 * so (`setActive`): then the root carries `data-sheet="peek|half|full"` and the panel is an overlay anchored to the editor's bottom.
 *
 * - Drag the handle (pointer events: touch, pen and mouse) and release: snaps to peek / half / full, flings go one step, and a
 *   swipe down from peek dismisses (deselects, so the panel shows the email settings again). A tap toggles peek <-> half.
 * - Keyboard: the handle is a button; Enter / Space toggle, Up / Down step, and its `aria-expanded` / label describe the state.
 *   Esc anywhere in an open sheet collapses it to peek (focus on the handle).
 * - Selecting a block / row raises a peeking sheet to half and scrolls the selection into the part of the canvas left visible;
 *   deselecting lowers it to peek. In `full` the rest of the editor (toolbar, sidebar, canvas) is `inert`, the panel is a modal
 *   dialog and focus is moved into it.
 */
export function createBottomSheet(ctx: EditorCtx, deps: { announce(msg: string): void }) {
  const { store } = ctx;
  const { root, panel, toolbar } = ctx.dom;
  let active = false;
  let state: SheetState = 'peek';
  let lastSel = '';
  const inerted: HTMLElement[] = [];

  const grip = h('span', { class: 'mc-sheet-grip', 'aria-hidden': 'true' });
  const handle = h('button', { type: 'button', class: 'mc-sheet-handle', 'data-sheet-handle': '' }, grip);

  const heights = () => sheetHeights(root.clientHeight || root.getBoundingClientRect().height, toolbar.offsetHeight || 0);
  const main = () => root.querySelector<HTMLElement>(':scope > .mc-main');

  /**
   * `full` is a modal dialog: everything of the editor outside the sheet (the top toolbar, the sidebar, the canvas, anything
   * else added beside them) becomes inert, at every level from the panel up to the root. Live regions / notices stay so
   * announcements still reach screen readers. Only what this sheet made inert is restored.
   */
  function setInert(on: boolean) {
    for (const el of inerted.splice(0)) el.removeAttribute('inert');
    if (!on) return;
    for (let node: HTMLElement = panel; node !== root && node.parentElement; node = node.parentElement) {
      for (const c of Array.from(node.parentElement.children)) {
        if (!(c instanceof HTMLElement) || c === node || c.hasAttribute('inert')) continue;
        if (c === ctx.dom.live || c === ctx.dom.notices || c.hasAttribute('aria-live')) continue;
        c.setAttribute('inert', '');
        inerted.push(c);
      }
    }
  }

  function syncHandle() {
    const t = ctx.t;
    const st = t(state === 'peek' ? 'sheetStatePeek' : state === 'half' ? 'sheetStateHalf' : 'sheetStateFull');
    handle.setAttribute('aria-label', `${t('sheetHandle')} (${st})`); // the state is in the name: aria-expanded is only on / off
    handle.setAttribute('aria-expanded', String(state !== 'peek'));
    handle.title = st;
  }

  /** Apply the current state to the DOM (or remove every trace of the sheet when inactive). */
  function apply() {
    syncHandle();
    if (!active) {
      delete root.dataset.sheet;
      root.style.removeProperty('--mc-sheet-h');
      panel.style.removeProperty('height');
      panel.removeAttribute('role');
      panel.removeAttribute('aria-modal');
      setInert(false);
      return;
    }
    root.dataset.sheet = state;
    root.style.setProperty('--mc-sheet-h', `${heights()[state]}px`);
    panel.style.removeProperty('height');
    const modal = state === 'full';
    if (modal) { panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); }
    else { panel.removeAttribute('role'); panel.removeAttribute('aria-modal'); }
    setInert(modal);
  }

  function setState(next: SheetState, opts: { announce?: boolean } = {}) {
    const prev = state;
    state = next;
    apply();
    if (!active || prev === next) return;
    // Lowering the sheet must not leave focus on a control that is now off screen: park it on the handle.
    if (next === 'peek' && panel.contains(document.activeElement) && document.activeElement !== handle) handle.focus({ preventScroll: true });
    // Entering the modal `full` state (by a drag, a fling or the keyboard) must bring focus inside: whatever had it is inert now.
    if (next === 'full' && !panel.contains(document.activeElement)) handle.focus({ preventScroll: true });
    if (opts.announce !== false) deps.announce(ctx.t(next === 'peek' ? 'sheetStatePeek' : next === 'half' ? 'sheetStateHalf' : 'sheetStateFull'));
  }

  /** Focus the first control of the properties panel, else the panel itself (as a programmatic focus target). */
  function focusPanel() {
    const first = Array.from(panel.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex="0"]'))
      .find((el) => !el.hasAttribute('disabled') && !el.closest('[hidden], [inert]') && el.getClientRects().length > 0)
      ?? panel.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
    if (first) { first.focus({ preventScroll: true }); return; }
    if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
    panel.focus({ preventScroll: true });
  }

  function dismiss() {
    setState('peek');
    if (store.selection.kind !== 'body') store.select({ kind: 'body' });
  }

  const step = (d: 1 | -1) => setState(ORDER[Math.max(0, Math.min(ORDER.length - 1, ORDER.indexOf(state) + d))]);
  const toggle = () => setState(state === 'peek' ? 'half' : 'peek');

  /** Keep the selected block / row visible above the sheet (in the stacked layout `.mc-main` is the scroller). */
  function revealSelection() {
    const s = store.selection;
    const m = main();
    if (!active || s.kind === 'body' || !m) return;
    const el = root.querySelector<HTMLElement>(`.mc-canvas :is(.mc-block, .mc-row)[data-id="${s.id}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const box = m.getBoundingClientRect();
    const sticky = root.querySelector<HTMLElement>('.mc-sidebar');
    const top = box.top + (sticky && getComputedStyle(sticky).position === 'sticky' ? sticky.offsetHeight : 0) + 8;
    const bottom = root.getBoundingClientRect().bottom - heights()[state] - 8;
    // Only when the item is (mostly) hidden: its top is under the sheet or above the visible band. A visible tapped item never jumps.
    if (r.top > bottom - 24) m.scrollTop += Math.min(r.top - top, r.bottom - bottom);
    else if (r.bottom < top + 24) m.scrollTop -= top - r.top;
  }

  // ---------- drag the handle ----------
  let drag: { id: number; y0: number; h0: number; moved: boolean; samples: [number, number][] } | null = null;
  handle.addEventListener('pointerdown', (e) => {
    if (!active || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    drag = { id: e.pointerId, y0: e.clientY, h0: panel.getBoundingClientRect().height || heights()[state], moved: false, samples: [[e.timeStamp, e.clientY]] };
    try { handle.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    root.classList.add('mc-sheet-dragging');
  });
  handle.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if (Math.abs(dy) > TAP_SLOP) drag.moved = true;
    if (!drag.moved) return;
    const hs = heights();
    panel.style.height = `${Math.max(24, Math.min(hs.full, drag.h0 - dy))}px`;
    drag.samples.push([e.timeStamp, e.clientY]);
    if (drag.samples.length > 6) drag.samples.shift();
  });
  const end = (e: PointerEvent, cancelled: boolean) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    root.classList.remove('mc-sheet-dragging');
    const hgt = panel.getBoundingClientRect().height || d.h0 - (e.clientY - d.y0);
    panel.style.removeProperty('height');
    if (cancelled) { apply(); return; }
    if (!d.moved) { toggle(); return; }
    const [t0, y0] = d.samples[0];
    const dt = Math.max(1, e.timeStamp - t0);
    const v = (e.clientY - y0) / dt;
    const to = snapSheet(state, hgt, v, heights());
    if (to === 'dismiss') dismiss(); else if (to === state) apply(); else setState(to);
  };
  handle.addEventListener('pointerup', (e) => end(e, false));
  handle.addEventListener('pointercancel', (e) => end(e, true));
  handle.addEventListener('click', (e) => { if (e.detail === 0) toggle(); }); // keyboard activation (pointer taps are handled on pointerup)
  handle.addEventListener('keydown', (e) => {
    if (!active) return;
    if (e.key === 'ArrowUp') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (state === 'peek') dismiss(); else step(-1); }
  });

  // Esc inside an open sheet (half / full, whatever is selected, the email settings included) collapses it to peek and leaves
  // focus on the handle. A control that handles Esc itself (preventDefault) keeps it; at peek, Esc goes on to the editor's
  // own stepping (keyboard.ts: deselect).
  const onPanelKeydown = (e: KeyboardEvent) => {
    if (!active || state === 'peek' || e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    setState('peek');
    handle.focus({ preventScroll: true });
  };
  panel.addEventListener('keydown', onPanelKeydown);

  // ---------- follow the selection ----------
  const unsubscribe = store.subscribe(() => {
    const s = store.selection;
    const key = s.kind === 'body' ? 'body' : `${s.kind}|${s.id}`;
    if (key === lastSel) return;
    lastSel = key;
    if (!active) return;
    if (s.kind === 'body') { if (state !== 'peek') setState('peek', { announce: false }); }
    else if (state === 'peek') setState('half', { announce: false });
    requestAnimationFrame(revealSelection);
  });

  return {
    handle,
    /** Put the handle back at the top of the panel (the panel's children are replaced on every panel render). */
    decorate: () => { if (active) panel.prepend(handle); else handle.remove(); syncHandle(); },
    /** Called by the layout controller when the arrangement changes. */
    setActive(on: boolean) {
      if (on === active) { if (on) apply(); return; }
      active = on;
      const handleHadFocus = document.activeElement === handle;
      if (on) { state = store.selection.kind === 'body' ? 'peek' : 'half'; panel.prepend(handle); }
      else handle.remove();
      apply();
      // The sheet became the side panel (e.g. the window was widened) while its handle had focus: the handle is gone, so
      // keep focus on the same thing in the new layout, the properties panel's first control, instead of letting it fall to <body>.
      if (!on && handleHadFocus) focusPanel();
    },
    /** Re-measure the snap heights (container resized). */
    refresh: () => { if (active) apply(); },
    getState: () => (active ? state : null),
    setState,
    destroy: () => { unsubscribe(); panel.removeEventListener('keydown', onPanelKeydown); active = false; handle.remove(); apply(); },
  };
}
export type BottomSheet = ReturnType<typeof createBottomSheet>;

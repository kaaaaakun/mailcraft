import { h } from './dom.js';
import type { ItemLock } from '../core/lock.js';
import { icon, type IconName } from './icons.js';
import type { Actions } from './actions.js';
import type { EditorCtx, ItemKind } from './context.js';

/** Secondary actions folded into the "…" menu when the toolbar is wider than its block / row (#43). */
export const OVERFLOW_ACTS = ['select-parent', 'up', 'down', 'dup', 'del'] as const;
const DOTS = '<svg class="mc-ico" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/></svg>';
let menuSeq = 0;
let whySeq = 0;

/**
 * The floating toolbar ("chrome") of the selected block / row: its action buttons, collision-aware placement and, when the
 * toolbar is wider than its block (narrow columns, phones), an overflow "…" menu (WAI-ARIA menu button) for the secondary
 * actions. The drag handle, "…" and the inserter `+` stay visible.
 */
export interface ChromeDeps {
  actions: Pick<Actions, 'selectParentRow' | 'moveItem' | 'duplicateItem' | 'deleteItem' | 'itemName'>;
  /** Live-region announcement (a locked action's reason when it is activated). */
  announce?: (msg: string) => void;
  /** Make vertical room for an open "…" menu (phones: lower a raised bottom sheet to peek). True when something changed. */
  makeRoom?: () => boolean;
}

export function createChrome(ctx: EditorCtx, deps: ChromeDeps) {
  const { state, t } = ctx;
  const { canvas, canvasWrap } = ctx.dom;
  const { selectParentRow, moveItem, duplicateItem, deleteItem, itemName } = deps.actions;

  /**
   * `lock` (content locking, enforce mode, core `lockIndex`): the actions it forbids are `aria-disabled` — still focusable,
   * the reason is their description (and tooltip), activating one only announces the reason (PR #143 review m1).
   */
  function actionBtns(kind: ItemKind, id: string, lock?: ItemLock) {
    const mk = (act: string, ic: IconName, title: string, fn: () => void, why?: string | false) => {
      const whyId = why ? `mc-why-${++whySeq}` : '';
      return h('button', {
        type: 'button', title: why ? `${title} — ${why}` : title, 'aria-label': title, 'data-act': act,
        ...(why ? { 'aria-disabled': 'true', 'aria-describedby': whyId, class: 'mc-lock-off' } : {}),
        'on:click': (e: Event) => { e.stopPropagation(); if (why) deps.announce?.(why); else fn(); },
      }, icon(ic, 15), why ? h('span', { id: whyId, hidden: true }, why) : null);
    };
    const row = kind === 'row';
    /** Why a move up / down is not offered: the item's own lock, or the locked neighbour it would move across. */
    const moveWhy = (by: string | null | undefined) => !by ? false : by === id ? t(row ? 'lockRowMove' : 'lockBlockMove')
      : row ? t('lockRowMoveOther', { n: ctx.store.design.rows.findIndex((r) => r.id === by) + 1 }) : t('lockBlockMoveOther', { name: itemName('block', by) });
    return [
      ...(kind === 'block' ? [mk('select-parent', 'rows', t('selectParentRow'), () => selectParentRow(id))] : []),
      mk('up', 'up', t('moveUp'), () => moveItem(kind, id, -1), moveWhy(lock?.up)),
      mk('down', 'down', t('moveDown'), () => moveItem(kind, id, 1), moveWhy(lock?.down)),
      mk('dup', 'copy', t('duplicate'), () => duplicateItem(kind, id), !!lock?.duplicate && t('lockRowEdit')),
      mk('del', 'trash', t('delete'), () => deleteItem(kind, id), !!lock?.remove && t(row ? 'lockRowRemove' : 'lockBlockRemove')),
    ];
  }

  // ---------------------------------------------------------------- overflow menu
  let openMenu: { wrap: HTMLElement; btn: HTMLButtonElement; menu: HTMLElement } | null = null;
  const menuItems = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));

  function closeMenu(focusButton = false) {
    const m = openMenu;
    if (!m) return;
    openMenu = null;
    m.menu.hidden = true;
    m.btn.setAttribute('aria-expanded', 'false');
    m.wrap.classList.remove('mc-more-open', 'mc-more-up', 'mc-more-left');
    if (focusButton && m.btn.isConnected) m.btn.focus({ preventScroll: true });
  }

  function showMenu(wrap: HTMLElement, focus: 'first' | 'last' | null) {
    const btn = wrap.querySelector<HTMLButtonElement>(':scope > .mc-more-btn')!;
    const menu = wrap.querySelector<HTMLElement>(':scope > [role="menu"]')!;
    if (openMenu && openMenu.menu !== menu) closeMenu();
    openMenu = { wrap, btn, menu };
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    wrap.classList.add('mc-more-open');
    // The whole menu must be visible (on phones the visible band is bounded by the sticky tool strip and the bottom sheet,
    // #35): open on the side with room; else lower the sheet, else scroll the canvas; scrolling the menu itself is the last resort.
    if (!orientMenu(wrap, false)) {
      if (deps.makeRoom?.()) {
        const again = () => { if (openMenu?.menu === menu && !orientMenu(wrap, false)) { scrollForMenu(btn, menu); orientMenu(wrap, true); } };
        requestAnimationFrame(again);
        setTimeout(again, 320); // (after the sheet's transition)
      } else {
        scrollForMenu(btn, menu);
        orientMenu(wrap, true);
      }
    }
    const items = menuItems(menu);
    if (focus) items[focus === 'first' ? 0 : items.length - 1]?.focus({ preventScroll: true });
  }

  /** Open the menu below or above "…", whichever fits in the visible band. False when neither does (`force`: cap its height). */
  function orientMenu(wrap: HTMLElement, force: boolean): boolean {
    const btn = wrap.querySelector<HTMLElement>(':scope > .mc-more-btn')!;
    const menu = wrap.querySelector<HTMLElement>(':scope > [role="menu"]')!;
    wrap.classList.remove('mc-more-up', 'mc-more-left');
    menu.style.maxHeight = '';
    const vis = visibleArea();
    const br = btn.getBoundingClientRect();
    const need = menu.getBoundingClientRect().height;
    const below = vis.bottom - br.bottom - 6;
    const above = br.top - vis.top - 6;
    const w = canvasWrap.getBoundingClientRect();
    const mm = menu.getBoundingClientRect();
    if (mm.width && mm.left < Math.max(w.left, 0) + 2) wrap.classList.add('mc-more-left'); // narrow column at the left edge
    if (!need) return true; // not laid out (jsdom)
    if (need <= below) return true;
    if (need <= above) { wrap.classList.add('mc-more-up'); return true; }
    if (!force) return false;
    if (above > below) wrap.classList.add('mc-more-up');
    const room = Math.max(below, above, 0);
    if (room > 60) menu.style.maxHeight = `${Math.floor(room)}px`;
    return false;
  }

  /** Scroll the canvas so "…" moves up and the menu fits below it (as far as the scroll range allows). */
  function scrollForMenu(btn: HTMLElement, menu: HTMLElement) {
    const vis = visibleArea();
    const br = btn.getBoundingClientRect();
    const need = menu.getBoundingClientRect().height;
    const delta = Math.min(br.top - vis.top - 6, need - (vis.bottom - br.bottom - 6));
    if (delta <= 0) return;
    scrollBy(btn, delta);
  }

  /**
   * Scroll the ancestors of `el` by `delta` px, nearest first: what one cannot take (a wrapper that overflows by a pixel or
   * two, or one already at its end) goes to the next one, and the rest to the page. Note for embeds: when no ancestor
   * inside the editor scrolls (a container that grows with its content), that is the host page.
   */
  function scrollBy(el: HTMLElement, delta: number) {
    let left = delta;
    for (let p: HTMLElement | null = el.parentElement; p && Math.abs(left) >= 1; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy !== 'auto' && oy !== 'scroll') || p.scrollHeight <= p.clientHeight) continue;
      const before = p.scrollTop;
      p.scrollTop = before + left;
      left -= p.scrollTop - before;
    }
    if (Math.abs(left) >= 1) document.scrollingElement?.scrollBy(0, left);
  }

  /** The part of the canvas area that is actually visible (not under the sticky strip / bottom sheet on phones). */
  function visibleArea() {
    const w = canvasWrap.getBoundingClientRect();
    let top = Math.max(w.top, 0);
    let bottom = Math.min(w.bottom, window.innerHeight);
    if (ctx.dom.root.hasAttribute('data-sheet')) {
      const sb = ctx.dom.sidebar.getBoundingClientRect();
      if (sb.height && getComputedStyle(ctx.dom.sidebar).position === 'sticky') top = Math.max(top, sb.bottom);
      const pn = ctx.dom.panel.getBoundingClientRect();
      if (pn.height && !ctx.dom.panel.hidden) bottom = Math.min(bottom, pn.top);
    }
    return { top, bottom };
  }

  /** Fold the secondary actions of one toolbar into a "…" menu (`on`), or put them back. Idempotent. */
  function setOverflow(chrome: HTMLElement, on: boolean) {
    const existing = chrome.querySelector<HTMLElement>(':scope > .mc-more');
    if (on === !!existing) return;
    if (!on && existing) {
      if (openMenu?.wrap === existing) closeMenu();
      for (const b of menuItems(existing.querySelector<HTMLElement>('[role="menu"]')!)) {
        b.removeAttribute('role');
        b.removeAttribute('tabindex');
        b.querySelector(':scope > .mc-more-label')?.remove();
        chrome.insertBefore(b, existing);
      }
      existing.remove();
      chrome.classList.remove('mc-chrome-overflow');
      return;
    }
    const items = OVERFLOW_ACTS.map((a) => chrome.querySelector<HTMLButtonElement>(`:scope > [data-act="${a}"]`)).filter((b): b is HTMLButtonElement => !!b);
    if (!items.length) return;
    const menuId = `mc-more-${++menuSeq}`;
    const menu = h('div', { class: 'mc-more-menu', role: 'menu', id: menuId, hidden: true });
    const btn = h('button', {
      type: 'button', class: 'mc-more-btn', 'data-act': 'more', title: t('moreActions'), 'aria-label': t('moreActions'),
      'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': menuId,
    });
    btn.innerHTML = DOTS; // static markup
    const wrap = h('span', { class: 'mc-more' }, btn, menu);
    for (const b of items) {
      b.setAttribute('role', 'menuitem');
      b.tabIndex = -1;
      b.append(h('span', { class: 'mc-more-label' }, b.getAttribute('aria-label') ?? ''));
      menu.append(b);
    }
    menu.setAttribute('aria-label', t('moreActions'));
    // keep the inserter `+` the last child (it stays at the right end, see inserter.ts)
    chrome.insertBefore(wrap, chrome.querySelector(':scope > [data-act="insert"]'));
    chrome.classList.add('mc-chrome-overflow');

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (openMenu?.menu === menu) closeMenu(); else showMenu(wrap, e.detail === 0 ? 'first' : null); // keyboard "click" (Enter / Space) focuses the first item
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); showMenu(wrap, e.key === 'ArrowDown' ? 'first' : 'last'); }
    });
    menu.addEventListener('keydown', (e) => {
      const list = menuItems(menu);
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      const go = (n: number) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus({ preventScroll: true }); };
      if (e.key === 'ArrowDown') go(i + 1);
      else if (e.key === 'ArrowUp') go(i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(list.length - 1);
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); } // (not the editor's staged Esc)
      else if (e.key === 'Tab') closeMenu();
    });
    // Capture: runs before the item's own click handler (which stops propagation). Close first; the action then re-renders.
    menu.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('[role="menuitem"]');
      if (!item) return;
      const owner = chrome.parentElement?.dataset.id;
      closeMenu();
      // keyboard users land back on "…" (actions that move focus elsewhere, e.g. delete, set their own target afterwards)
      if (owner && e.detail === 0) state.focusOverride = `act|${owner}|more`;
    }, true);
  }

  const onDocPointer = (e: Event) => { if (openMenu && !openMenu.wrap.contains(e.target as Node)) closeMenu(); };
  document.addEventListener('pointerdown', onDocPointer, true);

  // ---------------------------------------------------------------- placement
  /** Line boxes of the text inside an element (images and other boxes don't count: covering their corner is fine). */
  const lineRects = (el: Element | null) => {
    const out: DOMRect[] = [];
    if (!el) return out;
    const doc = el.ownerDocument;
    const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const r = doc.createRange();
    if (typeof r.getClientRects !== 'function') return out; // (jsdom)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.nodeValue?.trim()) continue;
      r.selectNodeContents(n);
      for (const q of Array.from(r.getClientRects())) if (q.width && q.height) out.push(q);
    }
    return out;
  };
  const hit = (a: DOMRect, q: DOMRect) => a.left < q.right - 1 && a.right > q.left + 1 && a.top < q.bottom - 1 && a.bottom > q.top + 1;

  /** Placements tried in order (classes on the toolbar). `in*` sit inside the block's own corners. */
  const PLACES: string[][] = [[], ['mc-chrome-below'], ['mc-chrome-start'], ['mc-chrome-below', 'mc-chrome-start'], ['mc-chrome-in'], ['mc-chrome-in', 'mc-chrome-start'], ['mc-chrome-inb'], ['mc-chrome-inb', 'mc-chrome-start'],
    // beside the block, in the page margin (wide blocks between text on a wide screen)
    ['mc-chrome-out'], ['mc-chrome-out', 'mc-chrome-start']];
  const PLACE_CLASSES = ['mc-chrome-in', 'mc-chrome-inb', 'mc-chrome-below', 'mc-chrome-start', 'mc-chrome-out', 'mc-chrome-ghost'];
  const area = (a: DOMRect, q: DOMRect) => Math.max(0, Math.min(a.right, q.right) - Math.max(a.left, q.left)) * Math.max(0, Math.min(a.bottom, q.bottom) - Math.max(a.top, q.top));

  /**
   * Where the floating toolbar goes, without ever changing the layout (no content moves when something is selected):
   * 1. a spot that touches no other block and no text (above, below, then the left end, inside the block's own corners, then
   *    beside the block in the page margin);
   * 2. else a spot that covers no text (a neighbour's padding is fine);
   * 3. else the same, folded to [handle][…][+];
   * 4. else (squeezed between text on every side) folded where it covers the least text, translucent until hovered / focused. A toolbar wider than its block always folds its secondary actions into "…".
   */
  function placeChrome(nudge = true) {
    const el = canvas.querySelector<HTMLElement>('.mc-block.selected, .mc-row.selected');
    const chrome = el?.querySelector<HTMLElement>(':scope > .mc-chrome');
    if (!el || !chrome || state.preview) return;
    chrome.classList.remove('mc-chrome-compact', ...PLACE_CLASSES);
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return; // not laid out (hidden / jsdom)
    chrome.classList.toggle('mc-chrome-compact', r.width < 260); // narrow column: drop the label so the toolbar fits the block's width
    // Full (unfolded) width, measured once per rendered toolbar and label state: re-folding on every scroll would move the
    // buttons around in the DOM and drop keyboard focus.
    const key = chrome.classList.contains('mc-chrome-compact') ? 'fwCompact' : 'fwFull';
    let full = Number(chrome.dataset[key]);
    if (!full) {
      setOverflow(chrome, false);
      full = chrome.getBoundingClientRect().width;
      chrome.dataset[key] = String(full);
    }
    setOverflow(chrome, full > r.width + 1 || chrome.dataset.squeezed === '1'); // (once squeezed, stays folded: no DOM churn on scroll)
    const isRow = el.classList.contains('mc-row');
    const others = Array.from(canvas.querySelectorAll<HTMLElement>('.mc-block')).filter((o) => o !== el && !el.contains(o)).map((o) => o.getBoundingClientRect()).filter((q) => q.width);
    const text = Array.from(canvas.querySelectorAll<HTMLElement>('.mc-block-content')).flatMap((c) => lineRects(c));
    // overflow is checked against the part of the canvas actually visible: on phones the sticky palette strip covers its
    // top and the bottom sheet its bottom (same band as the "…" menu)
    const w = canvasWrap.getBoundingClientRect();
    const vis = visibleArea();
    const band = { top: vis.top, bottom: vis.bottom, left: Math.max(w.left, 0), right: Math.min(w.right, window.innerWidth) };
    const places = isRow ? PLACES.filter((p) => !p.includes('mc-chrome-start')) : PLACES; // (a row's toolbar is at its left end already)
    const measure = (p: string[]) => {
      chrome.classList.remove(...PLACE_CLASSES);
      chrome.classList.add(...p);
      const c = chrome.getBoundingClientRect();
      // (less than 1px over counts as fitting: scrollTop and layout round, and a sub-pixel "overflow" left after a nudge must
      // not flip the toolbar to the translucent fallback on the next placement)
      const fit = (v: number) => (Math.abs(v) < 1 ? 0 : v);
      const dy = fit(c.top < band.top + 1 ? band.top + 1 - c.top : c.bottom > band.bottom - 1 ? band.bottom - 1 - c.bottom : 0); // move needed to fit vertically
      const sideClip = c.left < band.left + 1 || c.right > band.right - 1;
      const clip = fit(Math.max(0, band.top + 1 - c.top) + Math.max(0, c.bottom - band.bottom + 1) + Math.max(0, band.left + 1 - c.left) + Math.max(0, c.right - band.right + 1));
      return {
        p,
        clip,
        clipped: clip > 0,
        dy: sideClip ? NaN : dy,
        h: c.height,
        shown: Math.min(c.bottom, band.bottom) - Math.max(c.top, band.top), // visible height inside the band
        boxes: others.some((q) => hit(c, q)),
        covered: text.reduce((sum, q) => sum + area(c, q), 0),
      };
    };
    // When the block itself reaches under the strip / sheet / off screen, a spot that is only partly visible is accepted
    // (the most visible one), but covering text still is not.
    const partly = r.top < band.top || r.bottom > band.bottom;
    const inBand = (ms: typeof tries) => ms.find((m) => !m.clipped && !m.boxes && !m.covered) ?? ms.find((m) => !m.clipped && !m.covered);
    // Partly visible spot (only when the block itself reaches out of the band): at least half of the toolbar must show, so a
    // spot entirely under the sheet / strip is never taken (#77). Only clipped vertically: a spot past the left / right edge
    // is never reachable by scrolling.
    const partial = (ms: typeof tries) => {
      if (!partly) return undefined;
      const least = (xs: typeof tries) => xs.filter((m) => Number.isFinite(m.dy) && m.shown >= m.h / 2).sort((a, b) => a.clip - b.clip)[0];
      return least(ms.filter((m) => !m.boxes && !m.covered)) ?? least(ms.filter((m) => !m.covered));
    };
    const choose = (ms: typeof tries) => inBand(ms) ?? partial(ms);
    const tries = places.map(measure);
    const pick = inBand(tries);
    if (pick) { chrome.classList.remove(...PLACE_CLASSES); chrome.classList.add(...pick.p); return; }
    // A free spot only hidden by the strip / sheet (or the screen edge): scroll the canvas a little so it shows, as long as the
    // block stays in the band — rather than folding a wide toolbar. Not on the user's own scrolling / resizing (`nudge` false).
    if (nudge && pointerHeld) nudgeLater = true; // never scroll under a finger / mouse that is still down (long press, drag)
    else if (nudge) {
      // (a neighbour's padding is fine, as in the in-band tiers; spots touching no other block first)
      // (whole pixels, one more than needed: a fractional scroll is rounded by scrollTop and could leave the spot 0.5px over)
      const step = (dy: number) => Math.sign(dy) * (Math.ceil(Math.abs(dy)) + 1);
      const fits = tries.filter((m) => !m.covered && Number.isFinite(m.dy) && m.dy && r.top + step(m.dy) >= band.top && r.bottom + step(m.dy) <= band.bottom)
        .sort((a, b) => Number(a.boxes) - Number(b.boxes) || Math.abs(a.dy) - Math.abs(b.dy))[0];
      if (fits) {
        scrollBy(el, -step(fits.dy));
        chrome.classList.remove(...PLACE_CLASSES); chrome.classList.add(...fits.p);
        return;
      }
    }
    // (after the nudge: a block straddling the sheet's top edge scrolls up a little rather than keeping a half-hidden toolbar)
    const half = partial(tries);
    if (half) { chrome.classList.remove(...PLACE_CLASSES); chrome.classList.add(...half.p); return; }
    // no room at full width: fold to [handle][…][+] and try again; still nothing -> the spot that hides the least text, translucent
    chrome.dataset.squeezed = '1';
    setOverflow(chrome, true);
    const folded = places.map(measure);
    const ok = choose(folded);
    const best = ok ?? folded.slice().sort((a, b) => Number(!Number.isFinite(a.dy)) - Number(!Number.isFinite(b.dy)) || a.clip - b.clip || a.covered - b.covered)[0] ?? { p: ['mc-chrome-in'] };
    chrome.classList.remove(...PLACE_CLASSES);
    chrome.classList.add(...best.p);
    if (!ok) chrome.classList.add('mc-chrome-ghost');
  }
  // A pointer that is down (tap in progress, long press, drag): the nudge waits until it is released.
  let pointerHeld = false;
  let nudgeLater = false;
  const onPointerDown = () => { pointerHeld = true; };
  const onPointerUp = () => {
    pointerHeld = false;
    if (nudgeLater) { nudgeLater = false; requestAnimationFrame(() => placeChrome()); }
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerUp, true);
  let placeRaf = 0;
  const schedulePlace = () => { if (!placeRaf) placeRaf = requestAnimationFrame(() => { placeRaf = 0; placeChrome(false); }); };
  // Any scroller that moves the canvas (the canvas wrap on desktop, the stacked main area on phones, the host page): the
  // toolbar follows the block. Scrolls that cannot move it (the properties panel, a list, another editor on the page) are
  // ignored, so several editors / long designs do not re-place on every unrelated scroll; one placement per frame.
  const onScroll = (e: Event) => {
    const t = e.target;
    if (t === document || (t instanceof Node && t.contains(canvas))) schedulePlace();
  };
  document.addEventListener('scroll', onScroll, { passive: true, capture: true });
  // The bottom sheet moving (e.g. peek -> half right after a tap selects a block) changes the visible band: follow it while
  // it animates, and once it has settled place again with the nudge allowed (#77: the toolbar was left under the sheet).
  let sheetTimer: ReturnType<typeof setTimeout> | undefined;
  const sheetObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if (!ctx.dom.root.hasAttribute('data-sheet')) return;
    schedulePlace();
    clearTimeout(sheetTimer);
    sheetTimer = setTimeout(() => placeChrome(), 120);
  }) : undefined;
  sheetObserver?.observe(ctx.dom.panel);

  function destroy() {
    cancelAnimationFrame(placeRaf);
    document.removeEventListener('scroll', onScroll, { capture: true });
    sheetObserver?.disconnect();
    clearTimeout(sheetTimer);
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointerup', onPointerUp, true);
    document.removeEventListener('pointercancel', onPointerUp, true);
    document.removeEventListener('pointerdown', onDocPointer, true);
  }

  return { actionBtns, placeChrome, schedulePlace, setOverflow, closeMenu, destroy };
}
export type Chrome = ReturnType<typeof createChrome>;

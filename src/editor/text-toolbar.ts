import { findBlock } from '../core/ops.js';
import { effectiveEdit } from '../core/lock.js';
import { safeUrl } from '../core/render.js';
import type { Align } from '../core/types.js';
import type { MessageKey } from '../i18n/index.js';
import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import { normalizeLinkInput, stripColor } from './richtext.js';
import { specialLinkChips } from './special-links.js';
import type { SpecialLink } from '../core/special-links.js';
import { editableId, LIVE_EDITABLE_SEL } from './text-edit.js';
import type { EditorCtx } from './context.js';
import { isMacLike, matchShortcut, shortcutText } from './shortcuts.js';

let whySeq = 0;

const keys = (id: string) => shortcutText(id, isMacLike());

/** Extra icons used only by the text toolbar (static markup, same style as icons.ts). */
const EXTRA = {
  strike: '<path d="M5 12h14M16 7.5C15.4 5.8 13.9 5 12 5c-2.4 0-4 1.2-4 3 0 1.2.7 2 2 2.6M8 16.5c.6 1.7 2.1 2.5 4 2.5 2.4 0 4-1.2 4-3 0-.6-.2-1.1-.5-1.5"/>',
  unlink: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1M4 4l16 16"/>',
  color: '<path d="M7 16 12 4l5 12M8.6 12h6.8"/>',
} as const;
type ExtraIcon = keyof typeof EXTRA;
function ttIcon(name: IconName | ExtraIcon, size = 16): HTMLElement {
  if (!(name in EXTRA)) return icon(name as IconName, size);
  const s = document.createElement('span');
  s.className = 'mc-ico-wrap';
  s.innerHTML = `<svg class="mc-ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${EXTRA[name as ExtraIcon]}</svg>`;
  return s;
}

/** Marker used to reset text to the block's own color (see `stripColor`). */
const COLOR_MARKER = { hex: '#010203', rgb: 'rgb(1,2,3)' };
/** Quiet time after the last scroll event that counts as "scrolling stopped" where `scrollend` is not supported. */
const SETTLE_MS = 120;

/**
 * An extra toolbar button contributed later (e.g. merge tags, 2-x). It lands in the `data-slot="insert"` group.
 * `run` gets helpers that act on the saved text selection.
 */
export interface TextToolbarItem {
  id: string;
  label: string;
  icon?: IconName;
  /** Block types the item applies to. Default: text only. */
  types?: ('text' | 'heading')[];
  /** `anchor`: the item's button (to position a popover); `range`: the text selection when it was pressed (may be collapsed). */
  run(api: { insertText(text: string): void; blockId: string; anchor: HTMLElement; range: Range | null }): void;
}

export interface TextToolbarDeps {
  getEditable(id: string): HTMLElement | null;
  /** Copy an editable into the design (text or heading). */
  syncText(id: string): void;
  /** Colors offered as swatches (the theme's brand colors). */
  brandColors(): { primary: string; secondary: string; normal: string };
  /** Re-render the right panel (after a block-level change made from the toolbar, e.g. alignment). */
  refreshPanel(): void;
  /** Refresh the undo / redo buttons after a `render:'none'` change. */
  syncHistory(): void;
  /** The host's special links (`EditorOptions.specialLinks`), offered under the URL box. */
  specialLinks?: readonly SpecialLink[];
  /** Live-region announcement (why a locked button does nothing). */
  announce?: (msg: string) => void;
}

type Mode = 'bar' | 'link' | 'color';

/**
 * Floating text toolbar (1-4): shown above (or below) a text selection inside the selected text / heading block. Inline
 * formats, link popover, text color with brand swatches, block alignment and an insertion slot for later items.
 *
 * Keyboard: Ctrl/⌘+B / I / U / K in the editable, Alt+F10 moves focus into the toolbar (WAI-ARIA toolbar with roving
 * tabindex: ←/→/Home/End), Esc in the toolbar / a popover goes back to the text; Esc in the text closes the toolbar and
 * continues with the editor's staged Esc (text -> block -> deselect). Nothing reacts while an IME
 * composition is in progress, so the toolbar never flickers during Japanese input.
 */
export function createTextToolbar(ctx: EditorCtx, deps: TextToolbarDeps) {
  const { store } = ctx;
  const t = (k: MessageKey) => ctx.t(k);
  const { canvas, canvasWrap } = ctx.dom;

  const bar = h('div', { class: 'mc-tt', role: 'toolbar', 'aria-orientation': 'horizontal', hidden: true });
  // The popovers only carry role="dialog" (and their label) while open, so a hidden one never matches `[role="dialog"]`.
  const linkPop = h('div', { class: 'mc-tt-pop mc-tt-link', hidden: true });
  const colorPop = h('div', { class: 'mc-tt-pop mc-tt-colors', hidden: true });
  /** The reason locked buttons are off (their `aria-describedby`; content locking). */
  const whyEl = h('span', { id: `mc-tt-why-${++whySeq}`, hidden: true });
  canvasWrap.append(bar, linkPop, colorPop, whyEl);
  const floating = [bar, linkPop, colorPop];
  function hideAll() {
    floating.forEach((f) => { f.hidden = true; });
    for (const p of [linkPop, colorPop]) { p.removeAttribute('role'); p.removeAttribute('aria-label'); }
  }

  const items: TextToolbarItem[] = [];
  let activeId: string | null = null;
  let activeType: 'text' | 'heading' = 'text';
  let saved: Range | null = null;
  let mode: Mode | null = null;
  let composing = false;
  let pointerSelecting = false;
  let roving = 0;
  let raf = 0;
  /** The last placement stepped around the block toolbar (`position`). */
  let dodged: 'above' | 'below' | null = null;
  let editingLink: HTMLAnchorElement | null = null;

  const inFloating = (n: Node | null) => !!n && floating.some((f) => f.contains(n));
  const isOpen = () => mode !== null;

  // ---------------------------------------------------------------- selection
  function liveSelection(): { el: HTMLElement; id: string; range: Range } | null {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const el = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest<HTMLElement>(LIVE_EDITABLE_SEL);
    if (!el || !canvas.contains(el)) return null;
    const id = editableId(el);
    return id ? { el, id, range } : null;
  }
  const editable = () => (activeId ? deps.getEditable(activeId) : null);

  /** Put the saved selection back into the editable (before running a command from the toolbar). */
  function restoreSelection(): HTMLElement | null {
    const el = editable();
    if (!el) return null;
    el.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (sel && saved && el.contains(saved.commonAncestorContainer)) { sel.removeAllRanges(); sel.addRange(saved); }
    return el;
  }

  // ---------------------------------------------------------------- show / hide / position
  function close(returnFocus = false) {
    const el = editable();
    mode = null;
    editingLink = null;
    hideAll();
    if (returnFocus && el) restoreSelection();
  }

  function open(m: Mode) {
    if (mode !== m) {
      if (m === 'bar') buildBar();
      const label = m === 'link' ? linkPop.getAttribute('aria-label') : m === 'color' ? colorPop.getAttribute('aria-label') : null;
      hideAll();
      if (m !== 'bar' && label) ({ link: linkPop, color: colorPop })[m].setAttribute('aria-label', label);
      mode = m;
    }
    const shown = ({ bar, link: linkPop, color: colorPop })[m];
    shown.hidden = false;
    if (m !== 'bar') shown.setAttribute('role', 'dialog');
    refreshStates();
    position();
  }

  /** Viewport rect of what the toolbar must stay clear of: the selection, else the caret, else the editable. */
  function targetRect(): DOMRect | null {
    const el = editable();
    if (!el) return null;
    if (saved && el.contains(saved.commonAncestorContainer) && typeof saved.getBoundingClientRect === 'function') {
      const r = saved.getBoundingClientRect();
      if (r.width || r.height) return r;
      const rs = saved.getClientRects();
      if (rs.length) return rs[0];
    }
    return el.getBoundingClientRect();
  }

  /**
   * Above the target if it fits inside the visible canvas area, else below, else on the side with more room. Horizontally
   * centred on the target and clamped to the visible area. Coordinates are in the scroll content of `.mc-canvas-wrap`, so the
   * toolbar moves with the text when the canvas scrolls; we re-run on scroll / resize for the flip and the clamp.
   *
   * `scrolling`: a re-place while scrolling. The toolbar follows the text and does not newly step around the block
   * toolbar (that one moves as well, so stepping around it frame by frame made this toolbar jump; text-toolbar-real T6);
   * a step already in effect on the same side is kept while it fits. When scrolling stops, `settle` runs the full
   * placement again, so the toolbar never stays on top of the block toolbar (PR #111 review).
   */
  function position(scrolling = false) {
    if (!mode) return;
    const pop = mode === 'bar' ? bar : mode === 'link' ? linkPop : colorPop;
    const target = targetRect();
    const wrap = canvasWrap.getBoundingClientRect();
    if (!target || (!wrap.width && !wrap.height)) return; // not laid out (jsdom)
    const vis = {
      top: Math.max(wrap.top, 0), bottom: Math.min(wrap.bottom, window.innerHeight),
      left: Math.max(wrap.left, 0), right: Math.min(wrap.right, window.innerWidth),
    };
    pop.style.left = '0px'; // measure at full available width (an abspos box near the right edge would wrap early)
    const w = pop.offsetWidth;
    const ht = pop.offsetHeight;
    const gap = 8;
    let left = target.left + target.width / 2 - w / 2;
    left = Math.max(vis.left + 4, Math.min(left, vis.right - w - 4));
    // Stay clear of the selected block's own toolbar (chrome.ts) too when there is room for that (it usually sits just
    // above the first line); otherwise this toolbar floats over the block toolbar. It never goes over the selected text
    // itself when any spot is free of it: the text is what the user is working on (PR #111 review).
    const chrome = canvas.querySelector<HTMLElement>('.mc-block.selected > .mc-chrome')?.getBoundingClientRect();
    const across = (r: { top: number; bottom: number; left: number; right: number }, top: number) => left < r.right && left + w > r.left && top < r.bottom && top + ht > r.top;
    const clash = (top: number) => !!chrome && chrome.width > 0 && across(chrome, top);
    const covers = (top: number) => across(target, top);
    const fits = (t: number) => t >= vis.top + 2 && t + ht <= vis.bottom - 2;
    const aboveNat = target.top - gap - ht;
    const belowNat = target.bottom + gap;
    const aboveDodge = chrome ? chrome.top - gap - ht : aboveNat;
    const belowDodge = chrome ? chrome.bottom + gap : belowNat;
    let top: number;
    let placement: 'above' | 'below';
    let side: typeof dodged = null;
    if (scrolling) {
      // follow the text: no new step around the block toolbar (one already in effect on the same side is kept while it
      // fits and stays off the text); the full placement runs again when scrolling stops (settle)
      let above = aboveNat;
      let dodgedAbove = false;
      if (dodged === 'above' && clash(above) && fits(aboveDodge) && !covers(aboveDodge)) { above = aboveDodge; dodgedAbove = true; }
      let below = belowNat;
      let dodgedBelow = false;
      if (dodged === 'below' && clash(below) && fits(belowDodge) && !covers(belowDodge)) { below = belowDodge; dodgedBelow = true; }
      if (above >= vis.top + 2) { top = above; placement = 'above'; side = dodgedAbove ? 'above' : null; }
      else if (below + ht <= vis.bottom - 2) { top = below; placement = 'below'; side = dodgedBelow ? 'below' : null; }
      else if (target.top - vis.top >= vis.bottom - target.bottom) { top = Math.max(vis.top + 2, above); placement = 'above'; }
      else { top = Math.min(vis.bottom - ht - 2, below); placement = 'below'; }
    } else {
      // Full placement, the first spot that fits, stays off the text and clear of the block toolbar: above the text,
      // above the block toolbar, below the text, below the block toolbar. A dodge spot that would land on the text (the
      // block toolbar on the far side of the selection, e.g. below it when the block's top is scrolled out) is skipped.
      // None free: next to the text over the block toolbar (above, then below), else the side with more room, clamped.
      const free: [number, 'above' | 'below', typeof dodged][] = [
        [aboveNat, 'above', null], [aboveDodge, 'above', 'above'], [belowNat, 'below', null], [belowDodge, 'below', 'below'],
      ];
      const pick = free.find(([t]) => fits(t) && !clash(t) && !covers(t));
      if (pick) [top, placement, side] = pick;
      else if (fits(aboveNat)) { top = aboveNat; placement = 'above'; }
      else if (fits(belowNat)) { top = belowNat; placement = 'below'; }
      else if (target.top - vis.top >= vis.bottom - target.bottom) { top = Math.max(vis.top + 2, aboveNat); placement = 'above'; }
      else { top = Math.min(vis.bottom - ht - 2, belowNat); placement = 'below'; }
    }
    pop.style.top = `${Math.round(top - wrap.top + canvasWrap.scrollTop)}px`;
    pop.style.left = `${Math.round(left - wrap.left + canvasWrap.scrollLeft)}px`;
    pop.dataset.placement = placement;
    dodged = side;
    // The text scrolled out of view: hide (but keep the state, it comes back when scrolled in again).
    pop.classList.toggle('mc-tt-off', target.bottom < vis.top || target.top > vis.bottom);
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(); }); };

  /** React to the current document selection. */
  function update() {
    if (composing) return; // IME: freeze (no show / hide / move) until compositionend
    const a = document.activeElement;
    if (isOpen() && inFloating(a)) { if (editable()) position(); else close(); return; }
    const live = liveSelection();
    if (!live) { if (!(mode && mode !== 'bar' && inFloating(a))) close(); return; }
    if (live.id !== activeId) { close(); activeId = live.id; }
    activeType = live.el.dataset.headingEditable ? 'heading' : 'text';
    saved = live.range.cloneRange();
    if (pointerSelecting) { if (mode) position(); return; } // dragging a selection: wait for mouseup
    if (live.range.collapsed) { close(); return; } // a caret only (typing, clicking): Gutenberg-like, out of the way
    if (mode === 'bar') { refreshStates(); position(); } else if (!mode) open('bar');
  }

  // ---------------------------------------------------------------- the bar
  function btn(id: string, ic: IconName | ExtraIcon, label: string, fn: (e: Event) => void, extra: Record<string, unknown> = {}) {
    return h('button', {
      type: 'button', class: 'mc-tt-btn', 'data-tt': id, title: label, 'aria-label': label, tabindex: '-1', ...extra,
      'on:click': (e: Event) => fn(e),
    }, ttIcon(ic));
  }
  const sep = () => h('span', { class: 'mc-tt-sep', role: 'separator', 'aria-orientation': 'vertical' });

  function buildBar() {
    bar.setAttribute('aria-label', t('ttLabel'));
    const text = activeType === 'text';
    const kids: Node[] = [];
    if (text) {
      kids.push(
        btn('bold', 'bold', `${t('bold')} (${keys('bold')})`, () => format('bold'), { 'aria-pressed': 'false' }),
        btn('italic', 'italic', `${t('italic')} (${keys('italic')})`, () => format('italic'), { 'aria-pressed': 'false' }),
        btn('underline', 'underline', `${t('underline')} (${keys('underline')})`, () => format('underline'), { 'aria-pressed': 'false' }),
        btn('strike', 'strike', t('strikethrough'), () => format('strikeThrough'), { 'aria-pressed': 'false' }),
        sep(),
        btn('link', 'link', `${t('link')} (${keys('link')})`, () => openLink(true), { 'aria-pressed': 'false', 'aria-haspopup': 'dialog' }),
      );
    }
    kids.push(btn('color', 'color', t('textColor'), () => openColors(true), { 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }));
    kids.push(sep());
    const alignIc: Record<Align, IconName> = { left: 'alignLeft', center: 'alignCenter', right: 'alignRight' };
    const alignLbl: Record<Align, MessageKey> = { left: 'alignLeft', center: 'alignCenter', right: 'alignRight' };
    (['left', 'center', 'right'] as Align[]).forEach((a) => kids.push(btn(`align-${a}`, alignIc[a], `${t('fAlign')}: ${t(alignLbl[a])}`, () => setAlign(a), { 'aria-pressed': 'false' })));
    if (text) {
      kids.push(sep(),
        btn('ul', 'ul', t('bulletList'), () => format('insertUnorderedList'), { 'aria-pressed': 'false' }),
        btn('ol', 'ol', t('numberedList'), () => format('insertOrderedList'), { 'aria-pressed': 'false' }),
        btn('clear', 'clear', t('clearFormatting'), () => format('removeFormat')));
    }
    // Insertion slot (merge tags etc. plug in here later; empty groups are hidden by CSS).
    const slot = h('span', { class: 'mc-tt-slot', 'data-slot': 'insert' },
      ...items.filter((it) => (it.types ?? ['text']).includes(activeType)).map((it) =>
        btn(`item-${it.id}`, it.icon ?? 'plus', it.label, (e) => {
          const id = activeId;
          const range = saved ? saved.cloneRange() : null;
          if (id) it.run({ insertText, blockId: id, anchor: e.currentTarget as HTMLElement, range });
        }, { 'aria-haspopup': 'dialog' })));
    kids.push(slot);
    bar.replaceChildren(...kids);
    roving = 0;
    applyRoving();
  }

  const barButtons = () => Array.from(bar.querySelectorAll<HTMLButtonElement>('button.mc-tt-btn'));
  function applyRoving() {
    const list = barButtons();
    roving = Math.max(0, Math.min(roving, list.length - 1));
    list.forEach((b, i) => { b.tabIndex = i === roving ? 0 : -1; });
  }
  function focusBar(index?: number) {
    const list = barButtons();
    if (index !== undefined) roving = (index + list.length) % list.length;
    applyRoving();
    list[roving]?.focus({ preventScroll: true });
  }

  /** aria-pressed of the format buttons follows the selection. */
  function refreshStates() {
    if (mode !== 'bar') return;
    const q = (cmd: string) => { try { return typeof document.queryCommandState === 'function' && document.queryCommandState(cmd); } catch { return false; } };
    const sel = window.getSelection();
    const selInEditable = !!sel?.rangeCount && !!editable()?.contains(sel.getRangeAt(0).commonAncestorContainer);
    const set = (id: string, on: boolean) => bar.querySelector(`[data-tt="${id}"]`)?.setAttribute('aria-pressed', String(on));
    if (selInEditable) {
      set('bold', q('bold')); set('italic', q('italic')); set('underline', q('underline')); set('strike', q('strikeThrough'));
      set('ul', q('insertUnorderedList')); set('ol', q('insertOrderedList'));
    }
    set('link', !!anchorAtSelection());
    const loc = activeId ? findBlock(store.design, activeId) : null;
    const align = loc && (loc.block.type === 'text' || loc.block.type === 'heading') ? loc.block.align : 'left';
    (['left', 'center', 'right'] as Align[]).forEach((a) => set(`align-${a}`, a === align));
    // content locking: alignment and a heading's color are not content (core CONTENT_KEYS); inline formatting, links and
    // a text's inline color are (they are in its html). Locked buttons stay focusable, described by the reason.
    const why = styleLockReason();
    const locked = ['align-left', 'align-center', 'align-right', ...(activeType === 'heading' ? ['color'] : [])];
    for (const b of bar.querySelectorAll<HTMLElement>('[data-tt]')) {
      const off = !!why && locked.includes(b.dataset.tt ?? '');
      b.toggleAttribute('aria-disabled', off);
      if (off) { b.setAttribute('aria-disabled', 'true'); b.setAttribute('aria-describedby', whyEl.id); } else if (b.getAttribute('aria-describedby') === whyEl.id) b.removeAttribute('aria-describedby');
    }
    whyEl.textContent = why ?? '';
  }
  /** The reason the active block's styles cannot change ('enforce' and an `edit` lock on it or its row), else null. */
  function styleLockReason(): string | null {
    if (ctx.options.locking === 'author' || !activeId) return null;
    const loc = findBlock(store.design, activeId);
    return loc && effectiveEdit(loc.block, loc.row) ? t('lockBlockEdit') : null;
  }
  /** True (and the reason announced) when a lock keeps the active block's styles. */
  function styleLocked(): boolean {
    const why = styleLockReason();
    if (why) deps.announce?.(why);
    return !!why;
  }

  // ---------------------------------------------------------------- commands
  /** Run an editing command on the saved selection, keep it, sync the design. Focus goes back where it was. */
  function exec(cmd: string, arg?: string, css = false) {
    const back = document.activeElement as HTMLElement | null;
    const el = restoreSelection();
    if (!el || !activeId || typeof document.execCommand !== 'function') return;
    try { document.execCommand('styleWithCSS', false, String(css)); } catch { /* not supported */ }
    document.execCommand(cmd, false, arg);
    const sel = window.getSelection();
    if (sel?.rangeCount) saved = sel.getRangeAt(0).cloneRange();
    deps.syncText(activeId);
    if (back && inFloating(back) && back.isConnected) back.focus({ preventScroll: true });
    refreshStates();
    position();
  }
  function format(cmd: string) {
    if (activeType !== 'text') return;
    exec(cmd);
  }

  function setAlign(a: Align) {
    const id = activeId;
    const el = editable();
    if (!id || !el || styleLocked()) return;
    if (!store.change((d) => { const loc = findBlock(d, id); if (loc && (loc.block.type === 'text' || loc.block.type === 'heading')) loc.block.align = a; }, { render: 'none', coalesceKey: `align:${id}` })) return; // a lock refused it (told)
    el.style.textAlign = a; // the content element carries the block's text-align (same markup as the export)
    deps.syncHistory();
    deps.refreshPanel();
    refreshStates();
    position();
  }

  function setColor(color: string | null) {
    const id = activeId;
    const el = editable();
    if (!id || !el) return;
    if (activeType === 'heading') {
      if (!color) return;
      if (!store.change((d) => { const loc = findBlock(d, id); if (loc && loc.block.type === 'heading') loc.block.color = color; }, { render: 'none', coalesceKey: `hcolor:${id}` })) return; // a lock refused it (told)
      el.style.color = color;
      deps.syncHistory();
      deps.refreshPanel();
      return;
    }
    if (color) { exec('foreColor', color, true); return; }
    exec('foreColor', COLOR_MARKER.hex, true);
    stripColor(el, COLOR_MARKER);
    deps.syncText(id);
  }

  /** Insert plain text at the saved selection (for slot items such as merge tags). */
  function insertText(text: string) {
    if (!restoreSelection() || !activeId) return;
    if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) { deps.syncText(activeId); return; }
    const sel = window.getSelection();
    if (!sel?.rangeCount) return;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const node = document.createTextNode(text);
    r.insertNode(node);
    r.setStartAfter(node); r.collapse(true);
    sel.removeAllRanges(); sel.addRange(r);
    deps.syncText(activeId);
  }

  // ---------------------------------------------------------------- link popover
  function anchorAtSelection(): HTMLAnchorElement | null {
    const el = editable();
    if (!el || !saved || !el.contains(saved.commonAncestorContainer)) return null;
    const from = (n: Node) => (n.nodeType === 1 ? (n as Element) : n.parentElement)?.closest('a');
    const a = from(saved.startContainer) ?? from(saved.commonAncestorContainer);
    if (a && el.contains(a)) return a as HTMLAnchorElement;
    if (saved.collapsed) return null;
    return (Array.from(el.querySelectorAll('a')).find((x) => saved!.intersectsNode(x)) as HTMLAnchorElement | undefined) ?? null;
  }

  function openLink(fromBar = false) {
    if (activeType !== 'text' || !editable()) return;
    editingLink = anchorAtSelection();
    const errId = `mc-tt-err-${Math.random().toString(36).slice(2, 8)}`;
    const input = h('input', {
      type: 'text', class: 'mc-tt-url', inputmode: 'url', autocomplete: 'off', spellcheck: 'false',
      placeholder: 'https://', 'aria-label': t('linkUrl'), value: editingLink?.getAttribute('href') ?? '',
    });
    const newTab = h('input', { type: 'checkbox', checked: editingLink ? editingLink.getAttribute('target') === '_blank' : false });
    const err = h('p', { class: 'mc-tt-err', id: errId, 'aria-live': 'polite' });
    const apply = () => {
      const res = normalizeLinkInput(input.value, safeUrl);
      if (!res.ok) {
        err.textContent = t(res.reason === 'empty' ? 'linkErrEmpty' : 'linkErrUnsafe');
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', errId);
        input.focus();
        return;
      }
      applyLink(res.url, newTab.checked);
    };
    input.addEventListener('input', () => { if (input.hasAttribute('aria-invalid')) { input.removeAttribute('aria-invalid'); err.textContent = ''; } });
    linkPop.setAttribute('aria-label', t('link'));
    linkPop.replaceChildren(
      h('div', { class: 'mc-tt-row' },
        input,
        h('button', { type: 'button', class: 'mc-tt-apply', 'on:click': apply }, t('linkApply'))),
      err,
      h('div', { class: 'mc-tt-row mc-tt-row-sub' },
        h('label', { class: 'mc-tt-check' }, newTab, h('span', {}, t('linkNewTab'))),
        editingLink ? h('button', { type: 'button', class: 'mc-tt-unlink', 'on:click': unlink }, ttIcon('unlink', 14), h('span', {}, t('linkRemove'))) : null),
      // the host's special links (unsubscribe, view in browser, ...), after the new-tab / remove row (Tab order: URL, Apply,
      // new tab, remove, then the suggestions): one click links the selection (or inserts the label)
      specialLinkChips(ctx.i18n, deps.specialLinks ?? [], input.value, (l, label) => { input.value = l.url; applyLink(l.url, newTab.checked, label); }) ?? '',
    );
    linkPop.onkeydown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && (e.target === input || e.target === newTab)) { e.preventDefault(); apply(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); backFromPopover(fromBar, 'link'); }
    };
    open('link');
    input.focus({ preventScroll: true });
    input.select();
  }

  function backFromPopover(fromBar: boolean, id: string) {
    if (fromBar) { open('bar'); focusBar(barButtons().findIndex((b) => b.dataset.tt === id)); return; }
    close(true);
  }

  function applyLink(url: string, newTab: boolean, text?: string) {
    const el = restoreSelection();
    const id = activeId;
    if (!el || !id) return;
    const sel = window.getSelection();
    const setTarget = (a: Element) => { if (newTab) a.setAttribute('target', '_blank'); else a.removeAttribute('target'); };
    if (editingLink && el.contains(editingLink)) {
      editingLink.setAttribute('href', url);
      setTarget(editingLink);
    } else if (saved && !saved.collapsed) {
      try { document.execCommand('styleWithCSS', false, 'false'); } catch { /* ignore */ }
      const ok = typeof document.execCommand === 'function' && document.execCommand('createLink', false, url);
      if (!ok) { // (no execCommand: wrap by hand)
        const a = document.createElement('a');
        a.setAttribute('href', url);
        a.append(saved.extractContents());
        saved.insertNode(a);
      }
      el.querySelectorAll('a').forEach((a) => { if (a.getAttribute('href') === url && (!sel?.rangeCount || sel.getRangeAt(0).intersectsNode(a))) setTarget(a); });
    } else {
      // Nothing selected: insert the address itself (or the special link's label) as the link text.
      const a = document.createElement('a');
      a.setAttribute('href', url);
      setTarget(a);
      a.textContent = text ?? url.replace(/^mailto:/i, '');
      const r = saved && el.contains(saved.commonAncestorContainer) ? saved : (() => { const x = document.createRange(); x.selectNodeContents(el); x.collapse(false); return x; })();
      r.insertNode(a);
      r.setStartAfter(a); r.collapse(true);
      sel?.removeAllRanges(); sel?.addRange(r);
    }
    el.querySelectorAll('a').forEach((a) => { a.tabIndex = -1; }); // like the canvas render (links are not tab stops here)
    deps.syncText(id);
    if (sel?.rangeCount) saved = sel.getRangeAt(0).cloneRange();
    close(true);
  }

  function unlink() {
    const el = editable();
    const a = editingLink;
    const id = activeId;
    if (!el || !a || !id || !el.contains(a)) return;
    el.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(a);
    const sel = window.getSelection();
    sel?.removeAllRanges(); sel?.addRange(r);
    if (!(typeof document.execCommand === 'function' && document.execCommand('unlink'))) a.replaceWith(...Array.from(a.childNodes));
    deps.syncText(id);
    if (sel?.rangeCount) saved = sel.getRangeAt(0).cloneRange();
    close(true);
  }

  // ---------------------------------------------------------------- color popover
  function openColors(fromBar: boolean) {
    if (!editable() || (activeType === 'heading' && styleLocked())) return; // (a heading's color is block.color: not content)
    const brand = deps.brandColors();
    const swatches: [MessageKey, string | null][] = [
      ...(activeType === 'text' ? [['colorDefault', null] as [MessageKey, null]] : []),
      ['colorPrimary', brand.primary], ['colorSecondary', brand.secondary], ['colorNormal', brand.normal],
      ['colorBlack', '#111111'], ['colorGray', '#6b7280'],
    ];
    const done = () => backFromPopover(fromBar, 'color');
    const sw = swatches.map(([k, c]) => h('button', {
      type: 'button', class: 'mc-tt-swatch' + (c ? '' : ' mc-tt-swatch-none'), title: c ? `${t(k)} ${c}` : t(k), 'aria-label': c ? `${t(k)} ${c}` : t(k),
      tabindex: '-1', ...(c ? { style: `--sw:${c}` } : {}),
      'on:click': () => { setColor(c); done(); },
    }));
    const custom = h('input', { type: 'color', class: 'mc-tt-custom-input', 'aria-label': t('colorCustom'), value: '#2f6fed', tabindex: '-1' });
    custom.addEventListener('change', () => { setColor(custom.value); done(); });
    const customWrap = h('label', { class: 'mc-tt-custom', title: t('colorCustom') }, custom, h('span', {}, t('colorCustom')));
    colorPop.setAttribute('aria-label', t('textColor'));
    colorPop.replaceChildren(h('div', { class: 'mc-tt-swatches', role: 'group', 'aria-label': t('textColor') }, ...sw), customWrap);
    const focusables = () => [...sw, custom];
    let idx = 0;
    const go = (i: number) => { const f = focusables(); idx = (i + f.length) % f.length; f.forEach((x, j) => { x.tabIndex = j === idx ? 0 : -1; }); f[idx].focus({ preventScroll: true }); };
    colorPop.onkeydown = (e: KeyboardEvent) => {
      const f = focusables();
      const at = f.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); go(at + 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); go(at - 1); }
      else if (e.key === 'Home') { e.preventDefault(); go(0); }
      else if (e.key === 'End') { e.preventDefault(); go(f.length - 1); }
    };
    open('color');
    go(0);
  }

  // ---------------------------------------------------------------- events
  /** Shortcuts typed in an editable (runs before the document-level keyboard.ts handler, which skips prevented events). */
  function onEditableKeydown(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return;
    const el = (e.target as HTMLElement).closest?.(LIVE_EDITABLE_SEL) as HTMLElement | null;
    if (!el) return;
    const sync = () => { const live = liveSelection(); if (live) { activeId = live.id; activeType = live.el.dataset.headingEditable ? 'heading' : 'text'; saved = live.range.cloneRange(); } };
    const fmt = formatOf(e);
    if (fmt) {
      e.preventDefault();
      sync();
      if (activeType === 'text') { exec(fmt); if (mode === 'bar') refreshStates(); }
    } else if (matchShortcut(e, 'link')) {
      e.preventDefault();
      sync();
      openLink(false);
    } else if (matchShortcut(e, 'textToolbar')) {
      e.preventDefault();
      sync();
      open('bar');
      focusBar(roving);
    } else if (e.key === 'Escape' && isOpen()) {
      // Not prevented: the editor's staged Esc (keyboard.ts) goes on to leave the text and focus the block, like Gutenberg.
      // (Esc with focus *inside* the toolbar / a popover is handled there and only returns to the text.)
      close();
    }
  }

  /** Bold / italic / underline by the shortcut registry (shortcuts.ts). */
  function formatOf(e: KeyboardEvent): 'bold' | 'italic' | 'underline' | null {
    return matchShortcut(e, 'bold') ? 'bold' : matchShortcut(e, 'italic') ? 'italic' : matchShortcut(e, 'underline') ? 'underline' : null;
  }

  function onBarKeydown(e: KeyboardEvent) {
    const list = barButtons();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); focusBar(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); focusBar(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); focusBar(0); }
    else if (e.key === 'End') { e.preventDefault(); focusBar(list.length - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (matchShortcut(e, 'link')) { e.preventDefault(); openLink(true); }
    else {
      const fmt = formatOf(e);
      if (fmt) { e.preventDefault(); format(fmt); }
    }
  }
  bar.addEventListener('keydown', onBarKeydown);
  bar.addEventListener('focusin', (e) => { const i = barButtons().indexOf(e.target as HTMLButtonElement); if (i >= 0) { roving = i; applyRoving(); } });
  // Clicking toolbar buttons must not move focus / the selection out of the text.
  bar.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); });
  colorPop.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); });
  floating.forEach((f) => f.addEventListener('click', (e) => e.stopPropagation())); // (canvasWrap click = deselect)

  const onSelectionChange = () => schedule();
  const onCompStart = (e: Event) => { if ((e.target as HTMLElement).closest?.(LIVE_EDITABLE_SEL)) composing = true; };
  const onCompEnd = () => { if (!composing) return; composing = false; schedule(); };
  const onPointerDown = (e: MouseEvent) => {
    const target = e.target as Node;
    if (inFloating(target)) return;
    pointerSelecting = !!(target as HTMLElement).closest?.(LIVE_EDITABLE_SEL);
    if (mode && mode !== 'bar') close(); // a click elsewhere dismisses the link / color popover (without applying)
  };
  const onPointerUp = () => { if (pointerSelecting) { pointerSelecting = false; schedule(); } };
  /** Scrolling stopped (`scrollend`, or no scroll event for SETTLE_MS where scrollend is missing): place from scratch. */
  let settleTimer = 0;
  const settle = () => { clearTimeout(settleTimer); settleTimer = 0; if (mode && !composing) position(); };
  /** Scroll: follow the text (see `position(true)`), then place from scratch once it stops. */
  const onScroll = () => {
    if (!mode) return;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; position(true); });
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, SETTLE_MS);
  };
  const onScrollEnd = () => { if (settleTimer) requestAnimationFrame(settle); };
  /** Resize: place again from scratch (a pending update wins). */
  const onResize = () => { if (mode) { if (!raf) raf = requestAnimationFrame(() => { raf = 0; position(); }); } };

  canvas.addEventListener('keydown', onEditableKeydown);
  canvas.addEventListener('compositionstart', onCompStart);
  canvas.addEventListener('compositionend', onCompEnd);
  document.addEventListener('selectionchange', onSelectionChange);
  document.addEventListener('mousedown', onPointerDown, true);
  document.addEventListener('mouseup', onPointerUp, true);
  document.addEventListener('scroll', onScroll, true);
  document.addEventListener('scrollend', onScrollEnd, true);
  window.addEventListener('resize', onResize);

  function destroy() {
    cancelAnimationFrame(raf);
    document.removeEventListener('selectionchange', onSelectionChange);
    document.removeEventListener('mousedown', onPointerDown, true);
    document.removeEventListener('mouseup', onPointerUp, true);
    document.removeEventListener('scroll', onScroll, true);
    document.removeEventListener('scrollend', onScrollEnd, true);
    clearTimeout(settleTimer);
    window.removeEventListener('resize', onResize);
    floating.forEach((f) => f.remove());
  }

  /** After a canvas render: the editable may be gone (other block selected, undo ...). */
  function afterRender() {
    if (!mode) return;
    if (!editable() || !editable()!.matches(LIVE_EDITABLE_SEL)) close();
    else schedule();
  }

  return {
    /** Add an item to the insertion slot (e.g. merge tags). Shown from the next time the toolbar opens. */
    addItem(item: TextToolbarItem) { items.push(item); },
    afterRender,
    /** Re-evaluate the selection now (tests; normally driven by `selectionchange`). */
    update,
    close,
    get state() { return { mode, activeId, activeType, composing }; },
    destroy,
  };
}
export type TextToolbar = ReturnType<typeof createTextToolbar>;

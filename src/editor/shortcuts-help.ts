import { h } from './dom.js';
import type { MessageKey } from '../i18n/index.js';
import type { EditorCtx } from './context.js';

/** Apple platforms show ⌘ / ⌥ / ⇧ / ⌫; everything else Ctrl / Alt / Shift / Delete. */
export function isMacLike(): boolean {
  if (typeof navigator === 'undefined') return false;
  const p = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(p);
}

/** Key tokens: `Mod` = ⌘ on Apple, Ctrl elsewhere. Each combo is a list of tokens; a shortcut may have alternative combos. */
type Token = 'Mod' | 'Alt' | 'Shift' | 'Del' | 'Esc' | 'Enter' | 'Up' | 'Down' | 'Left' | 'Right' | 'Home' | 'End' | string;
const MAC: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧', Del: '⌫', Esc: 'Esc', Enter: '↩', Up: '↑', Down: '↓', Left: '←', Right: '→', Home: 'Home', End: 'End' };
const PC: Record<string, string> = { Mod: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Del: 'Delete', Esc: 'Esc', Enter: 'Enter', Up: '↑', Down: '↓', Left: '←', Right: '→', Home: 'Home', End: 'End' };

/** Display labels for one combo, e.g. `['Mod','C']` -> `['⌘','C']` (mac) / `['Ctrl','C']`. */
export const keyLabels = (combo: Token[], mac: boolean): string[] => combo.map((k) => (mac ? MAC : PC)[k] ?? k);

interface Shortcut { label: MessageKey; combos: Token[][] }
/** The single source of truth for the help dialog (keep in sync with keyboard.ts). */
export const SHORTCUT_GROUPS: { title: MessageKey; items: Shortcut[] }[] = [
  { title: 'scGroupGeneral', items: [
    { label: 'undo', combos: [['Mod', 'Z']] },
    { label: 'redo', combos: [['Mod', 'Shift', 'Z'], ['Mod', 'Y']] },
    { label: 'scShowHelp', combos: [['?']] },
  ] },
  { title: 'scGroupSelection', items: [
    { label: 'scSelectNextPrev', combos: [['Down'], ['Up']] },
    { label: 'scSelectFirstLast', combos: [['Home'], ['End']] },
    { label: 'selectParentRow', combos: [['Shift', 'Up']] },
    { label: 'scEditText', combos: [['Enter']] },
    { label: 'scEscape', combos: [['Esc']] },
  ] },
  // text editing (1-4, text-toolbar.ts)
  { title: 'scGroupText', items: [
    { label: 'bold', combos: [['Mod', 'B']] },
    { label: 'italic', combos: [['Mod', 'I']] },
    { label: 'underline', combos: [['Mod', 'U']] },
    { label: 'link', combos: [['Mod', 'K']] },
    { label: 'scTextToolbar', combos: [['Alt', 'F10']] },
    { label: 'scLinkApplyCancel', combos: [['Enter'], ['Esc']] },
  ] },
  { title: 'scGroupBlocks', items: [
    { label: 'scCopy', combos: [['Mod', 'C']] },
    { label: 'scCut', combos: [['Mod', 'X']] },
    { label: 'scPaste', combos: [['Mod', 'V']] },
    { label: 'duplicate', combos: [['Mod', 'D']] },
    { label: 'delete', combos: [['Del']] },
    { label: 'scMoveUpDown', combos: [['Alt', 'Up'], ['Alt', 'Down']] },
    { label: 'scListMove', combos: [['Alt', 'Shift', 'Up'], ['Alt', 'Shift', 'Down']] },
  ] },
];

let seq = 0; // unique ids when several editors share a page
const TABBABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The keyboard shortcuts dialog (`?`). A modal `role="dialog"` inside the editor root (so it inherits the theme), with a focus
 * trap, Esc / backdrop / close button to dismiss, and focus returned to where it was.
 */
export function createShortcutsHelp(ctx: EditorCtx, opts: { mac?: boolean } = {}) {
  const { root } = ctx.dom;
  let overlay: HTMLElement | null = null;
  let returnTo: HTMLElement | null = null;
  /** Editor regions made `inert` while the dialog is open (only those that were not inert already), restored on close. */
  let inerted: HTMLElement[] = [];

  const isOpen = () => !!overlay;

  function setBackgroundInert(on: boolean) {
    if (on) {
      inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c !== overlay && !c.hasAttribute('inert'));
      for (const el of inerted) el.setAttribute('inert', '');
    } else {
      for (const el of inerted) el.removeAttribute('inert');
      inerted = [];
    }
  }

  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    setBackgroundInert(false);
    const back = returnTo && returnTo.isConnected ? returnTo : root;
    returnTo = null;
    back.focus({ preventScroll: true });
  }

  function open() {
    if (overlay) return;
    const t = ctx.t;
    const mac = opts.mac ?? isMacLike();
    const uid = `mc-sc${++seq}`;
    const active = document.activeElement as HTMLElement | null;
    returnTo = active && root.contains(active) ? active : null;
    const kbd = (combo: Token[]) => h('span', { class: 'mc-sc-combo' }, ...keyLabels(combo, mac).flatMap((k, i) => [i && !mac ? h('span', { class: 'mc-sc-plus', 'aria-hidden': 'true' }, '+') : null, h('kbd', {}, k)]));
    const groups = SHORTCUT_GROUPS.map((g, gi) => h('section', { class: 'mc-sc-group', 'aria-labelledby': `${uid}-g${gi}` },
      h('h3', { id: `${uid}-g${gi}` }, t(g.title)),
      h('dl', {}, ...g.items.flatMap((s) => [
        h('dt', {}, t(s.label)),
        h('dd', {}, ...s.combos.flatMap((c, i) => [i ? h('span', { class: 'mc-sc-or' }, '/') : null, kbd(c)])),
      ]))));
    const closeBtn = h('button', { type: 'button', class: 'mc-sc-close', title: t('dismiss'), 'aria-label': t('dismiss'), 'on:click': close }, '×');
    const dialog = h('div', { class: 'mc-sc-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`, 'aria-describedby': `${uid}-note`, tabindex: '-1' },
      h('header', { class: 'mc-sc-head' }, h('h2', { id: `${uid}-title`, class: 'mc-sc-title' }, t('scTitle')), closeBtn),
      h('div', { class: 'mc-sc-body' }, ...groups),
      h('p', { id: `${uid}-note`, class: 'mc-sc-note' }, t('scTextNote')));
    overlay = h('div', { class: 'mc-sc-overlay', 'data-mc-shortcuts': '', 'on:mousedown': (e: Event) => { if (e.target === overlay) close(); } }, dialog);
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'Tab') { // focus trap
        const list = Array.from(dialog.querySelectorAll<HTMLElement>(TABBABLE));
        if (!list.length) { e.preventDefault(); return; }
        const first = list[0];
        const last = list[list.length - 1];
        const a = document.activeElement;
        if (e.shiftKey && (a === first || a === dialog)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
        else if (!dialog.contains(a)) { e.preventDefault(); first.focus(); }
      }
    });
    root.append(overlay);
    setBackgroundInert(true); // the rest of the editor is unreachable by pointer, Tab and assistive tech
    closeBtn.focus();
  }

  return { open, close, isOpen, destroy: () => { overlay?.remove(); overlay = null; setBackgroundInert(false); returnTo = null; } };
}
export type ShortcutsHelp = ReturnType<typeof createShortcutsHelp>;

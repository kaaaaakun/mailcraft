import type { MessageKey } from '../i18n/index.js';

/**
 * The editor's keyboard shortcuts: ONE list for the key handlers (keyboard.ts matches events with `matchShortcut`), the
 * shortcuts dialog (`?`, ⌘/ / Ctrl+/), the command palette (⌘K / Ctrl+K) and tooltips (toolbar undo / redo). Adding a
 * shortcut here shows it everywhere; a handler that matches by id cannot drift from what the help says.
 *
 * Combos are token lists: `Mod` = ⌘ on Apple platforms, Ctrl elsewhere. A shortcut may have alternative combos.
 * The text-editing shortcuts (bold / italic / underline / link / Alt+F10) are matched by id in text-toolbar.ts; the
 * remaining context keys (arrows / Home / End / Enter / Esc on the canvas, Alt+Shift+arrows in the list view, Enter / Esc
 * in the link popover) are documented here and handled by their views (tests/shortcuts.test.ts enumerates the bindings).
 */
export type KeyToken = 'Mod' | 'Alt' | 'Shift' | 'Del' | 'Esc' | 'Enter' | 'Up' | 'Down' | 'Left' | 'Right' | 'Home' | 'End' | (string & Record<never, never>); // (the intersection keeps the literals for autocomplete)
export type ShortcutGroup = 'history' | 'navigation' | 'blocks' | 'editing';

export interface ShortcutDef {
  id: string;
  group: ShortcutGroup;
  label: MessageKey;
  combos: KeyToken[][];
  /** Matched by the produced character whatever Shift does on the layout (`?`), or Shift is simply ignored (Delete). */
  anyShift?: boolean;
}

export const SHORTCUT_GROUP_TITLES: Record<ShortcutGroup, MessageKey> = {
  history: 'scGroupHistory', navigation: 'scGroupNavigation', blocks: 'scGroupBlocks', editing: 'scGroupText',
};

export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: 'undo', group: 'history', label: 'undo', combos: [['Mod', 'Z']] },
  { id: 'redo', group: 'history', label: 'redo', combos: [['Mod', 'Shift', 'Z'], ['Mod', 'Y']] },

  { id: 'palette', group: 'navigation', label: 'cpOpen', combos: [['Mod', 'K']] },
  { id: 'help', group: 'navigation', label: 'scShowHelp', combos: [['?'], ['Mod', '/']], anyShift: true },
  { id: 'selectNextPrev', group: 'navigation', label: 'scSelectNextPrev', combos: [['Down'], ['Up']] },
  { id: 'selectFirstLast', group: 'navigation', label: 'scSelectFirstLast', combos: [['Home'], ['End']] },
  { id: 'selectParentRow', group: 'navigation', label: 'selectParentRow', combos: [['Shift', 'Up']] },
  { id: 'editText', group: 'navigation', label: 'scEditText', combos: [['Enter']] },
  { id: 'escape', group: 'navigation', label: 'scEscape', combos: [['Esc']] },

  { id: 'bold', group: 'editing', label: 'bold', combos: [['Mod', 'B']] },
  { id: 'italic', group: 'editing', label: 'italic', combos: [['Mod', 'I']] },
  { id: 'underline', group: 'editing', label: 'underline', combos: [['Mod', 'U']] },
  { id: 'link', group: 'editing', label: 'link', combos: [['Mod', 'K']] },
  { id: 'textToolbar', group: 'editing', label: 'scTextToolbar', combos: [['Alt', 'F10']] },
  { id: 'linkApplyCancel', group: 'editing', label: 'scLinkApplyCancel', combos: [['Enter'], ['Esc']] },

  { id: 'copy', group: 'blocks', label: 'scCopy', combos: [['Mod', 'C']] },
  { id: 'cut', group: 'blocks', label: 'scCut', combos: [['Mod', 'X']] },
  { id: 'paste', group: 'blocks', label: 'scPaste', combos: [['Mod', 'V']] },
  { id: 'duplicate', group: 'blocks', label: 'duplicate', combos: [['Mod', 'D']] },
  { id: 'delete', group: 'blocks', label: 'delete', combos: [['Del']], anyShift: true },
  { id: 'move', group: 'blocks', label: 'scMoveUpDown', combos: [['Alt', 'Up'], ['Alt', 'Down']] },
  { id: 'listMove', group: 'blocks', label: 'scListMove', combos: [['Alt', 'Shift', 'Up'], ['Alt', 'Shift', 'Down']] },
];

const GROUP_ORDER: ShortcutGroup[] = ['history', 'navigation', 'editing', 'blocks'];
/** Grouped for display (the help dialog), in this order. */
export const shortcutGroups = (): { group: ShortcutGroup; title: MessageKey; items: ShortcutDef[] }[] =>
  GROUP_ORDER.map((g) => ({ group: g, title: SHORTCUT_GROUP_TITLES[g], items: SHORTCUTS.filter((s) => s.group === g) }));

export const getShortcut = (id: string): ShortcutDef | undefined => SHORTCUTS.find((s) => s.id === id);

/**
 * A keydown that belongs to an input method: composing, or Safari's commit keydown (keyCode 229 with isComposing false).
 * Enter / Esc / arrows then belong to the IME, not to the editor.
 */
export function isImeKeydown(e: KeyboardEvent): boolean {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- keyCode 229 is the only signal Safari gives for the IME commit keydown
  return e.isComposing || e.keyCode === 229;
}

/** Apple platforms show ⌘ / ⌥ / ⇧ / ⌫; everything else Ctrl / Alt / Shift / Delete. */
export function isMacLike(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform;
  const p = [uaPlatform, navigator.platform, navigator.userAgent].find((s) => s) ?? ''; // first non-empty one
  return /mac|iphone|ipad|ipod/i.test(p);
}

const MAC: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧', Del: '⌫', Esc: 'Esc', Enter: '↩', Up: '↑', Down: '↓', Left: '←', Right: '→', Home: 'Home', End: 'End' };
const PC: Record<string, string> = { Mod: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Del: 'Delete', Esc: 'Esc', Enter: 'Enter', Up: '↑', Down: '↓', Left: '←', Right: '→', Home: 'Home', End: 'End' };

/** Display labels for one combo, e.g. `['Mod','C']` -> `['⌘','C']` (mac) / `['Ctrl','C']`. */
export const keyLabels = (combo: KeyToken[], mac: boolean): string[] => combo.map((k) => (mac ? MAC : PC)[k] ?? k);
/** One combo as text: "⌘⇧Z" on Apple, "Ctrl+Shift+Z" elsewhere. */
export const comboText = (combo: KeyToken[], mac: boolean): string => keyLabels(combo, mac).join(mac ? '' : '+');
/** The first combo of a shortcut as text ('' when unknown). */
export const shortcutText = (id: string, mac: boolean): string => { const s = getShortcut(id); return s ? comboText(s.combos[0], mac) : ''; };

const KEY_OF: Partial<Record<string, (k: string) => boolean>> = {
  Del: (k) => k === 'Delete' || k === 'Backspace',
  Esc: (k) => k === 'Escape',
  Enter: (k) => k === 'Enter',
  Up: (k) => k === 'ArrowUp', Down: (k) => k === 'ArrowDown', Left: (k) => k === 'ArrowLeft', Right: (k) => k === 'ArrowRight',
  Home: (k) => k === 'Home', End: (k) => k === 'End',
};

/**
 * Does the event match one combo? Modifiers must match exactly (Mod = Ctrl or ⌘). Letters compare case-insensitively.
 * Keys are matched by `e.key` (the produced character), never `e.code`; layouts where `/` needs Shift are covered by `anyShift`.
 */
export function matchCombo(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, combo: KeyToken[], anyShift = false): boolean {
  const mods = new Set<string>(combo.filter((k) => k === 'Mod' || k === 'Alt' || k === 'Shift'));
  const keyTok = combo.find((k) => !mods.has(k));
  if (!keyTok) return false;
  // `?` by the produced character, whatever it takes on the layout (Shift+/, AltGr = Ctrl+Alt on Windows, ⌥ on a Mac)
  if (keyTok === '?' && !mods.size) return e.key === '?' && !e.metaKey && !(e.ctrlKey && !e.altKey);
  if (mods.has('Mod') !== (e.ctrlKey || e.metaKey) || mods.has('Alt') !== e.altKey) return false;
  if (!anyShift && mods.has('Shift') !== e.shiftKey) return false;
  const test = KEY_OF[keyTok];
  if (test) return test(e.key);
  // function keys by name (F10); never by key code: `/` must be the produced character, because the physical Slash key is
  // `-` on DE / ES / IT / Nordic layouts (Ctrl+- = browser zoom out) and `!` on FR (PR #80 review)
  if (/^F\d{1,2}$/.test(keyTok)) return e.key === keyTok;
  return e.key.length === 1 && e.key.toLowerCase() === keyTok.toLowerCase();
}

/** Does the event trigger shortcut `id` (any of its combos)? */
export function matchShortcut(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, id: string): boolean {
  const s = getShortcut(id);
  return !!s && s.combos.some((c) => matchCombo(e, c, s.anyShift));
}

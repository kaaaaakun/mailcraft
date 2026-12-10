import { setCaretOffset } from './richtext.js';
import { isEditing, itemKey } from './focus.js';
import type { Actions } from './actions.js';
import type { EditorCtx, ItemKind } from './context.js';
import type { Clipboard } from './clipboard.js';
import type { ShortcutsHelp } from './shortcuts-help.js';
import { matchShortcut } from './shortcuts.js';

const TEXT_INPUT = 'textarea, input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=color]):not([type=button]):not([type=file])';
const isItemEl = (el: Element | null): el is HTMLElement => !!el && (el.classList.contains('mc-block') || el.classList.contains('mc-row'));
const kindOf = (el: HTMLElement): ItemKind => (el.classList.contains('mc-row') ? 'row' : 'block');

/**
 * Editor shortcuts: undo / redo, Escape, Delete, Alt+arrows (move), arrows / Home / End (canvas navigation), Enter (edit text),
 * Ctrl/Cmd+C / X / V (block / row clipboard, see clipboard.ts), Ctrl/Cmd+D (duplicate) and `?` (shortcuts dialog).
 * Keys come from the shortcut registry (shortcuts.ts, `matchShortcut(e, id)`), the same list the help dialog and the command
 * palette show; arrows / Home / End / Enter / Escape keep their contextual handling below.
 * Handled on the document, but only for events from this editor: focus inside it, or (focus on <body>, e.g. after the focused
 * element was removed) when the last pointer / focus interaction happened inside it. Several editors on one page never interfere.
 */
export function createKeyboard(ctx: EditorCtx, deps: {
  actions: Pick<Actions, 'deleteItem' | 'moveItem' | 'deselect' | 'selectParentRow' | 'itemName' | 'duplicateItem'>;
  announce(msg: string): void;
  getEditable(id: string): HTMLElement | null;
  clipboard: Clipboard;
  help: ShortcutsHelp;
  /** Command palette (⌘K / Ctrl+K), optional. */
  palette?: { open(): void; isOpen(): boolean };
}) {
  const { store, state, t } = ctx;
  const { root, canvas, canvasWrap } = ctx.dom;
  const { deleteItem, moveItem, deselect, selectParentRow, itemName, duplicateItem } = deps.actions;
  const { announce, getEditable, clipboard, help, palette } = deps;
  let interacted = false; // was the last pointer/focus interaction inside this editor? (keyboard scope when nothing is focused)
  let pointerOutsideCanvas = false; // last mousedown in this editor was outside the canvas area (panel / sidebar / top-bar empty space)

  const onDocInteract = (e: Event) => {
    interacted = root.contains(e.target as Node);
    if (e.type === 'mousedown') pointerOutsideCanvas = interacted && !canvasWrap.contains(e.target as Node);
  };
  document.addEventListener('mousedown', onDocInteract, true);
  document.addEventListener('focusin', onDocInteract, true);

  const selectItem = (kind: ItemKind, id: string) => store.select(kind === 'row' ? { kind: 'row', id } : { kind: 'block', id });
  const isSelected = (id: string) => store.selection.kind !== 'body' && store.selection.id === id;

  /**
   * Where an event (keydown / copy / cut / paste) came from, or null when it is not this editor's (or happened inside the
   * shortcuts dialog, which handles its own keys). `cur` is the selected item a canvas command may act on.
   */
  function scopeOf(e: Event) {
    const target = e.target as HTMLElement | null;
    const inside = !!target && root.contains(target);
    const stray = !target || target === document.body || target === document.documentElement;
    if (!inside && !(stray && interacted)) return null;
    if (help.isOpen() || palette?.isOpen() || target?.closest?.('[data-mc-shortcuts], [data-mc-palette]')) return null;
    const el = inside ? target : null;
    const isTextInput = !!el?.matches(TEXT_INPUT); // these have their own native undo / caret keys
    const isField = !!el?.matches('input, textarea, select');
    const editing = isEditing(el);
    const item = isItemEl(el) ? el : null; // an editor block / row itself has focus
    const sel = store.selection;
    // Delete / Alt+arrows act on the selection only: a focused block / row that is not selected is never the target.
    const cur: { kind: ItemKind; id: string } | null = sel.kind === 'body' || (item && !isSelected(item.dataset.id!)) ? null : { kind: sel.kind, id: sel.id };
    // ...and only from the canvas (a block / row or its floating toolbar), with nothing focused, or on the editor root unless the
    // last click was on panel / sidebar / top-bar empty space. Focused panel / sidebar / top-bar controls never trigger them.
    const fromCanvas = stray || (el === root && !pointerOutsideCanvas) || (!!el && canvas.contains(el));
    /** Canvas commands (clipboard, duplicate, delete, move) apply: not typing anywhere, and the event comes from the canvas. */
    const canvasCmd = !isField && !editing && fromCanvas;
    return { el, item, isTextInput, isField, editing, cur, fromCanvas, canvasCmd };
  }
  /** A real text selection (e.g. dragged over the email) keeps its native copy. */
  const hasTextSelection = () => { const s = document.getSelection?.(); return !!s && !s.isCollapsed && !!s.toString().trim(); };

  // ---------- clipboard: the copy / cut / paste events are primary (sync, no permission prompt); the keydown only arms a fallback
  // for browsers that fire no event when nothing is selected (Safari), which then uses the async Clipboard API / memory.
  let armed: 'copy' | 'cut' | 'paste' | null = null;
  const arm = (op: 'copy' | 'cut' | 'paste', run: () => void) => {
    armed = op;
    setTimeout(() => { if (armed === op) { armed = null; run(); } }, 0);
  };
  const onCopyCut = (e: ClipboardEvent) => {
    const sc = scopeOf(e);
    if (!sc?.cur || !sc.canvasCmd || hasTextSelection()) return;
    const cut = e.type === 'cut';
    armed = null;
    e.preventDefault();
    const cd = e.clipboardData;
    clipboard.copy(sc.cur.kind, sc.cur.id, cut, (text) => { if (!cd) return false; try { cd.setData('text/plain', text); return true; } catch { return false; } });
  };
  const onPasteEvt = (e: ClipboardEvent) => {
    const sc = scopeOf(e);
    if (!sc?.canvasCmd) return;
    armed = null;
    e.preventDefault();
    clipboard.paste(e.clipboardData ? e.clipboardData.getData('text/plain') : null);
  };
  document.addEventListener('copy', onCopyCut);
  document.addEventListener('cut', onCopyCut);
  document.addEventListener('paste', onPasteEvt);

  const onDocKeydown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const sc = scopeOf(e);
    if (!sc) return;
    const { el, item, isTextInput, isField, editing, cur, canvasCmd } = sc;
    const key = e.key;
    const mod = e.ctrlKey || e.metaKey;
    const sel = store.selection;
    const lower = key.toLowerCase();

    if (matchShortcut(e, 'undo')) {
      if (isTextInput) return;
      e.preventDefault();
      store.undo();
    } else if (matchShortcut(e, 'redo')) {
      if (isTextInput) return;
      e.preventDefault();
      store.redo();
    } else if (matchShortcut(e, 'help') && (mod || (!isField && !editing))) {
      // `?` only where it would not type a character; ⌘/ / Ctrl+/ from anywhere in the editor
      e.preventDefault();
      help.open();
    } else if (palette && matchShortcut(e, 'palette') && !isField && !editing) {
      // (while editing text, ⌘K / Ctrl+K is "link", handled by the text editor)
      e.preventDefault();
      palette.open();
    } else if (matchShortcut(e, 'copy') || matchShortcut(e, 'cut')) {
      // (never preventDefault here: the native copy / cut event must still fire; see onCopyCut)
      if (!cur || !canvasCmd || hasTextSelection()) return;
      const { kind, id } = cur;
      arm(lower === 'x' ? 'cut' : 'copy', () => clipboard.copy(kind, id, lower === 'x'));
    } else if (matchShortcut(e, 'paste')) {
      if (!canvasCmd) return;
      arm('paste', () => clipboard.pasteFromApi());
    } else if (matchShortcut(e, 'duplicate')) {
      if (!cur || !canvasCmd) return;
      e.preventDefault(); // (browser: bookmark)
      duplicateItem(cur.kind, cur.id);
      // select the copy (inserted right after the original), like Gutenberg
      const copyId = cur.kind === 'row'
        ? store.design.rows[store.design.rows.findIndex((r) => r.id === cur.id) + 1]?.id
        : (() => { for (const r of store.design.rows) for (const c of r.columns) { const i = c.blocks.findIndex((b) => b.id === cur.id); if (i >= 0) return c.blocks[i + 1]?.id; } return undefined; })();
      if (copyId) { state.focusOverride = itemKey(copyId); selectItem(cur.kind, copyId); }
    } else if (key === 'Escape' && !mod) {
      if (sel.kind === 'body') return;
      e.preventDefault();
      // Escape steps outward: text editing -> the block itself (still selected, so Ctrl+C / Delete now act on the block) -> deselected.
      const blockEl = editing && el ? el.closest<HTMLElement>('.mc-block') : null;
      if (blockEl && canvas.contains(blockEl) && isSelected(blockEl.dataset.id!)) {
        // drop the text selection too, or the next Ctrl+C / X would still copy the selected text (hasTextSelection) instead of the block
        document.getSelection?.()?.removeAllRanges();
        blockEl.focus({ preventScroll: true });
        return;
      }
      deselect();
    } else if (matchShortcut(e, 'delete')) {
      if (!cur || !canvasCmd) return;
      e.preventDefault();
      deleteItem(cur.kind, cur.id);
    } else if (matchShortcut(e, 'move') && cur && canvasCmd) {
      // (not while editing text: Option+Up/Down is the macOS paragraph caret move)
      e.preventDefault();
      state.focusOverride = itemKey(cur.id);
      moveItem(cur.kind, cur.id, key === 'ArrowUp' ? -1 : 1);
    } else if (item && !mod && !e.altKey) {
      const list = Array.from(canvas.querySelectorAll<HTMLElement>('.mc-row, .mc-block'));
      const i = list.indexOf(item);
      const go = (to: HTMLElement | undefined) => {
        if (!to?.dataset.id) return;
        e.preventDefault();
        state.focusOverride = itemKey(to.dataset.id);
        selectItem(kindOf(to), to.dataset.id);
        announce(t('annSelected', { name: itemName(kindOf(to), to.dataset.id) }));
      };
      if (key === 'ArrowUp' && e.shiftKey && kindOf(item) === 'block') { e.preventDefault(); selectParentRow(item.dataset.id!); }
      else if (e.shiftKey) return;
      else if (key === 'ArrowDown' || key === 'ArrowRight') go(list[i + 1]);
      else if (key === 'ArrowUp' || key === 'ArrowLeft') go(list[i - 1]);
      else if (key === 'Home') go(list[0]);
      else if (key === 'End') go(list[list.length - 1]);
      else if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        const ed = getEditable(item.dataset.id!);
        if (isSelected(item.dataset.id!) && ed && isEditing(ed)) { ed.focus(); setCaretOffset(ed, Number.MAX_SAFE_INTEGER); }
        else if (!isSelected(item.dataset.id!)) go(item);
      }
    }
  };
  document.addEventListener('keydown', onDocKeydown);

  function destroy() {
    armed = null;
    help.destroy();
    document.removeEventListener('copy', onCopyCut);
    document.removeEventListener('cut', onCopyCut);
    document.removeEventListener('paste', onPasteEvt);
    document.removeEventListener('keydown', onDocKeydown);
    document.removeEventListener('mousedown', onDocInteract, true);
    document.removeEventListener('focusin', onDocInteract, true);
  }

  return { destroy };
}

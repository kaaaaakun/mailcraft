import { setCaretOffset } from './richtext.js';
import { isEditing, itemKey } from './focus.js';
import type { Actions } from './actions.js';
import type { EditorCtx, ItemKind } from './context.js';

const TEXT_INPUT = 'textarea, input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=color]):not([type=button]):not([type=file])';
const isItemEl = (el: Element | null): el is HTMLElement => !!el && (el.classList.contains('mc-block') || el.classList.contains('mc-row'));
const kindOf = (el: HTMLElement): ItemKind => (el.classList.contains('mc-row') ? 'row' : 'block');

/**
 * Editor shortcuts: undo / redo, Escape, Delete, Alt+arrows (move), arrows / Home / End (canvas navigation), Enter (edit text).
 * Handled on the document, but only for events from this editor: focus inside it, or (focus on <body>, e.g. after the focused
 * element was removed) when the last pointer / focus interaction happened inside it. Several editors on one page never interfere.
 */
export function createKeyboard(ctx: EditorCtx, deps: {
  actions: Pick<Actions, 'deleteItem' | 'moveItem' | 'deselect' | 'selectParentRow' | 'itemName'>;
  announce(msg: string): void;
  getEditable(id: string): HTMLElement | null;
}) {
  const { store, state, t } = ctx;
  const { root, canvas, canvasWrap } = ctx.dom;
  const { deleteItem, moveItem, deselect, selectParentRow, itemName } = deps.actions;
  const { announce, getEditable } = deps;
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

  const onDocKeydown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const target = e.target as HTMLElement | null;
    const inside = !!target && root.contains(target);
    const stray = !target || target === document.body || target === document.documentElement;
    if (!inside && !(stray && interacted)) return;
    const el = inside ? target : null;
    const key = e.key;
    const mod = e.ctrlKey || e.metaKey;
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

    if (mod && !e.altKey && key.toLowerCase() === 'z') {
      if (isTextInput) return;
      e.preventDefault();
      e.shiftKey ? store.redo() : store.undo();
    } else if (mod && !e.altKey && key.toLowerCase() === 'y') {
      if (isTextInput) return;
      e.preventDefault();
      store.redo();
    } else if (key === 'Escape' && !mod) {
      if (sel.kind === 'body') return;
      e.preventDefault();
      deselect();
    } else if (!mod && !e.altKey && !isField && !editing && (key === 'Delete' || key === 'Backspace')) {
      if (!cur || !fromCanvas) return;
      e.preventDefault();
      deleteItem(cur.kind, cur.id);
    } else if (e.altKey && !mod && !e.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown') && !isField && !editing && cur && fromCanvas) {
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
    document.removeEventListener('keydown', onDocKeydown);
    document.removeEventListener('mousedown', onDocInteract, true);
    document.removeEventListener('focusin', onDocInteract, true);
  }

  return { destroy };
}

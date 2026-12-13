import { applyStyles, stylesOf } from '../core/styles.js';
import { rowTakesBlocks } from '../core/lock.js';
import { createBlock, createRow } from '../core/defaults.js';
import { duplicateBlock, duplicateRow, findBlock, findColumn, insertBlock, insertRow, removeBlock, removeRow, shiftBlock, shiftRow } from '../core/ops.js';
import type { Block, Design, Row } from '../core/types.js';
import { itemKey } from './focus.js';
import type { HistoryLabel } from '../core/store.js';
import { itemLabel } from './history.js';
import type { EditorCtx, ItemKind } from './context.js';

/**
 * Where an insertion lands (the block inserter, `+` buttons, palette click-to-add).
 * - `col`: a block goes into column `colId` at `index`; a row layout goes right after the column's row.
 * - `row`: between rows at `index`; a block becomes a new 1-column row there.
 */
export type InsertAt = { kind: 'col'; colId: string; index: number } | { kind: 'row'; index: number };

/**
 * Options for an insertion. `focus`: move keyboard focus to the new item (inserter / keyboard); palette clicks keep it on the tile.
 * `label`: the undo-history label (default "Add {type}" / "Add row"; e.g. the slash command may pass its own).
 */
export interface InsertOptions { focus?: boolean; label?: HistoryLabel }

/**
 * Scroll `el` into view inside the editor only: the nearest scrollable ancestor below `root` (canvas area, or the stacked main pane).
 * Never `el.scrollIntoView()`, which also scrolls the host page's `overflow:hidden` containers and shifts the whole editor.
 */
export function scrollWithinEditor(el: HTMLElement, root: HTMLElement, place: 'center' | 'start' = 'center'): boolean {
  let sc = el.parentElement;
  while (sc && sc !== root) {
    const oy = getComputedStyle(sc).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && sc.scrollHeight > sc.clientHeight) break;
    sc = sc.parentElement;
  }
  if (!sc || sc === root) return false;
  const r = el.getBoundingClientRect();
  const s = sc.getBoundingClientRect();
  const delta = place === 'start' ? r.top - s.top - 40 : r.top + r.height / 2 - (s.top + s.height / 2);
  const top = Math.max(0, sc.scrollTop + delta);
  if (typeof sc.scrollTo === 'function') sc.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
  else sc.scrollTop = top;
  return true;
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Editing commands on the selection / a block or row (add, delete, duplicate, move, select parent, deselect),
 * each with its screen-reader announcement and focus target. Shared by the palette, the floating block toolbar, D&D and the keyboard.
 */
export function createActions(ctx: EditorCtx, deps: { announce(msg: string): void; neighborFocusKey(id: string): string | null }) {
  const { store, state, t } = ctx;
  const { canvas } = ctx.dom;
  const { announce } = deps;

  /** Localized initial text for new blocks. */
  const labels = () => ({ text: t('defaultText'), heading: t('defaultHeading'), button: t('defaultButton') });

  const itemName = (kind: ItemKind, id: string): string => {
    if (kind === 'row') return t('rowName');
    const loc = findBlock(store.design, id);
    return loc ? ctx.blocks.name(loc.block.type) : t('rowName');
  };

  const positionOf = (id: string) => {
    const loc = findBlock(store.design, id);
    return { n: loc ? loc.index + 1 : 0, total: loc ? loc.column.blocks.length : 0 };
  };

  /** Where palette click-to-add goes: right after the selected block, after the selected row, else at the end of the email. */
  function clickTarget(d: Design): InsertAt {
    const s = store.selection;
    if (s.kind === 'block') {
      const loc = findBlock(d, s.id);
      // (a content-locked row takes no blocks: after the row instead)
      if (loc) return ctx.options.locking === 'author' || rowTakesBlocks(d, loc.row.id) ? { kind: 'col', colId: loc.column.id, index: loc.index + 1 } : { kind: 'row', index: d.rows.indexOf(loc.row) + 1 };
    }
    if (s.kind === 'row') {
      const i = d.rows.findIndex((x) => x.id === s.id);
      if (i >= 0) return { kind: 'row', index: i + 1 };
    }
    return { kind: 'row', index: d.rows.length };
  }

  /** Clamp a (possibly stale) target to the current design. A column that no longer exists falls back to a new row at the end. */
  function resolveAt(d: Design, at: InsertAt): InsertAt {
    if (at.kind === 'col') {
      const c = findColumn(d, at.colId);
      if (c) return { kind: 'col', colId: at.colId, index: Math.max(0, Math.min(at.index, c.column.blocks.length)) };
      return { kind: 'row', index: d.rows.length };
    }
    return { kind: 'row', index: Math.max(0, Math.min(at.index, d.rows.length)) };
  }

  /** Scroll a freshly inserted item into view (only if it is not already fully visible) and flash it once. */
  function reveal(id: string) {
    const el = Array.from(canvas.querySelectorAll<HTMLElement>('.mc-block, .mc-row')).find((x) => x.dataset.id === id);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const wrap = ctx.dom.canvasWrap.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const top = Math.max(0, wrap.height ? wrap.top : 0) + 36; // room for the floating toolbar above the item
    const bottom = Math.min(vh, wrap.height ? wrap.bottom : vh);
    const visible = r.height > 0 && r.top >= top && r.bottom <= bottom;
    if (!visible) scrollWithinEditor(el, ctx.dom.root, r.height > bottom - top ? 'start' : 'center');
    el.classList.remove('mc-just-added');
    void el.offsetWidth; // restart the animation
    el.classList.add('mc-just-added');
  }

  /** Insert a new block at `at`, select it, scroll it into view and announce its position. Null when a lock refused it. */
  function insertBlockAt(type: string, at: InsertAt, opts: InsertOptions = {}): Block | null {
    // (global styles: new blocks match the email)
    const block = applyStyles(ctx.blocks.create(type, labels()) ?? createBlock('text', labels()), stylesOf(store.design));
    // explicit: a second default block next to an identical one would otherwise be inferred as "Duplicate"
    if (!store.change((d) => {
      const where = resolveAt(d, at);
      if (where.kind === 'col' && insertBlock(d, where.colId, where.index, block)) return;
      const row = createRow([1]);
      row.columns[0].blocks.push(block);
      insertRow(d, where.kind === 'row' ? where.index : d.rows.length, row);
    }, { label: opts.label ?? itemLabel('histAdd', 'block', type) })) return null; // (the store told why)
    if (opts.focus) state.focusOverride = itemKey(block.id); // consumed by the re-render that the selection below triggers
    selectBlock(block);
    reveal(block.id);
    announce(t('annInserted', { name: ctx.blocks.name(type), ...positionOf(block.id) }));
    return block;
  }

  /** Insert a new row with `ratios` (after the column's row for a `col` target), select it, scroll it into view and announce it. */
  function insertRowAt(ratios: number[], at: InsertAt, opts: InsertOptions = {}): Row | null {
    const row = createRow(ratios);
    if (!store.change((d) => {
      const where = resolveAt(d, at);
      let index = d.rows.length;
      if (where.kind === 'row') index = where.index;
      else { const c = findColumn(d, where.colId); if (c) index = d.rows.indexOf(c.row) + 1; }
      insertRow(d, index, row);
    }, { label: opts.label ?? itemLabel('histAdd', 'row') })) return null;
    if (opts.focus) state.focusOverride = itemKey(row.id); // consumed by the re-render that the selection below triggers
    store.select({ kind: 'row', id: row.id });
    reveal(row.id);
    const rows = store.design.rows;
    announce(t('annInserted', { name: t('rowName'), n: rows.findIndex((r) => r.id === row.id) + 1, total: rows.length }));
    return row;
  }

  /**
   * Insert ready-made rows (a saved section: fresh ids already) at `at` as one undo step `label`, select the first row,
   * scroll it into view and announce `name`.
   */
  function insertRowsAt(rows: Row[], at: InsertAt, opts: InsertOptions & { name: string }) {
    if (!rows.length) return null;
    if (!store.change((d) => {
      const where = resolveAt(d, at);
      let index = d.rows.length;
      if (where.kind === 'row') index = where.index;
      else { const c = findColumn(d, where.colId); if (c) index = d.rows.indexOf(c.row) + 1; }
      rows.forEach((r, i) => insertRow(d, index + i, r));
    }, { label: opts.label ?? itemLabel('histAdd', 'row') })) return null;
    const first = rows[0];
    if (opts.focus) state.focusOverride = itemKey(first.id);
    store.select({ kind: 'row', id: first.id });
    reveal(first.id);
    const all = store.design.rows;
    announce(t('annInserted', { name: opts.name, n: all.findIndex((r) => r.id === first.id) + 1, total: all.length }));
    return first;
  }
  /** Where a palette click would insert (after the selection, else at the end). */
  const clickAt = () => clickTarget(store.design);

  /** Palette click: right after the selected block (or after the selected row, else at the end), then scroll to it. */
  const addBlockByClick = (type: string) => insertBlockAt(type, clickTarget(store.design));
  /** Palette click: a new row after the selected row / the selected block's row, else at the end. */
  function addRowByClick(ratios: number[]) {
    const at = clickTarget(store.design);
    return insertRowAt(ratios, at);
  }

  function selectBlock(b: Block) {
    if (b.type === 'text') state.focusTextId = b.id;
    store.select({ kind: 'block', id: b.id });
  }

  /** Label of an operation on an existing row / block (before it changes). */
  const opLabel = (key: Parameters<typeof itemLabel>[0], kind: ItemKind, id: string) => itemLabel(key, kind, kind === 'block' ? findBlock(store.design, id)?.block.type : undefined);

  /** `label`: e.g. "Cut button" from the clipboard (default "Delete {type}"). */
  /** False when a lock refused it (the store told why; the item stays selected). */
  function deleteItem(kind: ItemKind, id: string, opts: { label?: HistoryLabel } = {}): boolean {
    const name = itemName(kind, id);
    const label = opts.label ?? opLabel('histDelete', kind, id);
    state.focusOverride = deps.neighborFocusKey(id);
    const ok = kind === 'block' ? store.change((d) => { removeBlock(d, id); }, { label }) : store.change((d) => removeRow(d, id), { label });
    // a lock refused it (the store told why and redrew, keeping focus): the item stays selected — no select() here, which
    // would notify the host (onChange) of a change that did not happen
    if (!ok) return false;
    store.select({ kind: 'body' });
    announce(t('annDeleted', { name }));
    return true;
  }
  function duplicateItem(kind: ItemKind, id: string) {
    const name = itemName(kind, id);
    if (!store.change((d) => { if (kind === 'block') duplicateBlock(d, id); else duplicateRow(d, id); }, { label: opLabel('histDuplicate', kind, id) })) return;
    announce(t('annAdded', { name }));
  }
  function moveItem(kind: ItemKind, id: string, delta: -1 | 1) {
    const name = itemName(kind, id);
    // at the edge nothing moves: no change (and no undo step), but the position is still announced
    const from = kind === 'block' ? findBlock(store.design, id) : null;
    const at = kind === 'block' ? (from ? from.index : -1) : store.design.rows.findIndex((r) => r.id === id);
    const count = kind === 'block' ? (from ? from.column.blocks.length : 0) : store.design.rows.length;
    if (at >= 0 && at + delta >= 0 && at + delta < count) {
      if (!store.change((d) => { if (kind === 'block') shiftBlock(d, id, delta); else shiftRow(d, id, delta); }, { label: opLabel('histMove', kind, id) })) return;
    }
    const loc = kind === 'block' ? findBlock(store.design, id) : null;
    const n = kind === 'block' ? (loc ? loc.index + 1 : 0) : store.design.rows.findIndex((r) => r.id === id) + 1;
    const total = kind === 'block' ? (loc ? loc.column.blocks.length : 0) : store.design.rows.length;
    announce(t('annMoved', { name, n, total }));
  }
  function selectParentRow(blockId: string) {
    const rowId = canvas.querySelector<HTMLElement>(`.mc-block[data-id="${blockId}"]`)?.closest<HTMLElement>('.mc-row')?.dataset.id;
    if (!rowId) return;
    state.focusOverride = itemKey(rowId);
    store.select({ kind: 'row', id: rowId });
    announce(t('annSelected', { name: t('rowName') }));
  }
  function deselect() {
    const s = store.selection;
    if (s.kind === 'body') return;
    state.focusOverride = itemKey(s.id);
    store.select({ kind: 'body' });
  }

  return { labels, itemName, positionOf, insertBlockAt, insertRowAt, insertRowsAt, clickAt, reveal, addBlockByClick, addRowByClick, selectBlock, deleteItem, duplicateItem, moveItem, selectParentRow, deselect };
}
export type Actions = ReturnType<typeof createActions>;

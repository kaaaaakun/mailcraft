import { createBlock, createRow } from '../core/defaults.js';
import { duplicateBlock, duplicateRow, findBlock, insertRow, removeBlock, removeRow, shiftBlock, shiftRow } from '../core/ops.js';
import type { Block, BlockType } from '../core/types.js';
import { BLOCK_LABEL } from './panel.js';
import { itemKey } from './focus.js';
import type { EditorCtx, ItemKind } from './context.js';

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
    return loc ? t(BLOCK_LABEL[loc.block.type]) : t('rowName');
  };

  const positionOf = (id: string) => {
    const loc = findBlock(store.design, id);
    return { n: loc ? loc.index + 1 : 0, total: loc ? loc.column.blocks.length : 0 };
  };

  function addBlockByClick(type: BlockType) {
    const block = createBlock(type, labels());
    store.change((d) => {
      const s = store.selection;
      if (s.kind === 'block') {
        const loc = findBlock(d, s.id);
        if (loc) { loc.column.blocks.splice(loc.index + 1, 0, block); return; }
      }
      if (s.kind === 'row') {
        const r = d.rows.find((x) => x.id === s.id);
        if (r) { r.columns[0].blocks.push(block); return; }
      }
      if (!d.rows.length) d.rows.push(createRow([1]));
      d.rows[d.rows.length - 1].columns[0].blocks.push(block);
    });
    selectBlock(block);
    announce(t('annAdded', { name: t(BLOCK_LABEL[type]) }));
  }

  function addRowByClick(ratios: number[]) {
    const row = createRow(ratios);
    store.change((d) => insertRow(d, d.rows.length, row));
    store.select({ kind: 'row', id: row.id });
    announce(t('annAdded', { name: t('rowName') }));
  }

  function selectBlock(b: Block) {
    if (b.type === 'text') state.focusTextId = b.id;
    store.select({ kind: 'block', id: b.id });
  }

  function deleteItem(kind: ItemKind, id: string) {
    const name = itemName(kind, id);
    state.focusOverride = deps.neighborFocusKey(id);
    if (kind === 'block') store.change((d) => { removeBlock(d, id); });
    else store.change((d) => removeRow(d, id));
    store.select({ kind: 'body' });
    announce(t('annDeleted', { name }));
  }
  function duplicateItem(kind: ItemKind, id: string) {
    const name = itemName(kind, id);
    store.change((d) => { if (kind === 'block') duplicateBlock(d, id); else duplicateRow(d, id); });
    announce(t('annAdded', { name }));
  }
  function moveItem(kind: ItemKind, id: string, delta: -1 | 1) {
    const name = itemName(kind, id);
    store.change((d) => { if (kind === 'block') shiftBlock(d, id, delta); else shiftRow(d, id, delta); });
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

  return { labels, itemName, positionOf, addBlockByClick, addRowByClick, selectBlock, deleteItem, duplicateItem, moveItem, selectParentRow, deselect };
}
export type Actions = ReturnType<typeof createActions>;

import { createBlock, createRow } from '../core/defaults.js';
import { insertBlock, insertRow, moveBlock, moveRow, removeBlock } from '../core/ops.js';
import type { Block, BlockType } from '../core/types.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { BLOCK_LABEL } from './panel.js';
import { formatBytes, validateImageFile } from './upload.js';
import type { Actions } from './actions.js';
import type { ImageUpload } from './image-upload.js';
import type { DropTarget, EditorCtx, Payload } from './context.js';

/**
 * HTML5 drag & drop: palette tiles, block / row handles and OS image files onto the canvas.
 * Owns the drag state, the drop indicator placement and every drag-related listener (removed by `destroy`).
 */
export function createDnd(ctx: EditorCtx, deps: {
  actions: Pick<Actions, 'labels' | 'itemName' | 'positionOf' | 'selectBlock'>;
  upload: Pick<ImageUpload, 'uploadInto' | 'maxImageBytes'>;
  announce(msg: string): void;
  showNotice(msgs: string[]): void;
}) {
  const { store, t } = ctx;
  const { root, canvas, canvasWrap, indicator } = ctx.dom;
  const { actions, upload, announce, showNotice } = deps;
  const { itemName, positionOf, selectBlock } = actions;
  const { maxImageBytes } = upload;
  let drag: Payload | null = null;
  let dropTarget: DropTarget | null = null;

  /** Start an internal drag (palette tiles call this from their own dragstart). */
  const begin = (payload: Payload) => { drag = payload; };

  function clearDrag() {
    drag = null;
    dropTarget = null;
    indicator.remove();
    canvas.classList.remove('mc-dragging');
  }

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  /** The thing being dragged: an internal payload, or (when nothing internal is active) files from the OS, which become image blocks. */
  const payloadOf = (e: DragEvent): Payload | null => drag ?? (hasFiles(e) ? { kind: 'new-block', type: 'image' } : null);

  function applyDrop(p: Payload | null, target: DropTarget | null, files: File[] = []) {
    clearDrag();
    if (!p || !target || target.type === 'noop') return;
    if (target.type === 'col' && (p.kind === 'new-block' || p.kind === 'move-block')) {
      if (p.kind === 'new-block') {
        const blocks = newBlocks(p.type, files);
        store.change((d) => { blocks.forEach((b, i) => insertBlock(d, target.colId, target.index + i, b)); });
        selectBlock(blocks[blocks.length - 1]);
        announce(t('annAdded', { name: t(BLOCK_LABEL[blocks[0].type]) }));
        upload.uploadInto(blocks, files);
      } else {
        const name = itemName('block', p.id);
        store.change((d) => { moveBlock(d, p.id, target.colId, target.index); });
        store.select({ kind: 'block', id: p.id });
        announce(t('annMoved', { name, ...positionOf(p.id) }));
      }
    } else if (target.type === 'block-row' && (p.kind === 'new-block' || p.kind === 'move-block')) {
      const row = createRow([1]);
      if (p.kind === 'new-block') {
        const blocks = newBlocks(p.type, files);
        row.columns[0].blocks.push(...blocks);
        store.change((d) => insertRow(d, target.index, row));
        selectBlock(blocks[blocks.length - 1]);
        announce(t('annAdded', { name: t(BLOCK_LABEL[blocks[0].type]) }));
        upload.uploadInto(blocks, files);
      } else {
        const name = itemName('block', p.id);
        store.change((d) => {
          const moved = removeBlock(d, p.id);
          if (!moved) return;
          row.columns[0].blocks.push(moved);
          insertRow(d, target.index, row);
        });
        store.select({ kind: 'block', id: p.id });
        announce(t('annMoved', { name, ...positionOf(p.id) }));
      }
    } else if (target.type === 'row' && (p.kind === 'new-row' || p.kind === 'move-row')) {
      if (p.kind === 'new-row') {
        const row = createRow(p.ratios);
        store.change((d) => insertRow(d, target.index, row));
        store.select({ kind: 'row', id: row.id });
        announce(t('annAdded', { name: t('rowName') }));
      } else {
        store.change((d) => moveRow(d, p.id, target.index));
        store.select({ kind: 'row', id: p.id });
        announce(t('annMoved', { name: t('rowName'), n: store.design.rows.findIndex((r) => r.id === p.id) + 1, total: store.design.rows.length }));
      }
    }
  }

  /** One fresh block, or one image block per dropped file. */
  const newBlocks = (type: BlockType, files: File[]): Block[] =>
    files.length ? files.map(() => createBlock('image', actions.labels())) : [createBlock(type, actions.labels())];

  const indexByPointer = (parent: HTMLElement, selector: string, y: number) => {
    const items = Array.from(parent.querySelectorAll<HTMLElement>(`:scope > ${selector}`));
    const i = items.findIndex((el) => { const r = el.getBoundingClientRect(); return y < r.top + r.height / 2; });
    return { items, index: i < 0 ? items.length : i };
  };

  /** Drag handle in a block / row floating toolbar. */
  function handle(payload: Payload, dragImageOf: () => HTMLElement) {
    return h('span', {
      class: 'mc-handle', draggable: 'true', title: t('dragToMove'), role: 'button', 'aria-label': t('dragHandleLabel'), 'data-act': 'handle',
      'on:dragstart': (e: DragEvent) => { drag = payload; canvas.classList.add('mc-dragging'); e.dataTransfer?.setData('text/plain', 'move'); e.dataTransfer?.setDragImage(dragImageOf(), 0, 0); e.stopPropagation(); },
      'on:dragend': clearDrag,
    }, icon('grip', 16));
  }

  /** Work out the drop target under the pointer and move the indicator there. Returns false when nothing is droppable. */
  function updateDropTarget(e: DragEvent): boolean {
    const p = payloadOf(e);
    if (!p) return false;
    const isBlock = p.kind === 'new-block' || p.kind === 'move-block';
    // Released inside the dragged item's own box: a stable no-op (inserting the indicator must never re-target the drop).
    if (p.kind === 'move-block' || p.kind === 'move-row') {
      const own = canvas.querySelector<HTMLElement>(`${p.kind === 'move-block' ? '.mc-block' : '.mc-row'}[data-id="${p.id}"]`);
      if (own) {
        indicator.remove();
        const r = own.getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom) { dropTarget = { type: 'noop' }; return true; }
      }
    }
    const colEl = isBlock ? (e.target as HTMLElement).closest?.<HTMLElement>('.mc-col') : null;
    if (colEl && canvas.contains(colEl) && colEl.dataset.col) {
      const { items, index } = indexByPointer(colEl, '.mc-block', e.clientY);
      dropTarget = { type: 'col', colId: colEl.dataset.col, index };
      colEl.insertBefore(indicator, items[index] ?? null);
      return true;
    }
    // Row level: row tiles / moved rows, or a block released outside every column (-> new 1-column row).
    const { items, index } = indexByPointer(canvas, '.mc-row', e.clientY);
    dropTarget = isBlock ? { type: 'block-row', index } : { type: 'row', index };
    canvas.insertBefore(indicator, items[index] ?? null);
    return true;
  }
  canvasWrap.addEventListener('dragover', (e) => {
    if (updateDropTarget(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = drag?.kind.startsWith('move') ? 'move' : 'copy'; }
  });
  // Leaving the workspace hides the indicator. WebKit never sets `relatedTarget` on drag events, so fall back to the pointer position
  // (some engines report 0,0 on dragleave; that is treated as "unknown" and left to the document-level dragover check below).
  canvasWrap.addEventListener('dragleave', (e) => {
    const to = e.relatedTarget as Node | null;
    const r = canvasWrap.getBoundingClientRect();
    const outside = to ? !canvasWrap.contains(to) : (e.clientX !== 0 || e.clientY !== 0) && (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom);
    if (outside) { dropTarget = null; indicator.remove(); }
  });
  // The drop target is recomputed from the drop event itself, so a release between two dragover ticks (or after a spurious
  // dragleave) still lands where the pointer is instead of silently doing nothing.
  canvasWrap.addEventListener('drop', (e) => {
    e.preventDefault();
    const p = payloadOf(e);
    if (!p) return;
    let files: File[] = [];
    if (!drag) { // files from the OS: only valid images become blocks; the rest is reported
      const all = Array.from(e.dataTransfer?.files ?? []);
      const errors: string[] = [];
      files = all.filter((f) => {
        const bad = validateImageFile(f, maxImageBytes);
        if (bad) errors.push(t(bad, { name: f.name, max: formatBytes(maxImageBytes) }));
        return !bad;
      });
      if (errors.length) showNotice(errors);
      if (!files.length) { clearDrag(); return; }
    }
    updateDropTarget(e);
    applyDrop(p, dropTarget, files);
  });
  // While dragging, anything outside the workspace (sidebar, panel, toolbar) is not a drop target: hide the indicator there.
  // Runs on every dragover, so it also covers engines whose dragleave is unreliable.
  const onDocDragOver = (ev: DragEvent) => {
    if (drag && !canvasWrap.contains(ev.target as Node)) { dropTarget = null; indicator.remove(); }
  };
  document.addEventListener('dragover', onDocDragOver, true);
  // Files dropped on the editor chrome must never make the browser navigate away to the file.
  root.addEventListener('dragover', (e) => { if (hasFiles(e) && !drag) e.preventDefault(); });
  root.addEventListener('drop', (e) => { if (hasFiles(e) && !drag) e.preventDefault(); });
  // Whatever happens (cancelled drop, drop outside the canvas), never leave a stale indicator or drag state behind.
  const onDragEnd = () => clearDrag();
  document.addEventListener('dragend', onDragEnd, true);
  document.addEventListener('drop', onDragEnd);

  function destroy() {
    document.removeEventListener('dragend', onDragEnd, true);
    document.removeEventListener('drop', onDragEnd);
    document.removeEventListener('dragover', onDocDragOver, true);
  }

  return { begin, clearDrag, handle, destroy };
}
export type Dnd = ReturnType<typeof createDnd>;

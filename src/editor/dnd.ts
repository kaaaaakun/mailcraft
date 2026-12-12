import { applyStyles, stylesOf } from '../core/styles.js';
import { itemLock } from '../core/lock.js';
import { createBlock, createRow } from '../core/defaults.js';
import { findBlock, insertBlock, insertRow, moveBlock, moveRow, removeBlock } from '../core/ops.js';
import type { Block, BlockType } from '../core/types.js';
import { h } from './dom.js';
import { itemLabel } from './history.js';
import { icon } from './icons.js';
import { formatBytes, validateImageFile } from './upload.js';
import type { Actions } from './actions.js';
import type { ImageUpload } from './image-upload.js';
import type { DropTarget, EditorCtx, Payload } from './context.js';

/** Touch / pen: how long a finger must rest on a block, row or palette tile before it is picked up (ms). */
export const LONG_PRESS_MS = 400;
/** Touch / pen: movement (px) that cancels a pending long press (the gesture is a scroll) or starts a drag from a handle. */
export const TOUCH_SLOP = 8;
/** Auto-scroll band (px) at the top / bottom edge of the scroller while dragging with touch. */
export const EDGE = 56;

/** How a drag is driven: `html5` = mouse HTML5 drag & drop, `pointer` = touch / pen Pointer Events. */
export type DragInput = 'html5' | 'pointer';
/**
 * The internal drag lifecycle, dispatched on the editor root (non-bubbling CustomEvents) for every internal drag whatever the
 * input: `mc:dragstart` (detail `{ payload, input }`) when a palette tile / block / row / list item starts being dragged, and
 * `mc:dragend` (detail `{ input }`) when it ends, dropped or not. Other editor parts react to these instead of to HTML5
 * `dragstart` / `dragend`, which touch drags never fire (e.g. the compact palette flyout lets the pointer through).
 * OS file drags are not internal and fire neither.
 */
export interface DragStartDetail { payload: Payload; input: DragInput }
export interface DragEndDetail { input: DragInput }

/**
 * Drag & drop onto the canvas, for every input:
 * - Mouse: HTML5 drag & drop (palette tiles, block / row handles, OS image files). Unchanged by the touch support.
 * - Touch / pen: Pointer Events (REQUIREMENTS-design O4). A long press on a canvas block / row or a palette tile picks it up
 *   (a drag handle starts at once); the item lifts, a ghost follows the finger, the same drop indicator shows the target, the
 *   scroller auto-scrolls near its edges, and releasing drops. `Esc`, a cancelled pointer or releasing outside the canvas cancels.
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
  let drag: Payload | null = null;
  let dragInput: DragInput = 'html5';
  let dropTarget: DropTarget | null = null;

  /** Start an internal drag (palette tiles / list view items call this from their own dragstart; touch drags from `activate`). */
  const begin = (payload: Payload, input: DragInput = 'html5') => {
    drag = payload;
    dragInput = input;
    root.classList.add('mc-dnd-active');
    root.dispatchEvent(new CustomEvent<DragStartDetail>('mc:dragstart', { detail: { payload, input } }));
  };

  function clearDrag() {
    const was = !!drag || root.classList.contains('mc-dnd-active');
    drag = null;
    dropTarget = null;
    indicator.remove();
    canvas.classList.remove('mc-dragging');
    root.classList.remove('mc-dnd-active');
    // e.g. the compact palette flyout closes (layout-controller.ts)
    if (was) root.dispatchEvent(new CustomEvent<DragEndDetail>('mc:dragend', { detail: { input: dragInput } }));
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
        // refused by a lock (a content-locked row): nothing selected / announced, the files are not uploaded
        if (!store.change((d) => { blocks.forEach((b, i) => insertBlock(d, target.colId, target.index + i, b)); }, { label: itemLabel('histAdd', 'block', blocks[0].type) })) return;
        selectBlock(blocks[blocks.length - 1]);
        announce(t('annAdded', { name: ctx.blocks.name(blocks[0].type) }));
        upload.uploadInto(blocks, files);
      } else {
        const name = itemName('block', p.id);
        // explicit: for a swap of neighbours the difference alone cannot tell which block was dragged
        if (!store.change((d) => { moveBlock(d, p.id, target.colId, target.index); }, { label: itemLabel('histMove', 'block', findBlock(store.design, p.id)?.block.type) })) return;
        store.select({ kind: 'block', id: p.id });
        announce(t('annMoved', { name, ...positionOf(p.id) }));
      }
    } else if (target.type === 'block-row' && (p.kind === 'new-block' || p.kind === 'move-block')) {
      const row = createRow([1]);
      if (p.kind === 'new-block') {
        const blocks = newBlocks(p.type, files);
        row.columns[0].blocks.push(...blocks);
        if (!store.change((d) => insertRow(d, target.index, row), { label: itemLabel('histAdd', 'block', blocks[0].type) })) return;
        selectBlock(blocks[blocks.length - 1]);
        announce(t('annAdded', { name: ctx.blocks.name(blocks[0].type) }));
        upload.uploadInto(blocks, files);
      } else {
        const name = itemName('block', p.id);
        const label = itemLabel('histMove', 'block', findBlock(store.design, p.id)?.block.type);
        if (!store.change((d) => {
          const moved = removeBlock(d, p.id);
          if (!moved) return;
          row.columns[0].blocks.push(moved);
          insertRow(d, target.index, row);
        }, { label })) return;
        store.select({ kind: 'block', id: p.id });
        announce(t('annMoved', { name, ...positionOf(p.id) }));
      }
    } else if (target.type === 'row' && (p.kind === 'new-row' || p.kind === 'move-row')) {
      if (p.kind === 'new-row') {
        const row = createRow(p.ratios);
        if (!store.change((d) => insertRow(d, target.index, row), { label: itemLabel('histAdd', 'row') })) return;
        store.select({ kind: 'row', id: row.id });
        announce(t('annAdded', { name: t('rowName') }));
      } else {
        if (!store.change((d) => moveRow(d, p.id, target.index), { label: itemLabel('histMove', 'row') })) return;
        store.select({ kind: 'row', id: p.id });
        announce(t('annMoved', { name: t('rowName'), n: store.design.rows.findIndex((r) => r.id === p.id) + 1, total: store.design.rows.length }));
      }
    }
  }

  /** One fresh block, or one image block per dropped file. */
  const newBlocks = (type: string, files: File[]): Block[] =>
    files.length ? files.map(() => createBlock('image', actions.labels())) : [ctx.blocks.create(type, actions.labels())].filter((b): b is Block => !!b).map((b) => applyStyles(b, stylesOf(store.design)));

  const indexByPointer = (parent: HTMLElement, selector: string, y: number) => {
    const items = Array.from(parent.querySelectorAll<HTMLElement>(`:scope > ${selector}`));
    const i = items.findIndex((el) => { const r = el.getBoundingClientRect(); return y < r.top + r.height / 2; });
    return { items, index: i < 0 ? items.length : i };
  };

  /** Drag handle in a block / row floating toolbar. */
  /** `locked` (content locking): the item stays in place, so the handle is a lock that does not drag. */
  function handle(payload: Payload, dragImageOf: () => HTMLElement, locked = false) {
    if (locked) {
      const why = t(payload.kind === 'move-row' ? 'lockRowMove' : 'lockBlockMove');
      return h('span', { class: 'mc-handle mc-handle-locked', title: why, role: 'img', 'aria-label': why, 'data-act': 'handle-locked' }, icon('lock', 14));
    }
    return h('span', {
      class: 'mc-handle', draggable: 'true', title: t('dragToMove'), role: 'button', 'aria-label': t('dragHandleLabel'), 'data-act': 'handle',
      'on:dragstart': (e: DragEvent) => { begin(payload); canvas.classList.add('mc-dragging'); e.dataTransfer?.setData('text/plain', 'move'); e.dataTransfer?.setDragImage(dragImageOf(), 0, 0); e.stopPropagation(); },
      'on:dragend': clearDrag,
    }, icon('grip', 16));
  }

  /** Work out the drop target under the pointer and move the indicator there. Returns false when nothing is droppable. */
  function updateDropTarget(e: DragEvent): boolean {
    return targetAt(payloadOf(e), e.target as HTMLElement | null, e.clientX, e.clientY);
  }
  /** `updateDropTarget` for any input: payload, the element under the pointer and the pointer position. */
  function targetAt(p: Payload | null, under: HTMLElement | null, x: number, y: number): boolean {
    if (!p) return false;
    const isBlock = p.kind === 'new-block' || p.kind === 'move-block';
    // Released inside the dragged item's own box: a stable no-op (inserting the indicator must never re-target the drop).
    if (p.kind === 'move-block' || p.kind === 'move-row') {
      const own = canvas.querySelector<HTMLElement>(`${p.kind === 'move-block' ? '.mc-block' : '.mc-row'}[data-id="${p.id}"]`);
      if (own) {
        indicator.remove();
        const r = own.getBoundingClientRect();
        if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) { dropTarget = { type: 'noop' }; return true; }
      }
    }
    const colEl = isBlock ? under?.closest?.<HTMLElement>('.mc-col') : null;
    // a column of a content-locked row takes no blocks (canvas.ts): the block goes into a new row instead
    if (colEl && canvas.contains(colEl) && colEl.dataset.col && !colEl.hasAttribute('data-no-blocks')) {
      const { items, index } = indexByPointer(colEl, '.mc-block', y);
      dropTarget = { type: 'col', colId: colEl.dataset.col, index };
      colEl.insertBefore(indicator, items[index] ?? null);
      return true;
    }
    // Row level: row tiles / moved rows, or a block released outside every column (-> new 1-column row).
    const { items, index } = indexByPointer(canvas, '.mc-row', y);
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
        const bad = validateImageFile(f, upload.maxImageBytes);
        if (bad) errors.push(t(bad, { name: f.name, max: formatBytes(upload.maxImageBytes) }));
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

  // ---------- touch / pen: Pointer Events ----------
  interface TouchDrag {
    id: number; payload: Payload; source: HTMLElement; x0: number; y0: number; x: number; y: number;
    active: boolean; timer: ReturnType<typeof setTimeout> | undefined; ghost: HTMLElement | null; raf: number;
  }
  let td: TouchDrag | null = null;
  const hit = (x: number, y: number): HTMLElement | null => (typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) as HTMLElement | null : null);

  /** What a touch on `el` would pick up: a drag handle (immediate), a canvas block / row, or a palette tile (long press). */
  function touchSource(el: HTMLElement): { payload: Payload; source: HTMLElement; immediate: boolean } | null {
    if (ctx.state.preview || el.closest('[contenteditable="true"], input, textarea, select, button, a')) return null;
    const handleEl = el.closest<HTMLElement>('.mc-handle');
    const item = el.closest<HTMLElement>('.mc-block, .mc-row');
    if (item && canvas.contains(item) && item.dataset.id) {
      const kind = item.classList.contains('mc-row') ? 'move-row' : 'move-block';
      // locked in place (content locking): a long press does not pick it up (the store would refuse the drop anyway)
      if (ctx.options.locking !== 'author' && itemLock(ctx.store.design, kind === 'move-row' ? 'row' : 'block', item.dataset.id).move) return null;
      return { payload: { kind, id: item.dataset.id }, source: item, immediate: !!handleEl };
    }
    const tile = el.closest<HTMLElement>('.mc-item');
    if (tile && root.contains(tile)) {
      const bt = tile.dataset.blockType;
      const rl = tile.dataset.rowLayout;
      if (bt && ctx.blocks.types().includes(bt)) return { payload: { kind: 'new-block', type: bt as BlockType }, source: tile, immediate: false };
      if (rl) {
        const ratios = rl.split(':').map(Number);
        if (ratios.length && ratios.every((n) => Number.isFinite(n) && n > 0)) return { payload: { kind: 'new-row', ratios }, source: tile, immediate: false };
      }
    }
    return null;
  }

  function ghostFor(p: Payload): HTMLElement {
    const label = p.kind === 'new-block' ? ctx.blocks.name(p.type) : p.kind === 'new-row' ? t('rowName') : itemName(p.kind === 'move-row' ? 'row' : 'block', p.id);
    return h('div', { class: 'mc-touch-ghost', 'aria-hidden': 'true' }, icon(p.kind === 'new-row' || p.kind === 'move-row' ? 'rows' : 'grip', 16), h('span', {}, label));
  }

  /** The element that scrolls the canvas in this arrangement (canvas wrap, or the whole main area when stacked). */
  function scroller(): HTMLElement | null {
    for (let el: HTMLElement | null = canvas; el && el !== root; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) return el;
    }
    return null;
  }

  function activate() {
    if (!td || td.active) return;
    td.active = true;
    clearTimeout(td.timer);
    begin(td.payload, 'pointer');
    canvas.classList.add('mc-dragging');
    td.source.classList.add('mc-lifted');
    td.ghost = ghostFor(td.payload);
    root.append(td.ghost);
    moveGhost();
    announce(t('touchPickedUp', { name: td.ghost.textContent ?? '' }));
    tick();
  }
  function moveGhost() {
    if (!td?.ghost) return;
    const r = root.getBoundingClientRect();
    td.ghost.style.transform = `translate(${Math.round(td.x - r.left + 12)}px, ${Math.round(td.y - r.top - 28)}px)`;
  }
  /** Re-target under the finger (also after an auto-scroll moved the content) and keep auto-scrolling near the edges. */
  function tick() {
    if (!td?.active) return;
    const sc = scroller();
    if (sc) {
      const b = sc.getBoundingClientRect();
      const top = Math.max(b.top, 0);
      const bottom = Math.min(b.bottom, window.innerHeight || b.bottom);
      const speed = td.y < top + EDGE ? -Math.ceil((top + EDGE - td.y) / 4) : td.y > bottom - EDGE ? Math.ceil((td.y - bottom + EDGE) / 4) : 0;
      if (speed) sc.scrollTop += Math.max(-24, Math.min(24, speed));
    }
    retarget();
    td.raf = requestAnimationFrame(tick);
  }
  function retarget() {
    if (!td?.active) return;
    const under = hit(td.x, td.y);
    if (under && canvasWrap.contains(under)) targetAt(td.payload, under, td.x, td.y);
    else { dropTarget = null; indicator.remove(); }
  }
  /** End the touch drag. `drop` = release over a target; otherwise cancelled (no change). */
  function endTouch(drop: boolean) {
    if (!td) return;
    const d = td;
    td = null;
    clearTimeout(d.timer);
    cancelAnimationFrame(d.raf);
    d.ghost?.remove();
    d.source.classList.remove('mc-lifted');
    if (!d.active) return;
    // The click that follows the release must not select / add what is under the finger.
    swallowNextClick(d.x, d.y);
    const under = hit(d.x, d.y);
    if (drop && under && canvasWrap.contains(under)) {
      targetAt(d.payload, under, d.x, d.y);
      const target = dropTarget;
      applyDrop(d.payload, target);
      if (!target || target.type === 'noop') announce(t('touchDropCancelled'));
    } else {
      clearDrag();
      announce(t('touchDropCancelled'));
    }
  }

  // The browser may (or may not, when the finger moved) fire a click for the gesture that ended a drag. Swallow only that one:
  // a click near the release point before the next pointerdown and within 400 ms. A new pointerdown starts a new gesture and
  // disarms it, so the user's next real tap always goes through.
  let swallow: ((ev: Event) => void) | null = null;
  let swallowTimer: ReturnType<typeof setTimeout> | undefined;
  const unswallow = () => {
    if (swallow) document.removeEventListener('click', swallow, true);
    swallow = null;
    clearTimeout(swallowTimer);
  };
  function swallowNextClick(x: number, y: number) {
    unswallow();
    swallow = (ev: Event) => {
      const me = ev as MouseEvent;
      const near = !(me.clientX || me.clientY) || Math.hypot(me.clientX - x, me.clientY - y) <= 32;
      unswallow();
      if (near) { ev.stopPropagation(); ev.preventDefault(); }
    };
    document.addEventListener('click', swallow, true);
    swallowTimer = setTimeout(unswallow, 400);
  }

  // Touch / pen must not start the browser's own drag of a draggable tile / handle (iOS / iPadOS start one on a long press, which
  // cancels our pointer drag): `draggable` is turned off for the gesture and restored when it ends, so the mouse keeps HTML5 DnD.
  let undrag: HTMLElement | null = null;
  const restoreDraggable = () => { if (undrag) { undrag.setAttribute('draggable', 'true'); undrag = null; } };
  const onPointerDownCapture = (e: PointerEvent) => {
    unswallow(); // a new gesture: the previous release's click (if any) has had its chance
    restoreDraggable();
    if (e.pointerType === 'mouse') return;
    const d = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[draggable="true"]');
    if (d && root.contains(d)) { d.setAttribute('draggable', 'false'); undrag = d; }
  };
  const onGestureEnd = () => { if (undrag) setTimeout(restoreDraggable, 0); };

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' || !e.isPrimary || td) return;
    const src = touchSource(e.target as HTMLElement);
    if (!src) return;
    td = { id: e.pointerId, payload: src.payload, source: src.source, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, active: false, timer: undefined, ghost: null, raf: 0 };
    if (!src.immediate) td.timer = setTimeout(activate, LONG_PRESS_MS);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!td || e.pointerId !== td.id) return;
    td.x = e.clientX;
    td.y = e.clientY;
    const far = Math.hypot(td.x - td.x0, td.y - td.y0) > TOUCH_SLOP;
    if (!td.active) {
      if (!far) return;
      if (td.timer !== undefined) { endTouch(false); return; } // moved before the long press: it is a scroll / swipe
      activate(); // a handle: drag at once
    }
    e.preventDefault();
    moveGhost();
    retarget();
  };
  const onPointerUp = (e: PointerEvent) => { onGestureEnd(); if (td && e.pointerId === td.id) endTouch(true); };
  const onPointerCancel = (e: PointerEvent) => { onGestureEnd(); if (td && e.pointerId === td.id) endTouch(false); };
  // Once a drag is active the page must not scroll or zoom under the finger (pointer events alone cannot stop a pan that the
  // browser has not started yet; a non-passive touchmove can). Also no long-press context menu / callout while picking up.
  const onTouchMove = (e: TouchEvent) => { if (td?.active && e.cancelable) e.preventDefault(); };
  const onContextMenu = (e: Event) => { if (td) e.preventDefault(); };
  const onKeyDown = (e: KeyboardEvent) => { if (td?.active && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endTouch(false); } };
  document.addEventListener('pointerdown', onPointerDownCapture, true);
  root.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('pointermove', onPointerMove, { passive: false });
  document.addEventListener('pointerup', onPointerUp);
  document.addEventListener('pointercancel', onPointerCancel);
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  root.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('keydown', onKeyDown, true);

  function destroy() {
    if (td) { clearTimeout(td.timer); cancelAnimationFrame(td.raf); td.ghost?.remove(); td.source.classList.remove('mc-lifted'); td = null; }
    unswallow();
    restoreDraggable();
    document.removeEventListener('pointerdown', onPointerDownCapture, true);
    root.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerCancel);
    document.removeEventListener('touchmove', onTouchMove);
    root.removeEventListener('contextmenu', onContextMenu);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('dragend', onDragEnd, true);
    document.removeEventListener('drop', onDragEnd);
    document.removeEventListener('dragover', onDocDragOver, true);
  }

  return { begin, clearDrag, handle, destroy };
}
export type Dnd = ReturnType<typeof createDnd>;

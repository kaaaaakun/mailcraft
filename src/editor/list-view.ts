import { findBlock, moveBlock, moveRow } from '../core/ops.js';
import { lockIndex, type ItemLock } from '../core/lock.js';
import type { Block, Design } from '../core/types.js';
import { h } from './dom.js';
import { itemLabel } from './history.js';
import { icon, type IconName } from './icons.js';
import type { Actions } from './actions.js';
import type { Dnd } from './dnd.js';
import type { EditorCtx, ItemKind } from './context.js';
import { matchShortcut } from './shortcuts.js';

// ---------- names: plain text only (rendered with textContent, never innerHTML) ----------

const SNIPPET_MAX = 40;

/**
 * Visible text of an HTML fragment. Parsed in an inert DOMParser document (no scripts run, no resources load) and read through
 * `textContent`, after dropping elements whose text is not content. The result is only ever assigned with `textContent`.
 */
export function plainText(html: string): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, template, noscript, title, head').forEach((n) => n.remove());
  doc.querySelectorAll('br, p, div, li, tr, h1, h2, h3, h4, h5, h6').forEach((n) => n.append(' '));
  return (doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The canvas element of a row / block (ids are matched as data, never spliced into a selector). */
export const canvasItem = (canvas: HTMLElement, id: string) =>
  Array.from(canvas.querySelectorAll<HTMLElement>('.mc-block, .mc-row')).find((n) => n.dataset.id === id) ?? null;

/**
 * Scroll `scroller` (only) so that `target` is visible, like `scrollIntoView({ block: 'nearest' })` but without scrolling any
 * outer container: in the stacked layout the whole editor scrolls, and revealing a node must not yank the page around.
 */
export function revealWithin(scroller: HTMLElement | null, target: HTMLElement | null, insetLeft = 0) {
  if (!scroller || !target) return;
  const s = scroller.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  if (r.top < s.top) scroller.scrollTop -= s.top - r.top;
  else if (r.bottom > s.bottom) scroller.scrollTop += Math.min(r.bottom - s.bottom, r.top - s.top);
  // horizontally (only when the scroller overflows sideways): `insetLeft` px on the left are covered, e.g. by the compact overlay
  const left = s.left + insetLeft;
  if (r.left < left) scroller.scrollLeft -= left - r.left;
  else if (r.right > s.right) scroller.scrollLeft += Math.min(r.right - s.right, r.left - left);
}

export const truncate = (s: string, max = SNIPPET_MAX) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);

/** Short human-readable content of a block ('' when it has none), e.g. the first words of a text block or a button label. */
export function blockSnippet(b: Block): string {
  let s = '';
  if (b.type === 'text' || b.type === 'html') s = plainText(b.html);
  else if (b.type === 'heading' || b.type === 'button') s = plainText(b.text);
  else if (b.type === 'image') {
    s = b.alt?.trim() ?? '';
    if (!s && /^https?:\/\//i.test(b.src)) {
      try { s = decodeURIComponent(new URL(b.src).pathname.split('/').filter(Boolean).pop() ?? ''); } catch { s = ''; }
    }
  } else if (b.type === 'spacer') s = `${b.height}px`;
  return truncate(s.replace(/\s+/g, ' ').trim());
}

// ---------- the tree model ----------

type NodeKind = 'row' | 'column' | 'block';
interface TreeNode {
  kind: NodeKind;
  id: string;
  /** Parent node id (row for a column, column for a block). */
  parent: string | null;
  level: number;
  children: TreeNode[];
}

/** Rows -> columns -> blocks. Pure (exported for tests). */
export function buildTree(d: Design): TreeNode[] {
  return d.rows.map((row) => ({
    kind: 'row' as const, id: row.id, parent: null, level: 1,
    children: row.columns.map((col) => ({
      kind: 'column' as const, id: col.id, parent: row.id, level: 2,
      children: col.blocks.map((b) => ({ kind: 'block' as const, id: b.id, parent: col.id, level: 3, children: [] })),
    })),
  }));
}

type DropPos = 'before' | 'after' | 'inside';
interface TreeDrag { kind: ItemKind; id: string }

/**
 * List view (outline) of the email: a WAI-ARIA tree of rows -> columns -> blocks, shown in the left sidebar's "List view" tab.
 * - Selection is synced both ways: click / Enter selects on the canvas; a canvas selection highlights, expands and reveals its node.
 * - Keyboard (APG tree): Up/Down, Right/Left (expand / child, collapse / parent), Home/End, Enter/Space selects,
 *   Alt+Shift+Up/Down moves the focused row / block (one undo step each, through `actions.moveItem`).
 * - Drag & drop inside the tree reorders rows and moves blocks (also between columns); a tree drag dropped on the canvas uses dnd.ts.
 * The element is persistent (`el`); `render()` rebuilds its content and keeps keyboard focus on the same node.
 */
export function createListView(ctx: EditorCtx, deps: {
  actions: Pick<Actions, 'moveItem' | 'itemName' | 'positionOf'>;
  dnd: Pick<Dnd, 'begin' | 'clearDrag'>;
  announce(msg: string): void;
}) {
  const { store, t } = ctx;
  const { canvas, root } = ctx.dom;
  const { actions, dnd, announce } = deps;
  const collapsed = new Set<string>();
  /** Roving tab stop: the node that is (or would be) focused. */
  let activeId: string | null = null;
  let lastSelKey = '';
  let drag: TreeDrag | null = null;
  let drop: { el: HTMLElement; pos: DropPos } | null = null;

  const el = h('div', { class: 'mc-lv' });

  // ---------- naming ----------
  function nodeName(d: Design, n: TreeNode): { icon: IconName | HTMLElement; title: string; detail: string; label: string } {
    if (n.kind === 'row') {
      const i = d.rows.findIndex((r) => r.id === n.id);
      const cols = d.rows[i].columns.length;
      const title = t('lvRowN', { n: i + 1 });
      const detail = cols === 1 ? t('columnCount1') : t('columnsCount', { n: cols });
      return { icon: 'rows', title, detail, label: `${title}, ${detail}` };
    }
    if (n.kind === 'column') {
      const row = d.rows.find((r) => r.id === n.parent)!;
      const ci = row.columns.findIndex((c) => c.id === n.id);
      const title = t('lvColumnN', { n: ci + 1 });
      const detail = row.columns[ci].blocks.length ? '' : t('lvEmpty');
      return { icon: 'columns', title, detail, label: detail ? `${title}, ${detail}` : title };
    }
    const b = findBlock(d, n.id)!.block;
    const type = ctx.blocks.name(b.type);
    const snip = blockSnippet(b);
    return { icon: ctx.blocks.icon(b.type, 16), title: type, detail: snip, label: snip ? t('lvBlockName', { type, text: snip }) : type };
  }

  const selectedId = () => (store.selection.kind === 'body' ? null : store.selection.id);
  const nodeEl = (id: string) => Array.from(el.querySelectorAll<HTMLElement>('[role=treeitem]')).find((n) => n.dataset.id === id) ?? null;
  const visibleItems = () => Array.from(el.querySelectorAll<HTMLElement>('[role=treeitem]')).filter((n) => !n.parentElement?.closest('[role=treeitem][aria-expanded=false]'));
  const kindOfEl = (n: HTMLElement) => n.dataset.kind as NodeKind;

  /** Expand the ancestors of a row / block so its node is visible. */
  function revealAncestors(id: string) {
    const loc = findBlock(store.design, id);
    if (loc) { collapsed.delete(loc.row.id); collapsed.delete(loc.column.id); }
  }

  // ---------- render ----------
  let locks = new Map<string, ItemLock>(); // (built once per render)
  function renderNode(d: Design, n: TreeNode, setsize: number, posinset: number, sel: string | null): HTMLElement {
    const name = nodeName(d, n);
    const parent = n.children.length > 0;
    const open = parent && !collapsed.has(n.id);
    const selected = n.id === sel;
    const toggle = parent
      ? h('span', { class: 'mc-lv-toggle', 'aria-hidden': 'true', 'on:click': (e: Event) => { e.stopPropagation(); setExpanded(n.id, !open, true); } }, icon('chevron', 14))
      : h('span', { class: 'mc-lv-toggle mc-lv-leaf', 'aria-hidden': 'true' });
    const title = h('span', { class: 'mc-lv-title' });
    title.textContent = name.title;
    const detail = h('span', { class: 'mc-lv-detail' });
    detail.textContent = name.detail;
    // content locking: a badge on a locked row / block; one locked in place is not draggable (enforce mode)
    const lock = n.kind === 'column' ? null : locks.get(n.id) ?? null;
    const label = lock?.own ? `${name.label} (${t('lockLocked')})` : name.label;
    const line = h('div', { class: 'mc-lv-line', style: `--mc-lv-depth:${n.level - 1}`, title: label }, toggle, typeof name.icon === 'string' ? icon(name.icon, 16) : name.icon, h('span', { class: 'mc-lv-name' }, title, detail),
      lock?.own ? h('span', { class: 'mc-lv-lock', 'aria-hidden': 'true' }, icon('lock', 12)) : null);
    const fixedInPlace = !!lock?.move && ctx.options.locking !== 'author';
    const item: HTMLElement = h('li', {
      class: 'mc-lv-node' + (selected ? ' selected' : ''), role: 'treeitem', 'aria-level': String(n.level), 'aria-setsize': String(setsize), 'aria-posinset': String(posinset),
      'aria-label': label, 'aria-selected': n.kind === 'column' ? null : String(selected), ...(parent ? { 'aria-expanded': String(open) } : {}),
      tabindex: '-1', 'data-id': n.id, 'data-kind': n.kind, draggable: n.kind === 'column' || fixedInPlace ? null : 'true',
      'on:click': (e: Event) => { e.stopPropagation(); activate(n.id, n.kind); },
    }, line);
    if (parent) item.append(h('ul', { role: 'group', class: 'mc-lv-group' }, ...n.children.map((c, i) => renderNode(d, c, n.children.length, i + 1, sel))));
    return item;
  }

  function render() {
    const d = store.design;
    locks = lockIndex(d);
    const hadFocus = el.contains(document.activeElement);
    const sel = selectedId();
    // A tree drag dropped on the canvas ends on a detached node (its dragend never reaches the tree): reset here.
    drag = null; drop = null; el.classList.remove('mc-lv-dragging');
    // Canvas -> tree sync: a new selection expands its ancestors and becomes the tab stop (and is scrolled into view below).
    const selKey = sel ?? '';
    const selChanged = selKey !== lastSelKey;
    lastSelKey = selKey;
    if (selChanged && sel) { revealAncestors(sel); activeId = sel; }
    const tree = buildTree(d);
    // forget collapse state of nodes that no longer exist
    const ids = new Set<string>();
    const walk = (ns: TreeNode[]) => ns.forEach((n) => { ids.add(n.id); walk(n.children); });
    walk(tree);
    for (const id of collapsed) if (!ids.has(id)) collapsed.delete(id);

    if (!tree.length) {
      const empty = h('p', { class: 'mc-hint mc-lv-empty' });
      empty.textContent = t('lvEmptyDesign');
      el.replaceChildren(empty);
      return;
    }
    const ul = h('ul', {
      class: 'mc-lv-tree', role: 'tree', 'aria-label': t('lvTreeLabel'),
      'on:keydown': onKeydown, 'on:focusin': onFocusIn,
      'on:dragstart': onDragStart, 'on:dragover': onDragOver, 'on:dragleave': onDragLeave, 'on:drop': onDrop, 'on:dragend': endDrag,
    }, ...tree.map((n, i) => renderNode(d, n, tree.length, i + 1, sel)));
    const hint = h('p', { class: 'mc-hint mc-lv-hint' });
    hint.textContent = t('lvHint');
    el.replaceChildren(hint, ul);
    // roving tab stop: the active node if still visible, else the selected node, else the first one
    const vis = visibleItems();
    const stop = (activeId && vis.find((n) => n.dataset.id === activeId)) || (sel && vis.find((n) => n.dataset.id === sel)) || vis[0];
    activeId = stop?.dataset.id ?? null;
    if (stop) stop.tabIndex = 0;
    if (hadFocus && stop) stop.focus({ preventScroll: true });
    if ((selChanged || hadFocus) && stop) scrollIntoTreeView(stop);
  }

  function scrollIntoTreeView(item: HTMLElement) {
    revealWithin(el.closest<HTMLElement>('.mc-panel-scroll'), item.querySelector<HTMLElement>(':scope > .mc-lv-line') ?? item);
  }

  // ---------- commands ----------
  function setExpanded(id: string, open: boolean, keepFocus = false) {
    if (open) collapsed.delete(id); else collapsed.add(id);
    if (keepFocus) activeId = id;
    const focused = el.contains(document.activeElement);
    render();
    if (keepFocus && !focused) nodeEl(id)?.focus({ preventScroll: true });
  }

  /** Make `id` the roving tab stop and focus it. */
  function focusNode(id: string) {
    const target = nodeEl(id);
    if (!target) return;
    el.querySelectorAll<HTMLElement>('[role=treeitem]').forEach((n) => { n.tabIndex = n === target ? 0 : -1; });
    activeId = id;
    target.focus({ preventScroll: true });
    scrollIntoTreeView(target);
  }

  /** Click / Enter: select the row or block on the canvas (focus stays in the tree); a column toggles open / closed. */
  function activate(id: string, kind: NodeKind) {
    activeId = id;
    if (kind === 'column') {
      const n = nodeEl(id);
      if (n?.hasAttribute('aria-expanded')) setExpanded(id, n.getAttribute('aria-expanded') !== 'true', true);
      else focusNode(id);
      return;
    }
    const wasFocused = el.contains(document.activeElement);
    // Not `actions.selectBlock`: that would move focus into the text block's editable on the canvas.
    if (!(store.selection.kind !== 'body' && store.selection.id === id)) {
      store.select(kind === 'row' ? { kind: 'row', id } : { kind: 'block', id });
      announce(t('annSelected', { name: actions.itemName(kind, id) }));
    }
    if (!wasFocused) focusNode(id);
    // compact: the list view is an overlay over the canvas' left edge; keep the selected item clear of it
    const overlay = root.dataset.layout === 'compact' ? el.closest<HTMLElement>('.mc-panel-scroll') : null;
    const wrap = ctx.dom.canvasWrap;
    const inset = overlay ? Math.max(0, overlay.getBoundingClientRect().right - wrap.getBoundingClientRect().left) : 0;
    revealWithin(wrap, canvasItem(canvas, id), inset);
  }

  /** Alt+Shift+Up/Down: move the focused row / block one step (no-op, and no undo step, at the edge). */
  function moveFocused(kind: NodeKind, id: string, delta: -1 | 1) {
    if (kind === 'column') return;
    const d = store.design;
    if (kind === 'row') {
      const i = d.rows.findIndex((r) => r.id === id);
      if (i < 0 || i + delta < 0 || i + delta >= d.rows.length) return;
    } else {
      const loc = findBlock(d, id);
      if (!loc || loc.index + delta < 0 || loc.index + delta >= loc.column.blocks.length) return;
    }
    activeId = id;
    actions.moveItem(kind, id, delta);
  }

  function onFocusIn(e: FocusEvent) {
    const item = (e.target as HTMLElement).closest<HTMLElement>('[role=treeitem]');
    if (!item?.dataset.id || item.tabIndex === 0) return;
    el.querySelectorAll<HTMLElement>('[role=treeitem]').forEach((n) => { n.tabIndex = n === item ? 0 : -1; });
    activeId = item.dataset.id;
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    const item = (e.target as HTMLElement).closest<HTMLElement>('[role=treeitem]');
    if (!item?.dataset.id) return;
    const id = item.dataset.id;
    const kind = kindOfEl(item);
    const mod = e.ctrlKey || e.metaKey;
    const vis = visibleItems();
    const i = vis.indexOf(item);
    const expanded = item.getAttribute('aria-expanded');
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    const go = (to: HTMLElement | undefined) => { handled(); if (to?.dataset.id) focusNode(to.dataset.id); };

    if (matchShortcut(e, 'listMove')) { handled(); moveFocused(kind, id, e.key === 'ArrowUp' ? -1 : 1); return; }
    if (mod || e.altKey) return;
    switch (e.key) {
      case 'ArrowDown': go(vis[i + 1]); break;
      case 'ArrowUp': go(vis[i - 1]); break;
      case 'Home': go(vis[0]); break;
      case 'End': go(vis[vis.length - 1]); break;
      case 'ArrowRight':
        if (expanded === 'false') { handled(); setExpanded(id, true, true); }
        else if (expanded === 'true') go(item.querySelector<HTMLElement>(':scope > [role=group] > [role=treeitem]') ?? undefined);
        else handled();
        break;
      case 'ArrowLeft':
        if (expanded === 'true') { handled(); setExpanded(id, false, true); }
        else go(item.parentElement?.closest<HTMLElement>('[role=treeitem]') ?? undefined);
        break;
      case 'Enter': case ' ':
        handled();
        activate(id, kind);
        break;
      case 'Escape':
        if (root.dataset.layout === 'compact') break; // the compact overlay closes (sidebar.ts handles Escape on the whole panel)
        if (store.selection.kind !== 'body') { handled(); store.select({ kind: 'body' }); } // keyboard.ts would move focus to the canvas
        break;
    }
  }

  // ---------- drag & drop inside the tree ----------
  function clearIndicator() {
    if (drop) drop.el.removeAttribute('data-drop');
    drop = null;
  }
  function endDrag() {
    clearIndicator();
    drag = null;
    el.classList.remove('mc-lv-dragging');
  }

  function onDragStart(e: DragEvent) {
    const item = (e.target as HTMLElement).closest?.<HTMLElement>('[role=treeitem]');
    const kind = item ? kindOfEl(item) : null;
    if (!item?.dataset.id || (kind !== 'row' && kind !== 'block')) { e.preventDefault(); return; }
    e.stopPropagation();
    drag = { kind, id: item.dataset.id };
    // The same drag can also be dropped on the canvas (handled there by dnd.ts with its own drop indicator).
    dnd.begin(kind === 'row' ? { kind: 'move-row', id: drag.id } : { kind: 'move-block', id: drag.id });
    el.classList.add('mc-lv-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.getAttribute('aria-label') ?? '');
      const line = item.querySelector<HTMLElement>(':scope > .mc-lv-line');
      if (line) e.dataTransfer.setDragImage(line, 12, 12);
    }
  }

  /** Where `drag` would land for the pointer over `e.target`, or null when that is not a valid drop. */
  function targetOf(e: DragEvent): { el: HTMLElement; pos: DropPos } | null {
    if (!drag) return null;
    const over = (e.target as HTMLElement).closest?.<HTMLElement>('[role=treeitem]');
    if (!over || !el.contains(over)) return null;
    const half = (box: HTMLElement): DropPos => { const r = box.getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? 'before' : 'after'; };
    let target: { el: HTMLElement; pos: DropPos };
    if (drag.kind === 'row') {
      const rowEl = over.closest<HTMLElement>('[data-kind=row]');
      if (!rowEl || rowEl.dataset.id === drag.id) return null;
      target = { el: rowEl, pos: half(rowEl) };
    } else {
      for (let a: HTMLElement | null = over; a; a = a.parentElement?.closest<HTMLElement>('[role=treeitem]') ?? null) if (a.dataset.id === drag.id) return null;
      target = kindOfEl(over) === 'block'
        ? { el: over, pos: half(over.querySelector<HTMLElement>(':scope > .mc-lv-line') ?? over) }
        : { el: over, pos: 'inside' }; // a column (append) or a row (append to its first column)
    }
    // A drop that would leave everything where it is is not a drop target at all: no indicator, and no empty undo step.
    return planMove(drag, target) ? target : null;
  }

  /** The move a drop at `target` performs, or null when it would change nothing (or the target is gone). */
  function planMove(d: TreeDrag, target: { el: HTMLElement; pos: DropPos }): { kind: 'row'; to: number } | { kind: 'block'; colId: string; index: number } | null {
    const design = store.design;
    const targetId = target.el.dataset.id!;
    const tkind = kindOfEl(target.el);
    if (d.kind === 'row') {
      const from = design.rows.findIndex((r) => r.id === d.id);
      const at = design.rows.findIndex((r) => r.id === targetId);
      if (from < 0 || at < 0) return null;
      const to = at + (target.pos === 'after' ? 1 : 0); // insertion index before the row is removed (moveRow adjusts)
      return to === from || to === from + 1 ? null : { kind: 'row', to };
    }
    const src = findBlock(design, d.id);
    if (!src) return null;
    let colId: string;
    let index: number;
    if (tkind === 'block') {
      const loc = findBlock(design, targetId);
      if (!loc) return null;
      colId = loc.column.id;
      index = loc.index + (target.pos === 'after' ? 1 : 0);
    } else {
      const col = tkind === 'column'
        ? design.rows.flatMap((r) => r.columns).find((c) => c.id === targetId)
        : design.rows.find((r) => r.id === targetId)?.columns[0];
      if (!col) return null;
      colId = col.id;
      index = col.blocks.length;
    }
    if (colId === src.column.id && (index === src.index || index === src.index + 1)) return null;
    return { kind: 'block', colId, index };
  }

  function onDragOver(e: DragEvent) {
    const next = targetOf(e);
    if (!next) { clearIndicator(); return; }
    e.preventDefault();
    e.stopPropagation(); // keep dnd.ts's document-level handler from treating this as "outside the canvas" noise
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    if (drop?.el !== next.el || drop.pos !== next.pos) { clearIndicator(); drop = next; next.el.dataset.drop = next.pos; }
  }
  function onDragLeave(e: DragEvent) {
    const to = e.relatedTarget as Node | null;
    if (to && !el.contains(to)) clearIndicator();
  }

  function onDrop(e: DragEvent) {
    const target = targetOf(e);
    const d = drag;
    e.preventDefault();
    endDrag();
    dnd.clearDrag();
    const plan = target && d ? planMove(d, target) : null;
    if (!plan || !d) return;
    const name = actions.itemName(d.kind, d.id);
    activeId = d.id;
    if (plan.kind === 'row') {
      if (!store.change((x) => moveRow(x, d.id, plan.to), { label: itemLabel('histMove', 'row') })) { nodeEl(d.id)?.focus({ preventScroll: true }); return; }
      store.select({ kind: 'row', id: d.id });
      announce(t('annMoved', { name, n: store.design.rows.findIndex((r) => r.id === d.id) + 1, total: store.design.rows.length }));
    } else {
      if (!store.change((x) => { moveBlock(x, d.id, plan.colId, plan.index); }, { label: itemLabel('histMove', 'block', findBlock(store.design, d.id)?.block.type) })) { nodeEl(d.id)?.focus({ preventScroll: true }); return; }
      store.select({ kind: 'block', id: d.id });
      announce(t('annMoved', { name, ...actions.positionOf(d.id) }));
    }
    nodeEl(d.id)?.focus({ preventScroll: true });
  }

  /** Coalesce rebuilds (text typing emits a change per keystroke): one rebuild per animation frame. `render()` cancels it. */
  let pending = 0;
  function requestRender() {
    if (pending) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn: FrameRequestCallback) => setTimeout(() => fn(0), 16);
    pending = raf(() => { pending = 0; render(); });
  }
  function cancelPending() {
    if (!pending) return;
    (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout)(pending);
    pending = 0;
  }

  return { el, render: () => { cancelPending(); render(); }, requestRender, destroy: cancelPending };
}
export type ListView = ReturnType<typeof createListView>;

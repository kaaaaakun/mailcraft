import { createBlock, createDesign, createRow } from '../core/defaults.js';
import { duplicateBlock, duplicateRow, findBlock, insertBlock, insertRow, moveBlock, moveRow, removeBlock, removeRow, shiftBlock, shiftRow } from '../core/ops.js';
import { renderBlockContent, renderHtml, paddingCss } from '../core/render.js';
import { sanitizeRichText } from '../core/sanitize.js';
import { EditorStore } from '../core/store.js';
import { normalizeDesign } from '../core/validate.js';
import type { Block, BlockType, Design, Row } from '../core/types.js';
import { h } from './dom.js';
import { createI18n, type I18n, type MessageKey, type Messages } from '../i18n/index.js';
import { icon, type IconName } from './icons.js';
import { BLOCK_ICON, BLOCK_LABEL, LAYOUTS, layoutPreview, renderPanel } from './panel.js';
import { cloneLayout, defaultLayout, mergeLayout, resolveLayout, type MailcraftLayout, type MailcraftLayoutInput, type ResolvedLayout } from './layout.js';
import { applyTheme, mergeThemeInput, resolveTheme, type BrandPalette, type MailcraftTheme, type ResolvedTheme } from './theme.js';
import './styles.css';

export interface EditorOptions {
  design?: Design;
  /** Called after every change with the latest design JSON. */
  onChange?: (design: Design) => void;
  /** Return a hosted URL for an uploaded image. Default: embed as a base64 data URL. */
  imageUploader?: (file: File) => Promise<string>;
  /** Editor chrome theme (not the email content). Partial values are merged over the light or dark preset. */
  theme?: Partial<MailcraftTheme>;
  /** UI language, e.g. "en" or "ja". Default: detected from `navigator.language`, falling back to "en". */
  locale?: string;
  /** Custom / override dictionaries per locale. Missing keys fall back to the built-in dictionary, then to English. */
  messages?: Record<string, Partial<Messages>>;
  /** Pane arrangement. Switches by the editor's container width by default (`mode: 'auto'`). Invalid values are ignored. */
  layout?: MailcraftLayoutInput;
  /** Called when the resolved arrangement changes (not for the initial one; read `getResolvedLayout()` for that). */
  onLayoutChange?: (mode: ResolvedLayout) => void;
}

export interface EditorInstance {
  getDesign(): Design;
  loadDesign(design: Design): void;
  exportHtml(opts?: { title?: string; trustedHtml?: boolean }): string;
  undo(): void;
  redo(): void;
  /** Merge a partial theme into the current one and re-apply it. Does not touch the design. */
  setTheme(theme: Partial<MailcraftTheme>): void;
  /** The resolved theme including derived tokens (`vars`, `palette`, `warnings`; these extra fields are @experimental, issue #4). Do not pass it back to `setTheme`: it contains all three brand colors and would switch on brand mode. */
  getTheme(): ResolvedTheme;
  /** @experimental (issue #4) The three resolved brand colors and their derived tints (for hosts and UI). */
  getBrandPalette(): BrandPalette;
  /** Switch the UI language and re-render. */
  setLocale(locale: string): void;
  getLocale(): string;
  /** Merge a partial layout into the current one (like `setTheme`). Does not touch the design or the selection. */
  setLayout(layout: MailcraftLayoutInput): void;
  getLayout(): MailcraftLayout;
  /** The arrangement currently in effect (`data-layout` on the root). */
  getResolvedLayout(): ResolvedLayout;
  destroy(): void;
}

type Payload =
  | { kind: 'new-block'; type: BlockType }
  | { kind: 'move-block'; id: string }
  | { kind: 'new-row'; ratios: number[] }
  | { kind: 'move-row'; id: string };

/** `block-row`: a block dropped between rows / outside any column becomes a new 1-column row. */
type DropTarget = { type: 'col'; colId: string; index: number } | { type: 'row'; index: number } | { type: 'block-row'; index: number };

type Tab = 'content' | 'rows';

const BLOCK_TYPES: BlockType[] = ['text', 'heading', 'image', 'button', 'divider', 'spacer', 'html'];

const readAsDataUrl = (f: File) =>
  new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });

export function createEditor(container: HTMLElement, options: EditorOptions = {}): EditorInstance {
  const store = new EditorStore(options.design ? normalizeDesign(options.design) : createDesign());
  let device: 'desktop' | 'mobile' = 'desktop';
  let preview = false;
  let drag: Payload | null = null;
  let dropTarget: DropTarget | null = null;
  let focusTextId: string | null = null;
  let tab: Tab = 'content';
  let i18n: I18n = createI18n(options.locale, options.messages);
  let userTheme: Partial<MailcraftTheme> = mergeThemeInput({}, options.theme);
  let layout: MailcraftLayout = mergeLayout(defaultLayout, options.layout);
  let containerWidth = 0;
  let resolved: ResolvedLayout = 'wide';
  const collapsed = new Set<string>();
  const t = (k: MessageKey, p?: Record<string, string | number>) => i18n.t(k, p);

  // ---------- skeleton ----------
  const indicator = h('div', { class: 'mc-indicator' });
  const canvas = h('div', { class: 'mc-canvas' });
  const page = h('div', { class: 'mc-page' }, canvas);
  const canvasWrap = h('div', { class: 'mc-canvas-wrap' }, page);
  const toolbar = h('div', { class: 'mc-toolbar' });
  const sidebar = h('aside', { class: 'mc-sidebar' });
  const panel = h('aside', { class: 'mc-panel' });
  const root = h('div', { class: 'mc-root', tabindex: '0' }, toolbar, h('div', { class: 'mc-main' }, sidebar, canvasWrap, panel));
  container.replaceChildren(root);
  applyTheme(root, resolveTheme(userTheme));
  root.lang = i18n.locale;

  // ---------- layout (container-width driven; see docs/ARCHITECTURE.md) ----------
  function applyLayout(notify: boolean) {
    sidebar.hidden = !layout.sidebars.left;
    panel.hidden = !layout.sidebars.right;
    root.style.setProperty('--mc-left-w', `${layout.leftWidth}px`);
    root.style.setProperty('--mc-right-w', `${layout.rightWidth}px`);
    const next = resolveLayout(layout, containerWidth);
    root.dataset.layout = next;
    if (next !== resolved) { resolved = next; if (notify) options.onLayoutChange?.(next); }
  }
  const measure = () => { containerWidth = root.getBoundingClientRect().width || root.clientWidth || 0; };
  const onWindowResize = () => { measure(); applyLayout(true); };
  let resizeObserver: ResizeObserver | null = null;
  measure();
  applyLayout(false);
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect?.width;
      containerWidth = typeof w === 'number' ? w : root.clientWidth;
      applyLayout(true);
    });
    resizeObserver.observe(root);
  } else if (typeof window !== 'undefined') {
    window.addEventListener('resize', onWindowResize); // graceful fallback: viewport resize re-measures the container
  }

  let undoBtn: HTMLButtonElement;
  let redoBtn: HTMLButtonElement;

  function tbBtn(ic: IconName, title: string, onClick: () => void, label?: string) {
    return h('button', { type: 'button', class: 'mc-tb-btn' + (label ? ' mc-tb-text' : ''), title, 'aria-label': title, 'on:click': onClick }, icon(ic, 18), label ? h('span', {}, label) : null);
  }

  function renderToolbar() {
    undoBtn = tbBtn('undo', `${t('undo')} (Ctrl+Z)`, () => store.undo());
    redoBtn = tbBtn('redo', `${t('redo')} (Ctrl+Shift+Z)`, () => store.redo());
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
    const dev = (d: 'desktop' | 'mobile') => {
      const b = tbBtn(d, t(d), () => { device = d; renderAll(); });
      b.classList.toggle('on', device === d);
      return b;
    };
    const previewBtn = tbBtn('eye', t(preview ? 'exitPreview' : 'preview'), () => { preview = !preview; renderAll(); }, t(preview ? 'exitPreview' : 'preview'));
    previewBtn.classList.toggle('on', preview);
    toolbar.replaceChildren(
      h('div', { class: 'mc-tb-group' }, undoBtn, redoBtn),
      h('div', { class: 'mc-tb-group mc-seg-tb' }, dev('desktop'), dev('mobile')),
      h('div', { class: 'mc-tb-group' }, previewBtn),
    );
  }

  function paletteItem(ic: Node, label: string, attrs: Record<string, string>, payload: Payload, onClick: () => void, title = label) {
    return h('div', {
      class: 'mc-item', draggable: 'true', role: 'button', tabindex: '0', title, ...attrs, 'on:click': onClick,
      'on:keydown': (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } },
      'on:dragstart': (e: DragEvent) => { drag = payload; e.dataTransfer?.setData('text/plain', label); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove'; },
      'on:dragend': clearDrag,
    }, ic, h('span', { class: 'mc-item-label' }, label));
  }

  function renderContentTab() {
    return h('div', { class: 'mc-panel-inner' },
      h('p', { class: 'mc-hint' }, t('paletteContentHint')),
      h('div', { class: 'mc-palette' }, ...BLOCK_TYPES.map((bt) =>
        paletteItem(icon(BLOCK_ICON[bt], 26), t(BLOCK_LABEL[bt]), { 'data-block-type': bt }, { kind: 'new-block', type: bt }, () => addBlockByClick(bt)))));
  }

  function renderRowsTab() {
    return h('div', { class: 'mc-panel-inner' },
      h('p', { class: 'mc-hint' }, t('paletteRowsHint')),
      h('div', { class: 'mc-palette mc-palette-rows' }, ...LAYOUTS.map((l) =>
        paletteItem(layoutPreview(l.ratios), l.ratios.join(' : '), { 'data-row-layout': l.ratios.join(':') }, { kind: 'new-row', ratios: l.ratios }, () => addRowByClick(l.ratios), l.ratios.length === 1 ? t('columnCount1') : t('columnsCount', { n: l.ratios.length })))));
  }

  /** Left sidebar: the "add" tools (content tiles / row layouts). Independent of the selection. */
  function renderSidebarEl() {
    sidebar.setAttribute('aria-label', t('sidebarLabel'));
    const tabs: [Tab, IconName, string][] = [['content', 'sparkle', t('tabContent')], ['rows', 'rows', t('tabRows')]];
    sidebar.replaceChildren(
      h('div', { class: 'mc-tabs', role: 'tablist' }, ...tabs.map(([k, ic, label]) =>
        h('button', { type: 'button', role: 'tab', class: 'mc-tab' + (k === tab ? ' on' : ''), title: label, 'aria-selected': String(k === tab), 'data-tab': k, 'on:click': () => { tab = k; renderSidebarEl(); } }, icon(ic, 20), h('span', {}, label)))),
      h('div', { class: 'mc-panel-scroll' }, tab === 'content' ? renderContentTab() : renderRowsTab()));
  }

  /** Right panel: context. Nothing selected -> email-wide (Body) settings; a row/block -> its properties. */
  function renderPanelEl() {
    const ctx = { store, i18n, syncText, getEditable, collapsed, uploadImage: options.imageUploader ?? readAsDataUrl };
    const view = store.selection.kind === 'body' ? 'body' : 'props';
    panel.dataset.view = view;
    panel.setAttribute('aria-label', t(view === 'body' ? 'panelBodyTitle' : 'tabProperties'));
    panel.replaceChildren(h('div', { class: 'mc-panel-scroll' }, renderPanel(ctx, view)));
  }

  const labels = () => ({ text: t('defaultText'), heading: t('defaultHeading'), button: t('defaultButton') });

  // ---------- actions ----------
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
  }

  function addRowByClick(ratios: number[]) {
    const row = createRow(ratios);
    store.change((d) => insertRow(d, d.rows.length, row));
    store.select({ kind: 'row', id: row.id });
  }

  function selectBlock(b: Block) {
    if (b.type === 'text') focusTextId = b.id;
    store.select({ kind: 'block', id: b.id });
  }

  function deleteSelected() {
    const s = store.selection;
    if (s.kind === 'block') store.change((d) => { removeBlock(d, s.id); });
    else if (s.kind === 'row') store.change((d) => removeRow(d, s.id));
    else return;
    store.select({ kind: 'body' });
  }

  function clearDrag() {
    drag = null;
    dropTarget = null;
    indicator.remove();
    canvas.classList.remove('mc-dragging');
  }

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  /** The thing being dragged: an internal payload, or (when nothing internal is active) files from the OS, which become image blocks. */
  const payloadOf = (e: DragEvent): Payload | null => drag ?? (hasFiles(e) ? { kind: 'new-block', type: 'image' } : null);

  function applyDrop(p: Payload | null, t: DropTarget | null, files: File[] = []) {
    clearDrag();
    if (!p || !t) return;
    if (t.type === 'col' && (p.kind === 'new-block' || p.kind === 'move-block')) {
      if (p.kind === 'new-block') {
        const blocks = newBlocks(p.type, files);
        store.change((d) => { blocks.forEach((b, i) => insertBlock(d, t.colId, t.index + i, b)); });
        selectBlock(blocks[blocks.length - 1]);
        uploadInto(blocks, files);
      } else {
        store.change((d) => { moveBlock(d, p.id, t.colId, t.index); });
        store.select({ kind: 'block', id: p.id });
      }
    } else if (t.type === 'block-row' && (p.kind === 'new-block' || p.kind === 'move-block')) {
      const row = createRow([1]);
      if (p.kind === 'new-block') {
        const blocks = newBlocks(p.type, files);
        row.columns[0].blocks.push(...blocks);
        store.change((d) => insertRow(d, t.index, row));
        selectBlock(blocks[blocks.length - 1]);
        uploadInto(blocks, files);
      } else {
        store.change((d) => {
          const moved = removeBlock(d, p.id);
          if (!moved) return;
          row.columns[0].blocks.push(moved);
          insertRow(d, t.index, row);
        });
        store.select({ kind: 'block', id: p.id });
      }
    } else if (t.type === 'row' && (p.kind === 'new-row' || p.kind === 'move-row')) {
      if (p.kind === 'new-row') {
        const row = createRow(p.ratios);
        store.change((d) => insertRow(d, t.index, row));
        store.select({ kind: 'row', id: row.id });
      } else {
        store.change((d) => moveRow(d, p.id, t.index));
        store.select({ kind: 'row', id: p.id });
      }
    }
  }

  /** One fresh block, or one image block per dropped file. */
  const newBlocks = (type: BlockType, files: File[]): Block[] =>
    files.length ? files.map(() => createBlock('image', labels())) : [createBlock(type, labels())];

  function uploadInto(blocks: Block[], files: File[]) {
    const upload = options.imageUploader ?? readAsDataUrl;
    files.forEach((f, i) => {
      upload(f).then((src) => store.change((d) => {
        const loc = findBlock(d, blocks[i].id);
        if (loc && loc.block.type === 'image') { loc.block.src = src; loc.block.alt = f.name.replace(/\.[^.]+$/, ''); }
      })).catch(() => { /* leave the placeholder; the user can retry from the panel */ });
    });
  }

  const indexByPointer = (parent: HTMLElement, selector: string, y: number) => {
    const items = Array.from(parent.querySelectorAll<HTMLElement>(`:scope > ${selector}`));
    const i = items.findIndex((el) => { const r = el.getBoundingClientRect(); return y < r.top + r.height / 2; });
    return { items, index: i < 0 ? items.length : i };
  };

  // ---------- canvas ----------
  function actionBtns(onUp: () => void, onDown: () => void, onDup: () => void, onDel: () => void) {
    const mk = (ic: IconName, title: string, fn: () => void) =>
      h('button', { type: 'button', title, 'aria-label': title, 'on:click': (e: Event) => { e.stopPropagation(); fn(); } }, icon(ic, 15));
    return [mk('up', t('moveUp'), onUp), mk('down', t('moveDown'), onDown), mk('copy', t('duplicate'), onDup), mk('trash', t('delete'), onDel)];
  }

  function handle(payload: Payload, dragImageOf: () => HTMLElement) {
    return h('span', {
      class: 'mc-handle', draggable: 'true', title: t('dragToMove'),
      'on:dragstart': (e: DragEvent) => { drag = payload; canvas.classList.add('mc-dragging'); e.dataTransfer?.setData('text/plain', 'move'); e.dataTransfer?.setDragImage(dragImageOf(), 0, 0); e.stopPropagation(); },
      'on:dragend': clearDrag,
    }, icon('grip', 16));
  }

  function renderBlock(b: Block): HTMLElement {
    const selected = store.selection.kind === 'block' && store.selection.id === b.id;
    const content = h('div', { class: 'mc-block-content' });
    if (b.type === 'image' && !b.src) content.append(h('div', { class: 'mc-img-ph' }, icon('image', 28), h('span', {}, t('imagePlaceholder'))));
    else content.innerHTML = renderBlockContent(b); // coerces fields + sanitizes text/html (same code as the export)

    if (b.type === 'text') {
      const editable = content.firstElementChild as HTMLElement;
      editable.dataset.editable = b.id;
      if (selected && !preview) {
        editable.setAttribute('contenteditable', 'true');
        editable.addEventListener('input', () => syncText(b.id));
        if (focusTextId === b.id) { focusTextId = null; queueMicrotask(() => editable.focus()); }
      }
    }
    const el: HTMLElement = h('div', { class: 'mc-block' + (selected ? ' selected' : ''), 'data-id': b.id, style: `padding:${paddingCss(b.padding)}`, 'on:click': (e: Event) => {
      e.stopPropagation();
      if (preview || (store.selection.kind === 'block' && store.selection.id === b.id)) return;
      selectBlock(b);
    } },
      preview ? null : h('div', { class: 'mc-chrome' }, handle({ kind: 'move-block', id: b.id }, () => el), h('span', { class: 'mc-tag' }, t(BLOCK_LABEL[b.type])), ...actionBtns(
        () => store.change((d) => shiftBlock(d, b.id, -1)), () => store.change((d) => shiftBlock(d, b.id, 1)),
        () => store.change((d) => { duplicateBlock(d, b.id); }), deleteSelectedOrThis(b.id))),
      content);
    return el;
  }

  function deleteSelectedOrThis(id: string) {
    return () => { store.change((d) => { removeBlock(d, id); }); store.select({ kind: 'body' }); };
  }

  function renderRowEl(row: Row): HTMLElement {
    const selected = store.selection.kind === 'row' && store.selection.id === row.id;
    const cols = row.columns.map((col, i) => {
      const colEl = h('div', { class: 'mc-col', 'data-col': col.id, style: `flex:${row.ratios[i]} 1 0` },
        ...(col.blocks.length ? col.blocks.map(renderBlock) : [h('div', { class: 'mc-empty-col' }, icon('plus', 16), h('span', {}, t('dropBlockHere')))]));
      return colEl;
    });
    const el: HTMLElement = h('div', { class: 'mc-row' + (selected ? ' selected' : ''), 'data-id': row.id, 'on:click': () => { if (!preview) store.select({ kind: 'row', id: row.id }); } },
      preview ? null : h('div', { class: 'mc-chrome mc-chrome-row' }, handle({ kind: 'move-row', id: row.id }, () => el), h('span', { class: 'mc-tag' }, t('rowName')), ...actionBtns(
        () => store.change((d) => shiftRow(d, row.id, -1)), () => store.change((d) => shiftRow(d, row.id, 1)),
        () => store.change((d) => { duplicateRow(d, row.id); }),
        () => { store.change((d) => removeRow(d, row.id)); store.select({ kind: 'body' }); })),
      h('div', { class: 'mc-row-inner' + (row.stackOnMobile ? ' stack' : ''), style: `background:${row.backgroundColor || 'transparent'};padding:${paddingCss(row.padding)}` }, ...cols));
    return el;
  }

  function renderCanvas() {
    const d = store.design;
    page.style.background = d.body.backgroundColor;
    canvas.className = 'mc-canvas' + (device === 'mobile' ? ' mc-mobile' : '') + (preview ? ' mc-preview' : '');
    canvas.style.cssText = `width:${device === 'mobile' ? 375 : d.body.contentWidth}px;background:${d.body.contentBackgroundColor};font-family:${d.body.fontFamily}`;
    canvas.replaceChildren(...(d.rows.length ? d.rows.map(renderRowEl) : [h('div', { class: 'mc-empty-canvas' }, h('span', { class: 'mc-empty-ico' }, icon('sparkle', 28)), h('strong', {}, t('emptyCanvasTitle')), h('span', {}, t('emptyCanvasHint')))]));
    root.classList.toggle('mc-previewing', preview);
    renderToolbar();
  }

  /** Work out the drop target under the pointer and move the indicator there. Returns false when nothing is droppable. */
  function updateDropTarget(e: DragEvent): boolean {
    const p = payloadOf(e);
    if (!p) return false;
    const isBlock = p.kind === 'new-block' || p.kind === 'move-block';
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
    const files = drag ? [] : Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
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
  canvas.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('a')) e.preventDefault(); });
  canvasWrap.addEventListener('click', (e) => { if (e.target === canvasWrap || e.target === page || e.target === canvas) store.select({ kind: 'body' }); });

  // ---------- text sync ----------
  function getEditable(id: string) {
    return canvas.querySelector<HTMLElement>(`[data-editable="${id}"]`);
  }
  function syncText(id: string) {
    const el = getEditable(id);
    if (!el) return;
    const html = sanitizeRichText(el.innerHTML);
    store.change((d) => { const loc = findBlock(d, id); if (loc && loc.block.type === 'text') loc.block.html = html; }, { render: 'none', coalesceKey: `text:${id}` });
    undoBtn.disabled = !store.canUndo;
  }

  function renderAll() {
    renderCanvas();
    renderSidebarEl();
    renderPanelEl();
  }

  const unsubscribe = store.subscribe((scope) => {
    if (scope === 'all') {
      // The palette (left) is selection-independent and is left untouched so a finished drag never replaces its own source tile.
      renderCanvas();
      renderPanelEl();
    }
    else if (scope === 'canvas') renderCanvas();
    options.onChange?.(structuredClone(store.design));
  });

  // ---------- keyboard ----------
  root.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    const typing = t.matches('input, textarea, select') || t.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      if (typing && t.isContentEditable === false) return; // let native inputs undo themselves
      e.preventDefault();
      e.shiftKey ? store.redo() : store.undo();
    } else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo(); }
    else if (!typing && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); deleteSelected(); }
  });

  renderAll();

  return {
    getDesign: () => structuredClone(store.design),
    loadDesign: (d) => store.replace(normalizeDesign(d)),
    exportHtml: (opts) => renderHtml(store.design, opts),
    undo: () => store.undo(),
    redo: () => store.redo(),
    setTheme: (patch) => {
      userTheme = mergeThemeInput(userTheme, patch);
      applyTheme(root, resolveTheme(userTheme));
    },
    getTheme: () => resolveTheme(userTheme),
    getBrandPalette: () => resolveTheme(userTheme).palette,
    setLocale: (code) => {
      i18n = createI18n(code, options.messages);
      root.lang = i18n.locale;
      renderAll();
    },
    getLocale: () => i18n.locale,
    setLayout: (patch) => { layout = mergeLayout(layout, patch); applyLayout(true); },
    getLayout: () => cloneLayout(layout),
    getResolvedLayout: () => resolved,
    destroy: () => { unsubscribe(); resizeObserver?.disconnect(); window.removeEventListener('resize', onWindowResize); document.removeEventListener('dragend', onDragEnd, true); document.removeEventListener('drop', onDragEnd); document.removeEventListener('dragover', onDocDragOver, true); container.replaceChildren(); },
  };
}

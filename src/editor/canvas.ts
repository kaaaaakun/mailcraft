import { renderBlockContent, paddingCss } from '../core/render.js';
import type { Block, Row } from '../core/types.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { BLOCK_LABEL } from './panel.js';
import type { Actions } from './actions.js';
import type { Chrome } from './chrome.js';
import type { Dnd } from './dnd.js';
import type { TextEditing } from './text-edit.js';
import type { EditorCtx } from './context.js';

/** The email canvas: rows, columns and blocks (rendered with the same code as the export), roving tab stop, link guards. */
export function createCanvas(ctx: EditorCtx, deps: {
  actions: Pick<Actions, 'selectBlock'>;
  chrome: Pick<Chrome, 'actionBtns' | 'placeChrome'>;
  dnd: Pick<Dnd, 'handle'>;
  text: Pick<TextEditing, 'syncText' | 'onPaste'>;
  /** Image block ids with an upload in flight. */
  uploading: ReadonlySet<string>;
  renderToolbar(): void;
}) {
  const { store, state, t } = ctx;
  const { root, canvas, canvasWrap, page } = ctx.dom;
  const { selectBlock } = deps.actions;
  const { actionBtns, placeChrome } = deps.chrome;
  const { handle } = deps.dnd;
  const { syncText, onPaste } = deps.text;
  const { uploading } = deps;

  function renderBlock(b: Block): HTMLElement {
    const selected = store.selection.kind === 'block' && store.selection.id === b.id;
    const content = h('div', { class: 'mc-block-content' });
    if (b.type === 'image' && !b.src) {
      const pending = uploading.has(b.id);
      content.append(h('div', { class: 'mc-img-ph', ...(pending ? { 'aria-busy': 'true' } : {}) }, pending ? h('span', { class: 'mc-spin', 'aria-hidden': 'true' }) : icon('image', 28), h('span', {}, pending ? t('uploading') : t('imagePlaceholder'))));
    } else content.innerHTML = renderBlockContent(b); // coerces fields + sanitizes text/html (same code as the export)
    // Links never navigate and never take part in keyboard navigation inside the canvas.
    content.querySelectorAll('a').forEach((a) => { a.tabIndex = -1; });

    if (b.type === 'text') {
      const editable = content.firstElementChild as HTMLElement;
      editable.dataset.editable = b.id;
      if (selected && !state.preview) {
        editable.setAttribute('contenteditable', 'true');
        editable.addEventListener('input', () => syncText(b.id));
        editable.addEventListener('paste', (e) => onPaste(e, editable));
        if (state.focusTextId === b.id) { state.focusTextId = null; queueMicrotask(() => editable.focus()); }
      }
    }
    const el: HTMLElement = h('div', {
      class: 'mc-block' + (selected ? ' selected' : ''), 'data-id': b.id, style: `padding:${paddingCss(b.padding)}`,
      tabindex: '-1', role: 'group', 'aria-label': t(BLOCK_LABEL[b.type]), ...(selected ? { 'aria-current': 'true' } : {}),
      'on:click': (e: Event) => {
        e.stopPropagation();
        if (state.preview || (store.selection.kind === 'block' && store.selection.id === b.id)) return;
        selectBlock(b);
      },
    },
      state.preview ? null : h('div', { class: 'mc-chrome' }, handle({ kind: 'move-block', id: b.id }, () => el), h('span', { class: 'mc-tag' }, t(BLOCK_LABEL[b.type])), ...actionBtns('block', b.id)),
      content);
    return el;
  }

  function renderRowEl(row: Row, index: number): HTMLElement {
    const selected = store.selection.kind === 'row' && store.selection.id === row.id;
    const cols = row.columns.map((col, i) => {
      const colEl = h('div', { class: 'mc-col', 'data-col': col.id, style: `flex:${row.ratios[i]} 1 0` },
        ...(col.blocks.length ? col.blocks.map(renderBlock) : [h('div', { class: 'mc-empty-col' }, icon('plus', 16), h('span', {}, t('dropBlockHere')))]));
      return colEl;
    });
    const el: HTMLElement = h('div', {
      class: 'mc-row' + (selected ? ' selected' : ''), 'data-id': row.id, tabindex: '-1', role: 'group', 'aria-label': `${t('rowName')} ${index + 1}`, ...(selected ? { 'aria-current': 'true' } : {}),
      'on:click': () => { if (!state.preview) store.select({ kind: 'row', id: row.id }); },
    },
      // A strip in the left margin selects the row even when its columns are filled edge to edge (row padding 0).
      state.preview ? null : h('div', { class: 'mc-row-gutter', title: t('selectRow'), 'aria-hidden': 'true' }),
      state.preview ? null : h('div', { class: 'mc-chrome mc-chrome-row' }, handle({ kind: 'move-row', id: row.id }, () => el), h('span', { class: 'mc-tag' }, t('rowName')), ...actionBtns('row', row.id)),
      h('div', { class: 'mc-row-inner' + (row.stackOnMobile ? ' stack' : ''), style: `background:${row.backgroundColor || 'transparent'};padding:${paddingCss(row.padding)}` }, ...cols));
    return el;
  }

  /** One tab stop for the whole canvas (the selected item, else the first); arrows move between items. */
  function applyRoving() {
    const items = Array.from(canvas.querySelectorAll<HTMLElement>('.mc-row, .mc-block'));
    if (state.preview) { items.forEach((i) => i.removeAttribute('tabindex')); return; }
    const stop = canvas.querySelector<HTMLElement>('.mc-block.selected, .mc-row.selected') ?? items[0];
    items.forEach((i) => { i.tabIndex = i === stop ? 0 : -1; });
  }

  function render() {
    const d = store.design;
    page.style.background = d.body.backgroundColor;
    canvas.className = 'mc-canvas' + (state.device === 'mobile' ? ' mc-mobile' : '') + (state.preview ? ' mc-preview' : '');
    canvas.style.cssText = `width:${state.device === 'mobile' ? 375 : d.body.contentWidth}px;background:${d.body.contentBackgroundColor};font-family:${d.body.fontFamily}`;
    canvas.setAttribute('role', 'group');
    canvas.setAttribute('aria-label', t('canvasLabel'));
    canvas.replaceChildren(...(d.rows.length ? d.rows.map(renderRowEl) : [h('div', { class: 'mc-empty-canvas' }, h('span', { class: 'mc-empty-ico' }, icon('sparkle', 28)), h('strong', {}, t('emptyCanvasTitle')), h('span', {}, t('emptyCanvasHint')))]));
    root.classList.toggle('mc-previewing', state.preview);
    applyRoving();
    deps.renderToolbar();
    placeChrome();
  }

  // Anchors must never navigate inside the editor (edit or preview, any button or modifier). Capture phase: the block click
  // handler stops propagation, so a bubbling listener on the canvas would never see the event.
  const noNavigate = (e: Event) => { if ((e.target as HTMLElement).closest?.('a')) e.preventDefault(); };
  canvas.addEventListener('click', noNavigate, true);
  canvas.addEventListener('auxclick', noNavigate, true);
  canvas.addEventListener('mousedown', (e) => {
    const a = (e.target as HTMLElement).closest?.('a');
    if (!a || a.closest('[contenteditable="true"]')) return; // links in text being edited keep normal caret behaviour
    e.preventDefault(); // no focus on the anchor (it is destroyed by the re-render), no middle-click autoscroll
    a.closest<HTMLElement>('.mc-block, .mc-row')?.focus({ preventScroll: true });
  }, true);
  canvasWrap.addEventListener('click', (e) => { if (e.target === canvasWrap || e.target === page || e.target === canvas) store.select({ kind: 'body' }); });

  return { render };
}
export type Canvas = ReturnType<typeof createCanvas>;

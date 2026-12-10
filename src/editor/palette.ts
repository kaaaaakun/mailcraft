import type { BlockType } from '../core/types.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { BLOCK_ICON, BLOCK_LABEL, LAYOUTS, layoutPreview } from './panel.js';
import type { Actions } from './actions.js';
import type { Dnd } from './dnd.js';
import type { EditorCtx, Payload } from './context.js';
import type { Sections } from './sections-ui.js';

const BLOCK_TYPES: BlockType[] = ['text', 'heading', 'image', 'button', 'divider', 'spacer', 'html'];

/** The "add" tiles of the left sidebar: content blocks and row layouts. Click adds, drag drops onto the canvas. */
export function createPalette(ctx: EditorCtx, deps: { actions: Pick<Actions, 'addBlockByClick' | 'addRowByClick'>; dnd: Pick<Dnd, 'begin' | 'clearDrag'>; sections?: Pick<Sections, 'renderPaletteGroup'> }) {
  const { t } = ctx;
  const { addBlockByClick, addRowByClick } = deps.actions;
  const { begin, clearDrag } = deps.dnd;

  function paletteItem(ic: Node, label: string, attrs: Record<string, string>, payload: Payload, onClick: () => void, title = label) {
    return h('div', {
      class: 'mc-item', draggable: 'true', role: 'button', tabindex: '0', title, ...attrs, 'on:click': onClick,
      'on:keydown': (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } },
      'on:dragstart': (e: DragEvent) => { begin(payload); e.dataTransfer?.setData('text/plain', label); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove'; },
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
        paletteItem(layoutPreview(l.ratios), l.ratios.join(' : '), { 'data-row-layout': l.ratios.join(':') }, { kind: 'new-row', ratios: l.ratios }, () => addRowByClick(l.ratios), l.ratios.length === 1 ? t('columnCount1') : t('columnsCount', { n: l.ratios.length })))),
      deps.sections?.renderPaletteGroup() ?? null);
  }

  return { renderContentTab, renderRowsTab };
}
export type Palette = ReturnType<typeof createPalette>;

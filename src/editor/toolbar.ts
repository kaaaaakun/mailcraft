import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import type { EditorCtx } from './context.js';

/** Top bar: undo / redo, desktop / mobile device switch, preview toggle. Re-rendered with the canvas. */
export function createToolbar(ctx: EditorCtx, deps: { renderAll(): void }) {
  const { store, state, t } = ctx;
  const { toolbar } = ctx.dom;
  let undoBtn: HTMLButtonElement;
  let redoBtn: HTMLButtonElement;

  function tbBtn(ic: IconName, title: string, onClick: () => void, label?: string) {
    return h('button', { type: 'button', class: 'mc-tb-btn' + (label ? ' mc-tb-text' : ''), title, 'aria-label': title, 'on:click': onClick }, icon(ic, 18), label ? h('span', {}, label) : null);
  }

  function render() {
    undoBtn = tbBtn('undo', `${t('undo')} (Ctrl+Z)`, () => store.undo());
    redoBtn = tbBtn('redo', `${t('redo')} (Ctrl+Shift+Z)`, () => store.redo());
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
    const dev = (d: 'desktop' | 'mobile') => {
      const b = tbBtn(d, t(d), () => { state.device = d; deps.renderAll(); });
      b.classList.toggle('on', state.device === d);
      return b;
    };
    const previewBtn = tbBtn('eye', t(state.preview ? 'exitPreview' : 'preview'), () => { state.preview = !state.preview; deps.renderAll(); }, t(state.preview ? 'exitPreview' : 'preview'));
    previewBtn.classList.toggle('on', state.preview);
    toolbar.replaceChildren(
      h('div', { class: 'mc-tb-group' }, undoBtn, redoBtn),
      h('div', { class: 'mc-tb-group mc-seg-tb' }, dev('desktop'), dev('mobile')),
      h('div', { class: 'mc-tb-group' }, previewBtn),
    );
  }

  /** Refresh undo / redo enabled state without re-rendering (text typing changes the design with `render: 'none'`). */
  function syncHistory() {
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
  }

  return { render, syncHistory };
}
export type Toolbar = ReturnType<typeof createToolbar>;

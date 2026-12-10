import { h } from './dom.js';
import type { MessageKey } from '../i18n/index.js';
import { icon, type IconName } from './icons.js';
import { formatLabel, type History } from './history.js';
import type { EditorCtx } from './context.js';
import { isMacLike, shortcutText } from './shortcuts.js';

/**
 * Top bar: undo / redo, desktop / mobile switch of the *editing* canvas, and Preview, which opens the iframe preview dialog
 * of the exported HTML (preview.ts). Re-rendered with the canvas.
 */
export function createToolbar(ctx: EditorCtx, deps: { renderAll: () => void; openPreview: () => void; history: Pick<History, 'button'>; openHelp?: () => void; openPalette?: () => void; openSendTest?: () => void }) {
  const { store, state, t } = ctx;
  const { toolbar } = ctx.dom;
  let undoBtn: HTMLButtonElement;
  let redoBtn: HTMLButtonElement;
  let historyBtn: HTMLElement | undefined;

  function tbBtn(ic: IconName, title: string, onClick: () => void, label?: string) {
    return h('button', { type: 'button', class: 'mc-tb-btn' + (label ? ' mc-tb-text' : ''), title, 'aria-label': title, 'on:click': onClick }, icon(ic, 18), label ? h('span', {}, label) : null);
  }

  function render() {
    undoBtn = tbBtn('undo', t('undo'), () => store.undo());
    redoBtn = tbBtn('redo', t('redo'), () => store.redo());
    undoBtn.dataset.action = 'undo';
    redoBtn.dataset.action = 'redo';
    historyBtn = deps.history.button();
    syncHistory();
    const dev = (d: 'desktop' | 'mobile') => {
      const b = tbBtn(d, t(d), () => { state.device = d; deps.renderAll(); });
      b.classList.toggle('on', state.device === d);
      return b;
    };
    const previewBtn = tbBtn('eye', t('preview'), () => deps.openPreview(), t('preview'));
    previewBtn.dataset.action = 'preview';
    previewBtn.setAttribute('aria-haspopup', 'dialog');
    // "Send test" (the `sendTest` option; send-test-ui.ts)
    const sendBtn = deps.openSendTest ? tbBtn('send', t('stOpen'), deps.openSendTest, t('stOpen')) : null;
    if (sendBtn) { sendBtn.dataset.action = 'send-test'; sendBtn.setAttribute('aria-haspopup', 'dialog'); }
    const mac = isMacLike();
    const keyed = (ic: IconName, label: string, id: string, action: string, run?: () => void) => {
      if (!run) return null;
      const b = tbBtn(ic, `${label} (${shortcutText(id, mac)})`, run);
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-keyshortcuts', id === 'help' ? 'Shift+? Control+/ Meta+/' : 'Control+K Meta+K');
      b.setAttribute('aria-haspopup', 'dialog');
      b.dataset.action = action;
      return b;
    };
    toolbar.replaceChildren(
      h('div', { class: 'mc-tb-group' }, undoBtn, redoBtn, historyBtn),
      h('div', { class: 'mc-tb-group mc-seg-tb' }, dev('desktop'), dev('mobile')),
      h('div', { class: 'mc-tb-group' }, keyed('command', t('cpOpen'), 'palette', 'palette', deps.openPalette), keyed('keyboard', t('scTitle'), 'help', 'shortcuts', deps.openHelp), previewBtn, sendBtn),
    );
  }

  /**
   * Refresh undo / redo / history state without re-rendering (text typing changes the design with `render: 'none'`; also called
   * on every history change). Tooltips and accessible names carry the step: "Undo: Add button (Ctrl+Z)".
   */
  function syncHistory() {
    if (!undoBtn) return;
    const set = (b: HTMLButtonElement, can: boolean, base: string, withKey: MessageKey, label: Parameters<typeof formatLabel>[1], keys: string) => {
      b.disabled = !can;
      const name = can ? t(withKey, { label: formatLabel(t, label, ctx.i18n.locale, (ty) => ctx.blocks.name(ty)) }) : base;
      b.setAttribute('aria-label', name);
      b.title = `${name} (${keys})`;
    };
    const mac = isMacLike(); // keys from the shortcut registry: ⌘Z / ⌘⇧Z on Apple platforms
    set(undoBtn, store.canUndo, t('undo'), 'undoWith', store.undoLabel, shortcutText('undo', mac));
    set(redoBtn, store.canRedo, t('redo'), 'redoWith', store.redoLabel, shortcutText('redo', mac));
    if (historyBtn instanceof HTMLButtonElement) historyBtn.disabled = store.getHistory().entries.length === 0;
  }
  const unsubscribe = store.subscribeHistory(syncHistory);

  return { render, syncHistory, destroy: unsubscribe };
}
export type Toolbar = ReturnType<typeof createToolbar>;

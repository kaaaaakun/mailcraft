import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import type { Actions } from './actions.js';
import type { EditorCtx, ItemKind } from './context.js';

/** The floating toolbar ("chrome") of the selected block / row: its action buttons and collision-aware placement. */
export function createChrome(ctx: EditorCtx, deps: { actions: Pick<Actions, 'selectParentRow' | 'moveItem' | 'duplicateItem' | 'deleteItem'> }) {
  const { state, t } = ctx;
  const { canvas, canvasWrap } = ctx.dom;
  const { selectParentRow, moveItem, duplicateItem, deleteItem } = deps.actions;

  function actionBtns(kind: ItemKind, id: string) {
    const mk = (act: string, ic: IconName, title: string, fn: () => void) =>
      h('button', { type: 'button', title, 'aria-label': title, 'data-act': act, 'on:click': (e: Event) => { e.stopPropagation(); fn(); } }, icon(ic, 15));
    return [
      ...(kind === 'block' ? [mk('select-parent', 'rows', t('selectParentRow'), () => selectParentRow(id))] : []),
      mk('up', 'up', t('moveUp'), () => moveItem(kind, id, -1)),
      mk('down', 'down', t('moveDown'), () => moveItem(kind, id, 1)),
      mk('dup', 'copy', t('duplicate'), () => duplicateItem(kind, id)),
      mk('del', 'trash', t('delete'), () => deleteItem(kind, id)),
    ];
  }

  /**
   * The floating toolbar sits above its block. When that would cover neighbouring content or be clipped by the scroll area,
   * try below the block, then inside its top corner (which only ever covers the block's own content).
   */
  function placeChrome() {
    const el = canvas.querySelector<HTMLElement>('.mc-block.selected, .mc-row.selected');
    const chrome = el?.querySelector<HTMLElement>(':scope > .mc-chrome');
    if (!el || !chrome || state.preview) return;
    chrome.classList.remove('mc-chrome-in', 'mc-chrome-below', 'mc-chrome-compact');
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return; // not laid out (hidden / jsdom)
    chrome.classList.toggle('mc-chrome-compact', r.width < 260); // narrow column: drop the label so the toolbar fits the block's width
    const others = Array.from(canvas.querySelectorAll<HTMLElement>('.mc-block')).filter((o) => o !== el && !el.contains(o)).map((o) => o.getBoundingClientRect()).filter((q) => q.width);
    const collides = () => {
      const c = chrome.getBoundingClientRect();
      const wrap = canvasWrap.getBoundingClientRect();
      if (c.top < wrap.top + 1 || c.bottom > wrap.bottom - 1) return true;
      return others.some((q) => c.left < q.right - 1 && c.right > q.left + 1 && c.top < q.bottom - 1 && c.bottom > q.top + 1);
    };
    if (!collides()) return;
    for (const cls of ['mc-chrome-below', 'mc-chrome-in']) {
      chrome.classList.remove('mc-chrome-in', 'mc-chrome-below');
      chrome.classList.add(cls);
      if (!collides()) return;
    }
    chrome.classList.remove('mc-chrome-below');
    chrome.classList.add('mc-chrome-in'); // nothing fits: cover the block's own corner rather than a neighbour
  }
  let placeRaf = 0;
  const schedulePlace = () => { if (!placeRaf) placeRaf = requestAnimationFrame(() => { placeRaf = 0; placeChrome(); }); };
  canvasWrap.addEventListener('scroll', schedulePlace, { passive: true });

  function destroy() {
    cancelAnimationFrame(placeRaf);
    canvasWrap.removeEventListener('scroll', schedulePlace);
  }

  return { actionBtns, placeChrome, schedulePlace, destroy };
}
export type Chrome = ReturnType<typeof createChrome>;

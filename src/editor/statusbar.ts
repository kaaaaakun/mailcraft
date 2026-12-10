import { findBlock } from '../core/ops.js';
import { h } from './dom.js';
import { BLOCK_LABEL } from './panel.js';
import { canvasItem, revealWithin } from './list-view.js';
import type { EditorCtx } from './context.js';
import type { Selection } from '../core/store.js';

interface Crumb { key: string; label: string; select: Selection | null }

/** Selection path for the current selection: Body › Row n › Column n › Block. Pure (exported for tests). */
export function crumbsFor(ctx: Pick<EditorCtx, 'store' | 't'>): Crumb[] {
  const { store, t } = ctx;
  const d = store.design;
  const s = store.selection;
  const out: Crumb[] = [{ key: 'body', label: t('lvCrumbBody'), select: { kind: 'body' } }];
  if (s.kind === 'row') {
    const i = d.rows.findIndex((r) => r.id === s.id);
    if (i >= 0) out.push({ key: 'row', label: t('lvRowN', { n: i + 1 }), select: { kind: 'row', id: s.id } });
  } else if (s.kind === 'block') {
    const loc = findBlock(d, s.id);
    if (loc) {
      out.push({ key: 'row', label: t('lvRowN', { n: loc.rowIndex + 1 }), select: { kind: 'row', id: loc.row.id } });
      // Columns have no selection or settings of their own (their layout is a row setting): shown, not clickable.
      out.push({ key: 'column', label: t('lvColumnN', { n: loc.columnIndex + 1 }), select: null });
      out.push({ key: 'block', label: t(BLOCK_LABEL[loc.block.type]), select: { kind: 'block', id: s.id } });
    }
  }
  return out;
}

/**
 * Status bar under the canvas with a breadcrumb of the selection. Each crumb selects its level (Body / Row / Block);
 * the last crumb is the current selection (`aria-current`). Keeps keyboard focus on the same level across re-renders.
 */
export function createStatusbar(ctx: EditorCtx, deps: { announce(msg: string): void; /** Shown at the end of the bar (the autosave status). */ extra?(): HTMLElement | null }) {
  const { store, t } = ctx;
  const { canvas } = ctx.dom;
  const el = h('nav', { class: 'mc-statusbar' });

  function go(c: Crumb) {
    if (!c.select) return;
    const s = store.selection;
    const same = s.kind === c.select.kind && (s.kind === 'body' || (c.select.kind !== 'body' && s.id === c.select.id));
    if (same) return;
    store.select(c.select);
    deps.announce(t('annSelected', { name: c.label }));
    if (c.select.kind !== 'body') revealWithin(ctx.dom.canvasWrap, canvasItem(canvas, c.select.id));
  }

  function render() {
    const focusedKey = (el.contains(document.activeElement) && (document.activeElement as HTMLElement).dataset.crumb) || null;
    el.setAttribute('aria-label', t('lvBreadcrumbLabel'));
    const crumbs = crumbsFor(ctx);
    const items = crumbs.map((c, i) => {
      const last = i === crumbs.length - 1;
      const label = document.createTextNode(c.label);
      const inner = c.select
        ? h('button', { type: 'button', class: 'mc-crumb', 'data-crumb': c.key, ...(last ? { 'aria-current': 'location' } : {}), 'on:click': () => go(c) }, label)
        // informational crumb: the explanation is real (visually hidden) text, so screen readers read it, not only a hover tooltip
        : h('span', { class: 'mc-crumb mc-crumb-static', 'data-crumb': c.key, title: t('lvColumnCrumbHint') }, label, h('span', { class: 'mc-vh' }, ` (${t('lvColumnCrumbHint')})`));
      return h('li', {}, i ? h('span', { class: 'mc-crumb-sep', 'aria-hidden': 'true' }, '›') : null, inner);
    });
    const extra = deps.extra?.() ?? null;
    el.replaceChildren(...[h('ol', { class: 'mc-crumbs' }, ...items), extra].filter((x): x is HTMLElement => !!x));
    if (focusedKey) {
      const btns = Array.from(el.querySelectorAll<HTMLElement>('button.mc-crumb'));
      (btns.find((b) => b.dataset.crumb === focusedKey) ?? btns[btns.length - 1])?.focus({ preventScroll: true });
    }
  }

  return { el, render };
}
export type Statusbar = ReturnType<typeof createStatusbar>;

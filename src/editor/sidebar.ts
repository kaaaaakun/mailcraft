import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import type { Palette } from './palette.js';
import type { ListView } from './list-view.js';
import type { RenderScope } from '../core/store.js';
import type { EditorCtx } from './context.js';

type Tab = 'content' | 'rows' | 'list';

/**
 * Left sidebar behind WAI-ARIA tabs: the "add" tools (content tiles / row layouts, independent of the selection) and the
 * list view (outline of the email, list-view.ts). In the compact layout the list view opens as an overlay next to the icon rail
 * (styles/list-view.css) so the canvas keeps its width; it has a close button and closes on Escape.
 */
export function createSidebar(ctx: EditorCtx, deps: { palette: Palette; listView: Pick<ListView, 'el' | 'render' | 'requestRender'> }) {
  const { t } = ctx;
  const { sidebar, root, canvasWrap } = ctx.dom;
  const { renderContentTab, renderRowsTab } = deps.palette;
  let tab: Tab = 'content';

  const selectTab = (k: Tab) => { tab = k; render(); sidebar.querySelector<HTMLElement>(`[data-tab="${k}"]`)?.focus(); };

  function listPanel() {
    const close = h('button', { type: 'button', class: 'mc-lv-close', title: t('lvClose'), 'aria-label': t('lvClose'), 'on:click': () => selectTab('content') }, '×');
    const title = h('strong', { class: 'mc-lv-head-title' });
    title.textContent = t('tabListView');
    return h('div', {
      class: 'mc-panel-inner mc-lv-panel',
      // compact overlay: Escape closes it from anywhere inside (tree, × button, hint); elsewhere the tree handles Escape itself
      'on:keydown': (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || !isOverlay()) return;
        e.preventDefault();
        e.stopPropagation();
        closeList();
      },
    }, h('div', { class: 'mc-lv-head' }, title, close), deps.listView.el);
  }

  function render() {
    sidebar.setAttribute('aria-label', t(tab === 'list' ? 'tabListView' : 'sidebarLabel'));
    sidebar.dataset.activeTab = tab;
    root.classList.toggle('mc-lv-open', tab === 'list'); // styles/list-view.css shifts the compact canvas out from under the overlay
    const tabs: [Tab, IconName, string][] = [['content', 'sparkle', t('tabContent')], ['rows', 'rows', t('tabRows')], ['list', 'ul', t('tabListView')]];
    sidebar.replaceChildren(
      h('div', { class: 'mc-tabs', role: 'tablist', 'aria-orientation': 'horizontal' }, ...tabs.map(([k, ic, label], i) =>
        h('button', {
          type: 'button', role: 'tab', class: 'mc-tab' + (k === tab ? ' on' : ''), title: label, 'aria-selected': String(k === tab), tabindex: k === tab ? '0' : '-1', 'data-tab': k,
          'on:click': () => selectTab(k),
          // WAI-ARIA tabs: arrows move (and activate) the tab, Home/End jump
          'on:keydown': (e: KeyboardEvent) => {
            const n = tabs.length;
            const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
            if (to < 0) return;
            e.preventDefault();
            selectTab(tabs[to][0]);
          },
        }, icon(ic, 20), h('span', {}, label)))),
      h('div', { class: 'mc-panel-scroll', role: 'tabpanel', 'aria-label': tabs.find(([k]) => k === tab)![2] },
        tab === 'content' ? renderContentTab() : tab === 'rows' ? renderRowsTab() : listPanel()));
    if (tab === 'list') deps.listView.render();
  }

  /** Close the list view (compact overlay): back to the Content tab, focus on the List view tab. */
  function closeList() {
    tab = 'content';
    render();
    sidebar.querySelector<HTMLElement>('[data-tab="list"]')?.focus();
  }

  const isOverlay = () => tab === 'list' && root.dataset.layout === 'compact';

  /**
   * Re-render the list view if its tab is open (called after every design / selection change). Text typing (`none`) is coalesced
   * to one rebuild per frame; structural / selection changes rebuild at once (and drop a pending coalesced rebuild).
   */
  const renderList = (scope: RenderScope = 'all') => {
    if (tab !== 'list') return;
    if (scope === 'none') deps.listView.requestRender(); else deps.listView.render();
  };

  // compact overlay: a pointer press on the canvas area closes it (focus is left to the canvas click)
  canvasWrap.addEventListener('pointerdown', () => { if (isOverlay()) { tab = 'content'; render(); } });

  return { render, renderList, closeList };
}
export type Sidebar = ReturnType<typeof createSidebar>;

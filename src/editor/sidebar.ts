import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import type { Palette } from './palette.js';
import type { ListView } from './list-view.js';
import type { EditorCtx } from './context.js';

type Tab = 'content' | 'rows' | 'list';

/**
 * Left sidebar behind WAI-ARIA tabs: the "add" tools (content tiles / row layouts, independent of the selection) and the
 * list view (outline of the email, list-view.ts). In the compact layout the list view opens as an overlay next to the icon rail
 * (styles/list-view.css) so the canvas keeps its width; it has a close button and closes on Escape.
 */
export function createSidebar(ctx: EditorCtx, deps: { palette: Palette; listView: Pick<ListView, 'el' | 'render'> }) {
  const { t } = ctx;
  const { sidebar } = ctx.dom;
  const { renderContentTab, renderRowsTab } = deps.palette;
  let tab: Tab = 'content';

  const selectTab = (k: Tab) => { tab = k; render(); sidebar.querySelector<HTMLElement>(`[data-tab="${k}"]`)?.focus(); };

  function listPanel() {
    const close = h('button', { type: 'button', class: 'mc-lv-close', title: t('lvClose'), 'aria-label': t('lvClose'), 'on:click': () => selectTab('content') }, '×');
    const title = h('strong', { class: 'mc-lv-head-title' });
    title.textContent = t('tabListView');
    return h('div', { class: 'mc-panel-inner mc-lv-panel' }, h('div', { class: 'mc-lv-head' }, title, close), deps.listView.el);
  }

  function render() {
    sidebar.setAttribute('aria-label', t(tab === 'list' ? 'tabListView' : 'sidebarLabel'));
    sidebar.dataset.activeTab = tab;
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

  /** Re-render the list view if its tab is open (called after every design / selection change). */
  const renderList = () => { if (tab === 'list') deps.listView.render(); };

  return { render, renderList, closeList };
}
export type Sidebar = ReturnType<typeof createSidebar>;

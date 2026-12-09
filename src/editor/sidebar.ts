import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import type { Palette } from './palette.js';
import type { EditorCtx } from './context.js';

type Tab = 'content' | 'rows';

/** Left sidebar: the "add" tools (content tiles / row layouts) behind WAI-ARIA tabs. Independent of the selection. */
export function createSidebar(ctx: EditorCtx, deps: { palette: Palette }) {
  const { t } = ctx;
  const { sidebar } = ctx.dom;
  const { renderContentTab, renderRowsTab } = deps.palette;
  let tab: Tab = 'content';

  function render() {
    sidebar.setAttribute('aria-label', t('sidebarLabel'));
    const tabs: [Tab, IconName, string][] = [['content', 'sparkle', t('tabContent')], ['rows', 'rows', t('tabRows')]];
    const selectTab = (k: Tab) => { tab = k; render(); sidebar.querySelector<HTMLElement>(`[data-tab="${k}"]`)?.focus(); };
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
      h('div', { class: 'mc-panel-scroll', role: 'tabpanel', 'aria-label': tabs.find(([k]) => k === tab)![2] }, tab === 'content' ? renderContentTab() : renderRowsTab()));
  }

  return { render };
}
export type Sidebar = ReturnType<typeof createSidebar>;

import { cloneLayout, defaultLayout, mergeLayout, resolveLayout, usesBottomSheet, type MailcraftLayout, type MailcraftLayoutInput, type ResolvedLayout } from './layout.js';
import type { EditorCtx } from './context.js';
import type { DragStartDetail } from './dnd.js';

/**
 * Pane arrangement driven by the editor's own container width (see docs/ARCHITECTURE.md). Pure resolution rules live in layout.ts;
 * this applies them to the DOM (`data-layout`, sidebar visibility, widths) and watches the container with a ResizeObserver.
 * It also switches the properties bottom sheet on / off (`onSheet`, bottom-sheet.ts) and runs the compact palette flyout.
 */
export function createLayoutController(ctx: EditorCtx, deps: { onResize(): void; onSheet?(on: boolean): void }) {
  const { options } = ctx;
  const { root, sidebar, panel } = ctx.dom;
  let layout: MailcraftLayout = mergeLayout(defaultLayout, options.layout);
  let containerWidth = 0;
  let resolved: ResolvedLayout = 'wide';

  function applyLayout(notify: boolean) {
    sidebar.hidden = !layout.sidebars.left;
    panel.hidden = !layout.sidebars.right;
    root.style.setProperty('--mc-left-w', `${layout.leftWidth}px`);
    root.style.setProperty('--mc-right-w', `${layout.rightWidth}px`);
    const next = resolveLayout(layout, containerWidth);
    root.dataset.layout = next;
    if (next !== resolved) { resolved = next; if (notify) options.onLayoutChange?.(next); }
    deps.onSheet?.(usesBottomSheet(layout, next, containerWidth));
    if (layout.paletteFlyout) delete root.dataset.paletteFlyout; else root.dataset.paletteFlyout = 'off';
    if (!flyoutMode()) setFlyout(false);
    syncTabs();
  }

  // ---------- compact: the add palette opens as a flyout beside the tab rail (REQUIREMENTS-design O1) ----------
  // The rail shows only the tabs; Content / Rows open the palette next to it (an overlay, so the canvas keeps its width).
  // It closes on a second press of the open tab, Esc (focus back to the tab), a press outside, after a tile adds something,
  // and when a drag that started from it ends. While a tile is dragged it fades and lets the pointer through to the canvas.
  const flyoutOpen = () => sidebar.dataset.flyout === 'open';
  const flyoutMode = () => resolved === 'compact' && layout.paletteFlyout; // `paletteFlyout: false` keeps the old tile rail
  const isFlyoutTab = (k: string | undefined) => k === 'content' || k === 'rows';
  function syncTabs() {
    for (const tab of Array.from(sidebar.querySelectorAll<HTMLElement>('.mc-tab[data-tab]'))) {
      if (flyoutMode() && isFlyoutTab(tab.dataset.tab)) tab.setAttribute('aria-expanded', String(flyoutOpen() && sidebar.dataset.activeTab === tab.dataset.tab));
      else tab.removeAttribute('aria-expanded');
    }
  }
  function setFlyout(open: boolean, focusTab = false) {
    if (open === flyoutOpen()) return;
    if (open) sidebar.dataset.flyout = 'open'; else { delete sidebar.dataset.flyout; delete sidebar.dataset.passthrough; }
    syncTabs();
    if (focusTab) sidebar.querySelector<HTMLElement>(`.mc-tab[data-tab="${sidebar.dataset.activeTab ?? 'content'}"]`)?.focus();
  }
  const onSidebarClickCapture = (e: Event) => {
    if (!flyoutMode()) return;
    const tab = (e.target as HTMLElement).closest?.<HTMLElement>('.mc-tab[data-tab]');
    if (!tab) return;
    const k = tab.dataset.tab;
    if (!isFlyoutTab(k)) { setFlyout(false); return; }
    setFlyout(!(flyoutOpen() && sidebar.dataset.activeTab === k)); // (the sidebar's own handler then switches the tab)
  };
  const afterAdd = () => {
    setFlyout(false);
    // a tile added something: hand focus to the new selection on the canvas (the tile itself is now hidden)
    queueMicrotask(() => { const sel = root.querySelector<HTMLElement>('.mc-canvas .selected'); if (sel) sel.focus({ preventScroll: true }); });
  };
  const onSidebarClick = (e: Event) => { if (flyoutOpen() && (e.target as HTMLElement).closest?.('.mc-item')) afterAdd(); };
  const onSidebarKeydown = (e: KeyboardEvent) => {
    if (!flyoutOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); setFlyout(false, true); }
    else if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).closest?.('.mc-item')) queueMicrotask(afterAdd);
  };
  const onDocPointerDown = (e: Event) => { if (flyoutOpen() && !sidebar.contains(e.target as Node)) setFlyout(false); };
  // The internal drag lifecycle (dnd.ts: `mc:dragstart` / `mc:dragend` on the root, for mouse HTML5 and touch / pen drags alike).
  // While something is dragged the open flyout fades and lets the pointer through to the canvas under it, so a drop there works
  // (HTML5 hit-testing and the touch path's elementFromPoint both skip it). For an HTML5 drag this is set just after dragstart:
  // turning the drag source's pointer-events off inside its own dragstart makes Chrome abort the drag.
  let passTimer: ReturnType<typeof setTimeout> | undefined;
  const onDragStart = (e: Event) => {
    if (!flyoutOpen()) return;
    clearTimeout(passTimer);
    if ((e as CustomEvent<DragStartDetail>).detail?.input === 'pointer') { sidebar.dataset.passthrough = ''; return; }
    passTimer = setTimeout(() => { if (root.classList.contains('mc-dnd-active') && flyoutOpen()) sidebar.dataset.passthrough = ''; }, 0);
  };
  const onDragEnd = () => { clearTimeout(passTimer); delete sidebar.dataset.passthrough; if (flyoutOpen()) setFlyout(false); };
  root.addEventListener('mc:dragstart', onDragStart);
  sidebar.addEventListener('click', onSidebarClickCapture, true);
  sidebar.addEventListener('click', onSidebarClick);
  sidebar.addEventListener('keydown', onSidebarKeydown);
  document.addEventListener('pointerdown', onDocPointerDown, true);
  root.addEventListener('mc:dragend', onDragEnd);
  // The sidebar re-renders its tabs on every tab switch: keep aria-expanded in sync.
  const tabObserver = typeof MutationObserver !== 'undefined' ? new MutationObserver(syncTabs) : null;
  tabObserver?.observe(sidebar, { childList: true });
  const measure = () => { containerWidth = root.getBoundingClientRect().width || root.clientWidth || 0; };
  const onWindowResize = () => { measure(); applyLayout(true); deps.onResize(); };
  let resizeObserver: ResizeObserver | null = null;
  measure();
  applyLayout(false);
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect?.width;
      containerWidth = typeof w === 'number' ? w : root.clientWidth;
      applyLayout(true);
      deps.onResize();
    });
    resizeObserver.observe(root);
  } else if (typeof window !== 'undefined') {
    window.addEventListener('resize', onWindowResize); // graceful fallback: viewport resize re-measures the container
  }

  return {
    setLayout: (patch: MailcraftLayoutInput) => { layout = mergeLayout(layout, patch); applyLayout(true); },
    getLayout: () => cloneLayout(layout),
    getResolvedLayout: () => resolved,
    /** @internal tests / host chrome: open or close the compact palette flyout. */
    setFlyout: (open: boolean) => { if (flyoutMode()) setFlyout(open); },
    destroy: () => {
      resizeObserver?.disconnect(); window.removeEventListener('resize', onWindowResize);
      tabObserver?.disconnect();
      sidebar.removeEventListener('click', onSidebarClickCapture, true);
      sidebar.removeEventListener('click', onSidebarClick);
      sidebar.removeEventListener('keydown', onSidebarKeydown);
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      root.removeEventListener('mc:dragend', onDragEnd);
      root.removeEventListener('mc:dragstart', onDragStart);
      clearTimeout(passTimer);
      deps.onSheet?.(false);
    },
  };
}

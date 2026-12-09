import { cloneLayout, defaultLayout, mergeLayout, resolveLayout, type MailcraftLayout, type MailcraftLayoutInput, type ResolvedLayout } from './layout.js';
import type { EditorCtx } from './context.js';

/**
 * Pane arrangement driven by the editor's own container width (see docs/ARCHITECTURE.md). Pure resolution rules live in layout.ts;
 * this applies them to the DOM (`data-layout`, sidebar visibility, widths) and watches the container with a ResizeObserver.
 */
export function createLayoutController(ctx: EditorCtx, deps: { onResize(): void }) {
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
  }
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
    destroy: () => { resizeObserver?.disconnect(); window.removeEventListener('resize', onWindowResize); },
  };
}

import { findBlock } from '../core/ops.js';
import { sanitizeRichText } from '../core/sanitize.js';
import { cleanRichHtml, normalizePasted } from './richtext.js';
import type { EditorCtx } from './context.js';

/** In-canvas text editing: locating the contenteditable of a text block, syncing it back to the design, and safe paste. */
export function createTextEditing(ctx: EditorCtx, deps: { syncHistory(): void }) {
  const { store } = ctx;
  const { canvas } = ctx.dom;

  function getEditable(id: string) {
    return canvas.querySelector<HTMLElement>(`[data-editable="${id}"]`);
  }
  function syncText(id: string) {
    const el = getEditable(id);
    if (!el) return;
    const html = cleanRichHtml(sanitizeRichText(el.innerHTML));
    store.change((d) => { const loc = findBlock(d, id); if (loc && loc.block.type === 'text') loc.block.html = html; }, { render: 'none', coalesceKey: `text:${id}` });
    deps.syncHistory();
  }

  /** Paste: never let raw clipboard HTML into the live DOM (iframes etc. would run until the next render). */
  function onPaste(e: ClipboardEvent, editable: HTMLElement) {
    e.preventDefault();
    const cd = e.clipboardData;
    const rawHtml = cd?.getData('text/html') ?? '';
    const text = cd?.getData('text/plain') ?? '';
    let html: string;
    if (rawHtml) {
      const tpl = document.createElement('template');
      tpl.innerHTML = sanitizeRichText(rawHtml);
      normalizePasted(tpl.content);
      html = tpl.innerHTML;
    } else {
      html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>');
    }
    if (!html) return;
    editable.focus();
    if (typeof document.execCommand === 'function' && document.execCommand('insertHTML', false, html)) return; // fires `input` itself
    const sel = window.getSelection();
    const range = sel && sel.rangeCount && editable.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : null;
    const frag = document.createElement('template');
    frag.innerHTML = html;
    const r = range ?? (() => { const x = document.createRange(); x.selectNodeContents(editable); x.collapse(false); return x; })();
    r.deleteContents();
    const last = frag.content.lastChild;
    r.insertNode(frag.content);
    if (last && sel) { const after = document.createRange(); after.setStartAfter(last); after.collapse(true); sel.removeAllRanges(); sel.addRange(after); }
    editable.dispatchEvent(new Event('input', { bubbles: true }));
  }

  return { getEditable, syncText, onPaste };
}
export type TextEditing = ReturnType<typeof createTextEditing>;

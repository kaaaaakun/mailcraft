import { findBlock } from '../core/ops.js';
import { sanitizeRichText } from '../core/sanitize.js';
import type { Block } from '../core/types.js';
import { cleanRichHtml, isEmptyRich, normalizePasted } from './richtext.js';
import type { EditorCtx } from './context.js';

/**
 * Editables on the canvas. Text blocks carry `data-editable` (rich text, the attribute other modules and tests look for);
 * headings carry `data-heading-editable` (plain text: the design stores `heading.text` as a string).
 */
export const EDITABLE_SEL = '[data-editable], [data-heading-editable]';
/** An editable that is currently in edit mode (only the selected block's). */
export const LIVE_EDITABLE_SEL = ':is([data-editable], [data-heading-editable])[contenteditable="true"]';

/** Which block an editable element belongs to. */
export const editableId = (el: HTMLElement): string | null => el.dataset.editable ?? el.dataset.headingEditable ?? null;

/**
 * In-canvas text editing: making text / heading blocks editable, syncing them back to the design, placeholders for empty
 * blocks and safe paste.
 */
// Whitespace runs that contain a line break become one space: the old `\s*[\r\n]+\s*` → " " replace, but linear.
export const oneLine = (ws: string) => (/[\r\n]/.test(ws) ? ' ' : ws);

export interface TextEditingDeps {
  syncHistory(): void;
  /** Called for every live (editable) text / heading element, after text-edit's own listeners: the `/` slash command hooks in here. */
  onLiveEditable?(el: HTMLElement, b: Block): void;
  /** Merge tag chips (merge-tags.ts): decorate rendered editables, serialize them back to tag text, chip-ify pasted HTML. */
  mergeTags?: { decorate(el: HTMLElement): void; serialize(el: HTMLElement): string; pasteHtml(html: string): string };
}

export function createTextEditing(ctx: EditorCtx, deps: TextEditingDeps) {
  const { store, state, t } = ctx;
  const { canvas, panel } = ctx.dom;

  function getEditable(id: string) {
    return canvas.querySelector<HTMLElement>(`[data-editable="${id}"], [data-heading-editable="${id}"]`);
  }

  /** Placeholder state (`data-empty`) of an editable. The text is in `data-placeholder` and drawn by CSS only. */
  function updateEmpty(el: HTMLElement) {
    const empty = isEmptyRich(el);
    el.toggleAttribute('data-empty', empty);
    if (empty) el.setAttribute('aria-placeholder', el.dataset.placeholder ?? ''); else el.removeAttribute('aria-placeholder');
  }

  /** Copy the editable of block `id` (text or heading) into the design. Never re-renders (the DOM already shows it). */
  function syncText(id: string) {
    const el = getEditable(id);
    if (!el) return;
    updateEmpty(el);
    if (el.dataset.headingEditable) {
      const text = (el.textContent ?? '').replace(/[\r\n]+/g, ' ');
      store.change((d) => { const loc = findBlock(d, id); if (loc && loc.block.type === 'heading') loc.block.text = text; }, { render: 'none', coalesceKey: `heading:${id}` });
      // Keep the panel's "Text" field in step (it is not re-rendered for render:'none' changes).
      const field = panel.querySelector<HTMLInputElement>(`[data-heading-text="${id}"]`);
      if (field && field !== document.activeElement) field.value = text;
    } else {
      const html = isEmptyRich(el) ? '' : cleanRichHtml(sanitizeRichText(deps.mergeTags ? deps.mergeTags.serialize(el) : el.innerHTML));
      store.change((d) => { const loc = findBlock(d, id); if (loc && loc.block.type === 'text') loc.block.html = html; }, { render: 'none', coalesceKey: `text:${id}` });
    }
    deps.syncHistory();
  }

  /**
   * Called by the canvas for the content element of every text / heading block. Marks it (id, placeholder) and, for the
   * selected block outside preview, turns on editing.
   */
  function attachEditable(b: Block, el: HTMLElement | null, editable: boolean) {
    if (!el || (b.type !== 'text' && b.type !== 'heading')) return;
    const heading = b.type === 'heading';
    if (heading) el.dataset.headingEditable = b.id; else el.dataset.editable = b.id;
    deps.mergeTags?.decorate(el);
    el.dataset.placeholder = t(heading ? 'phHeading' : 'phText');
    updateEmpty(el);
    if (!editable) return;
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('role', 'textbox');
    el.setAttribute('aria-label', t(heading ? 'blockHeading' : 'blockText'));
    if (!heading) el.setAttribute('aria-multiline', 'true');
    el.spellcheck = true;
    el.addEventListener('input', () => syncText(b.id));
    el.addEventListener('paste', (e) => (heading ? onPastePlain(e, el) : onPaste(e, el)));
    if (heading) {
      // One line of plain text: no paragraphs, no inline formatting (the design has nowhere to store it).
      el.addEventListener('beforeinput', (e) => {
        if (/^(insertParagraph|insertLineBreak|format)/.test(e.inputType)) e.preventDefault();
      });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) e.preventDefault(); });
      el.addEventListener('drop', (e) => e.preventDefault()); // dropped HTML would bring markup into a plain-text field
    }
    deps.onLiveEditable?.(el, b);
    if (state.focusTextId === b.id) { state.focusTextId = null; queueMicrotask(() => el.focus()); }
  }

  function insertHtmlAtCaret(editable: HTMLElement, html: string) {
    editable.focus();
    if (typeof document.execCommand === 'function' && document.execCommand('insertHTML', false, html)) return; // fires `input` itself
    const sel = window.getSelection();
    const range = sel && sel.rangeCount && editable.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : null;
    const frag = document.createElement('template');
    frag.innerHTML = html; // (always sanitized / escaped by the callers)
    const r = range ?? (() => { const x = document.createRange(); x.selectNodeContents(editable); x.collapse(false); return x; })();
    r.deleteContents();
    const last = frag.content.lastChild;
    r.insertNode(frag.content);
    if (last && sel) { const after = document.createRange(); after.setStartAfter(last); after.collapse(true); sel.removeAllRanges(); sel.addRange(after); }
    editable.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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
      html = escapeText(text).replace(/\r?\n/g, '<br>');
    }
    if (!html) return;
    insertHtmlAtCaret(editable, deps.mergeTags ? deps.mergeTags.pasteHtml(html) : html);
  }

  /** Heading paste: plain text only, on one line. */
  function onPastePlain(e: ClipboardEvent, editable: HTMLElement) {
    e.preventDefault();
    const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\s+/g, oneLine);
    if (text) insertHtmlAtCaret(editable, deps.mergeTags ? deps.mergeTags.pasteHtml(escapeText(text)) : escapeText(text));
  }

  return { getEditable, syncText, onPaste, attachEditable, updateEmpty };
}
export type TextEditing = ReturnType<typeof createTextEditing>;

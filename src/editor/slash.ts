import { applyStyles, stylesOf } from '../core/styles.js';
import { blockTakesSiblings } from '../core/lock.js';
import { findBlock, insertBlock, insertRow, removeBlock, removeRow } from '../core/ops.js';
import { sanitizeRichText } from '../core/sanitize.js';
import { createRow } from '../core/defaults.js';
import type { Block } from '../core/types.js';
import type { Actions } from './actions.js';
import type { EditorCtx } from './context.js';
import { itemKey } from './focus.js';
import type { Inserter, InserterItem } from './inserter.js';
import { BLOCK_LABEL } from './panel.js';
import { cleanRichHtml, isEmptyRich } from './richtext.js';

/** Longest text typed after `/` that still counts as a search (past it, the user is just writing). */
const MAX_QUERY = 32;
const BLOCK_TAGS = /^(P|DIV|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|TABLE|TR|TD)$/;

/** Text that never counts as content when deciding whether `/` starts a line (zero-width characters, whitespace). */
const blank = (s: string) => !s.replace(/[\s​‌‍﻿]/g, '');

/**
 * Whether the position (`node`, `offset`) is at the start of a line inside `root`: nothing but whitespace before it back to the
 * start of the editable, a `<br>`, or the start / end of a block element (paragraph, list item ...). Pure DOM, exported for tests.
 */
export function atLineStart(root: Node, node: Node, offset: number): boolean {
  let ctxNode: Node | null;
  let prev: Node | null;
  if (node.nodeType === Node.TEXT_NODE) {
    if (!blank((node.textContent ?? '').slice(0, offset))) return false;
    ctxNode = node.parentNode;
    prev = node.previousSibling;
  } else {
    ctxNode = node;
    prev = node.childNodes[offset - 1] ?? null;
  }
  while (ctxNode) {
    for (; prev; prev = prev.previousSibling) {
      const v = lineState(prev);
      if (v === 'break') return true;
      if (v === 'text') return false;
    }
    // reached the start of ctxNode: the editable itself or a paragraph / list item starts a line; an inline wrapper does not
    if (ctxNode === root || (ctxNode.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.test(ctxNode.nodeName))) return true;
    prev = ctxNode.previousSibling;
    ctxNode = ctxNode.parentNode;
  }
  return false; // not inside root
}
/** What a node right before the position means: a line break (`<br>`, a block, an inline wrapper ending in a break), text, or nothing. */
function lineState(n: Node): 'break' | 'text' | 'empty' {
  if (n.nodeName === 'BR' || (n.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.test(n.nodeName))) return 'break';
  if (n.nodeType === Node.ELEMENT_NODE) {
    const brs = (n as Element).querySelectorAll('br, p, div, li');
    if (brs.length) {
      // an inline wrapper with a line break inside: only what follows the last one is on this line
      const r = document.createRange();
      r.setStartAfter(brs[brs.length - 1]);
      r.setEnd(n, n.childNodes.length);
      return blank(r.toString()) ? 'break' : 'text';
    }
    return blank(n.textContent ?? '') ? 'empty' : 'text';
  }
  if (n.nodeType === Node.TEXT_NODE) return blank(n.textContent ?? '') ? 'empty' : 'text';
  return 'empty';
}

/**
 * After the `/query` text was cut out at `r`: when the command was on a line of its own, that line is now empty. Drop the line
 * (an empty block element such as `<p></p>` / `<div><br></div>`, or one of the `<br>`s around it) so no blank line is left behind.
 * A block that is empty as a whole is left alone (the new item replaces it).
 */
export function dropEmptyLine(el: HTMLElement, r: Range): void {
  const ZW = /\u200b/g;
  const blank = (n: Node) => !(n.textContent ?? '').replace(ZW, '').trim() && !(n instanceof Element && n.querySelector('img'));
  if (blank(el)) return;
  // 1. an emptied block element (Chrome adds <div>s on Enter, others <p>s)
  let n: Node | null = r.startContainer;
  while (n && n !== el && !(n instanceof HTMLElement && /^(P|DIV|LI|H[1-6])$/.test(n.tagName))) n = n.parentNode;
  if (n && n !== el && blank(n)) { (n as HTMLElement).remove(); return; }
  // 2. lines separated by <br>: the caret is between two line ends with nothing else on its line
  const c = r.startContainer;
  const o = r.startOffset;
  let before: Node | null;
  let after: Node | null;
  if (c.nodeType === Node.TEXT_NODE) {
    const s = c.textContent ?? '';
    if (s.slice(0, o).replace(ZW, '').trim() || s.slice(o).replace(ZW, '').trim()) return;
    before = c.previousSibling;
    after = c.nextSibling;
  } else {
    before = c.childNodes[o - 1] ?? null;
    after = c.childNodes[o] ?? null;
  }
  const isBlankText = (x: Node | null) => !!x && x.nodeType === Node.TEXT_NODE && !(x.textContent ?? '').replace(ZW, '').trim();
  while (isBlankText(before)) before = before!.previousSibling;
  while (isBlankText(after)) after = after!.nextSibling;
  const isBr = (x: Node | null): x is HTMLBRElement => x instanceof HTMLBRElement;
  if ((before && !isBr(before)) || (after && !isBr(after))) return; // other content on this line
  if (isBr(before)) before.remove();
  else if (isBr(after)) after.remove();
}

/**
 * The `/` slash command (ROADMAP 1-2). In a text block being edited, typing `/` at the start of a line (or in an empty block) opens
 * the inserter as an inline list at the caret; what follows the `/` filters it live. ↑↓ / Enter (or a click) inserts: an empty
 * block is replaced, otherwise the new item goes right after the block. Esc, deleting the `/`, moving the caret before it, a click
 * elsewhere or leaving the text closes the list and keeps the typed text as it is. IME composition never opens it, and keys used
 * to compose (Enter, arrows) are left to the IME. The editable always stays `role=textbox` (`aria-multiline`): switching roles
 * makes screen readers re-announce the focused field and drops multiline. While the list is open it carries the autocomplete
 * attributes (as Gutenberg / Lexical do): `aria-autocomplete=list`, `aria-expanded=true`, `aria-controls` = the listbox and
 * `aria-activedescendant` = the active option; they are removed when the list closes.
 * The list sits above a phone's soft keyboard (placed against `visualViewport`, inserter.ts).
 */
export function createSlash(ctx: EditorCtx, deps: {
  inserter: Pick<Inserter, 'open' | 'close' | 'isOpen' | 'setQuery' | 'handleKey' | 'controlsId'>;
  actions: Pick<Actions, 'selectBlock' | 'reveal'>;
  announce(msg: string): void;
}) {
  const { store, state, t } = ctx;
  const { inserter, actions } = deps;

  /** The active command: its editable, block and the position of the `/` (a live Range: it follows edits before it). */
  let cur: { el: HTMLElement; id: string; slash: Range } | null = null;

  /** Text between the `/` and the caret, or null when the command no longer applies (the `/` is gone, the caret moved before it ...). */
  function currentQuery(): string | null {
    if (!cur) return null;
    const sel = window.getSelection();
    if (!sel?.rangeCount || !sel.isCollapsed) return null;
    const caret = sel.getRangeAt(0);
    if (!cur.el.contains(caret.startContainer)) return null;
    const r = document.createRange();
    try {
      r.setStart(cur.slash.startContainer, cur.slash.startOffset);
      r.setEnd(caret.startContainer, caret.startOffset);
    } catch { return null; }
    if (r.collapsed) return null; // the caret is at / before the slash
    const text = r.toString();
    if (!text.startsWith('/')) return null;
    const q = text.slice(1);
    if (q.length > MAX_QUERY || /[\r\n]/.test(q) || /^\s/.test(q) || /\s{2}/.test(q)) return null;
    if (r.cloneContents().querySelector?.('br')) return null; // a line break after the slash
    return q;
  }

  function caretRect(): DOMRect | null {
    if (!cur) return null;
    const sel = window.getSelection();
    const r = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : cur.slash.cloneRange();
    let rect = typeof r.getBoundingClientRect === 'function' ? r.getBoundingClientRect() : null;
    if (!rect || (!rect.width && !rect.height)) {
      const s = cur.slash.cloneRange();
      try { s.setEnd(s.startContainer, s.startOffset + 1); } catch { /* keep collapsed */ }
      rect = typeof s.getBoundingClientRect === 'function' ? s.getBoundingClientRect() : null;
    }
    if (!rect || (!rect.width && !rect.height)) rect = cur.el.getBoundingClientRect();
    return rect;
  }

  /** Autocomplete attributes on the (still `role=textbox`) editable while the list is open. */
  function setAutocomplete(el: HTMLElement, on: boolean) {
    if (on) {
      el.setAttribute('aria-autocomplete', 'list');
      el.setAttribute('aria-expanded', 'true');
      el.setAttribute('aria-controls', inserter.controlsId);
    } else {
      el.removeAttribute('aria-autocomplete');
      el.removeAttribute('aria-expanded');
      el.removeAttribute('aria-controls');
      el.removeAttribute('aria-activedescendant');
    }
  }

  /** End the command without touching the text (the inserter is closed by the caller or already closed). */
  function end() {
    if (!cur) return;
    setAutocomplete(cur.el, false);
    cur = null;
  }
  function cancel() {
    if (!cur) return;
    end();
    if (inserter.isOpen()) inserter.close(); // its onCancel finds `cur` already cleared
  }

  function start(el: HTMLElement, id: string, slash: Range) {
    // a content-locked row takes no blocks and its blocks are not replaced: "/" is just text there (content locking)
    if (ctx.options.locking !== 'author' && !blockTakesSiblings(store.design, id)) return;
    if (cur) cancel();
    cur = { el, id, slash };
    const loc = findBlock(store.design, id);
    if (!loc) { cur = null; return; }
    setAutocomplete(el, true);
    inserter.open({ kind: 'col', colId: loc.column.id, index: loc.index + 1 }, {
      query: '', inline: true, focusSearch: false, anchor: caretRect, returnFocus: null,
      onActive: (optId) => { if (!cur) return; if (optId) cur.el.setAttribute('aria-activedescendant', optId); else cur.el.removeAttribute('aria-activedescendant'); },
      insert: (item) => run(item),
      onCancel: () => end(),
    });
  }

  /** Insert `item` for the active command as one undo step: drop the `/query` text, then replace the (now) empty block or insert after it. */
  function run(item: InserterItem) {
    if (!cur) return;
    const { el, id } = cur;
    // remove `/query` from the live text first (the design is updated from it below, in the same undo step)
    const sel = window.getSelection();
    const r = document.createRange();
    try {
      r.setStart(cur.slash.startContainer, cur.slash.startOffset);
      if (sel && sel.rangeCount && el.contains(sel.getRangeAt(0).startContainer)) r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
      else r.setEnd(cur.slash.startContainer, cur.slash.startOffset + 1);
      r.deleteContents();
      dropEmptyLine(el, r);
    } catch { /* the text changed under us: insert after the block */ }
    end();
    const empty = isEmptyRich(el);
    const html = empty ? '' : cleanRichHtml(sanitizeRichText(el.innerHTML));
    const name = item.blockType ? ((BLOCK_LABEL as Record<string, string | undefined>)[item.blockType] ?? item.blockType) : 'rowName'; // a plugin type is resolved by formatLabel
    let newId = '';
    let newBlock: Block | null = null;
    const ok = store.change((d) => {
      const loc = findBlock(d, id);
      if (!loc) return;
      if (loc.block.type === 'text') loc.block.html = html;
      const rowIndex = d.rows.indexOf(loc.row);
      if (item.blockType) {
        const created = ctx.blocks.create(item.blockType, { text: t('defaultText'), heading: t('defaultHeading'), button: t('defaultButton') });
        if (!created) return;
        const block = applyStyles(created, stylesOf(d));
        newBlock = block;
        newId = block.id;
        if (empty) { removeBlock(d, id); insertBlock(d, loc.column.id, loc.index, block); } else insertBlock(d, loc.column.id, loc.index + 1, block);
      } else if (item.ratios || item.rows) {
        // a row layout, or a saved section (inserter item hook `rows()`: fresh copies with new ids)
        const rows = item.ratios ? [createRow(item.ratios)] : item.rows!();
        if (!rows.length) return;
        newId = rows[0].id;
        const alone = loc.row.columns.length === 1 && loc.column.blocks.length === 1;
        let at = rowIndex + 1;
        if (empty && alone) { removeRow(d, loc.row.id); at = rowIndex; } else if (empty) removeBlock(d, id);
        rows.forEach((row, i) => insertRow(d, at + i, row));
      }
    }, { label: item.rows ? item.insertLabel ?? t('histInsertSection', { name: item.label }) : { key: 'histSlashInsert', name } });
    if (!ok || !newId) return; // (refused by a lock: the store told why and put the text back)
    if (newBlock) {
      const b = newBlock as Block;
      if (b.type !== 'text') state.focusOverride = itemKey(b.id); // a text block takes the caret instead (selectBlock)
      actions.selectBlock(b);
    } else {
      state.focusOverride = itemKey(newId);
      store.select({ kind: 'row', id: newId });
    }
    actions.reveal(newId);
    const total = (() => {
      const loc = findBlock(store.design, newId);
      if (loc) return { n: loc.index + 1, total: loc.column.blocks.length };
      const rows = store.design.rows;
      return { n: rows.findIndex((x) => x.id === newId) + 1, total: rows.length };
    })();
    deps.announce(t('annInserted', { name: item.rows ? item.label : item.blockType ? ctx.blocks.name(item.blockType) : t('rowName'), ...total }));
  }

  /** Text blocks only (headings are one plain line; a `/` there is just a character). Called by text-edit for each live editable. */
  /** disarm functions of editables whose IME slash skip is armed (their document listener is removed on destroy) */
  const armed = new Set<() => void>();
  function attach(el: HTMLElement, b: Block) {
    if (b.type !== 'text') return;
    // Old WebKit ends an IME composition with `compositionend` and then a separate `insertText` of the composed text, so a
    // full-width "／" converted to "/" would look typed. A composition whose text has a slash arms a one-shot skip: the very
    // next input is ignored if it inserts exactly "/" or "／". Any other input, or a real (non-IME) key press first, disarms
    // it. So does moving the caret without typing (issue #71: a tap elsewhere, then "/" from a virtual keyboard, keyCode 229):
    // a pointerdown in the editable, leaving it, or a selectionchange that puts the caret anywhere but where the
    // composition ended. The document listener exists only while armed. No timing involved.
    let skipComposedSlash = false;
    let armedAt: { node: Node | null; offset: number } | null = null;
    const onSelectionChange = () => {
      const s = window.getSelection();
      if (!s?.rangeCount || !s.isCollapsed || s.anchorNode !== armedAt?.node || s.anchorOffset !== armedAt.offset) disarm();
    };
    const disarm = () => {
      skipComposedSlash = false;
      armedAt = null;
      document.removeEventListener('selectionchange', onSelectionChange);
      armed.delete(disarm);
    };
    el.addEventListener('compositionend', (e) => {
      disarm();
      if (!/[/／]/.test((e).data ?? '')) return;
      skipComposedSlash = true;
      const s = window.getSelection();
      armedAt = s?.rangeCount ? { node: s.anchorNode, offset: s.anchorOffset } : { node: null, offset: -1 };
      document.addEventListener('selectionchange', onSelectionChange);
      armed.add(disarm);
    });
    el.addEventListener('keydown', (e) => { if (!e.isComposing && e.keyCode !== 229) disarm(); }, true);
    el.addEventListener('pointerdown', disarm);
    el.addEventListener('blur', disarm);
    el.addEventListener('input', (e) => {
      const ie = e;
      const composedSlash = skipComposedSlash && ie.inputType === 'insertText' && (ie.data === '/' || ie.data === '／');
      if (!ie.isComposing) disarm();
      if (cur && cur.el === el) {
        const q = currentQuery();
        if (q === null) cancel(); else inserter.setQuery(q);
        return;
      }
      if (composedSlash || ie.isComposing || ie.inputType !== 'insertText' || ie.data !== '/') return;
      const sel = window.getSelection();
      if (!sel?.rangeCount || !sel.isCollapsed) return;
      const caret = sel.getRangeAt(0);
      const node = caret.startContainer;
      if (node.nodeType !== Node.TEXT_NODE || caret.startOffset < 1 || node.textContent?.[caret.startOffset - 1] !== '/') return;
      if (!atLineStart(el, node, caret.startOffset - 1)) return; // mid-word, a URL, after other text on the line
      const slash = document.createRange();
      slash.setStart(node, caret.startOffset - 1);
      slash.collapse(true);
      start(el, b.id, slash);
    });
    el.addEventListener('keydown', (e) => {
      if (!cur || cur.el !== el || !inserter.isOpen()) return;
      if (e.isComposing || e.keyCode === 229) return; // the IME owns Enter / arrows while composing
      if (e.key === 'Tab') { cancel(); return; }
      if (inserter.handleKey(e)) { e.preventDefault(); e.stopPropagation(); }
    });
    // the caret moved before the slash / out of the command (click, arrow keys that the list did not use)
    el.addEventListener('keyup', () => { if (cur && cur.el === el && currentQuery() === null) cancel(); });
    el.addEventListener('blur', () => { if (cur && cur.el === el) cancel(); });
  }

  return { attach, cancel, isActive: () => !!cur, destroy: () => { cancel(); for (const d of [...armed]) d(); } };
}
export type Slash = ReturnType<typeof createSlash>;

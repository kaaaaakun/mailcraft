import { applyMergeTagSamples, mergeTagDelims, mergeTagPattern, resolveMergeTags, type MergeTagsInput, type MergeTagSyntax, type ResolvedMergeTag } from '../core/merge-tags.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { foldSearch } from './inserter.js';
import { LIVE_EDITABLE_SEL } from './text-edit.js';
import type { EditorCtx } from './context.js';
import type { TextToolbarItem } from './text-toolbar.js';

/** A merge tag chip on the canvas. The design never contains it: it stores the tag's plain text (see core/merge-tags.ts). */
export const CHIP_SEL = 'span[data-merge-tag]';

/** Full-width ASCII (U+FF01-FF5E, e.g. `｛｛` typed with a Japanese IME) -> half-width, same length. */
const half = (s: string) => s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

interface PickerOpts {
  /** `typed`: opened by typing the opening delimiter, focus stays in the text. `search`: a search box takes focus. */
  mode: 'typed' | 'search';
  anchor(): DOMRect | null;
  onPick(tag: ResolvedMergeTag): void;
  /** Esc / Tab / click outside (`refocus` false for a click elsewhere). */
  onCancel(refocus: boolean): void;
  /** Element that owns the list for assistive tech (the editable in `typed` mode, the opener button in `search` mode). */
  owner: HTMLElement;
}

/**
 * Merge tags in the editor (6-1): chips on the canvas, the picker (from the text toolbar's `{ }` button, from typing the
 * opening delimiter such as `{{`, and from the `{ }` buttons next to panel fields) and sample values for the preview.
 */
export function createMergeTags(ctx: EditorCtx, deps: { getEditable(id: string): HTMLElement | null; announce(message: string): void }) {
  const { canvas, root } = ctx.dom;
  const t = (k: Parameters<EditorCtx['t']>[0], p?: Record<string, string | number>) => ctx.t(k, p);
  let tags: ResolvedMergeTag[] = [];
  let delims = mergeTagDelims();
  let re = /$^/g;

  function configure(input: MergeTagsInput | undefined, syntax?: MergeTagSyntax) {
    tags = resolveMergeTags(input, syntax);
    delims = mergeTagDelims(syntax);
    re = mergeTagPattern(tags, syntax);
    close();
  }

  // ---------------------------------------------------------------- chips
  function chipEl(doc: Document, value: string): HTMLElement {
    const tag = tags.find((x) => x.value === value);
    const s = doc.createElement('span');
    s.className = 'mc-mt';
    s.setAttribute('contenteditable', 'false');
    s.setAttribute('data-merge-tag', value); // (setAttribute / textContent only: a tag value never becomes markup)
    const label = tag ? t('mtChip', { name: tag.name }) : value;
    s.setAttribute('title', label);
    // read as one unit with the friendly name ("Merge tag: First name"), not as the braces / pipes of the raw tag text
    s.setAttribute('role', 'img');
    s.setAttribute('aria-label', label);
    s.textContent = value;
    return s;
  }

  /** Turn every merge tag in the text under `el` into a chip (after each canvas render, and for pasted HTML). */
  function decorate(el: Node) {
    const doc = el.ownerDocument ?? document;
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest(CHIP_SEL)) nodes.push(n as Text);
    for (const node of nodes) {
      const text = node.data;
      re.lastIndex = 0;
      let last = 0;
      let m: RegExpExecArray | null;
      const parts: (string | Node)[] = [];
      while ((m = re.exec(text))) {
        if (!m[0]) { re.lastIndex++; continue; }
        if (m.index > last) parts.push(text.slice(last, m.index));
        parts.push(chipEl(doc, m[0]));
        last = m.index + m[0].length;
      }
      if (!parts.length) continue;
      if (last < text.length) parts.push(text.slice(last));
      node.replaceWith(...parts);
    }
  }

  /** HTML of an editable with its chips turned back into plain tag text (what the design stores). */
  function serialize(el: HTMLElement): string {
    if (!el.querySelector(CHIP_SEL)) return el.innerHTML;
    const c = el.cloneNode(true) as HTMLElement;
    c.querySelectorAll(CHIP_SEL).forEach((ch) => ch.replaceWith(ch.getAttribute('data-merge-tag') ?? ch.textContent ?? ''));
    return c.innerHTML;
  }

  /** Already sanitized / escaped HTML about to be pasted: its merge tags become chips right away. */
  function pasteHtml(html: string): string {
    const tpl = document.createElement('template');
    tpl.innerHTML = html; // (sanitized / escaped by the caller)
    decorate(tpl.content);
    return tpl.innerHTML;
  }

  /** Put a chip in place of `range` inside `el`, caret after it, and sync the design (via the editable's `input`). */
  function insertChip(el: HTMLElement, range: Range, tag: ResolvedMergeTag) {
    el.focus({ preventScroll: true });
    range.deleteContents();
    const chip = chipEl(document, tag.value);
    range.insertNode(chip);
    // a text node after the chip so the caret has somewhere to go (at the end of a line it would otherwise jump)
    if (!chip.nextSibling || chip.nextSibling.nodeType !== 3) chip.after(document.createTextNode(''));
    const sel = window.getSelection();
    const after = document.createRange();
    after.setStart(chip.nextSibling!, 0);
    after.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(after);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    deps.announce(t('mtInserted', { name: tag.name }));
  }

  // ---------------------------------------------------------------- picker
  let seq = 0;
  const listId = `mc-mt-list-${Math.random().toString(36).slice(2, 8)}`;
  const input = h('input', {
    type: 'text', class: 'mc-mt-search', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'true', 'aria-controls': listId,
    autocomplete: 'off', spellcheck: 'false',
  });
  const list = h('div', { class: 'mc-mt-list', role: 'listbox', id: listId });
  const empty = h('p', { class: 'mc-mt-empty', role: 'status' });
  const pop = h('div', { class: 'mc-mt-pop', hidden: true }, input, list, empty);
  root.append(pop);
  let cur: PickerOpts | null = null;
  let ownedAutocomplete = false;
  let results: ResolvedMergeTag[] = [];
  let active = 0;
  /** Typed mode: where the opening delimiter starts. */
  let typed: { el: HTMLElement; node: Text; start: number } | null = null;

  /** Every word of the query must match the name, the tag or a group (width / case / kana folded); name prefixes rank first. */
  function filter(q: string): ResolvedMergeTag[] {
    const words = q.trim().split(/\s+/).map(foldSearch).filter(Boolean);
    if (!words.length) return tags.slice();
    const scored = tags.map((tag, i) => {
      const name = foldSearch(tag.name);
      const value = foldSearch(tag.value);
      const groups = tag.group.map(foldSearch);
      let s = 0;
      for (const w of words) {
        const one = name.startsWith(w) ? 4 : name.includes(w) ? 3 : value.includes(w) ? 2 : groups.some((g) => g.includes(w)) ? 1 : 0;
        if (!one) return { tag, s: 0, i };
        s += one;
      }
      return { tag, s, i };
    });
    return scored.filter((x) => x.s).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.tag);
  }

  const optId = (i: number) => `${listId}-o${i}`;
  function renderList(q: string) {
    results = filter(q);
    active = Math.min(active, Math.max(0, results.length - 1));
    const kids: Node[] = [];
    let group: HTMLElement | null = null;
    let groupKey = '';
    results.forEach((tag, i) => {
      const opt = h('div', {
        class: 'mc-mt-opt', role: 'option', id: optId(i), 'aria-selected': String(i === active), 'data-mt-value': tag.value,
        'on:mousedown': (e: Event) => e.preventDefault(), // keep focus (and the caret) where it is
        'on:click': () => pick(tag),
        'on:mousemove': () => { if (active !== i) { active = i; markActive(); } },
      }, h('span', { class: 'mc-mt-name' }, tag.name), h('code', { class: 'mc-mt-val' }, tag.value));
      const key = tag.group.join(' › ');
      if (key && !q) { // grouped while browsing; flat (best match first) while searching
        if (key !== groupKey) {
          groupKey = key;
          group = h('div', { role: 'group', class: 'mc-mt-group', 'aria-label': key }, h('div', { class: 'mc-mt-ghead', 'aria-hidden': 'true' }, key));
          kids.push(group);
        }
        group!.append(opt);
      } else {
        groupKey = '';
        group = null;
        if (key) opt.append(h('span', { class: 'mc-mt-gpath' }, key));
        kids.push(opt);
      }
    });
    list.replaceChildren(...kids);
    empty.textContent = results.length ? '' : t('mtNone');
    empty.hidden = !!results.length;
    markActive();
  }

  function markActive() {
    list.querySelectorAll('[role="option"]').forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
    const id = results.length ? optId(active) : '';
    const owner = cur?.mode === 'search' ? input : cur?.owner;
    if (id) owner?.setAttribute('aria-activedescendant', id); else owner?.removeAttribute('aria-activedescendant');
    document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
  }

  function place() {
    if (!cur) return;
    const r = cur.anchor();
    if (!r) return;
    pop.style.left = '0px';
    pop.style.top = '0px';
    const w = pop.offsetWidth;
    const ht = pop.offsetHeight;
    let top = r.bottom + 6;
    if (top + ht > window.innerHeight - 8 && r.top - 6 - ht > 8) top = r.top - 6 - ht;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(Math.max(8, top))}px`;
  }

  function openPicker(o: PickerOpts, q = '') {
    close();
    cur = o;
    seq++;
    active = 0;
    const search = o.mode === 'search';
    pop.dataset.mode = o.mode;
    input.hidden = !search;
    input.value = q;
    input.placeholder = t('mtSearch');
    input.setAttribute('aria-label', t('mtSearch'));
    list.setAttribute('aria-label', t('mtList'));
    if (search) { pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', t('mtInsert')); }
    else {
      pop.removeAttribute('role'); pop.removeAttribute('aria-label');
      // textbox with autocomplete (same pattern as the slash list): remember what was there to put it back on close
      ownedAutocomplete = !o.owner.hasAttribute('aria-autocomplete');
      if (ownedAutocomplete) o.owner.setAttribute('aria-autocomplete', 'list');
      o.owner.setAttribute('aria-controls', listId);
    }
    o.owner.setAttribute('aria-expanded', 'true');
    renderList(q);
    pop.hidden = false;
    place();
    if (search) input.focus({ preventScroll: true });
  }

  function close() {
    if (!cur) return;
    const o = cur;
    cur = null;
    typed = null;
    pop.hidden = true;
    pop.removeAttribute('role');
    if (o.mode === 'search') {
      o.owner.setAttribute('aria-expanded', 'false');
      o.owner.removeAttribute('aria-activedescendant');
      return;
    }
    // Typed mode: the editable is shared with the slash list — only clear what still points at this picker.
    if (o.owner.getAttribute('aria-controls') === listId) {
      o.owner.removeAttribute('aria-controls');
      o.owner.removeAttribute('aria-expanded');
      if (o.owner.getAttribute('aria-activedescendant')?.startsWith(`${listId}-`)) o.owner.removeAttribute('aria-activedescendant');
    }
    if (ownedAutocomplete && o.owner.getAttribute('aria-controls') === null) o.owner.removeAttribute('aria-autocomplete');
    ownedAutocomplete = false;
  }
  function cancel(refocus: boolean) { const o = cur; close(); o?.onCancel(refocus); }
  function pick(tag: ResolvedMergeTag) { const o = cur; if (!o) return; o.onPick(tag); close(); }

  /** Keys while the picker is open (typed mode: from the editable; search mode: from the search box). True when handled. */
  function onKey(e: KeyboardEvent): boolean {
    if (!cur || e.isComposing || e.keyCode === 229) return false;
    const n = results.length;
    const search = cur.mode === 'search';
    if (e.altKey || e.ctrlKey || e.metaKey) {
      // Alt+F10 (to the text toolbar) leaves the editable: close the list first, keeping what was typed. Other modified keys
      // (Alt/Ctrl/⌘+arrows: word / line moves, editor shortcuts) never move the option and are left to the editable.
      if (!search && e.key === 'F10') close();
      return false;
    }
    switch (e.key) {
      case 'ArrowDown': if (!n) return false; active = (active + 1) % n; markActive(); return true;
      case 'ArrowUp': if (!n) return false; active = (active - 1 + n) % n; markActive(); return true;
      case 'PageDown': if (!n) return false; active = Math.min(n - 1, active + 8); markActive(); return true;
      case 'PageUp': if (!n) return false; active = Math.max(0, active - 8); markActive(); return true;
      case 'Home': case 'End': if (!search || !n || input.value) return false; active = e.key === 'Home' ? 0 : n - 1; markActive(); return true;
      case 'Enter': case 'Tab':
        if (n && !(e.key === 'Tab' && search && e.shiftKey)) { pick(results[active]); return true; }
        if (search) { cancel(true); return e.key === 'Enter' || e.key === 'Tab'; }
        close();
        return false;
      case 'Escape': cancel(true); return true;
      default: return false;
    }
  }

  input.addEventListener('input', () => { active = 0; renderList(input.value); place(); });
  input.addEventListener('keydown', (e) => { if (onKey(e)) { e.preventDefault(); e.stopPropagation(); } else e.stopPropagation(); /* never the editor shortcuts */ });
  pop.addEventListener('click', (e) => e.stopPropagation()); // (a click on the canvas area deselects)

  // ---------------------------------------------------------------- typed trigger (`{{` in a text / heading)
  function caretContext(): { el: HTMLElement; node: Text; offset: number } | null {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return null;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== 3) return null;
    const el = node.parentElement?.closest<HTMLElement>(LIVE_EDITABLE_SEL);
    if (!el || !canvas.contains(el)) return null;
    return { el, node: node as Text, offset: sel.anchorOffset };
  }

  function caretRect(): DOMRect | null {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    if (typeof r.getClientRects !== 'function') return null;
    const rects = r.getClientRects();
    if (rects.length) return rects[rects.length - 1];
    const b = r.getBoundingClientRect();
    return b.width || b.height ? b : typed?.el.getBoundingClientRect() ?? null;
  }

  /** After typing / deleting in an editable: open on a freshly typed opening delimiter, else follow / end the query. */
  function checkTyped(justTyped: boolean) {
    if (!tags.length) return;
    const c = caretContext();
    if (cur?.mode === 'typed' && typed) {
      if (cur.owner.getAttribute('aria-controls') !== listId) { close(); return; } // the slash list took over
      const before = c && c.node === typed.node ? half(c.node.data.slice(0, c.offset)) : null;
      const q = before !== null && c!.offset >= typed.start + delims.open.length && before.slice(typed.start, typed.start + delims.open.length) === delims.open
        ? before.slice(typed.start + delims.open.length) : null;
      if (q === null || q.length > 40 || /\n/.test(q) || q.includes(delims.close)) { close(); return; }
      if (justTyped || q !== input.value) { input.value = q; active = 0; renderList(q); }
      place();
      return;
    }
    if (!justTyped || !c) return;
    // Only one list at a time: while the slash list is open on this text (it owns aria-controls), `{{` is just text.
    if (c.el.getAttribute('aria-expanded') === 'true' && c.el.hasAttribute('aria-controls')) return;
    const before = half(c.node.data.slice(0, c.offset));
    if (!before.endsWith(delims.open)) return;
    const start = c.offset - delims.open.length;
    // `%%x%%`: the same delimiter also closes a tag; an odd number of earlier ones means this one closes
    if (delims.open === delims.close && before.slice(0, start).split(delims.open).length % 2 === 0) return;
    typed = { el: c.el, node: c.node, start };
    const t0 = typed;
    openPicker({
      mode: 'typed', owner: c.el, anchor: caretRect,
      onPick: (tag) => {
        const now = caretContext();
        const r = document.createRange();
        r.setStart(t0.node, Math.min(t0.start, t0.node.length));
        if (now && now.node === t0.node) r.setEnd(now.node, now.offset); else r.setEnd(t0.node, t0.node.length);
        insertChip(t0.el, r, tag);
      },
      onCancel: () => {},
    });
    typed = t0; // (openPicker -> close() reset it)
  }

  const onInput = (e: Event) => {
    if ((e as InputEvent).isComposing) return;
    const type = (e as InputEvent).inputType ?? '';
    checkTyped(type === 'insertText' || type === 'insertCompositionText' || type === 'insertReplacementText');
  };
  const onCompEnd = () => queueMicrotask(() => checkTyped(true)); // IME: the committed text is in the DOM after compositionend
  const onKeydown = (e: KeyboardEvent) => {
    if (cur?.mode !== 'typed') return;
    if (onKey(e)) { e.preventDefault(); e.stopPropagation(); }
  };
  const onSelection = () => { if (cur?.mode === 'typed') checkTyped(false); };
  const onDocDown = (e: Event) => { if (cur && !pop.contains(e.target as Node) && e.target !== cur.owner && !(cur.mode === 'typed' && cur.owner.contains(e.target as Node))) cancel(false); };
  const onScroll = () => { if (cur) place(); };
  /**
   * A click on a chip in a live editable puts the caret right after it (or before it, on its left half), like Gutenberg /
   * Lexical inline atoms: the browser alone would select inside it or put the caret at the start of the block, and a
   * double-click would select the tag's text (the next key then did nothing).
   */
  const onChipDown = (e: MouseEvent) => {
    const chip = (e.target as Element | null)?.closest?.<HTMLElement>(CHIP_SEL);
    const el = chip?.parentElement?.closest<HTMLElement>(LIVE_EDITABLE_SEL);
    if (!chip || !el || !canvas.contains(el) || e.button !== 0) return;
    e.preventDefault();
    const r = chip.getBoundingClientRect();
    const before = r.width > 0 && e.clientX < r.left + r.width / 2;
    let side = before ? chip.previousSibling : chip.nextSibling;
    if (!side || side.nodeType !== 3) {
      side = document.createTextNode('');
      if (before) chip.before(side); else chip.after(side);
    }
    const range = document.createRange();
    range.setStart(side, before ? (side as Text).length : 0);
    range.collapse(true);
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };
  canvas.addEventListener('input', onInput);
  canvas.addEventListener('mousedown', onChipDown);
  canvas.addEventListener('compositionend', onCompEnd);
  canvas.addEventListener('keydown', onKeydown, true); // before the text toolbar / editor shortcuts
  document.addEventListener('selectionchange', onSelection);
  document.addEventListener('pointerdown', onDocDown, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onScroll);

  // ---------------------------------------------------------------- entry points
  /** The text toolbar's `{ }` button (text and heading blocks; hidden while there are no merge tags). */
  const toolbarItem: TextToolbarItem = {
    id: 'merge-tag',
    get label() { return t('mtInsert'); },
    icon: 'braces',
    get types() { return tags.length ? (['text', 'heading'] as ('text' | 'heading')[]) : []; },
    run({ blockId, anchor, range }) {
      const el = deps.getEditable(blockId);
      if (!el) return;
      const saved = range && el.contains(range.commonAncestorContainer) ? range.cloneRange() : null;
      const restore = () => {
        el.focus({ preventScroll: true });
        const sel = window.getSelection();
        const r = saved ?? (() => { const x = document.createRange(); x.selectNodeContents(el); x.collapse(false); return x; })();
        sel?.removeAllRanges();
        sel?.addRange(r);
        return r;
      };
      openPicker({
        mode: 'search', owner: anchor,
        // the button while the text toolbar shows it; it hides once focus moves to the search box -> the selection / the text
        anchor: () => {
          if (anchor.isConnected && anchor.offsetParent) return anchor.getBoundingClientRect();
          const r = saved && typeof saved.getBoundingClientRect === 'function' ? saved.getBoundingClientRect() : null;
          return r && (r.width || r.height) ? r : el.getBoundingClientRect();
        },
        onPick: (tag) => insertChip(el, restore(), tag),
        onCancel: (refocus) => { if (refocus) restore(); },
      });
    },
  };

  /** `{ }` button for a panel text field (button label, link URL, preheader ...): inserts the tag text at the caret. */
  function inputButton(field: HTMLInputElement | HTMLTextAreaElement): HTMLElement | null {
    if (!tags.length) return null;
    const b = h('button', {
      type: 'button', class: 'mc-mt-ins', title: t('mtInsert'), 'aria-label': t('mtInsert'), 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
    }, icon('braces', 15));
    b.addEventListener('click', (e) => {
      e.preventDefault(); // (inside a <label>: do not also focus the input)
      if (cur?.owner === b) { cancel(true); return; }
      const s = field.selectionStart ?? field.value.length;
      const end = field.selectionEnd ?? s;
      openPicker({
        mode: 'search', owner: b, anchor: () => b.getBoundingClientRect(),
        onPick: (tag) => {
          field.focus();
          // a field with a length limit (panel.ts `limitText`): a tag that does not fit is not inserted (never half of it, #115)
          const max = Number(field.dataset.maxlength) || 0;
          if (max > 0 && field.value.length - (end - s) + tag.value.length > max) {
            field.setSelectionRange(s, end);
            const msg = t('mtNoRoom', { name: tag.name, max });
            deps.announce(msg);
            field.dispatchEvent(new CustomEvent('mc-noroom', { detail: msg })); // shown under the field (panel.ts)
            return;
          }
          field.setRangeText(tag.value, s, end, 'end');
          field.dispatchEvent(new Event('input', { bubbles: true }));
          deps.announce(t('mtInserted', { name: tag.name }));
        },
        onCancel: (refocus) => { if (refocus) b.focus(); },
      });
    });
    return b;
  }

  /** Preview helpers: tags replaced by their samples (null when no tag has a sample). */
  function samples(): { html(s: string): string; text(s: string): string } | null {
    if (!tags.some((x) => x.sample !== undefined)) return null;
    const byLen = [...tags].filter((x) => x.sample !== undefined).sort((a, b) => b.value.length - a.value.length);
    return {
      html: (s) => applyMergeTagSamples(s, tags),
      text: (s) => byLen.reduce((acc, x) => acc.split(x.value).join(x.sample!), s),
    };
  }

  function destroy() {
    close();
    canvas.removeEventListener('input', onInput);
    canvas.removeEventListener('mousedown', onChipDown);
    canvas.removeEventListener('compositionend', onCompEnd);
    canvas.removeEventListener('keydown', onKeydown, true);
    document.removeEventListener('selectionchange', onSelection);
    document.removeEventListener('pointerdown', onDocDown, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onScroll);
    pop.remove();
  }

  configure(ctx.options.mergeTags, ctx.options.mergeTagSyntax);

  return {
    configure, decorate, serialize, pasteHtml, insertChip, toolbarItem, inputButton, samples, close, destroy,
    get tags() { return tags; },
    get picker() { return { open: !!cur, mode: cur?.mode ?? null, results: results.map((x) => x.value), active, seq }; },
  };
}
export type MergeTags = ReturnType<typeof createMergeTags>;

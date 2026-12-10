import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createMemorySectionsAdapter, createSampleDesign, type EditorInstance } from '../src';
import { getStarterPattern, starterPatterns } from '../src/templates';
import { atLineStart, dropEmptyLine } from '../src/editor/slash';
import { visibleViewport } from '../src/editor/inserter';

// ---------------------------------------------------------------- pure: where a `/` starts a command
describe('atLineStart', () => {
  /** Build an editable from html with a `|` marking the position, return whether it is at a line start. */
  const at = (html: string) => {
    const root = document.createElement('div');
    root.innerHTML = html.replace('|', '<i data-m></i>');
    const m = root.querySelector('[data-m]')!;
    const parent = m.parentNode!;
    const idx = Array.from(parent.childNodes).indexOf(m);
    const prev = m.previousSibling;
    m.remove();
    // the position: end of the previous text node when there is one, else an element offset
    if (prev && prev.nodeType === Node.TEXT_NODE && prev.isConnected) return atLineStart(root, prev, prev.textContent!.length);
    return atLineStart(root, parent, idx);
  };
  it('the start of an empty editable, or after whitespace only', () => {
    expect(at('|')).toBe(true);
    expect(at('  |')).toBe(true);
    expect(at('​|')).toBe(true);
  });
  it('after a line break or at the start of a paragraph / list item', () => {
    expect(at('Hello<br>|')).toBe(true);
    expect(at('<p>Hello</p><p>|</p>')).toBe(true);
    expect(at('<ul><li>a</li><li>|</li></ul>')).toBe(true);
    expect(at('<b>Hi<br></b>|')).toBe(true);
    expect(at('<p>Hello</p>|')).toBe(true);
  });
  it('never mid-word, after a URL or after other text on the line', () => {
    expect(at('a|')).toBe(false);
    expect(at('https:|')).toBe(false);
    expect(at('and |')).toBe(false);
    expect(at('<b>bold</b>|')).toBe(false);
    expect(at('<p>x<a href="#">link</a>|</p>')).toBe(false);
  });
});

// ---------------------------------------------------------------- in the editor
let host: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
const pop = () => host.querySelector('.mc-ins-pop');
const blocks = () => ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
const mount = (opts: Parameters<typeof createEditor>[1] = {}) => { ed = createEditor(host, { locale: 'en', design: createSampleDesign(), ...opts }); };

beforeEach(() => { host = document.createElement('div'); document.body.append(host); });
afterEach(() => { ed?.destroy(); host.remove(); document.body.innerHTML = ''; });

/** Select the first text block and return its live editable, emptied (or with `html`). */
async function editText(html = '') {
  const blk = Array.from(host.querySelectorAll<HTMLElement>('.mc-block')).find((b) => b.querySelector('[data-editable]'))!;
  blk.click();
  await Promise.resolve();
  const el = q('.mc-block.selected [data-editable]');
  el.innerHTML = html;
  el.focus();
  return el;
}
/** Put the caret at the end of the editable's last text node (or inside it when empty). */
function caretToEnd(el: HTMLElement) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) last = n as Text;
  const r = document.createRange();
  if (last) r.setStart(last, last.length); else r.setStart(el, el.childNodes.length);
  r.collapse(true);
  const s = getSelection()!;
  s.removeAllRanges();
  s.addRange(r);
}
/** Type `text` at the caret like the browser does: change the text node, move the caret, fire `input` (insertText). */
function typeText(el: HTMLElement, text: string, init: Partial<InputEventInit> = {}) {
  for (const ch of text) {
    const s = getSelection()!;
    let r = s.getRangeAt(0);
    let node = r.startContainer;
    let off = r.startOffset;
    if (node.nodeType !== Node.TEXT_NODE) {
      const tn = document.createTextNode('');
      node.insertBefore(tn, node.childNodes[off] ?? null);
      node = tn; off = 0;
    }
    (node as Text).insertData(off, ch);
    r = document.createRange(); r.setStart(node, off + 1); r.collapse(true);
    s.removeAllRanges(); s.addRange(r);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch, ...init }));
  }
}
function backspace(el: HTMLElement) {
  const s = getSelection()!;
  const r = s.getRangeAt(0);
  const node = r.startContainer as Text;
  node.deleteData(r.startOffset - 1, 1);
  const nr = document.createRange(); nr.setStart(node, r.startOffset - 1 < 0 ? 0 : r.startOffset); nr.collapse(true);
  s.removeAllRanges(); s.addRange(nr);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
}
const key = (el: HTMLElement, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
};
const opts = () => Array.from(host.querySelectorAll('.mc-ins-opt')).map((o) => o.getAttribute('data-ins-item'));

describe('slash command', () => {
  it('opens an inline list for "/" in an empty text block; the editable stays a multiline textbox with autocomplete attributes', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/');
    expect(pop()).not.toBeNull();
    expect(pop()!.classList.contains('mc-ins-inline')).toBe(true);
    expect(pop()!.classList.contains('mc-ins-sheet')).toBe(false);
    expect(opts()).toHaveLength(15); // blocks + row layouts
    expect(el.getAttribute('role')).toBe('textbox'); // never switched to combobox (screen readers would re-announce the field)
    expect(el.getAttribute('aria-multiline')).toBe('true');
    expect(el.getAttribute('aria-autocomplete')).toBe('list');
    expect(el.getAttribute('aria-expanded')).toBe('true');
    expect(el.hasAttribute('aria-haspopup')).toBe(false);
    expect(document.getElementById(el.getAttribute('aria-controls')!)!.getAttribute('role')).toBe('listbox'); // the listbox, not a tabpanel
    expect(pop()!.hasAttribute('role')).toBe(false); // an inline listbox popup, not a dialog
    expect(pop()!.querySelector('[role=tabpanel], [role=dialog]')).toBeNull();
    expect(el.getAttribute('aria-activedescendant')).toBe(host.querySelector('.mc-ins-opt.on')!.id);
    expect(document.activeElement).toBe(el); // focus stays in the text
  });

  it('filters live as you type, arrows move the active option (also for aria-activedescendant)', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/he');
    expect(opts()[0]).toBe('block:heading');
    typeText(el, 'zzq');
    expect(opts()).toHaveLength(0); // no results: still open, says so
    expect(pop()!.textContent).toMatch(/Nothing matches/);
    for (let i = 0; i < 3; i++) backspace(el);
    expect(opts()[0]).toBe('block:heading');
    backspace(el); backspace(el); // back to "/" alone: everything listed
    expect(opts()).toHaveLength(15);
    const before = el.getAttribute('aria-activedescendant');
    expect(key(el, 'ArrowDown').defaultPrevented).toBe(true);
    expect(el.getAttribute('aria-activedescendant')).not.toBe(before);
  });

  it('is a one-column list (icon, label, hint): Down moves to the next option, Left / Right stay with the caret', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/');
    expect(host.querySelector('.mc-ins-grid')).toBeNull();
    expect(host.querySelectorAll('.mc-ins-list1').length).toBe(2); // blocks, row layouts
    const first = host.querySelector('.mc-ins-opt')!;
    expect(first.classList.contains('mc-ins-opt-row')).toBe(true);
    expect(first.querySelector('.mc-ins-opt-label')!.textContent).toBe('Text');
    expect(first.querySelector('.mc-ins-opt-hint')!.textContent).toBe('Paragraphs of text');
    const ids = Array.from(host.querySelectorAll('.mc-ins-opt')).map((o) => o.id);
    expect(el.getAttribute('aria-activedescendant')).toBe(ids[0]);
    key(el, 'ArrowDown');
    expect(el.getAttribute('aria-activedescendant')).toBe(ids[1]); // not ids[3] as in the 3-column grid
    for (const k of ['ArrowRight', 'ArrowLeft']) expect(key(el, k).defaultPrevented, k).toBe(false);
    expect(el.getAttribute('aria-activedescendant')).toBe(ids[1]);
    for (let i = 0; i < 6; i++) key(el, 'ArrowDown');
    expect(el.getAttribute('aria-activedescendant')).toBe(ids[7]); // crosses into the row layouts
  });

  it('Enter replaces an empty block with the chosen one, as one labeled undo step', async () => {
    mount();
    const el = await editText();
    const id = q('.mc-block.selected').dataset.id!;
    const n = blocks().length;
    caretToEnd(el);
    typeText(el, '/butt');
    const enter = key(el, 'Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(pop()).toBeNull();
    expect(blocks()).toHaveLength(n); // replaced, not added
    expect(blocks().some((b) => b.id === id)).toBe(false);
    const sel = q('.mc-block.selected').dataset.id!;
    expect(blocks().find((b) => b.id === sel)!.type).toBe('button');
    const h = ed.getHistory();
    expect(h.entries[h.index - 1].label).toBe('Insert button with /');
    expect(q('.mc-live').textContent).toMatch(/Button added/);
    ed.undo();
    expect(blocks().some((b) => b.id === id)).toBe(true);
  });

  it('on a later line of a block with text: inserts after the block and keeps the text (without the /query)', async () => {
    mount();
    const el = await editText('Hello<br>');
    const id = q('.mc-block.selected').dataset.id!;
    caretToEnd(el);
    // the caret after the <br>
    const r = document.createRange(); r.setStart(el, el.childNodes.length); r.collapse(true);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
    typeText(el, '/div');
    expect(pop()).not.toBeNull();
    key(el, 'Enter');
    const all = blocks();
    const i = all.findIndex((b) => b.id === id);
    expect(all[i + 1].type).toBe('divider');
    const html = (all[i] as { html: string }).html;
    expect(html).toContain('Hello');
    expect(html).not.toContain('/div');
  });

  it('a row layout from the list goes after the block\'s row; replacing a lone empty block replaces its row', async () => {
    mount();
    const el = await editText();
    const id = q('.mc-block.selected').dataset.id!;
    const rows0 = ed.getDesign().rows.length;
    const rowIdx = ed.getDesign().rows.findIndex((r) => r.columns.some((c) => c.blocks.some((b) => b.id === id)));
    const alone = ed.getDesign().rows[rowIdx].columns.length === 1 && ed.getDesign().rows[rowIdx].columns[0].blocks.length === 1;
    caretToEnd(el);
    typeText(el, '/3 col');
    expect(opts()[0]).toBe('row:1:1:1');
    key(el, 'Enter');
    const rows = ed.getDesign().rows;
    expect(blocks().some((b) => b.id === id)).toBe(false);
    expect(rows.length).toBe(alone ? rows0 : rows0 + 1);
    expect(rows[alone ? rowIdx : rowIdx + 1].ratios).toEqual([1, 1, 1]);
  });

  it('Esc closes and leaves the typed text; the key does not reach the editor (selection kept)', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/ima');
    const docKeys: string[] = [];
    const spy = (e: KeyboardEvent) => docKeys.push(e.key);
    document.addEventListener('keydown', spy);
    expect(key(el, 'Escape').defaultPrevented).toBe(true);
    document.removeEventListener('keydown', spy);
    expect(docKeys).toEqual([]);
    expect(pop()).toBeNull();
    expect(el.textContent).toBe('/ima');
    expect(el.getAttribute('role')).toBe('textbox'); // list closed: the autocomplete attributes are gone
    expect(el.hasAttribute('aria-expanded')).toBe(false);
    expect(el.hasAttribute('aria-autocomplete')).toBe(false);
    expect(el.hasAttribute('aria-controls')).toBe(false);
    expect(el.hasAttribute('aria-haspopup')).toBe(false);
    expect(el.hasAttribute('aria-activedescendant')).toBe(false);
    expect(q('.mc-block.selected')).not.toBeNull();
  });

  it('deleting the "/" (Backspace past it) closes; text stays', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/h');
    backspace(el);
    expect(pop()).not.toBeNull(); // still "/"
    backspace(el);
    expect(pop()).toBeNull();
    expect(el.textContent).toBe('');
  });

  it('blur closes without touching the text', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/te');
    el.dispatchEvent(new FocusEvent('blur'));
    expect(pop()).toBeNull();
    expect(el.textContent).toBe('/te');
  });

  it('a space right after "/", a line break or a long text ends it (just writing)', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/ ');
    expect(pop()).toBeNull();
    el.textContent = '';
    caretToEnd(el);
    typeText(el, '/' + 'x'.repeat(33));
    expect(pop()).toBeNull();
  });

  it('never opens mid-word, in a URL or after text on the same line', async () => {
    mount();
    for (const pre of ['a', 'https:', 'and ', 'see http://x.test']) {
      const el = await editText();
      caretToEnd(el);
      typeText(el, pre + '/');
      expect(pop(), pre).toBeNull();
    }
  });

  it('IME: composition input never opens it, and keys while composing go to the IME', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/', { isComposing: true });
    expect(pop()).toBeNull();
    el.textContent = '';
    caretToEnd(el);
    typeText(el, '／'); // full-width solidus (committed by an IME) is a character, not a command
    expect(pop()).toBeNull();
    el.textContent = '';
    caretToEnd(el);
    typeText(el, '/');
    expect(pop()).not.toBeNull();
    typeText(el, 'みだし', { inputType: 'insertCompositionText', isComposing: true } as Partial<InputEventInit>); // the query follows the composition
    expect(opts()[0]).toBe('block:heading');
    const n = blocks().length;
    const enter = key(el, 'Enter', { isComposing: true }); // confirms the composition only
    expect(enter.defaultPrevented).toBe(false);
    expect(pop()).not.toBeNull();
    expect(blocks()).toHaveLength(n);
    key(el, 'Enter', { keyCode: 229 } as KeyboardEventInit);
    expect(pop()).not.toBeNull();
    key(el, 'Enter');
    expect(pop()).toBeNull();
    expect(blocks().find((b) => b.id === q('.mc-block.selected').dataset.id)!.type).toBe('heading');
  });

  it('Japanese UI: Japanese query, labels and hints', async () => {
    mount({ locale: 'ja' });
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/がぞう');
    expect(opts()[0]).toBe('block:image');
    expect(host.querySelector('.mc-ins-opt-hint')!.textContent).toBe('写真やバナー(リンク可)');
    key(el, 'Enter');
    const h = ed.getHistory();
    expect(h.entries[h.index - 1].label).toBe('/ で画像を挿入');
  });

  it('headings never open it (one plain line; "/" is a character)', async () => {
    mount();
    const blk = Array.from(host.querySelectorAll<HTMLElement>('.mc-block')).find((b) => b.querySelector('[data-heading-editable]'))!;
    blk.click();
    await Promise.resolve();
    const el = q('.mc-block.selected [data-heading-editable]');
    el.textContent = '';
    el.focus();
    caretToEnd(el);
    typeText(el, '/');
    expect(pop()).toBeNull();
  });

  it('the query is rendered as text only; a click on an option inserts like Enter', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/<img src=x onerror=1>');
    expect(pop()!.querySelector('img')).toBeNull(); // the query is shown as text only
    expect(pop()!.textContent).toContain('<img src=x onerror=1>');
    key(el, 'Escape');
    el.textContent = '';
    caretToEnd(el);
    typeText(el, '/sp');
    (host.querySelector('.mc-ins-opt[data-ins-item="block:spacer"]') as HTMLElement).click();
    expect(blocks().find((b) => b.id === q('.mc-block.selected').dataset.id)!.type).toBe('spacer');
  });
});

describe('dropEmptyLine (a /command on a line of its own leaves no blank line)', () => {
  /** `html` with a `|` where the `/query` was cut out; returns the editable's HTML after the cleanup. */
  function run(html: string): string {
    const el = document.createElement('div');
    el.innerHTML = html.replace('|', '<i id="c"></i>');
    const c = el.querySelector('#c')!;
    const parent = c.parentNode!;
    const idx = Array.prototype.indexOf.call(parent.childNodes, c);
    c.remove();
    parent.normalize();
    const r = document.createRange();
    const prev = parent.childNodes[idx - 1];
    if (prev && prev.nodeType === Node.TEXT_NODE) r.setStart(prev, prev.textContent!.length);
    else r.setStart(parent, idx);
    dropEmptyLine(el, r);
    return el.innerHTML;
  }
  it.each([
    ['<p>Hello</p><p>|</p>', '<p>Hello</p>'],
    ['<div>Hello</div><div>|<br></div>', '<div>Hello</div>'],
    ['<p>|</p><p>World</p>', '<p>World</p>'],
    ['Hello<br>|', 'Hello'],
    ['Hello<br>|<br>World', 'Hello<br>World'],
    ['|<br>World', 'World'],
    ['<ul><li>a</li><li>|</li></ul>', '<ul><li>a</li></ul>'],
  ])('%s -> %s', (html, out) => { expect(run(html)).toBe(out); });
  it.each([
    ['<p>Hello |</p>'], // text before it on the line
    ['Hello <b>x</b>|'],
    ['<p>|</p>'], // the whole block is empty: it is replaced as a whole
    ['|'],
  ])('keeps %s', (html) => { const before = html.replace('|', ''); expect(run(html)).toBe(before); });

  it.each([
    ['Hello<br>', (el: HTMLElement) => [el, el.childNodes.length] as const], // Safari / Firefox: Enter inserts a <br>
    ['<div>Hello</div><div><br></div>', (el: HTMLElement) => [el.lastChild!, 0] as const], // Chrome: Enter adds a <div>
    ['<p>Hello</p><p></p>', (el: HTMLElement) => [el.lastChild!, 0] as const],
  ])('in the editor: %s + "/divid" Enter -> the text block keeps just "Hello"', async (html, caret) => {
    mount();
    const el = await editText();
    el.innerHTML = html;
    const [node, off] = caret(el);
    const s = getSelection()!;
    const r = document.createRange(); r.setStart(node, off); r.collapse(true);
    s.removeAllRanges(); s.addRange(r);
    typeText(el, '/divid');
    expect(pop()).not.toBeNull();
    key(el, 'Enter');
    const blocks = ed.getDesign().rows.flatMap((x) => x.columns.flatMap((c) => c.blocks));
    const i = blocks.findIndex((b) => b.type === 'divider');
    const text = blocks[i - 1] as { type: string; html: string };
    expect(text.type).toBe('text');
    expect(text.html.replace(/<\/?(p|div)>/g, '')).toBe('Hello'); // no trailing <br> / empty line
  });

  // Deterministic (no clock): the skip is armed by compositionend and consumed by the next input.
  for (const data of ['/', '／', 'あ/']) {
    it(`IME: the insertText right after compositionend (old WebKit) does not open the list (composed ${JSON.stringify(data)})`, async () => {
      mount();
      const el = await editText();
      caretToEnd(el);
      el.dispatchEvent(new CompositionEvent('compositionend', { data, bubbles: true }));
      typeText(el, '/');
      expect(pop()).toBeNull();
      // the skip is one-shot: the next typed "/" at a line start opens the list
      typeText(el, ' ');
      backspace(el); backspace(el);
      typeText(el, '/');
      expect(pop()).not.toBeNull();
    });
  }
  it('IME: a composition without a slash, or a real key press after it, does not swallow a typed "/"', async () => {
    mount();
    const el = await editText();
    caretToEnd(el);
    el.dispatchEvent(new CompositionEvent('compositionend', { data: 'あ', bubbles: true }));
    typeText(el, '/');
    expect(pop()).not.toBeNull();
    key(el, 'Escape');
    backspace(el);
    el.dispatchEvent(new CompositionEvent('compositionend', { data: '／', bubbles: true }));
    key(el, '/'); // a physical key press: the user typed it
    typeText(el, '/');
    expect(pop()).not.toBeNull();
  });

  // issue #71: moving the caret without typing (tap, then "/" from a virtual keyboard = keyCode 229) disarms the skip.
  const caretAt = (node: Node, offset: number) => { const r = document.createRange(); r.setStart(node, offset); r.collapse(true); const s = getSelection()!; s.removeAllRanges(); s.addRange(r); };
  /** "ab" with a slash composition confirmed at its end, then the caret moved to the line start (no input). */
  async function armedThenMoved() {
    mount();
    const el = await editText('ab');
    const tn = el.firstChild!;
    caretAt(tn, 2);
    el.dispatchEvent(new CompositionEvent('compositionend', { data: 'a/', bubbles: true }));
    caretAt(tn, 0);
    return { el, tn };
  }
  it('IME (#71): a pointerdown in the editable disarms the one-shot skip', async () => {
    const { el } = await armedThenMoved();
    el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    typeText(el, '/', { isComposing: false });
    expect(pop()).not.toBeNull();
  });
  it('IME (#71): a selectionchange away from where the composition ended disarms it', async () => {
    const { el } = await armedThenMoved();
    document.dispatchEvent(new Event('selectionchange'));
    typeText(el, '/');
    expect(pop()).not.toBeNull();
  });
  it('IME (#71): leaving the editable disarms it', async () => {
    const { el } = await armedThenMoved();
    el.dispatchEvent(new FocusEvent('blur'));
    typeText(el, '/');
    expect(pop()).not.toBeNull();
  });
  it('IME (#71): without a caret move it stays armed (a selectionchange at the same place keeps it; old WebKit)', async () => {
    mount();
    const el = await editText('ab');
    const tn = el.firstChild!;
    caretAt(tn, 0);
    el.dispatchEvent(new CompositionEvent('compositionend', { data: '／', bubbles: true }));
    document.dispatchEvent(new Event('selectionchange'));
    typeText(el, '/');
    expect(pop()).toBeNull();
    // and no listener is left behind once consumed
    const spy = vi.spyOn(document, 'removeEventListener');
    el.dispatchEvent(new Event('pointerdown'));
    expect(spy).toHaveBeenCalledWith('selectionchange', expect.any(Function));
    spy.mockRestore();
  });
  it('IME (#71): destroy() while armed removes the document listener', async () => {
    mount();
    const el = await editText('ab');
    caretAt(el.firstChild!, 2);
    const add = vi.spyOn(document, 'addEventListener');
    el.dispatchEvent(new CompositionEvent('compositionend', { data: '／', bubbles: true }));
    const listener = add.mock.calls.find((c) => c[0] === 'selectionchange')?.[1];
    add.mockRestore();
    expect(listener).toBeTypeOf('function');
    const spy = vi.spyOn(document, 'removeEventListener');
    ed.destroy();
    expect(spy).toHaveBeenCalledWith('selectionchange', listener);
    spy.mockRestore();
  });
});

describe('visibleViewport', () => {
  afterEach(() => { delete (window as { visualViewport?: unknown }).visualViewport; });
  it('uses visualViewport when there is one (the soft keyboard shrinks only it)', () => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: Object.assign(new EventTarget(), { offsetTop: 30, offsetLeft: 0, width: 390, height: 400 }) });
    const v = visibleViewport();
    expect(v.top).toBe(30);
    expect(v.bottom).toBe(430);
    expect(v.layoutH).toBe(window.innerHeight);
  });
  it('falls back to the layout viewport', () => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined });
    expect(visibleViewport()).toMatchObject({ top: 0, bottom: window.innerHeight });
  });
  it('the inline list is placed above the keyboard and follows visualViewport resizes; listeners go on close', async () => {
    const vv = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, width: 1024, height: 768 });
    const add = vi.spyOn(vv, 'addEventListener');
    const rem = vi.spyOn(vv, 'removeEventListener');
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    mount();
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/');
    expect(add.mock.calls.map((c) => c[0]).sort()).toEqual(['resize', 'scroll']);
    key(el, 'Escape');
    expect(rem.mock.calls.map((c) => c[0]).sort()).toEqual(['resize', 'scroll']);
    expect(rem.mock.calls.map((c) => c[1])).toEqual(add.mock.calls.map((c) => c[1]));
  });
});

// PR #100 review M1: sections and patterns are ranked together while searching, so a saved section that only partly
// matches ("Superhero sale") does not take Enter from the exact pattern ("Hero")
describe('slash: weak-match section vs exact pattern', () => {
  it('"/hero" highlights the Hero pattern and Enter inserts it', async () => {
    const sections = createMemorySectionsAdapter({ initial: [{ id: 'sh', name: 'Superhero sale', rows: structuredClone(createSampleDesign().rows.slice(0, 1)) }] });
    mount({ patterns: starterPatterns, sections });
    for (let i = 0; i < 4; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    const rows0 = ed.getDesign().rows.length;
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/hero');
    const ids = opts();
    expect(ids).toContain('section:sh');
    expect(ids.indexOf('pattern:hero')).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf('pattern:hero')).toBeLessThan(ids.indexOf('section:sh'));
    expect(q('.mc-ins-opt.on').getAttribute('data-ins-item')).toBe('pattern:hero');
    key(el, 'Enter');
    // the Hero pattern's own heading is in the design (a section would have added copies of the sample rows instead)
    const heading = getStarterPattern('hero')!.create().flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.type === 'heading') as { text: string } | undefined;
    expect(heading).toBeDefined();
    expect(JSON.stringify(ed.getDesign())).toContain(JSON.stringify(heading!.text).slice(1, -1));
    expect(ed.getDesign().rows.length).toBeGreaterThanOrEqual(rows0);
  });
});

// PR #100 re-review B1 / m1: the inline list is one column; the arrow keys visit every item in the shown (merged) order,
// and a bare "/" keeps My sections apart with its heading
describe('slash: sections and patterns mixed', () => {
  it('"/fe" (section, pattern, section): ArrowDown / ArrowUp visit every item in the shown order', async () => {
    const rows = () => structuredClone(createSampleDesign().rows.slice(0, 1));
    const sections = createMemorySectionsAdapter({ initial: [{ id: 'fe', name: 'Fe', rows: rows() }, { id: 'cof', name: 'Coffee', rows: rows() }] });
    mount({ patterns: starterPatterns, sections });
    await new Promise((r) => setTimeout(r, 0));
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/fe');
    const ids = opts();
    // a pattern between the two sections (score order: exact "Fe", "Features" word start, "Coffee" inside a word)
    expect(ids.indexOf('section:fe')).toBe(0);
    expect(ids.indexOf('pattern:features-3')).toBeGreaterThan(0);
    expect(ids.indexOf('section:cof')).toBeGreaterThan(ids.indexOf('pattern:features-3'));
    const seen = [q('.mc-ins-opt.on').getAttribute('data-ins-item')];
    for (let i = 1; i < ids.length; i++) { key(el, 'ArrowDown'); seen.push(q('.mc-ins-opt.on').getAttribute('data-ins-item')); }
    expect(seen).toEqual(ids);
    for (let i = ids.length - 2; i >= 0; i--) { key(el, 'ArrowUp'); expect(q('.mc-ins-opt.on').getAttribute('data-ins-item')).toBe(ids[i]); }
  });
  it('a bare "/" keeps My sections as its own group with its heading', async () => {
    const sections = createMemorySectionsAdapter({ initial: [{ id: 'sh', name: 'Superhero sale', rows: structuredClone(createSampleDesign().rows.slice(0, 1)) }] });
    mount({ patterns: starterPatterns, sections });
    await new Promise((r) => setTimeout(r, 0));
    const el = await editText();
    caretToEnd(el);
    typeText(el, '/');
    const heads = Array.from(host.querySelectorAll('.mc-ins-group')).map((g) => g.textContent);
    expect(opts()).toContain('section:sh');
    expect(heads).toContain('My sections');
    expect(heads).not.toContain('Patterns & my sections');
  });
});

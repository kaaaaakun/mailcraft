import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEditor, mailcraft, type EditorInstance } from '../src';
import { createDesign } from '../src/core/defaults';
import { blockSnippet, buildTree, plainText, truncate } from '../src/editor/list-view';
import type { Design } from '../src/core/types';
import { destroyLiveEditors } from './setup/editor-registry';

afterEach(destroyLiveEditors); // editors left alive keep timers that can fire after the jsdom teardown

/** jsdom has no DragEvent / layout: plain events; getBoundingClientRect() is all zeros, so clientY<0 = "before", >0 = "after". */
function fire(el: Element, type: string, clientY = 0) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { clientY, dataTransfer: { setData() {}, setDragImage() {}, effectAllowed: '', dropEffect: '' } });
  el.dispatchEvent(e);
  return e;
}
const key = (el: Element, k: string, opts: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
  el.dispatchEvent(e);
  return e;
};

/** Two rows: [1 column: heading "Hello", text "<p>Welcome to <b>our</b> shop</p>"], [2 columns: button "Buy" | (empty)]. */
function design(): Design {
  const d = createDesign();
  const pad = { top: 0, right: 0, bottom: 0, left: 0 };
  d.rows = [
    { id: 'r1', ratios: [1], backgroundColor: '', padding: pad, stackOnMobile: true, columns: [{ id: 'c1', blocks: [
      { id: 'h1', type: 'heading', text: 'Hello', level: 1, color: '#000', fontSize: 24, align: 'left', padding: pad },
      { id: 't1', type: 'text', html: '<p>Welcome to <b>our</b> shop</p>', color: '#000', fontSize: 14, lineHeight: 1.5, align: 'left', padding: pad },
    ] }] },
    { id: 'r2', ratios: [1, 1], backgroundColor: '', padding: pad, stackOnMobile: true, columns: [
      { id: 'c2', blocks: [{ id: 'b1', type: 'button', text: 'Buy', href: 'https://example.com', backgroundColor: '#00f', color: '#fff', borderRadius: 4, fontSize: 14, innerPaddingY: 10, innerPaddingX: 20, align: 'center', padding: pad }] },
      { id: 'c3', blocks: [] },
    ] },
  ];
  return d;
}

describe('list view helpers', () => {
  it('plainText strips markup, scripts and styles; never executes anything', () => {
    (window as any).__pwned = false;
    expect(plainText('<p>Hi <b>there</b></p><p>you</p>')).toBe('Hi there you');
    expect(plainText('<style>p{color:red}</style><script>window.__pwned=true</script>ok<img src=x onerror="window.__pwned=true">')).toBe('ok');
    expect((window as any).__pwned).toBe(false);
    expect(plainText('')).toBe('');
  });

  it('truncate adds an ellipsis only when needed', () => {
    expect(truncate('short')).toBe('short');
    expect(truncate('x'.repeat(60))).toHaveLength(40);
    expect(truncate('x'.repeat(60)).endsWith('…')).toBe(true);
  });

  it('blockSnippet gives readable content per block type', () => {
    const d = design();
    expect(blockSnippet(d.rows[0].columns[0].blocks[1])).toBe('Welcome to our shop');
    expect(blockSnippet(d.rows[1].columns[0].blocks[0])).toBe('Buy');
    const pad = { top: 0, right: 0, bottom: 0, left: 0 };
    expect(blockSnippet({ id: 'i', type: 'image', src: 'https://cdn.example.com/a/hero%20shot.png', alt: '', href: '', widthPercent: 100, align: 'center', padding: pad })).toBe('hero shot.png');
    expect(blockSnippet({ id: 'i', type: 'image', src: 'data:image/png;base64,AAA', alt: '', href: '', widthPercent: 100, align: 'center', padding: pad })).toBe('');
    expect(blockSnippet({ id: 's', type: 'spacer', height: 24, padding: pad })).toBe('24px');
    expect(blockSnippet({ id: 'd', type: 'divider', color: '#000', thickness: 1, padding: pad })).toBe('');
  });

  it('buildTree mirrors rows -> columns -> blocks', () => {
    const t = buildTree(design());
    expect(t.map((n) => n.id)).toEqual(['r1', 'r2']);
    expect(t[1].children.map((n) => [n.kind, n.id, n.level])).toEqual([['column', 'c2', 2], ['column', 'c3', 2]]);
    expect(t[0].children[0].children.map((n) => n.id)).toEqual(['h1', 't1']);
  });
});

describe('list view in the editor', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  beforeEach(() => {
    document.body.replaceChildren();
    el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { design: design(), locale: 'en' });
    el.querySelector<HTMLElement>('[data-tab="list"]')!.click();
  });

  const node = (id: string) => el.querySelector<HTMLElement>(`.mc-lv [data-id="${id}"]`)!;
  const tree = () => el.querySelector<HTMLElement>('[role=tree]')!;
  const selected = () => el.querySelector<HTMLElement>('.mc-canvas .selected')?.dataset.id ?? null;

  it('is a third sidebar tab with a WAI-ARIA tree and readable names', () => {
    expect(el.querySelector('[data-tab="list"]')!.getAttribute('aria-selected')).toBe('true');
    expect(tree().getAttribute('aria-label')).toBe('Email structure');
    const items = Array.from(el.querySelectorAll<HTMLElement>('[role=treeitem]'));
    expect(items.map((i) => i.dataset.id)).toEqual(['r1', 'c1', 'h1', 't1', 'r2', 'c2', 'b1', 'c3']);
    expect(node('r1').getAttribute('aria-label')).toBe('Row 1, 1 column');
    expect(node('r2').getAttribute('aria-label')).toBe('Row 2, 2 columns');
    expect(node('t1').getAttribute('aria-label')).toBe('Text: Welcome to our shop');
    expect(node('c3').getAttribute('aria-label')).toBe('Column 2, empty');
    expect(node('t1').getAttribute('aria-level')).toBe('3');
    expect(node('r2').getAttribute('aria-posinset')).toBe('2');
    expect(node('r2').getAttribute('aria-setsize')).toBe('2');
    expect(node('r1').getAttribute('aria-expanded')).toBe('true');
    expect(node('c3').hasAttribute('aria-expanded')).toBe(false); // empty column is a leaf
    // exactly one tab stop
    expect(items.filter((i) => i.tabIndex === 0)).toHaveLength(1);
  });

  it('renders hostile block content as inert text only', () => {
    const d = design();
    const b = d.rows[0].columns[0].blocks[0];
    if (b.type === 'heading') b.text = '<img src=x onerror=alert(1)>Hi';
    d.rows[0].columns[0].blocks.push({ id: 'x1', type: 'html', html: '<b onclick="alert(1)">bold</b><script>alert(2)</script>', padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    ed.loadDesign(d);
    const lv = el.querySelector('.mc-lv')!;
    expect(lv.querySelector('img, script, b')).toBeNull();
    expect(lv.innerHTML).not.toContain('onerror');
    expect(lv.innerHTML).not.toContain('onclick');
    expect(node('x1').getAttribute('aria-label')).toBe('HTML: bold');
  });

  it('click selects on the canvas; canvas selection syncs back to the tree', () => {
    node('t1').click();
    expect(selected()).toBe('t1');
    expect(node('t1').getAttribute('aria-selected')).toBe('true');
    expect(node('t1').classList.contains('selected')).toBe(true);
    // the other way: select on the canvas
    el.querySelector<HTMLElement>('.mc-canvas .mc-block[data-id="b1"]')!.click();
    expect(node('b1').getAttribute('aria-selected')).toBe('true');
    expect(node('t1').getAttribute('aria-selected')).toBe('false');
    expect(node('b1').tabIndex).toBe(0);
    // a canvas selection inside a collapsed row expands it
    node('r1').querySelector<HTMLElement>('.mc-lv-toggle')!.click();
    expect(node('r1').getAttribute('aria-expanded')).toBe('false');
    el.querySelector<HTMLElement>('.mc-canvas .mc-block[data-id="h1"]')!.click();
    expect(node('r1').getAttribute('aria-expanded')).toBe('true');
    // clicking a row node selects the row; a column node does not change the selection
    node('r2').click();
    expect(selected()).toBe('r2');
    node('c2').click();
    expect(selected()).toBe('r2');
  });

  it('keyboard: arrows / Home / End move focus, Right/Left expand and collapse, Enter selects', () => {
    node('r1').focus();
    key(document.activeElement!, 'ArrowDown');
    expect((document.activeElement as HTMLElement).dataset.id).toBe('c1');
    key(document.activeElement!, 'ArrowDown');
    expect((document.activeElement as HTMLElement).dataset.id).toBe('h1');
    key(document.activeElement!, 'ArrowLeft'); // leaf -> parent
    expect((document.activeElement as HTMLElement).dataset.id).toBe('c1');
    key(document.activeElement!, 'ArrowLeft'); // collapse
    expect(node('c1').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(node('c1'));
    key(document.activeElement!, 'ArrowDown'); // skips hidden children
    expect((document.activeElement as HTMLElement).dataset.id).toBe('r2');
    key(document.activeElement!, 'ArrowUp');
    key(document.activeElement!, 'ArrowRight'); // expand
    expect(node('c1').getAttribute('aria-expanded')).toBe('true');
    key(document.activeElement!, 'ArrowRight'); // first child
    expect((document.activeElement as HTMLElement).dataset.id).toBe('h1');
    key(document.activeElement!, 'End');
    expect((document.activeElement as HTMLElement).dataset.id).toBe('c3');
    key(document.activeElement!, 'Home');
    expect((document.activeElement as HTMLElement).dataset.id).toBe('r1');
    // arrows only move focus; Enter selects and keeps focus in the tree
    key(document.activeElement!, 'ArrowDown'); key(document.activeElement!, 'ArrowDown'); key(document.activeElement!, 'ArrowDown');
    expect(selected()).toBeNull();
    key(document.activeElement!, 'Enter');
    expect(selected()).toBe('t1');
    expect(document.activeElement).toBe(node('t1'));
    expect(Array.from(el.querySelectorAll<HTMLElement>('[role=treeitem]')).filter((i) => i.tabIndex === 0)).toEqual([node('t1')]);
    // Escape clears the selection without leaving the tree
    key(document.activeElement!, 'Escape');
    expect(selected()).toBeNull();
    expect(document.activeElement).toBe(node('t1'));
  });

  it('Alt+Shift+Up/Down moves the focused block / row; one undo step each; no-op at the edges', () => {
    node('t1').focus();
    key(node('t1'), 'ArrowUp', { altKey: true, shiftKey: true });
    expect(ed.getDesign().rows[0].columns[0].blocks.map((b) => b.id)).toEqual(['t1', 'h1']);
    expect(document.activeElement).toBe(node('t1')); // focus follows the moved node
    key(node('t1'), 'ArrowUp', { altKey: true, shiftKey: true }); // already first: nothing, no history entry
    ed.undo();
    expect(ed.getDesign().rows[0].columns[0].blocks.map((b) => b.id)).toEqual(['h1', 't1']);
    node('r2').focus();
    key(node('r2'), 'ArrowUp', { altKey: true, shiftKey: true });
    expect(ed.getDesign().rows.map((r) => r.id)).toEqual(['r2', 'r1']);
    expect(node('r2').getAttribute('aria-posinset')).toBe('1');
    ed.undo();
    expect(ed.getDesign().rows.map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('drag reorders inside the tree (block between columns, into an empty column, rows) and undo restores', () => {
    fire(node('t1'), 'dragstart');
    const over = fire(node('b1').querySelector('.mc-lv-line')!, 'dragover', -1);
    expect(over.defaultPrevented).toBe(true);
    expect(node('b1').dataset.drop).toBe('before');
    fire(node('b1'), 'drop', -1);
    expect(ed.getDesign().rows[1].columns[0].blocks.map((b) => b.id)).toEqual(['t1', 'b1']);
    expect(selected()).toBe('t1');
    expect(el.querySelector('[data-drop]')).toBeNull();
    // into the empty column
    fire(node('b1'), 'dragstart');
    fire(node('c3'), 'dragover', 1);
    expect(node('c3').dataset.drop).toBe('inside');
    fire(node('c3'), 'drop', 1);
    expect(ed.getDesign().rows[1].columns[1].blocks.map((b) => b.id)).toEqual(['b1']);
    // rows: drop row 2 before row 1 (hovering a descendant of row 1 targets row 1)
    fire(node('r2'), 'dragstart');
    fire(node('h1'), 'dragover', -1);
    expect(node('r1').dataset.drop).toBe('before');
    fire(node('h1'), 'drop', -1);
    expect(ed.getDesign().rows.map((r) => r.id)).toEqual(['r2', 'r1']);
    ed.undo(); ed.undo(); ed.undo();
    expect(ed.getDesign()).toEqual(createEditor(document.createElement('div'), { design: design() }).getDesign());
  });

  it('rejects drops onto the dragged item itself or its descendants, and columns are not draggable', () => {
    fire(node('r1'), 'dragstart');
    const e = fire(node('t1'), 'dragover', 1);
    expect(e.defaultPrevented).toBe(false);
    fire(node('t1'), 'drop', 1);
    expect(ed.getDesign().rows.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(node('c1').getAttribute('draggable')).toBeNull();
  });

  it('updates names when the design changes (typing in the text block)', () => {
    ed.loadDesign((() => { const d = design(); const b = d.rows[0].columns[0].blocks[1]; if (b.type === 'text') b.html = '<p>Changed</p>'; return d; })());
    expect(node('t1').getAttribute('aria-label')).toBe('Text: Changed');
  });

  it('shows an empty state and is translated', () => {
    ed.loadDesign(createDesign());
    expect(el.querySelector('.mc-lv-empty')!.textContent).toContain('No rows yet');
    ed.setLocale('ja');
    expect(el.querySelector('[data-tab="list"]')!.textContent).toBe('リスト表示');
    ed.loadDesign(design());
    expect(node('r2').getAttribute('aria-label')).toBe('行 2, 2列');
  });
});

describe('status bar breadcrumb', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  beforeEach(() => {
    document.body.replaceChildren();
    el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { design: design(), locale: 'en' });
  });
  const crumbs = () => Array.from(el.querySelectorAll<HTMLElement>('.mc-statusbar .mc-crumb')).map((c) => c.firstChild!.textContent);

  it('shows Body › Row › Column › Block and each crumb selects its level', () => {
    expect(el.querySelector('.mc-statusbar')!.getAttribute('aria-label')).toBe('Selection path');
    expect(crumbs()).toEqual(['Body']);
    el.querySelector<HTMLElement>('.mc-canvas .mc-block[data-id="b1"]')!.click();
    expect(crumbs()).toEqual(['Body', 'Row 2', 'Column 1', 'Button']);
    expect(el.querySelector('.mc-crumb[aria-current]')!.textContent).toBe('Button');
    const col = el.querySelector('.mc-crumb[data-crumb=column]')!;
    expect(col.tagName).toBe('SPAN'); // not a selectable level
    // its explanation is real (visually hidden) text, read by screen readers, not only a title tooltip
    expect(col.querySelector('.mc-vh')!.textContent).toContain('Columns are set up from their row');
    const row = el.querySelector<HTMLElement>('.mc-crumb[data-crumb=row]')!;
    row.focus();
    row.click();
    expect(ed.getDesign() && el.querySelector('.mc-canvas .selected')!.getAttribute('data-id')).toBe('r2');
    expect(crumbs()).toEqual(['Body', 'Row 2']);
    expect((document.activeElement as HTMLElement).dataset.crumb).toBe('row'); // focus kept on the same level
    el.querySelector<HTMLElement>('.mc-crumb[data-crumb=body]')!.click();
    expect(el.querySelector('.mc-canvas .selected')).toBeNull();
    expect(crumbs()).toEqual(['Body']);
  });

  it('is part of the centre column under the canvas', () => {
    const center = el.querySelector('.mc-center')!;
    expect(center.firstElementChild!.classList.contains('mc-canvas-wrap')).toBe(true);
    expect(center.lastElementChild!.classList.contains('mc-statusbar')).toBe(true);
  });
});

describe('list view polish (follow-up to #26)', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  const mount = (opts: Record<string, unknown> = {}) => {
    document.body.replaceChildren();
    el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { design: design(), locale: 'en', ...opts });
    el.querySelector<HTMLElement>('[data-tab="list"]')!.click();
  };
  const node = (id: string) => el.querySelector<HTMLElement>(`.mc-lv [data-id="${id}"]`)!;
  const undoDisabled = () => el.querySelector<HTMLButtonElement>('.mc-toolbar button[title^="Undo"]')!.disabled;

  it('no-op drops are not drop targets and never add an undo step', () => {
    mount();
    expect(undoDisabled()).toBe(true);
    // row 1 onto the top half of row 2 = same place
    fire(node('r1'), 'dragstart');
    expect(fire(node('r2'), 'dragover', -1).defaultPrevented).toBe(false);
    expect(el.querySelector('[data-drop]')).toBeNull();
    fire(node('r2'), 'drop', -1);
    // block before its next sibling / after its previous sibling / into its own column when already last
    fire(node('h1'), 'dragstart');
    fire(node('t1'), 'drop', -1);
    fire(node('t1'), 'dragstart');
    fire(node('h1'), 'drop', 1);
    fire(node('t1'), 'dragstart');
    expect(fire(node('c1'), 'dragover', 1).defaultPrevented).toBe(false);
    fire(node('c1'), 'drop', 1);
    expect(ed.getDesign().rows.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(ed.getDesign().rows[0].columns[0].blocks.map((b) => b.id)).toEqual(['h1', 't1']);
    expect(undoDisabled()).toBe(true);
    // a real move still works and is undoable
    fire(node('r1'), 'dragstart');
    fire(node('r2'), 'drop', 1);
    expect(ed.getDesign().rows.map((r) => r.id)).toEqual(['r2', 'r1']);
    expect(undoDisabled()).toBe(false);
  });

  it('compact overlay: Escape closes it from anywhere in the panel (× button too); a canvas press closes it', () => {
    mount({ layout: { mode: 'compact' } });
    const root = el.querySelector<HTMLElement>('.mc-root')!;
    expect(root.dataset.layout).toBe('compact');
    expect(root.classList.contains('mc-lv-open')).toBe(true);
    const close = el.querySelector<HTMLElement>('.mc-lv-close')!;
    close.focus();
    key(close, 'Escape');
    expect(el.querySelector('[role=tree]')).toBeNull();
    expect(root.classList.contains('mc-lv-open')).toBe(false);
    expect((document.activeElement as HTMLElement).dataset.tab).toBe('list');
    // a selection made earlier stays (Escape in the overlay closes, it does not deselect)
    el.querySelector<HTMLElement>('[data-tab="list"]')!.click();
    node('t1').click();
    key(node('t1'), 'Escape');
    expect(el.querySelector('[role=tree]')).toBeNull();
    expect(el.querySelector('.mc-canvas .selected')!.getAttribute('data-id')).toBe('t1');
    // pointer press on the canvas closes it
    el.querySelector<HTMLElement>('[data-tab="list"]')!.click();
    el.querySelector('.mc-canvas-wrap')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(el.querySelector('[role=tree]')).toBeNull();
  });

  it('wide layout: Escape in the tree still deselects and the canvas press keeps the list view open', () => {
    mount();
    node('t1').click();
    key(node('t1'), 'Escape');
    expect(el.querySelector('.mc-canvas .selected')).toBeNull();
    el.querySelector('.mc-canvas-wrap')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(el.querySelector('[role=tree]')).not.toBeNull();
  });

  it('typing rebuilds the tree once per frame (coalesced), structural changes at once', async () => {
    mount();
    el.querySelector<HTMLElement>('.mc-canvas .mc-block[data-id="t1"]')!.click();
    const editable = el.querySelector<HTMLElement>('[contenteditable="true"]')!;
    const tree = el.querySelector('[role=tree]');
    editable.innerHTML = '<p>Typed A</p>';
    editable.dispatchEvent(new Event('input', { bubbles: true }));
    editable.innerHTML = '<p>Typed AB</p>';
    editable.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.querySelector('[role=tree]')).toBe(tree); // not rebuilt synchronously
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(el.querySelector('[role=tree]')).not.toBe(tree);
    expect(node('t1').getAttribute('aria-label')).toBe('Text: Typed AB');
  });

  it('embed SDK passes statusBar: false through (inline mode)', async () => {
    document.body.replaceChildren();
    const host = document.createElement('div');
    host.id = 'lv-embed';
    document.body.append(host);
    const inst = mailcraft.init({ id: 'lv-embed', statusBar: false });
    await inst.ready;
    expect(host.querySelector('.mc-root')).not.toBeNull();
    expect(host.querySelector('.mc-statusbar')).toBeNull();
    inst.destroy();
  });

  it('statusBar: false hides the breadcrumb', () => {
    mount({ statusBar: false });
    expect(el.querySelector('.mc-statusbar')).toBeNull();
    node('t1').click();
    expect(el.querySelector('.mc-statusbar')).toBeNull();
    expect(el.querySelector('.mc-center .mc-canvas-wrap')).not.toBeNull();
  });
});

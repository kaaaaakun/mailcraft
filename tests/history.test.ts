import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, mailcraft, type EditorInstance } from '../src';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { EditorStore } from '../src/core/store';
import { formatLabel, inferLabel } from '../src/editor/history';
import { createI18n } from '../src/i18n';
import type { Design } from '../src/core/types';
import { destroyLiveEditors } from './setup/editor-registry';

afterEach(destroyLiveEditors); // editors left alive keep timers that can fire after the jsdom teardown

const key = (el: Element, k: string, opts: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
  el.dispatchEvent(e);
  return e;
};
const pad = { top: 0, right: 0, bottom: 0, left: 0 };
/** r1: [c1: h1 heading, t1 text], r2: [c2: b1 button | c3: (empty)] */
function design(): Design {
  const d = createDesign();
  d.rows = [
    { id: 'r1', ratios: [1], backgroundColor: '', padding: pad, stackOnMobile: true, columns: [{ id: 'c1', blocks: [
      { id: 'h1', type: 'heading', text: 'Hello', level: 1, color: '#000000', fontSize: 24, align: 'left', padding: pad },
      { id: 't1', type: 'text', html: '<p>Welcome</p>', color: '#000000', fontSize: 14, lineHeight: 1.5, align: 'left', padding: pad },
    ] }] },
    { id: 'r2', ratios: [1, 1], backgroundColor: '', padding: pad, stackOnMobile: true, columns: [
      { id: 'c2', blocks: [{ id: 'b1', type: 'button', text: 'Buy', href: 'https://example.com', backgroundColor: '#0000ff', color: '#ffffff', borderRadius: 4, fontSize: 14, innerPaddingY: 10, innerPaddingX: 20, align: 'center', padding: pad }] },
      { id: 'c3', blocks: [] },
    ] },
  ];
  return structuredClone(d); // no shared padding objects
}

describe('EditorStore history', () => {
  it('stores labels per step, keeps the first label when coalescing, and exposes undo / redo labels', () => {
    const s = new EditorStore(design());
    s.change((d) => { d.body.preheader = 'a'; }, { label: 'First' });
    s.change((d) => { d.body.preheader = 'ab'; }, { label: 'Typing', coalesceKey: 'k' });
    s.change((d) => { d.body.preheader = 'abc'; }, { label: 'Ignored', coalesceKey: 'k' });
    expect(s.getHistory().entries.map((e) => e.label)).toEqual(['First', 'Typing']);
    expect(s.undoLabel).toBe('Typing');
    s.undo();
    expect(s.undoLabel).toBe('First');
    expect(s.redoLabel).toBe('Typing');
    expect(s.getHistory().index).toBe(1);
    expect(s.getHistory().entries).toHaveLength(2);
  });

  it('labeler names unlabeled steps; explicit labels win; unlabeled without labeler is null', () => {
    const s = new EditorStore(design());
    s.change((d) => { d.body.preheader = 'x'; });
    expect(s.undoLabel).toBeNull();
    s.labeler = () => 'Inferred';
    s.change((d) => { d.body.preheader = 'y'; });
    s.change((d) => { d.body.preheader = 'z'; }, { label: 'Mine' });
    expect(s.getHistory().entries.map((e) => e.label)).toEqual([null, 'Inferred', 'Mine']);
    s.labeler = () => { throw new Error('boom'); };
    expect(() => s.change((d) => { d.body.preheader = 'w'; })).not.toThrow();
  });

  it('keeps the 100-step cap', () => {
    const s = new EditorStore(design());
    for (let i = 0; i < 130; i++) s.change((d) => { d.body.preheader = String(i); }, { label: `s${i}` });
    const h = s.getHistory();
    expect(h.entries).toHaveLength(100);
    expect(h.entries[0].label).toBe('s30');
    expect(h.index).toBe(100);
  });

  it('goTo jumps any distance with one change notification and one history notification', () => {
    const s = new EditorStore(design());
    for (let i = 1; i <= 5; i++) s.change((d) => { d.body.preheader = String(i); }, { label: `s${i}` });
    const scopes: string[] = [];
    let hist = 0;
    s.subscribe((sc) => scopes.push(sc));
    s.subscribeHistory(() => hist++);
    s.goTo(1);
    expect(s.design.body.preheader).toBe('1');
    expect(scopes).toEqual(['all']);
    expect(hist).toBe(1);
    s.goTo(4);
    expect(s.design.body.preheader).toBe('4');
    expect(s.getHistory().index).toBe(4);
    s.goTo(4); // current position: nothing
    expect(scopes).toHaveLength(2);
    s.goTo(-10);
    expect(s.design.body.preheader).toBe('');
    s.goTo(999);
    expect(s.design.body.preheader).toBe('5');
    s.goTo(Number.NaN);
    expect(s.getHistory().index).toBe(5);
    s.goTo(Number.NEGATIVE_INFINITY);
    expect(s.getHistory().index).toBe(0);
    s.goTo(Number.POSITIVE_INFINITY);
    expect(s.getHistory().index).toBe(5);
    expect(s.design.body.preheader).toBe('5');
    // undo / redo after a long jump walk the same snapshots
    s.goTo(0); s.redo(); s.redo();
    expect(s.design.body.preheader).toBe('2');
    s.undo();
    expect(s.design.body.preheader).toBe('1');
    s.goTo(5);
    // a new change drops the redo tail
    s.goTo(2);
    s.change((d) => { d.body.preheader = 'new'; }, { label: 'n' });
    expect(s.getHistory().entries.map((e) => e.label)).toEqual(['s1', 's2', 'n']);
  });

  it('history listeners: not for coalesced edits; yes for replace', () => {
    const s = new EditorStore(design());
    let n = 0;
    s.subscribeHistory(() => n++);
    s.change((d) => { d.body.preheader = 'a'; }, { coalesceKey: 'k' });
    s.change((d) => { d.body.preheader = 'ab'; }, { coalesceKey: 'k' });
    expect(n).toBe(1);
    s.replace(design());
    expect(n).toBe(2);
    expect(s.getHistory()).toEqual({ entries: [], index: 0 });
  });
});

describe('inferLabel (central mapping)', () => {
  const run = (fn: (d: Design) => void, sel?: Parameters<typeof inferLabel>[2]) => {
    const before = design();
    const after = design();
    fn(after);
    return inferLabel(before, after, sel);
  };
  it.each<[string, (d: Design) => void, unknown]>([
    ['add block', (d) => d.rows[0].columns[0].blocks.push(createBlock('button')), { key: 'histAdd', name: 'blockButton' }],
    ['duplicate block', (d) => d.rows[0].columns[0].blocks.splice(1, 0, { ...d.rows[0].columns[0].blocks[0], id: 'h2' }), { key: 'histDuplicate', name: 'blockHeading' }],
    ['delete block', (d) => d.rows[1].columns[0].blocks.pop(), { key: 'histDelete', name: 'blockButton' }],
    ['add row', (d) => d.rows.push(createRow([1, 1])), { key: 'histAdd', name: 'rowName' }],
    ['add block as a new row', (d) => { const r = createRow([1]); r.columns[0].blocks.push(createBlock('image')); d.rows.push(r); }, { key: 'histAdd', name: 'blockImage' }],
    ['duplicate row', (d) => d.rows.splice(1, 0, JSON.parse(JSON.stringify(d.rows[0]).replace(/"id":"(\w+)"/g, '"id":"$1x"'))), { key: 'histDuplicate', name: 'rowName' }],
    ['delete row', (d) => d.rows.pop(), { key: 'histDelete', name: 'rowName' }],
    ['move row', (d) => d.rows.reverse(), { key: 'histMove', name: 'rowName' }],
    ['move block to another column', (d) => { const [b] = d.rows[0].columns[0].blocks.splice(0, 1); d.rows[1].columns[1].blocks.push(b); }, { key: 'histMove', name: 'blockHeading' }],
    ['move block into a new row', (d) => { const [b] = d.rows[1].columns[0].blocks.splice(0, 1); const r = createRow([1]); r.columns[0].blocks.push(b); d.rows.unshift(r); }, { key: 'histMove', name: 'blockButton' }],
    ['column layout', (d) => { d.rows[1].ratios = [1, 2]; }, { key: 'histChangeLayout' }],
    ['edit text', (d) => { (d.rows[0].columns[0].blocks[1] as { html: string }).html = '<p>Hi</p>'; }, { key: 'histEditText' }],
    ['edit heading text', (d) => { (d.rows[0].columns[0].blocks[0] as { text: string }).text = 'Yo'; }, { key: 'histEditText' }],
    ['change color', (d) => { (d.rows[1].columns[0].blocks[0] as { backgroundColor: string }).backgroundColor = '#ff0000'; }, { key: 'histChangeColor' }],
    ['change link', (d) => { (d.rows[1].columns[0].blocks[0] as { href: string }).href = 'https://x.test'; }, { key: 'histChangeLink' }],
    ['change spacing', (d) => { d.rows[0].columns[0].blocks[0].padding.top = 9; }, { key: 'histChangeSpacing' }],
    ['change align', (d) => { (d.rows[0].columns[0].blocks[0] as { align: string }).align = 'center'; }, { key: 'histChangeAlign' }],
    ['change text style', (d) => { (d.rows[0].columns[0].blocks[0] as { level: number }).level = 2; }, { key: 'histChangeTextStyle' }],
    ['row background', (d) => { d.rows[0].backgroundColor = '#eeeeee'; }, { key: 'histChangeColor' }],
    ['row other prop', (d) => { d.rows[0].stackOnMobile = false; }, { key: 'histEditName', name: 'rowName' }],
    ['body color', (d) => { d.body.backgroundColor = '#111111'; }, { key: 'histChangeColor' }],
    ['body settings', (d) => { d.body.preheader = 'p'; }, { key: 'histEditSettings' }],
    ['nothing', () => {}, { key: 'histEdit' }],
  ])('%s', (_n, fn, expected) => {
    expect(run(fn)).toEqual(expected);
  });

  it('a swap names the selected block (the one being moved)', () => {
    const swap = (d: Design) => d.rows[0].columns[0].blocks.reverse();
    expect(run(swap, { kind: 'block', id: 't1' })).toEqual({ key: 'histMove', name: 'blockText' });
    expect(run(swap, { kind: 'block', id: 'h1' })).toEqual({ key: 'histMove', name: 'blockHeading' });
  });

  it('formats in the UI language (en lower-cases nouns, not acronyms)', () => {
    const en = createI18n('en');
    const ja = createI18n('ja');
    expect(formatLabel(en.t, { key: 'histAdd', name: 'blockButton' }, 'en')).toBe('Add button');
    expect(formatLabel(en.t, { key: 'histEditName', name: 'blockHtml' }, 'en')).toBe('Edit HTML');
    expect(formatLabel(ja.t, { key: 'histAdd', name: 'blockButton' }, 'ja')).toBe('ボタンを追加');
    expect(formatLabel(en.t, null, 'en')).toBe('Edit');
    expect(formatLabel(en.t, 'Host label <b>', 'en')).toBe('Host label <b>');
  });
});

describe('history in the editor', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s)!;
  beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => ed?.destroy());

  it('undo / redo buttons name the step (title + aria-label); every existing action is labeled', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    expect(q('[data-action=undo]').getAttribute('aria-label')).toBe('Undo');
    expect(q<HTMLButtonElement>('[data-action=history]').disabled).toBe(true);
    q('[data-block-type="button"]').click(); // palette click (actions.ts) without any label at the call site
    expect(q('[data-action=undo]').getAttribute('aria-label')).toBe('Undo: Add button');
    expect(q('[data-action=undo]').title).toBe('Undo: Add button (Ctrl+Z)');
    expect(q<HTMLButtonElement>('[data-action=history]').disabled).toBe(false);
    ed.undo();
    expect(q('[data-action=redo]').getAttribute('aria-label')).toBe('Redo: Add button');
    expect(q('[data-action=undo]').getAttribute('aria-label')).toBe('Undo');
  });

  it('typing in a text block is one "Edit text" step', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    q('.mc-canvas .mc-block[data-id="t1"]').click();
    const editable = q('[contenteditable="true"]');
    for (const txt of ['A', 'AB', 'ABC']) { editable.innerHTML = `<p>${txt}</p>`; editable.dispatchEvent(new Event('input', { bubbles: true })); }
    expect(ed.getHistory().entries.map((e) => e.label)).toEqual(['Edit text']);
    expect(q('[data-action=undo]').getAttribute('aria-label')).toBe('Undo: Edit text');
  });

  it('getHistory / goToHistory / onHistoryChange', () => {
    const seen: number[] = [];
    ed = createEditor(el, { design: design(), locale: 'en', onHistoryChange: (h) => seen.push(h.index) });
    q('[data-block-type="divider"]').click();
    q('[data-block-type="spacer"]').click();
    const h = ed.getHistory();
    expect(h.entries.map((e) => e.label)).toEqual(['Add divider', 'Add spacer']);
    expect(typeof h.entries[0].time).toBe('number');
    ed.goToHistory(0);
    expect(ed.getDesign()).toEqual(createEditor(document.createElement('div'), { design: design() }).getDesign());
    expect(seen).toEqual([1, 2, 0]);
    ed.setLocale('ja');
    expect(ed.getHistory().entries.map((e) => e.label)).toEqual(['区切り線を追加', '余白を追加']);
  });

  it('history popover: keyboard listbox, Enter jumps (focus stays), Escape closes back to the button', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    q('[data-block-type="divider"]').click();
    q('[data-block-type="spacer"]').click();
    q('[data-block-type="html"]').click();
    const btn = q('[data-action=history]');
    btn.click();
    expect(q('[data-action=history]').getAttribute('aria-expanded')).toBe('true');
    const opts = () => Array.from(el.querySelectorAll<HTMLElement>('.mc-history [role=option]'));
    expect(opts().map((o) => o.querySelector('.mc-history-label')!.textContent)).toEqual(['Add HTML', 'Add spacer', 'Add divider', 'Opened design']);
    expect(document.activeElement).toBe(opts()[0]); // the current step
    expect(opts()[0].getAttribute('aria-current')).toBe('step');
    expect(opts()[0].getAttribute('aria-selected')).toBe('true'); // selection follows focus
    expect(q('[data-action=history]').getAttribute('aria-haspopup')).toBe('dialog');
    expect(opts()[0].textContent).not.toContain('current'); // no duplicate hidden "(current)" text
    key(document.activeElement!, 'ArrowDown');
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(opts()[2]);
    key(document.activeElement!, 'Enter');
    expect(ed.getHistory().index).toBe(1);
    // (where a palette click lands is the inserter's rule, 1-1: with nothing selected, a new row at the end)
    expect(ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => b.type))).filter((t) => t === 'divider' || t === 'spacer' || t === 'html')).toEqual(['divider']);
    expect(opts()[2].getAttribute('aria-current')).toBe('step');
    expect(opts().filter((o) => o.hasAttribute('aria-current'))).toHaveLength(1);
    expect(opts()[0].classList.contains('undone')).toBe(true);
    expect(document.activeElement).toBe(opts()[2]); // focus kept on the chosen step
    key(document.activeElement!, 'Home');
    key(document.activeElement!, ' ');
    expect(ed.getHistory().index).toBe(3); // redo all the way
    key(document.activeElement!, 'End');
    expect(document.activeElement).toBe(opts()[3]);
    key(document.activeElement!, 'Escape');
    expect(el.querySelector('.mc-history')).toBeNull();
    expect(document.activeElement).toBe(q('[data-action=history]'));
    expect(q('[data-action=history]').getAttribute('aria-expanded')).toBe('false');
  });

  it('popover follows Ctrl+Z while open and closes on an outside press; labels render as text', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    q('[data-block-type="divider"]').click();
    q('[data-action=history]').click();
    key(document.activeElement!, 'z', { ctrlKey: true });
    expect(ed.getHistory().index).toBe(0);
    expect(el.querySelector('.mc-history [aria-current=step]')!.getAttribute('data-index')).toBe('0');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(el.querySelector('.mc-history')).toBeNull();
  });
});

describe('embed SDK history passthrough (inline)', () => {
  it('getHistory, goToHistory and history:changed', async () => {
    document.body.replaceChildren();
    const host = document.createElement('div');
    host.id = 'hist-embed';
    document.body.append(host);
    const inst = mailcraft.init({ id: 'hist-embed', locale: 'en' });
    await inst.ready;
    const fn = vi.fn();
    inst.on('history:changed', fn);
    host.querySelector<HTMLElement>('[data-block-type="button"]')!.click();
    expect(fn).toHaveBeenCalled();
    expect(fn.mock.calls.at(-1)![0].history.entries.at(-1).label).toBe('Add button');
    const h = await inst.getHistory();
    expect(h.index).toBe(1);
    await inst.goToHistory(0);
    expect((await inst.getHistory()).index).toBe(0);
    await expect(inst.goToHistory('x' as never)).rejects.toThrow();
    inst.destroy();
  });
});

describe('history popover: review follow-ups', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s)!;
  beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => ed?.destroy());

  it('Tab / Shift+Tab close the popover and continue from the History button (focus stays in the editor)', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    q('[data-block-type="divider"]').click();
    q('[data-action=history]').click();
    key(document.activeElement!, 'Tab');
    expect(el.querySelector('.mc-history')).toBeNull();
    expect(document.activeElement).toBe(q('[data-action=history]'));
    q('[data-action=history]').click();
    key(document.activeElement!, 'Tab', { shiftKey: true });
    expect(el.querySelector('.mc-history')).toBeNull();
    expect(document.activeElement).toBe(q('[data-action=history]'));
  });

  it('`?` closes the popover and the shortcuts help returns focus to the History button', async () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    q('[data-block-type="divider"]').click();
    q('[data-action=history]').click();
    key(document.activeElement!, '?');
    await new Promise((r) => setTimeout(r, 0));
    expect(el.querySelector('.mc-history')).toBeNull();
    expect(document.querySelector('[data-mc-shortcuts]')).not.toBeNull();
    key(document.activeElement!, 'Escape');
    expect(document.activeElement).toBe(q('[data-action=history]'));
  });

  it('setLocale re-renders an open popover and reports translated history', () => {
    const seen: string[] = [];
    ed = createEditor(el, { design: design(), locale: 'en', onHistoryChange: (h) => seen.push(h.entries.map((e) => e.label).join()) });
    q('[data-block-type="divider"]').click();
    q('[data-action=history]').click();
    expect(q('.mc-history .mc-history-label').textContent).toBe('Add divider');
    ed.setLocale('ja');
    expect(q('.mc-history .mc-history-label').textContent).toBe('区切り線を追加');
    expect(q('.mc-history').getAttribute('aria-label')).toBe('履歴');
    expect(seen).toEqual(['Add divider', '区切り線を追加']);
    expect(document.activeElement?.closest('.mc-history')).not.toBeNull(); // focus kept in the popover
  });
});

describe('explicit labels from callers (#41)', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const labels = () => ed.getHistory().entries.map((e) => e.label);
  const last = () => labels().at(-1);
  beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => ed?.destroy());
  function clipEvent(target: EventTarget, type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}) {
    const store = { ...data };
    const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    e.clipboardData = { setData: (t: string, v: string) => { store[t] = v; }, getData: (t: string) => store[t] ?? '' };
    target.dispatchEvent(e);
    return store;
  }
  const fire = (target: Element, type: string, clientY = 0, extra: Record<string, unknown> = {}) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { clientY, dataTransfer: { setData() {}, setDragImage() {}, effectAllowed: '', dropEffect: '', types: [] }, ...extra });
    target.dispatchEvent(e);
    return e;
  };
  const canvasBlock = (id: string) => q(`.mc-canvas .mc-block[data-id="${id}"]`);

  it('cut is "Cut {type}" and paste is "Paste {type}" (not Delete / Add)', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    canvasBlock('b1').click();
    canvasBlock('b1').focus();
    const data = clipEvent(canvasBlock('b1'), 'cut');
    expect(last()).toBe('Cut button');
    canvasBlock('h1').click();
    canvasBlock('h1').focus();
    clipEvent(canvasBlock('h1'), 'paste', data);
    expect(last()).toBe('Paste button');
    expect(q('[data-action=undo]').getAttribute('aria-label')).toBe('Undo: Paste button');
    ed.setLocale('ja');
    expect(labels().slice(-2)).toEqual(['ボタンを切り取り', 'ボタンを貼り付け']);
  });

  it('a repeated palette add of an identical default block is "Add", not "Duplicate"', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    q('[data-block-type="divider"]').click();
    q('[data-block-type="divider"]').click(); // lands right after the selected (identical) divider
    expect(labels()).toEqual(['Add divider', 'Add divider']);
    q('[data-tab="rows"]').click();
    q('[data-row-layout="1:1"]').click();
    expect(last()).toBe('Add row');
  });

  it('a drag swap of neighbours names the dragged block (selection is still the other one)', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    canvasBlock('h1').click(); // the heading is selected...
    const handle = canvasBlock('t1').querySelector('.mc-handle')!;
    fire(handle, 'dragstart'); // ...but the text is dragged above it
    fire(el.querySelectorAll('.mc-col')[0], 'dragover', -1); // top of the heading's column
    fire(el.querySelectorAll('.mc-col')[0], 'drop', -1);
    expect(ed.getDesign().rows[0].columns[0].blocks.map((b) => b.id)).toEqual(['t1', 'h1']);
    expect(last()).toBe('Move text');
  });

  it('move / delete / duplicate from the block toolbar and keyboard name their item', () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    canvasBlock('t1').click();
    canvasBlock('t1').focus();
    const k = (key: string, o: KeyboardEventInit = {}) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o }));
    k('ArrowUp', { altKey: true });
    expect(last()).toBe('Move text');
    k('Delete');
    expect(last()).toBe('Delete text');
  });

  it('an upload that finishes is "Upload image" (not "Change image")', async () => {
    ed = createEditor(el, { design: design(), locale: 'en', imageUploader: async (f) => `https://cdn.test/${f.name}` });
    const file = new File(['x'], 'photo.png', { type: 'image/png' });
    const dt = { types: ['Files'], files: [file], dropEffect: '' };
    fire(el.querySelectorAll('.mc-col')[0], 'dragover', -1, { dataTransfer: dt });
    fire(el.querySelectorAll('.mc-col')[0], 'drop', -1, { dataTransfer: dt });
    await new Promise((r) => setTimeout(r, 0));
    expect(labels()).toEqual(['Add image', 'Upload image']);
  });

  it('the `?` close timer never closes a popover reopened before it fires', async () => {
    ed = createEditor(el, { design: design(), locale: 'en' });
    q('[data-block-type="divider"]').click();
    q('[data-action=history]').click();
    const pop = q('.mc-history');
    pop.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
    // close + reopen synchronously (e.g. synthetic events), before the timer runs
    q('[data-action=history]').click();
    expect(el.querySelector('.mc-history')).toBeNull();
    q('[data-action=history]').click();
    const reopened = el.querySelector('.mc-history');
    expect(reopened).not.toBeNull();
    await new Promise((r) => setTimeout(r, 0));
    expect(el.querySelector('.mc-history')).toBe(reopened);
  });
});

describe('no-op changes record no step', () => {
  it('store.change that changes nothing: no step, no notification, redo kept', () => {
    const s = new EditorStore(design());
    const seen: string[] = [];
    s.subscribe(() => seen.push('change'));
    s.subscribeHistory(() => seen.push('history'));
    s.change((d) => { d.rows.reverse(); });
    s.undo();
    seen.length = 0;
    s.change(() => { /* nothing */ });
    s.change((d) => { d.rows[0].columns[0].blocks[0].padding.top += 0; });
    expect(seen).toEqual([]);
    expect(s.canUndo).toBe(false);
    expect(s.canRedo).toBe(true); // a no-op does not throw the redo steps away
    s.redo();
    expect(s.design.rows[0].id).toBe('r2');
  });

  it('a coalesced change still continues its step', () => {
    const s = new EditorStore(design());
    s.change((d) => { d.body.backgroundColor = '#111111'; }, { coalesceKey: 'bg' });
    s.change((d) => { d.body.backgroundColor = '#111111'; }, { coalesceKey: 'bg' });
    expect(s.getHistory().entries).toHaveLength(1);
  });

  it('Alt+Up on the first block / the toolbar "up" on the first row add no undo step', () => {
    const el = document.createElement('div');
    document.body.append(el);
    const ed = createEditor(el, { design: design(), locale: 'en' });
    try {
      const h1 = el.querySelector<HTMLElement>('.mc-canvas .mc-block[data-id="h1"]')!;
      h1.click();
      const sel = el.querySelector<HTMLElement>('.mc-canvas .mc-block.selected')!;
      sel.focus();
      sel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }));
      expect(ed.getHistory().entries).toHaveLength(0);
      expect(el.querySelector('.mc-live')!.textContent).toContain('position 1 of 2'); // still tells where it is
      el.querySelector<HTMLElement>('.mc-canvas .mc-row[data-id="r1"]')!.click();
      el.querySelector<HTMLElement>('.mc-row.selected > .mc-chrome [data-act="up"]')?.click();
      expect(ed.getHistory().entries).toHaveLength(0);
      el.querySelector<HTMLElement>('.mc-row.selected > .mc-chrome [data-act="down"]')!.click();
      expect(ed.getHistory().entries.map((e) => e.label)).toEqual(['Move row']);
    } finally { ed.destroy(); el.remove(); }
  });
});

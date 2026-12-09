import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createSampleDesign, createI18n, type EditorInstance } from '../src';
import { foldSearch, inserterItems, searchItems, createInserter } from '../src/editor/inserter';
import type { EditorCtx } from '../src/editor/context';

const en = createI18n('en');
const ja = createI18n('ja');
const ids = (q: string, t = en.t) => searchItems(inserterItems(t), q).map((i) => i.id);
const first = (q: string, t = en.t) => ids(q, t)[0];

describe('inserter search (pure)', () => {
  it('lists the 7 block types and the 8 row layouts from the existing metadata', () => {
    const all = inserterItems(en.t);
    expect(all.filter((i) => i.group === 'blocks').map((i) => i.blockType)).toEqual(['text', 'heading', 'image', 'button', 'divider', 'spacer', 'html']);
    expect(all.filter((i) => i.group === 'rows')).toHaveLength(8);
    expect(all.find((i) => i.id === 'row:1:1')!.label).toBe('2 columns');
    expect(all.find((i) => i.id === 'row:1:2')!.label).toBe('2 columns (1 : 2)');
    expect(inserterItems(ja.t).find((i) => i.id === 'block:image')!.label).toBe('画像');
  });

  it('folds width, case and katakana -> hiragana', () => {
    expect(foldSearch('ＩＭＡＧＥ')).toBe('image');
    expect(foldSearch('ガゾウ')).toBe('がぞう');
    expect(foldSearch('ｶﾞｿﾞｳ')).toBe('がぞう'); // half-width kana
    expect(foldSearch(' 2 Columns ')).toBe('2columns');
  });

  it('finds blocks by English and Japanese names, readings and aliases in any UI language', () => {
    expect(first('image')).toBe('block:image');
    expect(first('画像')).toBe('block:image');
    expect(first('がぞう')).toBe('block:image');
    expect(first('ガゾウ')).toBe('block:image');
    expect(first('しゃしん')).toBe('block:image');
    expect(first('photo')).toBe('block:image');
    expect(first('見出し')).toBe('block:heading');
    expect(first('title')).toBe('block:heading');
    expect(first('cta')).toBe('block:button');
    expect(first('ボタン', ja.t)).toBe('block:button');
    expect(first('よはく')).toBe('block:spacer');
    expect(first('hr')).toBe('block:divider');
    expect(first('コード')).toBe('block:html');
  });

  it('tolerates typos (ASCII subsequence) and a leading slash (slash command)', () => {
    expect(first('imge')).toBe('block:image');
    expect(first('btn')).toBe('block:button');
    expect(first('/ima')).toBe('block:image');
    expect(first('/')).toBe('block:text'); // empty after the slash: everything, original order
    expect(ids('/')).toHaveLength(15);
  });

  it('ranks label prefix above alias substring and keeps ties in the original order', () => {
    expect(first('te')).toBe('block:text');
    expect(first('he')).toBe('block:heading');
  });

  it('finds row layouts by column count in both languages and by ratio', () => {
    expect(first('2 columns')).toBe('row:1:1');
    expect(first('3列')).toBe('row:1:1:1');
    expect(first('4カラム')).toBe('row:1:1:1:1');
    expect(first('1 column')).toBe('row:1');
    expect(first('1:2')).toBe('row:1:2');
    expect(first('３：１')).toBe('row:3:1'); // full-width digits and colon
    expect(ids('layout').every((id) => id.startsWith('row:'))).toBe(true);
  });

  it('returns nothing for unrelated text and never throws on odd input', () => {
    expect(ids('zzqx')).toEqual([]);
    expect(ids('<img src=x onerror=alert(1)>')).toEqual([]);
    expect(() => ids('(*+?[\\')).not.toThrow();
  });
});

// ---------------------------------------------------------------- editor integration (jsdom)
let host: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
const qa = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(host.querySelectorAll<T>(sel));
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
const type = (text: string) => { const i = q<HTMLInputElement>('.mc-ins-input'); i.value = text; i.dispatchEvent(new Event('input', { bubbles: true })); };
const allBlocks = () => ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
const mount = (opts: Parameters<typeof createEditor>[1] = {}) => { ed = createEditor(host, { locale: 'en', design: createSampleDesign(), ...opts }); };
const live = () => q('.mc-live').textContent!.replace(/​/g, '');
const pop = () => host.querySelector('.mc-ins-pop');

beforeEach(() => { host = document.createElement('div'); document.body.append(host); });
afterEach(() => { ed?.destroy(); host.remove(); document.body.innerHTML = ''; vi.useRealTimers(); });

describe('inserter entry points on the canvas', () => {
  it('renders + after every block, + before the first block of each column, row edges, an appender', () => {
    mount();
    const nBlocks = qa('.mc-block').length;
    expect(qa('.mc-block > .mc-ins-after .mc-ins-btn')).toHaveLength(nBlocks);
    expect(qa('.mc-block > .mc-ins-before .mc-ins-btn')).toHaveLength(nBlocks); // a strip inside each edge of every block
    expect(qa('.mc-row > .mc-ins-after .mc-ins-rbtn')).toHaveLength(qa('.mc-row').length);
    expect(qa('.mc-row > .mc-ins-before')).toHaveLength(1); // only above the first row
    expect(q('.mc-ins-append').hidden).toBe(false);
    // accessible names
    expect(q('.mc-block > .mc-ins-after .mc-ins-btn').getAttribute('aria-label')).toMatch(/^Add block after /);
    expect(q('.mc-row > .mc-ins-after .mc-ins-rbtn').getAttribute('aria-label')).toBe('Add after row 1');
    // the edge strips are mouse-only (tabindex -1); the visible round + is a decorative child
    expect(qa('.mc-ins-btn, .mc-ins-rbtn').every((b) => b.tabIndex === -1)).toBe(true);
    expect(q('.mc-ins-btn > .mc-ins-dot').getAttribute('aria-hidden')).toBe('true');
  });

  it('only the controls around the selection are in the tab order', () => {
    mount();
    const focusable = () => qa('[data-ins]').filter((b) => b.tabIndex >= 0 && !b.hidden).map((b) => b.dataset.ins!);
    expect(focusable()).toEqual(['append']);
    q('.mc-block').click();
    const id = q('.mc-block.selected').dataset.id;
    // keyboard / touch entry point: the + in the selected block's floating toolbar (focus.ts can restore it: data-act)
    expect(focusable()).toEqual([`chrome|${id}`, 'append']);
    const chromeIns = q(`.mc-block.selected > .mc-chrome [data-ins="chrome|${id}"]`);
    expect(chromeIns.dataset.act).toBe('insert');
    expect(chromeIns.parentElement!.lastElementChild).toBe(chromeIns); // right end: stays on screen when the toolbar overflows left
    expect(chromeIns.getAttribute('aria-label')).toMatch(/^Add block after /);
    expect(qa('.mc-chrome [data-act="insert"]')).toHaveLength(1);
    q('.mc-row').click();
    expect(focusable()).toEqual([`chrome|${q('.mc-row.selected').dataset.id}`, 'append']);
    expect(q('.mc-row.selected > .mc-ins-after').classList.contains('mc-ins-near')).toBe(true); // shown without hover (touch)
  });

  it('clicking a + does not select its block and opens the popover with focus in search', () => {
    mount();
    const btn = qa('.mc-block > .mc-ins-after .mc-ins-btn')[1];
    btn.click();
    expect(pop()).not.toBeNull();
    expect(pop()!.getAttribute('role')).toBe('dialog');
    expect(document.activeElement).toBe(q('.mc-ins-input'));
    expect(host.querySelector('.mc-block.selected')).toBeNull();
    expect(btn.closest('.mc-ins')!.classList.contains('mc-ins-on')).toBe(true);
    expect(qa('.mc-ins-opt')).toHaveLength(7); // Blocks tab
  });
});

describe('inserting from the popover', () => {
  it('Enter after typing inserts the best match right after the anchor block, selects, focuses and announces it', () => {
    mount();
    const anchor = qa('.mc-block')[1];
    const anchorId = anchor.dataset.id!;
    anchor.querySelector<HTMLElement>(':scope > .mc-ins-after .mc-ins-btn')!.click();
    type('画像');
    expect(q('.mc-ins-opt.on').dataset.insItem).toBe('block:image');
    expect(q('.mc-ins-input').getAttribute('aria-activedescendant')).toBe(q('.mc-ins-opt.on').id);
    key(q('.mc-ins-input'), 'Enter');
    expect(pop()).toBeNull();
    const d = ed.getDesign();
    const col = d.rows.flatMap((r) => r.columns).find((c) => c.blocks.some((b) => b.id === anchorId))!;
    const i = col.blocks.findIndex((b) => b.id === anchorId);
    expect(col.blocks[i + 1].type).toBe('image');
    const sel = q('.mc-block.selected');
    expect(sel.dataset.id).toBe(col.blocks[i + 1].id);
    expect(document.activeElement).toBe(sel);
    expect(live()).toBe(`Image added (${i + 2} of ${col.blocks.length})`);
    // one undo step removes it
    ed.undo();
    expect(allBlocks().some((b) => b.id === col.blocks[i + 1].id)).toBe(false);
  });

  // one case per type (each mounts its own editor): a single loop over all 7 re-renders the full sample design 14 times and
  // could exceed the default 5s timeout on a loaded host
  it.each(['text', 'heading', 'image', 'button', 'divider', 'spacer', 'html'])('block type %s can be inserted by clicking its option', (t) => {
    mount();
    const n = allBlocks().length;
    q('.mc-block > .mc-ins-after .mc-ins-btn').click();
    q(`.mc-ins-opt[data-ins-item="block:${t}"]`).click();
    expect(allBlocks()).toHaveLength(n + 1);
    expect(allBlocks().find((b) => b.id === q('.mc-block.selected').dataset.id)!.type).toBe(t);
  }, 15000);

  it('a row layout chosen from a block + goes right after that block\'s row', () => {
    mount();
    const rowIdx = 1;
    const block = qa('.mc-row')[rowIdx].querySelector<HTMLElement>('.mc-block')!;
    block.querySelector<HTMLElement>(':scope > .mc-ins-after .mc-ins-btn')!.click();
    q('[data-ins-tab="rows"]').click();
    expect(qa('.mc-ins-opt')).toHaveLength(8);
    q('.mc-ins-opt[data-ins-item="row:1:1:1"]').click();
    const rows = ed.getDesign().rows;
    expect(rows[rowIdx + 1].ratios).toEqual([1, 1, 1]);
    expect(q('.mc-row.selected').dataset.id).toBe(rows[rowIdx + 1].id);
  });

  it('row edge: opens on Row layouts; a block chosen there becomes a new 1-column row at that position', () => {
    mount();
    const rows0 = ed.getDesign().rows.length;
    qa('.mc-row > .mc-ins-after .mc-ins-rbtn')[0].click();
    expect(q('.mc-ins-tab.on').dataset.insTab).toBe('rows');
    q('[data-ins-tab="blocks"]').click();
    q('.mc-ins-opt[data-ins-item="block:button"]').click();
    const rows = ed.getDesign().rows;
    expect(rows).toHaveLength(rows0 + 1);
    expect(rows[1].ratios).toEqual([1]);
    expect(rows[1].columns[0].blocks[0].type).toBe('button');
    // above the first row
    q('.mc-row > .mc-ins-before .mc-ins-rbtn').click();
    q('.mc-ins-opt[data-ins-item="row:1:1:1:1"]').click();
    expect(ed.getDesign().rows[0].ratios).toEqual([1, 1, 1, 1]);
  });

  it('empty column button inserts into that column; empty canvas has a first-block button', () => {
    mount({ design: { ...createSampleDesign(), rows: [] } });
    expect(q('.mc-ins-append').hidden).toBe(true);
    q('.mc-ins-cta').click();
    q('[data-ins-tab="rows"]').click();
    q('.mc-ins-opt[data-ins-item="row:1:1"]').click();
    const col2 = ed.getDesign().rows[0].columns[1].id;
    const empty = qa<HTMLButtonElement>('button.mc-empty-col')[1];
    expect(empty.getAttribute('aria-label')).toBe('Add a block (or drop one here)');
    empty.click();
    type('heading');
    key(q('.mc-ins-input'), 'Enter');
    expect(ed.getDesign().rows[0].columns[1].blocks.map((b) => b.type)).toEqual(['heading']);
    expect(ed.getDesign().rows[0].columns[1].id).toBe(col2);
  });

  it('the appender adds at the very end', () => {
    mount();
    const rows0 = ed.getDesign().rows.length;
    q('.mc-ins-append').click();
    q('.mc-ins-opt[data-ins-item="block:divider"]').click();
    const rows = ed.getDesign().rows;
    expect(rows).toHaveLength(rows0 + 1);
    expect(rows[rows.length - 1].columns[0].blocks[0].type).toBe('divider');
  });

  it('a stale target (design replaced while open) falls back to the end instead of failing', () => {
    mount();
    q('.mc-block > .mc-ins-after .mc-ins-btn').click();
    ed.loadDesign(createSampleDesign()); // all ids change
    q('.mc-ins-opt[data-ins-item="block:spacer"]').click();
    const rows = ed.getDesign().rows;
    expect(rows[rows.length - 1].columns[0].blocks[0].type).toBe('spacer');
  });
});

describe('popover keyboard', () => {
  it('Esc closes, returns focus to the + and does not deselect or delete', () => {
    mount();
    q('.mc-block').click();
    const sel = q('.mc-block.selected').dataset.id;
    const btn = q('.mc-block.selected > .mc-chrome [data-act="insert"]');
    btn.focus();
    btn.click();
    const n = allBlocks().length;
    const del = key(q('.mc-ins-input'), 'Backspace'); // typing keys never reach the editor shortcuts
    expect(del.defaultPrevented).toBe(false);
    expect(allBlocks()).toHaveLength(n);
    key(q('.mc-ins-input'), 'Escape');
    expect(pop()).toBeNull();
    expect(document.activeElement).toBe(q(`[data-ins="chrome|${sel}"]`));
    expect(q('.mc-block.selected').dataset.id).toBe(sel);
  });

  it('an edge strip and the next block\'s top strip insert at the same place; Esc from a strip returns focus to its block', () => {
    mount();
    const [a, b] = qa('.mc-col').map((c) => c.querySelectorAll<HTMLElement>(':scope > .mc-block')).find((l) => l.length >= 2)!;
    const afterA = a.querySelector<HTMLElement>(':scope > .mc-ins-after .mc-ins-btn')!;
    const beforeB = b.querySelector<HTMLElement>(':scope > .mc-ins-before .mc-ins-btn')!;
    expect(afterA.getAttribute('tabindex')).toBe('-1');
    expect(beforeB.getAttribute('tabindex')).toBe('-1');
    beforeB.click();
    expect(pop()).not.toBeNull();
    key(q('.mc-ins-input'), 'Escape');
    expect(pop()).toBeNull();
    expect(document.activeElement).toBe(q(`.mc-block[data-id="${b.dataset.id}"]`));
    expect(document.activeElement?.closest('.mc-ins')).toBeNull();
    const ids = () => allBlocks().map((x) => x.id);
    const n = ids().length;
    q(`.mc-block[data-id="${a.dataset.id}"] > .mc-ins-after .mc-ins-btn`).click();
    q('.mc-ins-opt[data-ins-item="block:divider"]').click();
    expect(ids()).toHaveLength(n + 1);
    q(`.mc-block[data-id="${b.dataset.id}"] > .mc-ins-before .mc-ins-btn`).click();
    q('.mc-ins-opt[data-ins-item="block:spacer"]').click();
    const ids2 = ids();
    expect(ids2.indexOf(b.dataset.id!)).toBe(ids2.indexOf(a.dataset.id!) + 3); // divider, spacer, then b
  });

  it('arrows move through the grid (3 per row for blocks, 2 for rows) and across groups; Home/End', () => {
    mount();
    q('.mc-ins-append').click();
    const input = q('.mc-ins-input');
    const act = () => q('.mc-ins-opt.on')?.dataset.insItem;
    key(input, 'ArrowDown');
    expect(act()).toBe('block:text');
    key(input, 'ArrowRight');
    expect(act()).toBe('block:heading');
    key(input, 'ArrowDown');
    expect(act()).toBe('block:divider');
    key(input, 'ArrowDown');
    expect(act()).toBe('block:html'); // short last row
    key(input, 'ArrowUp');
    expect(act()).toBe('block:button');
    key(input, 'End');
    expect(act()).toBe('block:html');
    key(input, 'Home');
    expect(act()).toBe('block:text');
    // search shows both groups; Down crosses from blocks into row layouts
    type('col'); // matches "column" layouts and fuzzy "html"? -> only rows have "col"
    expect(qa('.mc-ins-opt').every((o) => o.dataset.insItem!.startsWith('row:'))).toBe(true);
    type('l'); // many results in both groups
    const groups = new Set(qa('.mc-ins-opt').map((o) => o.dataset.insItem!.split(':')[0]));
    expect(groups.size).toBe(2);
    expect(qa('.mc-ins-group')).toHaveLength(2);
    for (let i = 0; i < 10; i++) key(input, 'ArrowDown');
    expect(act()!.startsWith('row:')).toBe(true);
  });

  it('Left/Right move the caret while typing, the options once arrows were used', () => {
    mount();
    q('.mc-ins-append').click();
    const input = q('.mc-ins-input');
    type('t');
    const a0 = q('.mc-ins-opt.on').dataset.insItem;
    expect(key(input, 'ArrowRight').defaultPrevented).toBe(false); // caret
    expect(q('.mc-ins-opt.on').dataset.insItem).toBe(a0);
    key(input, 'ArrowDown');
    expect(key(input, 'ArrowLeft').defaultPrevented).toBe(true);
  });

  it('Tab cycles inside the dialog; tabs switch with arrows; Down from the tab list enters the grid', () => {
    mount();
    q('.mc-ins-append').click();
    const input = q('.mc-ins-input');
    key(input, 'Tab');
    expect(document.activeElement).toBe(q('.mc-ins-x')); // jsdom has no CSS: the close button (bottom sheet only) counts as visible
    key(document.activeElement!, 'Tab');
    expect(document.activeElement).toBe(q('.mc-ins-tab.on'));
    key(document.activeElement!, 'ArrowRight');
    expect(q('.mc-ins-tab.on').dataset.insTab).toBe('rows');
    expect(document.activeElement).toBe(q('.mc-ins-tab.on'));
    key(document.activeElement!, 'ArrowRight');
    expect(q('.mc-ins-tab.on').dataset.insTab).toBe('patterns');
    expect(q('.mc-ins-empty').textContent).toContain('coming soon');
    key(document.activeElement!, 'ArrowLeft');
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(input);
    expect(q('.mc-ins-opt.on').dataset.insItem).toBe('row:1');
    key(input, 'Tab', { shiftKey: true });
    expect(pop()!.contains(document.activeElement)).toBe(true); // wraps (the close button is focusable in jsdom: no CSS)
  });

  it('renders the query as text only (no markup from the search box)', () => {
    mount();
    q('.mc-ins-append').click();
    type('<img src=x onerror="window.__x=1"><b>hi</b>');
    expect(pop()!.querySelector('img, b')).toBeNull();
    expect(q('.mc-ins-empty').textContent).toContain('<img src=x');
    expect((window as any).__x).toBeUndefined();
  });

  it('touch opens without focusing search (no virtual keyboard over the sheet)', () => {
    mount();
    const btn = q('.mc-block > .mc-ins-after .mc-ins-btn');
    const pe = new Event('pointerdown', { bubbles: true }) as any;
    pe.pointerType = 'touch';
    btn.dispatchEvent(pe);
    btn.click();
    expect(pop()).not.toBeNull();
    expect(document.activeElement).not.toBe(q('.mc-ins-input'));
    expect(document.activeElement).toBe(pop()); // focus is in the dialog (screen readers), but no virtual keyboard
    key(pop()!, 'ArrowDown');
    key(pop()!, 'Enter'); // a hardware keyboard still works from the dialog itself
    expect(pop()).toBeNull();
  });

  it('no key pressed in the popover reaches the editor shortcuts (?, Ctrl+Z, Delete on a tab)', () => {
    mount();
    q('.mc-block').click();
    const n = allBlocks().length;
    q('.mc-block.selected > .mc-chrome [data-act="insert"]').click();
    const tabBtn = q('.mc-ins-tab.on');
    tabBtn.focus();
    const seen: string[] = [];
    const spy = (e: KeyboardEvent) => seen.push(e.key);
    document.addEventListener('keydown', spy);
    try {
      for (const k of ['?', 'Delete', 'Backspace']) key(tabBtn, k);
      key(tabBtn, 'z', { ctrlKey: true });
      key(q('.mc-ins-input'), 'x');
    } finally { document.removeEventListener('keydown', spy); }
    expect(seen).toEqual([]);
    expect(allBlocks()).toHaveLength(n);
    expect(host.querySelector('.mc-shortcuts, [role="dialog"]:not(.mc-ins-pop)')).toBeNull();
    expect(pop()).not.toBeNull();
  });

  it('announces result counts through a persistent live region (not aria-hidden); aria-controls always resolves', () => {
    mount();
    q('.mc-ins-append').click();
    const sr = q('.mc-ins-sr');
    expect(sr.getAttribute('role')).toBe('status');
    expect(sr.closest('[aria-hidden="true"]')).toBeNull();
    type('image');
    expect(sr.textContent).toBe('1 results');
    expect(q('.mc-ins-sr')).toBe(sr); // same node, not re-created
    type('zzqx');
    expect(sr.textContent).toContain('Nothing matches');
    const ref = (el: Element) => document.getElementById(el.getAttribute('aria-controls')!);
    expect(ref(q('.mc-ins-input'))).not.toBeNull();
    q('[data-ins-tab="patterns"]').click();
    expect(ref(q('.mc-ins-input'))).not.toBeNull();
    qa('.mc-ins-tab').forEach((tb) => expect(ref(tb)).not.toBeNull());
  });

  it('narrow editor: bottom sheet is modal, sized to the editor, and locks background scroll until closed', () => {
    mount();
    const root = q('.mc-root');
    Object.defineProperty(root, 'clientWidth', { configurable: true, value: 390 });
    q('.mc-ins-append').click();
    expect(pop()!.classList.contains('mc-ins-sheet')).toBe(true);
    expect(pop()!.getAttribute('aria-modal')).toBe('true');
    expect(q('.mc-ins-backdrop')).not.toBeNull();
    expect(root.classList.contains('mc-ins-locked')).toBe(true);
    expect(document.documentElement.style.overflow).toBe('hidden');
    key(q('.mc-ins-input'), 'Escape');
    expect(root.classList.contains('mc-ins-locked')).toBe(false);
    expect(document.documentElement.style.overflow).toBe('');
    expect(host.querySelector('.mc-ins-backdrop')).toBeNull();
  });

  it('an outside pointerdown closes without inserting; a drag start closes it and makes the + controls inert', () => {
    mount();
    const n = allBlocks().length;
    q('.mc-ins-append').click();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(pop()).toBeNull();
    expect(allBlocks()).toHaveLength(n);
    q('.mc-ins-append').click();
    q('[data-block-type="text"]').dispatchEvent(new Event('dragstart', { bubbles: true }));
    // (onCancel on drag is covered in the API tests below)
    expect(pop()).toBeNull();
    expect(q('.mc-root').classList.contains('mc-ins-dragging')).toBe(true);
    q('[data-block-type="text"]').dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(q('.mc-root').classList.contains('mc-ins-dragging')).toBe(false);
  });

  it('follows the editor drag lifecycle (mc:dragstart / mc:dragend, touch included); an OS file drag uses HTML5 events', () => {
    mount();
    const root = q('.mc-root');
    q('.mc-ins-append').click();
    root.dispatchEvent(new CustomEvent('mc:dragstart', { detail: { payload: { kind: 'move-block', id: 'x' }, input: 'touch' } }));
    expect(pop()).toBeNull();
    expect(root.classList.contains('mc-ins-dragging')).toBe(true);
    root.dispatchEvent(new Event('pointermove')); // a touch drag moves the pointer: the + controls stay inert
    document.dispatchEvent(new Event('drop', { bubbles: true }));
    expect(root.classList.contains('mc-ins-dragging')).toBe(true);
    root.dispatchEvent(new CustomEvent('mc:dragend', { detail: { input: 'touch' } }));
    expect(root.classList.contains('mc-ins-dragging')).toBe(false);
    // a file from the OS: dragenter -> inert, drop -> back
    q('.mc-ins-append').click();
    q('.mc-canvas').dispatchEvent(new Event('dragenter', { bubbles: true }));
    expect(pop()).toBeNull();
    expect(root.classList.contains('mc-ins-dragging')).toBe(true);
    document.dispatchEvent(new Event('drop', { bubbles: true }));
    expect(root.classList.contains('mc-ins-dragging')).toBe(false);
  });

  it('is a bottom sheet exactly where the properties panel is (host layout.breakpoints.sheet, inclusive; 0 = never) (#47)', async () => {
    const { SHEET_BREAKPOINT } = await import('../src/editor/layout.js');
    const check = (layout: NonNullable<Parameters<typeof createEditor>[1]>['layout'], cases: [number, boolean][]) => {
      mount(layout ? { layout } : {});
      const root = q('.mc-root');
      for (const [w, isSheet] of cases) {
        Object.defineProperty(root, 'clientWidth', { configurable: true, value: w });
        q('.mc-ins-append').click();
        expect(pop()!.classList.contains('mc-ins-sheet'), `width ${w}`).toBe(isSheet);
        key(q('.mc-ins-input'), 'Escape');
      }
      ed.destroy();
    };
    check(undefined, [[SHEET_BREAKPOINT - 1, true], [SHEET_BREAKPOINT, true], [SHEET_BREAKPOINT + 1, false]]);
    check({ breakpoints: { sheet: 0 } }, [[390, false]]); // the host turned the sheet off: a popover even on a phone
    check({ breakpoints: { sheet: 800 } }, [[700, true], [801, false]]);
  });

  it('follows the UI language', () => {
    mount({ locale: 'ja' });
    q('.mc-ins-append').click();
    expect(q('.mc-ins-input').getAttribute('placeholder')).toBe('ブロックやレイアウトを検索');
    expect(qa('.mc-ins-tab').map((b) => b.textContent)).toEqual(['ブロック', '行レイアウト', 'パターン']);
    type('image'); // English still works in a Japanese UI
    expect(q('.mc-ins-opt.on').textContent).toBe('画像');
  });
});

describe('palette click-to-add position', () => {
  it('goes right after the selected block, after the selected row, else as a new row at the end', () => {
    mount();
    const target = qa('.mc-block')[3];
    target.click();
    q('[data-block-type="divider"]').click();
    const ids2 = qa('.mc-block').map((b) => b.dataset.id);
    expect(ids2.indexOf(q('.mc-block.selected').dataset.id)).toBe(ids2.indexOf(target.dataset.id) + 1);
    expect(q('.mc-block.selected').classList.contains('mc-just-added')).toBe(true);
    // row selected -> new row after it
    const row = qa('.mc-row')[1];
    row.click();
    q('[data-block-type="button"]').click();
    let rows = ed.getDesign().rows;
    expect(rows[2].columns[0].blocks[0].type).toBe('button');
    // nothing selected -> end
    q('.mc-canvas').click();
    q('[data-block-type="spacer"]').click();
    rows = ed.getDesign().rows;
    expect(rows[rows.length - 1].columns[0].blocks[0].type).toBe('spacer');
    // row layouts: after the selected block's row
    qa('.mc-block')[0].click();
    q('[data-tab="rows"]').click();
    q('[data-row-layout="1:2"]').click();
    expect(ed.getDesign().rows[1].ratios).toEqual([1, 2]);
  });

  it('scrolls the new item into view inside the editor only (never scrollIntoView, which would shift host page containers)', () => {
    mount();
    const wrap = q('.mc-canvas-wrap');
    wrap.style.overflowY = 'auto';
    Object.defineProperty(wrap, 'scrollHeight', { configurable: true, value: 3000 });
    Object.defineProperty(wrap, 'clientHeight', { configurable: true, value: 500 });
    const scrollTo = vi.fn();
    (wrap as any).scrollTo = scrollTo;
    const siv = vi.fn();
    const proto = HTMLElement.prototype as any;
    const had = proto.scrollIntoView;
    proto.scrollIntoView = siv;
    try {
      q('[data-block-type="image"]').click(); // jsdom: zero-size rects -> "not visible" -> scroll
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(siv).not.toHaveBeenCalled();
    } finally { proto.scrollIntoView = had; }
  });
});

describe('inserter API (for the slash command, 1-2)', () => {
  function setup() {
    const root = document.createElement('div');
    const canvasWrap = document.createElement('div');
    root.append(canvasWrap);
    document.body.append(root);
    const i18n = createI18n('en');
    const ctx = { dom: { root, canvasWrap }, i18n, t: i18n.t } as unknown as EditorCtx;
    const actions = { insertBlockAt: vi.fn(), insertRowAt: vi.fn() };
    return { root, ins: createInserter(ctx, { actions: actions as any }), actions };
  }

  it('open(at, { query, focusSearch:false }) + setQuery + handleKey drive it from another element', () => {
    const { root, ins, actions } = setup();
    const editable = document.createElement('div');
    editable.tabIndex = 0;
    root.append(editable);
    editable.focus();
    const onInsert = vi.fn();
    ins.open({ kind: 'col', colId: 'c1', index: 2 }, { query: '/ima', focusSearch: false, anchor: editable, onInsert });
    expect(ins.isOpen()).toBe(true);
    expect(document.activeElement).toBe(editable);
    expect(ins.target()).toEqual({ kind: 'col', colId: 'c1', index: 2 });
    expect(root.querySelector<HTMLElement>('.mc-ins-opt.on')!.dataset.insItem).toBe('block:image');
    ins.setQuery('/but');
    expect(root.querySelector<HTMLElement>('.mc-ins-opt.on')!.dataset.insItem).toBe('block:button');
    const ev = new KeyboardEvent('keydown', { key: 'Enter' });
    expect(ins.handleKey(ev)).toBe(true);
    expect(actions.insertBlockAt).toHaveBeenCalledWith('button', { kind: 'col', colId: 'c1', index: 2 }, { focus: true });
    expect(onInsert).toHaveBeenCalledWith(expect.objectContaining({ id: 'block:button' }));
    expect(ins.isOpen()).toBe(false);
    ins.destroy();
  });

  it('a drag start or re-targeting cancels the open request (onCancel), so a slash command never gets stuck', () => {
    const { root, ins } = setup();
    const onCancel = vi.fn();
    ins.open({ kind: 'row', index: 0 }, { focusSearch: false, onCancel });
    root.dispatchEvent(new CustomEvent('mc:dragstart', { detail: { payload: { kind: 'new-block', type: 'text' }, input: 'html5' } }));
    expect(ins.isOpen()).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
    root.dispatchEvent(new CustomEvent('mc:dragend', { detail: { input: 'html5' } }));
    const onCancel2 = vi.fn();
    ins.open({ kind: 'row', index: 0 }, { focusSearch: false, onCancel: onCancel2 });
    ins.open({ kind: 'row', index: 1 }, { focusSearch: false });
    expect(onCancel2).toHaveBeenCalledTimes(1);
    ins.destroy();
  });

  it('Esc through handleKey cancels (onCancel) and ignores IME composition', () => {
    const { ins } = setup();
    const onCancel = vi.fn();
    ins.open({ kind: 'row', index: 0 }, { focusSearch: false, onCancel });
    expect(ins.handleKey(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }))).toBe(false);
    expect(ins.handleKey(new KeyboardEvent('keydown', { key: 'a' }))).toBe(false);
    expect(ins.handleKey(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(true);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(ins.isOpen()).toBe(false);
    ins.destroy();
  });
});

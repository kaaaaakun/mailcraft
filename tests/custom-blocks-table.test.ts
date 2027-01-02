// @vitest-environment jsdom
// The `table` attribute of custom blocks and its panel field (src/editor/table-field.ts), for any plugin.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, defineBlocks, getDesignJsonSchema, normalizeCustomBlock, type CustomBlock, type CustomBlockDefinition, type CustomRenderCtx, type Design, type EditorInstance } from '../src';
import { LIGHT_TEXT } from '../src/core/render/dark';
import { editTable, setCell } from '../src/editor/table-field';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- attrs need the index signature of a type alias
type GridAttrs = { grid: string[][]; note: string };
const grid: CustomBlockDefinition<GridAttrs> = {
  type: 'test/grid',
  title: 'Grid',
  attributes: { grid: { type: 'table', maxRows: 3, maxColumns: 2, maxLength: 10, default: [['a', 'b']] }, note: { type: 'string' } },
  panel: [{ id: 'g', title: 'Grid', fields: [{ kind: 'table', key: 'grid', label: 'Cells' }, { kind: 'text', key: 'note', label: 'Note' }] }],
  render: (a, ctx) => ctx.html`<p>${a.grid.map((r) => r.join(',')).join(';')}</p>`,
};
const blocks = defineBlocks([grid]);
const block = (attrs: Record<string, unknown>) => ({ id: 'b1', type: 'test/grid', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs }) as unknown as CustomBlock;
const norm = (v: unknown) => (normalizeCustomBlock(block({ grid: v }), blocks).attrs as GridAttrs).grid;

describe('table attribute (core)', () => {
  it('keeps every row and cell, also past the limits and in rows of different lengths; what is no text becomes one', () => {
    expect(norm([['1', '2', '3'], [], ['4'], ['5'], ['6']])).toEqual([['1', '2', '3'], [], ['4'], ['5'], ['6']]);
    expect(norm([[1, null, true, { a: 1 }], 'x', null])).toEqual([['1', '', 'true', ''], [], []]);
    expect(norm([['{{ first_name }}'.padStart(20, 'x')]])[0][0].length).toBeLessThanOrEqual(10);
  });
  it('the default: for a missing or unusable value, not for an empty table', () => {
    expect([norm(undefined), norm('x'), norm([])]).toEqual([[['a', 'b']], [['a', 'b']], []]);
  });
  it('a table in a list, and a default that is no table, are refused', () => {
    const def = (attributes: unknown) => () => defineBlocks([{ type: 'test/x', title: 'X', attributes, render: (_a: unknown, ctx: CustomRenderCtx) => ctx.html`` } as never]);
    expect(def({ l: { type: 'list', item: { t: { type: 'table' } } } })).toThrow(/unknown type/);
    expect(def({ t: { type: 'table', default: ['x'] } })).toThrow(/default must be an array of rows/);
  });
  it('JSON schema: rows of texts, with the limits', () => {
    expect(JSON.stringify(getDesignJsonSchema(blocks))).toContain('"grid":{"type":"array","maxItems":3,"items":{"type":"array","maxItems":2,"items":{"type":"string","maxLength":10}}}');
  });
});

describe('editing the cells', () => {
  const edit = (cells: string[][], ...ops: Parameters<typeof editTable>[1][]) => { for (const o of ops) editTable(cells, o); return cells; };
  it('rows of different lengths: a column goes in and out at the same place, shorter rows stay', () => {
    expect(edit([['a', 'b', 'c'], ['d']], { op: 'addColumn', at: 1 })).toEqual([['a', 'b', '', 'c'], ['d']]);
    expect(edit([['a', 'b', 'c'], ['d']], { op: 'removeColumn', at: 1 })).toEqual([['a', 'c'], ['d']]);
    expect(edit([['a', 'b'], ['d']], { op: 'addRow', at: 1 })).toEqual([['a', 'b'], ['d'], ['', '']]);
  });
  it('an empty table starts with the one cell that the panel shows; the last row and column stay', () => {
    expect(edit([], { op: 'addRow', at: 0 })).toEqual([[''], ['']]);
    expect(edit([[], []], { op: 'addColumn', at: 0 })).toEqual([['', ''], []]);
    expect(edit([['a']], { op: 'removeColumn', at: 0 }, { op: 'removeRow', at: 0 })).toEqual([['a']]);
    const cells: string[][] = [['a']];
    setCell(cells, 2, 1, 'x');
    expect(cells).toEqual([['a'], [], ['', 'x']]);
  });
});

let ed: EditorInstance | null = null;
const said: string[] = [];
afterEach(() => { ed?.destroy(); ed = null; said.length = 0; document.body.replaceChildren(); });
const mount = (cells: unknown, options: Partial<Parameters<typeof createEditor>[1]> = {}) => {
  const el = document.createElement('div');
  document.body.append(el);
  const design = { body: {}, rows: [{ id: 'r1', ratios: [1], columns: [{ id: 'c1', blocks: [block({ grid: cells })] }] }] } as unknown as Design;
  ed = createEditor(el, { design, blocks, ...options });
  el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
  const cell = (r: number, c: number) => el.querySelector<HTMLInputElement>(`.mc-table [data-cell="${r}:${c}"]`)!;
  return {
    el, cell,
    saved: () => (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: GridAttrs }).attrs.grid,
    type: (r: number, c: number, text: string) => { const i = cell(r, c); i.focus(); i.value = text; i.dispatchEvent(new Event('input', { bubbles: true })); },
    button: (name: string) => el.querySelector<HTMLButtonElement>(`.mc-table button[aria-label="${name}"]`),
  };
};

describe('table field (panel)', () => {
  it('typing in a cell is one undo step, the next cell another one', () => {
    const t = mount([['a', 'b']]);
    t.type(0, 0, 'x'); t.type(0, 0, 'xy'); t.type(0, 1, 'z');
    expect(t.saved()).toEqual([['xy', 'z']]);
    ed!.undo();
    expect(t.saved()).toEqual([['xy', 'b']]);
    ed!.undo();
    expect(t.saved()).toEqual([['a', 'b']]);
  });
  it('the buttons act on the cell that had the focus, say so in their names, and put the focus into the new or next cell', () => {
    const t = mount([['a', 'b'], ['c', 'd']]);
    t.cell(0, 0).focus();
    t.button('Add a row below row 1')!.click();
    expect(t.saved()).toEqual([['a', 'b'], ['', ''], ['c', 'd']]);
    expect(document.activeElement).toBe(t.cell(1, 0));
    expect(t.button('Add a row below row 2')!.disabled, 'three rows are the limit').toBe(true);
    t.cell(2, 1).focus();
    t.button('Remove row 3')!.click();
    expect(t.saved()).toEqual([['a', 'b'], ['', '']]);
    expect(document.activeElement).toBe(t.cell(1, 1));
    t.button('Remove column 2')!.click();
    expect(document.activeElement).toBe(t.cell(1, 0));
    expect(t.button('Remove column 1')!.disabled).toBe(true);
    ed!.undo();
    expect(t.saved()).toEqual([['a', 'b'], ['', '']]);
  });
  it('past the limits: the cells of the email are shown, a hint says that the rest is kept, and removing a row brings the next one in', () => {
    const t = mount([['1', '2', '3'], ['4'], ['5'], ['6']]);
    expect(t.el.querySelectorAll('.mc-table [data-cell]')).toHaveLength(6);
    expect(t.el.querySelector('.mc-table .mc-hint')!.textContent).toContain('stays in the saved design');
    expect(t.el.querySelector('.mc-table .mc-hint')!.textContent).toContain('arrow keys');
    t.cell(0, 0).focus();
    t.button('Remove row 1')!.click();
    expect(t.cell(2, 0).value).toBe('6');
    expect(t.saved()).toEqual([['4'], ['5'], ['6']]);
  });
  it('by keyboard: the grid is one Tab stop, so the buttons stay about the cell one came from', () => {
    const t = mount([['a', 'b'], ['c', 'd'], ['e', 'f']], { mergeTags: [{ name: 'Name', value: '{{name}}' }] });
    t.cell(1, 0).focus();
    const stops = [...t.el.querySelectorAll<HTMLElement>('.mc-table input, .mc-table button')].filter((x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled);
    expect(stops.filter((x) => x.tagName === 'INPUT')).toEqual([t.cell(1, 0)]);
    for (const stop of stops.slice(0, -1).reverse()) stop.focus(); // Shift+Tab back to the first button
    t.button('Remove row 2')!.click();
    expect(t.saved()).toEqual([['a', 'b'], ['e', 'f']]);
  });
  it('before a cell is used, the buttons add at the end and Tab goes to the first cell; the hint about the keys is read with the table', () => {
    const t = mount([['a', 'b'], ['c', 'd']]);
    expect([...t.el.querySelectorAll<HTMLElement>('.mc-table input')].filter((x) => x.tabIndex >= 0)).toEqual([t.cell(0, 0)]);
    expect(t.button('Add a row below row 2')).not.toBeNull();
    const fs = t.el.querySelector('.mc-table')!;
    const hint = document.getElementById(fs.getAttribute('aria-describedby')!)!;
    expect(hint.textContent).toContain('arrow keys');
    expect(hint.querySelector('br')).not.toBeNull(); // (one sentence a line)
  });
  it('by keyboard: arrow keys and Enter move between the cells, sideways only from the end of the text', () => {
    const t = mount([['ab', 'b'], ['c', 'd']]);
    const key = (k: string, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }); document.activeElement!.dispatchEvent(e); return e.defaultPrevented; };
    const at = () => (document.activeElement as HTMLElement).dataset.cell;
    t.cell(0, 0).focus();
    t.cell(0, 0).setSelectionRange(1, 1);
    expect([key('ArrowRight'), at()]).toEqual([false, '0:0']);
    t.cell(0, 0).setSelectionRange(2, 2);
    expect([key('ArrowRight'), at(), t.cell(0, 1).selectionEnd]).toEqual([true, '0:1', 0]);
    expect([key('Enter', { isComposing: true }), at()]).toEqual([false, '0:1']); // the Enter that ends a Japanese input
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- how Safari marks it
    expect([key('Enter', { keyCode: 229 }), at()]).toEqual([false, '0:1']); // the same in Safari
    expect([key('Enter'), at()]).toEqual([true, '1:1']);
    t.cell(1, 1).setSelectionRange(0, 0);
    expect([key('ArrowLeft'), at(), t.cell(1, 0).selectionStart]).toEqual([true, '1:0', 1]); // (the end of "c")
    expect([key('ArrowUp'), at()]).toEqual([true, '0:0']);
    expect([key('ArrowUp'), at()]).toEqual([true, '0:0']);
  });
  it('a text over `maxLength` is cut in the field too, and a merge tag that does not fit is refused', () => {
    const t = mount([['a', 'b']], { mergeTags: [{ name: 'Name', value: '{{name}}' }] });
    t.type(0, 0, '123456789012');
    expect([t.cell(0, 0).value, t.saved()[0][0]]).toEqual(['1234567890', '1234567890']);
    expect(t.el.querySelector('.mc-table .mc-count:not([hidden])')!.textContent).toContain('10');
    t.el.querySelector<HTMLButtonElement>('.mc-table-tag button')!.click();
    t.el.querySelector<HTMLElement>('.mc-mt-opt')!.click();
    expect([t.cell(0, 0).value, t.saved()[0][0]]).toEqual(['1234567890', '1234567890']);
  });
  it('an empty table can be typed into', () => {
    const t = mount([]);
    t.type(0, 0, 'x');
    expect(t.saved()).toEqual([['x']]);
  });
  it('the merge-tag button belongs to the current cell', () => {
    const t = mount([['a', 'b']], { mergeTags: [{ name: 'Name', value: '{{name}}' }] });
    t.cell(0, 0).focus();
    expect(t.el.querySelectorAll('.mc-table-tag button')).toHaveLength(1);
    t.el.querySelector<HTMLButtonElement>('.mc-table-tag button')!.click();
    t.el.querySelector<HTMLElement>('.mc-mt-opt')!.click();
    expect(t.saved()[0][0]).toContain('{{name}}');
    expect(t.saved()[0][1]).toBe('b');
  });
  it('styles: the email keeps its own default text color in the dark editor theme, and the hidden hints stay inside the scrolling grid', async () => {
    const t = mount([['a', 'b']], { theme: { mode: 'dark' } });
    const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(p: string, e: string): string };
    const css = ['base', 'canvas', 'table-field'].map((f) => fs.readFileSync(`src/editor/styles/${f}.css`, 'utf8')).join('\n'); // style sheets are empty in tests
    t.el.append(Object.assign(document.createElement('style'), { textContent: css }));
    expect(getComputedStyle(t.el.querySelector('.mc-canvas p')!).color).toBe('rgb(0, 0, 0)');
    expect(getComputedStyle(t.el.querySelector('.mc-canvas p')!.parentElement!).getPropertyValue('color-scheme')).toBe('light'); // (links)
    expect(LIGHT_TEXT).toBe('#000000'); // what the exported email uses
    expect(getComputedStyle(t.el.querySelector('.mc-table-scroll')!).position).toBe('relative');
  });
});

import type { I18n } from '../i18n/index.js';
import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import { isImeKeydown } from './shortcuts.js';

// ---------- table field of a custom block's panel (CustomTableField) ----------
//
//   fieldset.mc-table  [legend: label  (rows x columns)]
//   ├─ div.mc-table-tools   + row · + column · remove row · remove column · { } : they act on the current cell
//   ├─ div.mc-table-scroll  a grid of text inputs (scrolls sideways when the panel is narrow)
//   └─ p.mc-hint            the limits; what is stored past them
//
// The grid is one Tab stop (the current cell); arrow keys and Enter move inside it. With a stop per cell, going back to the
// buttons by keyboard would pass the other cells, and the buttons would then be about the wrong one.
//
// Every button press is one store change (= one undo step) and re-renders the panel; focus then goes to the cell in question.

/** Where a row / column is added (after) or removed. */
export interface TableOp { op: 'addRow' | 'addColumn' | 'removeRow' | 'removeColumn'; at: number }

const columnsOf = (cells: readonly (readonly string[])[]) => cells.reduce((n, r) => Math.max(n, r.length), 0);

/** Applies `o` to `cells` in place. Every other cell keeps its text and order; the last row and column stay. */
export function editTable(cells: string[][], o: TableOp): void {
  if (!cells.length) cells.push([]);
  if (!columnsOf(cells)) cells[0].push(''); // nothing stored yet: the one empty cell that the panel shows
  const width = columnsOf(cells);
  if (o.op === 'addRow') cells.splice(o.at + 1, 0, Array.from({ length: width }, () => ''));
  // (a shorter row has nothing there to move)
  else if (o.op === 'addColumn') { for (const r of cells) if (r.length > o.at) r.splice(o.at + 1, 0, ''); }
  else if (o.op === 'removeRow') { if (cells.length > 1) cells.splice(o.at, 1); }
  else if (width > 1) for (const r of cells) r.splice(o.at, 1);
}
/** Writes one cell in place, filling up a row that is shorter. */
export function setCell(cells: string[][], row: number, column: number, text: string): void {
  while (cells.length <= row) cells.push([]);
  const r = cells[row];
  while (r.length < column) r.push('');
  r[column] = text;
}

export interface TableFieldOptions {
  i18n: I18n;
  /** Stable name (data-table on the fieldset, to find the re-rendered cells again). */
  name: string;
  label: string;
  cells: readonly (readonly string[])[];
  maxRows: number;
  maxColumns: number;
  /** One cell was typed in. */
  set(row: number, column: number, text: string): void;
  /** Applies the operation as one undo step (and re-renders the panel synchronously). */
  apply(op: TableOp): void;
  /** Keeps the text of a cell (the element around its input) within the attribute's length, and says so. */
  limit?(cell: HTMLElement): void;
  /** The merge-tag `{ }` button of one input, when the editor has merge tags. */
  tagButton?(input: HTMLInputElement): HTMLElement | null;
  announce?: (message: string) => void;
}

let uid = 0;
export function tableField(o: TableFieldOptions): HTMLElement {
  const t = o.i18n.t.bind(o.i18n);
  const allColumns = Math.max(1, columnsOf(o.cells));
  const allRows = Math.max(1, o.cells.length);
  // the grid shows what the email can show; the rest stays stored and moves in when a row / column is removed
  const rows = Math.min(allRows, o.maxRows);
  const columns = Math.min(allColumns, o.maxColumns);
  let cur = { row: rows - 1, column: columns - 1 };

  const fs = h('fieldset', { class: 'mc-table', 'data-table': o.name });
  const host = () => fs.closest('.mc-panel') ?? fs.ownerDocument;
  const focusCell = (row: number, column: number) => {
    const fresh = Array.from(host().querySelectorAll<HTMLElement>('.mc-table')).find((f) => f.dataset.table === o.name);
    fresh?.querySelector<HTMLElement>(`[data-cell="${row}:${column}"]`)?.focus();
  };

  const tags = h('span', { class: 'mc-table-tag' });
  const act = (op: TableOp['op'], ico: IconName, text: string, aria: () => string, disabled: boolean, after: () => [number, number]) => {
    const btn = h('button', { type: 'button', class: 'mc-table-btn', 'data-table-act': op, disabled }, icon(ico, 14), h('span', { 'aria-hidden': 'true' }, text));
    btn.addEventListener('click', () => {
      const done = aria();
      const [r, c] = after();
      o.apply({ op, at: op.endsWith('Row') ? cur.row : cur.column });
      focusCell(r, c);
      o.announce?.(t('tableDone', { what: done }));
    });
    return { btn, name: () => { btn.setAttribute('aria-label', aria()); btn.title = aria(); } };
  };
  const row = () => ({ n: cur.row + 1 });
  const column = () => ({ n: cur.column + 1 });
  const acts = [
    act('addRow', 'plus', t('tableRow'), () => t('tableAddRow', row()), allRows >= o.maxRows, () => [cur.row + 1, 0]),
    act('addColumn', 'plus', t('tableColumn'), () => t('tableAddColumn', column()), allColumns >= o.maxColumns, () => [cur.row, cur.column + 1]),
    act('removeRow', 'trash', t('tableRow'), () => t('tableRemoveRow', row()), allRows <= 1, () => [Math.min(cur.row, Math.min(allRows - 1, o.maxRows) - 1), cur.column]),
    act('removeColumn', 'trash', t('tableColumn'), () => t('tableRemoveColumn', column()), allColumns <= 1, () => [cur.row, Math.min(cur.column, Math.min(allColumns - 1, o.maxColumns) - 1)]),
  ];

  const grid = h('div', { class: 'mc-table-grid', style: `grid-template-columns:repeat(${columns},minmax(88px,1fr))` });
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
    grid.append(h('div', { class: 'mc-table-cell' }, h('input', {
      type: 'text', tabindex: '-1', value: o.cells[r]?.[c] ?? '', spellcheck: 'false', 'data-cell': `${r}:${c}`, 'aria-label': t('tableCell', { row: r + 1, column: c + 1 }),
      'on:input': (e: Event) => o.set(r, c, (e.target as HTMLInputElement).value),
      'on:focus': () => select(r, c),
    })));
  }
  grid.addEventListener('keydown', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || isImeKeydown(e) || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    // sideways only from the end of the text: the arrow keys move the caret first
    const caret = el.selectionStart === el.selectionEnd ? el.selectionStart : null;
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], Enter: [1, 0], ...(caret === 0 ? { ArrowLeft: [0, -1] } : {}), ...(caret === el.value.length ? { ArrowRight: [0, 1] } : {}) }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = grid.querySelector<HTMLInputElement>(`[data-cell="${cur.row + step[0]}:${cur.column + step[1]}"]`);
    next?.focus();
    // sideways, the caret goes on where the text is entered: the next press passes through it
    if (step[1]) next?.setSelectionRange(...(step[1] > 0 ? [0, 0] as const : [next.value.length, next.value.length] as const));
  });
  const limited = new Set<HTMLElement>();
  /** The cell that the buttons are about: named in their labels, marked in the grid. */
  function select(r: number, c: number): void {
    cur = { row: r, column: c };
    for (const a of acts) a.name();
    for (const el of grid.querySelectorAll<HTMLInputElement>('input')) {
      const on = el.dataset.cell === `${r}:${c}`;
      el.classList.toggle('mc-table-cur', on);
      el.tabIndex = on ? 0 : -1;
      if (!on) continue;
      const cell = el.parentElement;
      if (cell && !limited.has(cell)) { limited.add(cell); o.limit?.(cell); } // (only the cells that are used)
      tags.replaceChildren(...[o.tagButton?.(el)].filter((b): b is HTMLElement => !!b));
    }
  }
  // until a cell is used, the buttons add at the end, while Tab enters the grid at its start
  select(cur.row, cur.column);
  for (const el of grid.querySelectorAll<HTMLInputElement>('input')) el.tabIndex = el.dataset.cell === '0:0' ? 0 : -1;

  const hint = `mc-table-hint-${++uid}`;
  fs.setAttribute('aria-describedby', hint);
  const over = allRows > o.maxRows || allColumns > o.maxColumns;
  fs.append(
    h('legend', { class: 'mc-field-label mc-list-legend' }, h('span', {}, o.label), h('span', { class: 'mc-list-count' }, t('tableSize', { rows: allRows, columns: allColumns }))),
    h('div', { class: 'mc-table-tools' }, ...acts.map((a) => a.btn), tags),
    h('div', { class: 'mc-table-scroll' }, grid),
    h('p', { class: 'mc-hint', id: hint }, t(over ? 'tableOver' : 'tableLimits', { rows: o.maxRows, columns: o.maxColumns }), h('br'), t('tableKeys')),
  );
  return fs;
}

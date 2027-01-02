/** docs/requirements/table-block.md, run as tests (docs/spec-as-test.md): each table row, through the public API. */
import { afterEach, describe, expect, it } from 'vitest';
import doc from '../docs/requirements/table-block.md?raw';
import { auditDesign, createDesign, createEditor, createRow, defineBlocks, renderHtml, renderPlainText, type Design } from '../src';
import { createTableBlock, tableBlock } from '../src/blocks';
import { outlookView } from './helpers/htmlCheck';
import { pairUp, parseRequirements, type Cell } from './spec/requirements';

const reqs = parseRequirements(doc);
const blocks = defineBlocks([tableBlock]);

/** The value a word in the document stands for; a word nobody defined is an error, not a guess. */
function meaning<T>(word: Cell, words: Record<string, T>): T {
  if (typeof word !== 'string' || !Object.hasOwn(words, word)) throw new Error(`"${String(word)}" is not one of: ${Object.keys(words).join(', ')}`);
  return words[word];
}
const design = (attrs: Record<string, unknown>, body: Partial<Design['body']> = {}): Design => {
  const d = createDesign();
  Object.assign(d.body, body);
  const row = createRow([1]);
  row.columns[0].blocks.push({ id: 't1', type: 'mailcraft/table', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: attrs as never });
  d.rows.push(row);
  return d;
};
/** `rows` x `columns` cells, every one with its own text. */
const filled = (columns: number, rows: number) => Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_c, c) => `${r + 1}-${c + 1}`));

/** The table as an email client shows it; null when there is none. */
function shown(attrs: Record<string, unknown>, view: (html: string) => string = (h) => h): HTMLTableElement | null {
  const html = view(renderHtml(design(attrs), { blocks }));
  const page = new DOMParser().parseFromString(html.slice(html.indexOf('<body')), 'text/html'); // (the head has settings for Outlook only)
  const tables = [...page.querySelectorAll<HTMLTableElement>('table:not([role="presentation"])')]; // (the others only place things)
  expect(tables.length).toBeLessThanOrEqual(1);
  return tables.at(0) ?? null;
}
const cellsOf = (t: HTMLTableElement | null) => [...(t?.rows ?? [])].map((r) => [...r.cells].map((c) => c.textContent));
const textOf = (attrs: Record<string, unknown>) => renderPlainText(design(attrs), { blocks }).replace(/\n$/, '');
const cssColor = (c: string) => { const el = document.createElement('i'); el.style.color = c; return el.style.color; };
const findings = (d: Design, registry = blocks) => auditDesign(d, { blocks: registry, locale: 'ja' }).map((i) => i.message);
const ABOUT = { empty: 'メールに出る文がありません', limit: '超えた所の文はメールに出ません', header: '見出し行の文字色' };
const told = (word: Cell) => meaning(word, { 知らせる: 1, 知らせない: 0 });

/** Presses a button of the cells' editor; its name says which row or column it is about, after that cell was clicked. */
function press(cells: string[][], operation: string): string[][] {
  const el = document.createElement('div');
  document.body.append(el);
  const ed = createEditor(el, { design: design({ cells }), blocks, locale: 'ja' });
  el.querySelector<HTMLElement>('.mc-block[data-id="t1"]')!.click();
  const [, n, what] = /^(\d+) (行|列)目/.exec(operation)!;
  el.querySelector<HTMLInputElement>(`.mc-table [aria-label="${what === '行' ? n : 1} 行目の ${what === '列' ? n : 1} 列目"]`)!.focus();
  el.querySelector<HTMLButtonElement>(`.mc-table button[aria-label="${operation}"]`)!.click();
  const [block] = ed.getDesign().rows[0].columns[0].blocks as unknown as { attrs: { cells: string[][] } }[];
  ed.destroy();
  return block.attrs.cells;
}
afterEach(() => { document.body.replaceChildren(); });

const examples: Record<string, (...row: Cell[]) => void> = {
  'TBL-1': (cells, seen) => { for (const header of [true, false]) expect(cellsOf(shown({ cells, header }))).toEqual(seen); },
  'TBL-2': (header, looks, first, second) => {
    const read = (c: Element) => `${c.tagName} ${c.getAttribute('scope') ?? ''}`.trim();
    const kind = (word: Cell) => meaning(word, { 列の見出し: 'TH col', ふつうのセル: 'TD' });
    for (const headerBackground of ['#f1f3f4', '']) {
      const rows = [...shown({ cells: filled(2, 2), header, headerBackground })!.rows].map((r) => [...r.cells]);
      for (const c of rows[0]) expect([read(c), c.style.fontWeight]).toEqual([kind(first), meaning(looks, { 太字: 'bold', ふつう: '' })]);
      for (const c of rows[1]) expect([read(c), c.style.fontWeight]).toEqual([kind(second), '']);
    }
    // an empty first row that should be the header: it is left out, and the second row does not take its place
    expect([...shown({ cells: [['', ''], ['a', 'b']], header })!.rows].map((r) => [...r.cells].map(read))).toEqual([['TD', 'TD']]);
  },
  'TBL-3': (cells, operation, after) => { expect(press(cells as unknown as string[][], operation as string)).toEqual(after); },
  'TBL-4': (columns, color, inOutlook, line) => {
    const attrs = { cells: filled(columns as number, 2), borderColor: color };
    const t = shown(attrs, outlookView)!;
    expect(cellsOf(t)).toEqual(attrs.cells); // the same order
    for (const r of t.rows) {
      expect(r.cells).toHaveLength(inOutlook as number);
      for (const c of r.cells) expect(c.style.border).toBe(line === '枠線なし' ? '' : `1px solid ${cssColor(line as string)}`);
    }
  },
  // There is no layout here, so this checks what makes the table fit in every browser: it is as wide as the space it gets,
  // its columns share that whatever their text, and what cannot shrink (space and lines) leaves room for a character.
  // How it looks is for a real browser.
  'TBL-5': (screen, columns, overflows) => {
    meaning(overflows, { はみ出さない: true });
    const url = 'https://example.com/a-very-long-address-without-any-space-in-it';
    const html = renderHtml(design({ cells: Array.from({ length: 2 }, () => Array.from({ length: columns as number }, () => url)) }), { blocks });
    const page = new DOMParser().parseFromString(html, 'text/html');
    const t = page.querySelector<HTMLTableElement>('table:not([role="presentation"])')!;
    expect([t.getAttribute('width'), t.style.width]).toEqual(['100%', '100%']);
    expect(/table-layout:\s*fixed/.test(t.getAttribute('style')!)).toBe(true);
    expect(/word-break:\s*break-word/.test(t.getAttribute('style')!)).toBe(true);
    for (const el of [t, ...t.rows, ...t.rows[1].cells]) expect(el.getAttribute('style') ?? '').not.toMatch(/nowrap|min-width/);
    for (const c of t.rows[0].cells) {
      expect(c.getAttribute('width')).toMatch(/^\d+%$/);
      expect(c.getAttribute('style')).not.toMatch(/nowrap|(?:^|;)\s*(?:min-)?width/);
    }
    const fixed = (columns as number) * (2 * Number(t.getAttribute('cellpadding')) + 1) + 1;
    expect(fixed + (columns as number) * 15).toBeLessThanOrEqual(screen as number); // (15px: the default font size)
  },
  'TBL-6': (cells, header, lines) => { expect(textOf({ cells, header }).split('\n')).toEqual(lines); },
  'TBL-7': (where, tag, inHtml, inText) => {
    const [r, c] = meaning(where, { '見出し行の 1 列目': [0, 0], '最後の行の最後の列': [2, 2], '2 行目の 2 列目': [1, 1] });
    const cells = filled(3, 3);
    cells[r][c] = tag as string;
    expect(cellsOf(shown({ cells, header: true }))[r][c]).toBe(inHtml);
    expect(renderHtml(design({ cells }), { blocks })).toContain(inHtml); // in the source too: the sending service fills it in there
    expect(textOf({ cells })).toContain((inText as string).replace(/ を含む$/, ''));
  },
  'TBL-8': (where, behind, background, color, says) => {
    const body = meaning(where, {
      通常: { contentBackgroundColor: behind as string },
      ダークモード: { dark: { contentBackgroundColor: behind as string } },
    }) as Partial<Design['body']>;
    const d = design({ cells: filled(2, 2), header: true, headerBackground: background, headerColor: color }, body);
    expect(findings(d).filter((m) => m.includes(ABOUT.header))).toHaveLength(told(says));
  },
  'TBL-9': (columns, rows, shownColumns, shownRows) => {
    const cells = filled(columns as number, rows as number);
    const seen = cellsOf(shown({ cells }));
    expect(seen).toHaveLength(shownRows as number);
    for (const r of seen) expect(r).toHaveLength(shownColumns as number);
    expect(textOf({ cells }).split('\n').filter(Boolean)).toHaveLength(shownRows as number);
    if (!cells.length) return;
    // what is past the limit is still in the saved design after an edit somewhere else
    const el = document.createElement('div');
    document.body.append(el);
    const ed = createEditor(el, { design: design({ cells }), blocks });
    el.querySelector<HTMLElement>('.mc-block[data-id="t1"]')!.click();
    const field = el.querySelector<HTMLInputElement>('.mc-table input')!;
    field.value = 'edited';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    const [block] = ed.getDesign().rows[0].columns[0].blocks as unknown as { attrs: { cells: string[][] } }[];
    expect(block.attrs.cells).toEqual([['edited', ...cells[0].slice(1)], ...cells.slice(1)]);
    ed.destroy();
  },
  'TBL-10': (cells, says) => { expect(findings(design({ cells })).filter((m) => m.includes(ABOUT.empty))).toHaveLength(told(says)); },
  'TBL-11': (columns, rows, past, host, notice, others) => {
    meaning(others, { 変わらない: true });
    const text = meaning(past, { ある: 'x', 空: '  ', '超えた所は無い': null });
    const cells = filled(columns as number, rows as number).map((r, i) => r.map((t, j) => (i >= 50 || j >= 6 ? text! : t)));
    const hosts = { 何も決めない: defineBlocks([tableBlock]), 止める: defineBlocks([createTableBlock({ overLimitNotice: false })]), 出す: defineBlocks([createTableBlock({ overLimitNotice: true })]) };
    const registry = meaning(host, hosts);
    const d = design({ cells, headerColor: '#eeeeee' }); // (something else to say)
    const split = (r: typeof registry) => { const all = findings(d, r); return { limit: all.filter((m) => m.includes(ABOUT.limit)), rest: all.filter((m) => !m.includes(ABOUT.limit)) }; };
    expect(split(registry).limit).toHaveLength(meaning(notice, { 出る: 1, 出ない: 0 }));
    const usual = split(hosts.何も決めない).rest;
    expect(usual.some((m) => m.includes(ABOUT.header))).toBe(true);
    expect(split(registry).rest).toEqual(usual);
    expect(renderHtml(d, { blocks: registry })).toBe(renderHtml(d, { blocks }));
  },
};

describe('表ブロックの要件', () => {
  it('every requirement is checked, and every check is written down', () => {
    expect(pairUp(reqs, 'examples', examples)).toEqual({ missing: [], unwritten: [] });
    expect(pairUp(reqs, 'contract', {})).toEqual({ missing: [], unwritten: [] }); // (shared by all blocks: blocks.md)
  });
  for (const r of reqs) if (r.todo) it.todo(`${r.id} ${r.title}`); else describe(`${r.id} ${r.title}`, () => {
    for (const row of r.rows) it(row.map((c) => JSON.stringify(c)).join(' → '), () => { examples[r.id](...row); });
  });
});

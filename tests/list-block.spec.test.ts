/** docs/requirements/list-block.md, run as tests (docs/spec-as-test.md): each table row, through the public API. */
import { describe, expect, it } from 'vitest';
import doc from '../docs/requirements/list-block.md?raw';
import { auditDesign, createDesign, createRow, defineBlocks, renderHtml, renderPlainText, type Design } from '../src';
import { listBlock } from '../src/blocks';
import { outlookView } from './helpers/htmlCheck';
import { pairUp, parseRequirements, type Cell } from './spec/requirements';

const reqs = parseRequirements(doc);
const blocks = defineBlocks([listBlock]);

/** The value a word in the document stands for; a word nobody defined is an error, not a guess. */
function meaning<T>(word: Cell, words: Record<string, T>): T {
  if (typeof word !== 'string' || !Object.hasOwn(words, word)) throw new Error(`"${String(word)}" is not one of: ${Object.keys(words).join(', ')}`);
  return words[word];
}
const styleOf = (kind: Cell) => meaning(kind, { 箇条書き: 'bullet', 番号付き: 'number' });
const design = (attrs: Record<string, unknown>, body: Partial<Design['body']> = {}): Design => {
  const d = createDesign();
  Object.assign(d.body, body);
  const row = createRow([1]);
  row.columns[0].blocks.push({ id: 'l1', type: 'mailcraft/list', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: attrs as never });
  d.rows.push(row);
  return d;
};
const texts = (items: Cell) => (items as string[]).map((text) => ({ text }));

/** The list as a reader sees it: per line, the mark and the text, each with the color it is shown in. */
function lines(attrs: Record<string, unknown>, view: (html: string) => string = (h) => h) {
  const html = view(renderHtml(design(attrs), { blocks }));
  const page = new DOMParser().parseFromString(html.slice(html.indexOf('<body')), 'text/html'); // (the head has settings for Outlook only)
  const walk = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
  const seen: { text: string; color: string }[] = [];
  while (walk.nextNode()) {
    const text = walk.currentNode.textContent!.trim();
    let el = walk.currentNode.parentElement;
    while (el && !el.style.color) el = el.parentElement;
    if (text) seen.push({ text, color: el?.style.color ?? 'inherited' });
  }
  expect(seen.length % 2, 'a mark for every text').toBe(0);
  return Array.from({ length: seen.length / 2 }, (_, i) => ({ mark: seen[2 * i], text: seen[2 * i + 1] }));
}
const read = (attrs: Record<string, unknown>) => lines(attrs).map((l) => `${l.mark.text} ${l.text.text}`).join(' / ');
const cssColor = (c: string) => { const el = document.createElement('i'); el.style.color = c; return el.style.color; };
/** The mark's color must be the one the document names; the text keeps the color it has without a mark color. */
const expectColors = (kind: Cell, chosen: Cell, mark: Cell, view?: (html: string) => string) => {
  const attrs = { style: styleOf(kind), items: texts(['りんご', 'みかん']) };
  const plain = lines(attrs, view);
  const colored = lines({ ...attrs, markerColor: chosen }, view);
  expect(colored).toHaveLength(2);
  colored.forEach((l, i) => {
    expect(l.mark.color).toBe(mark === '文と同じ' ? l.text.color : cssColor(mark as string));
    expect(l.text).toEqual(plain[i].text);
  });
  return colored;
};
const findings = (d: Design) => auditDesign(d, { blocks, locale: 'ja' }).filter((i) => i.code === 'block-custom');

const examples: Record<string, (...row: Cell[]) => void> = {
  'LIST-1': (items, seen) => { expect(read({ style: 'bullet', items: texts(items) })).toBe(seen); },
  'LIST-2': (nth, mark) => {
    const all = lines({ style: 'number', items: texts(Array.from({ length: 12 }, () => 'x')) });
    expect(all[(nth as number) - 1].mark.text).toBe(mark);
  },
  'LIST-3': (from, to, items, seen) => {
    const stored = design({ style: styleOf(from), items: texts(items) });
    const [block] = stored.rows[0].columns[0].blocks as unknown as { attrs: Record<string, unknown> }[];
    expect(read({ ...block.attrs, style: styleOf(to) })).toBe(seen);
  },
  'LIST-4': (kind, chosen, mark, text) => { meaning(text, { 変わらない: true }); expectColors(kind, chosen, mark); },
  'LIST-5': (kind, chosen, first, color) => { expect(expectColors(kind, chosen, color, outlookView)[0].mark.text).toBe(first); },
  'LIST-6': (kind, items, seen) => {
    expect(renderPlainText(design({ style: styleOf(kind), items: texts(items) }), { blocks }).trim().split('\n').join(' / ')).toBe(seen);
  },
  'LIST-7': (kind, items, seen) => { expect(read({ style: styleOf(kind), items: texts(items) })).toBe(seen); },
  'LIST-8': (where, background, kind, chosen, told) => {
    const body = meaning(where, {
      通常: { contentBackgroundColor: background as string },
      ダークモード: { dark: { contentBackgroundColor: background as string } },
    }) as Partial<Design['body']>;
    const found = findings(design({ style: styleOf(kind), items: texts(['りんご']), markerColor: chosen }, body));
    expect(found.filter((f) => f.message.includes(where === '通常' ? '背景' : 'ダークモード'))).toHaveLength(meaning(told, { 知らせる: 1, 知らせない: 0 }));
  },
  'LIST-9': (stored, empty, shown) => { expect(lines({ style: 'bullet', items: texts(Array.from({ length: stored as number }, (_, i) => (i < (empty as number) ? '' : `${i}番`))) })).toHaveLength(shown as number); },
  'LIST-10': (items, told) => { expect(findings(design({ items: texts(items) }))).toHaveLength(meaning(told, { 知らせる: 1, 知らせない: 0 })); },
};

describe('箇条書きブロックの要件', () => {
  it('every requirement is checked, and every check is written down', () => {
    expect(pairUp(reqs, 'examples', examples)).toEqual({ missing: [], unwritten: [] });
    expect(pairUp(reqs, 'contract', {})).toEqual({ missing: [], unwritten: [] }); // (shared by all blocks: blocks.md)
  });
  for (const r of reqs) if (r.todo) it.todo(`${r.id} ${r.title}`); else describe(`${r.id} ${r.title}`, () => {
    for (const row of r.rows) it(row.map((c) => JSON.stringify(c)).join(' → '), () => { examples[r.id](...row); });
  });
});

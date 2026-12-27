import { describe, expect, it } from 'vitest';
import { pairUp, parseRequirements } from './requirements';

const doc = (body: string) => `# 要件\n\n前書き\n\n${body}\n`;
const ONE = '## AB-1 x\n\n確かめ方: 契約';
const table = (...lines: string[]) => `## AB-1 x\n\n確かめ方: 例\n\n${lines.join('\n')}`;

describe('requirements reader', () => {
  it('reads id, sentence, how it is checked and the example rows; other lines are prose', () => {
    const text = doc('## AB-1 ひとつめ\n\n確かめ方: 契約\n\n補足の文。\n\n## AB-2 ふたつめ\n\n確かめ方: 例\n\n| 入力 | 結果 |\n| --- | --- |\n| `" a|b "` | `3` |');
    const expected = [
      { id: 'AB-1', title: 'ひとつめ', by: 'contract', todo: false, rows: [] },
      { id: 'AB-2', title: 'ふたつめ', by: 'examples', todo: false, rows: [[' a|b ', 3]] },
    ];
    expect(parseRequirements(text)).toEqual(expected);
    expect(parseRequirements(text.replaceAll('\n', '\r\n'))).toEqual(expected);
    expect(parseRequirements(ONE)).toHaveLength(1); // no preface
    expect(parseRequirements(`# 要件: UTF-8 の件名\n\n${ONE}\n\n補足: \`a | b\` と書けます。\n\n- 箇条書き\n> 引用`)).toHaveLength(1);
  });

  it('a requirement agreed but not built yet is a todo, not a failure; once it is checked it must lose the mark', () => {
    const reqs = parseRequirements(doc('## AB-1 x\n\n確かめ方: 契約(未実装)'));
    expect(reqs[0].todo).toBe(true);
    expect(pairUp(reqs, 'contract', {})).toEqual({ missing: [], unwritten: [] });
    expect(pairUp(reqs, 'contract', { 'AB-1': 1 })).toEqual({ missing: [], unwritten: ['AB-1'] });
  });

  // a requirement or an example must never be dropped silently
  const bad: [string, string, RegExp][] = [
    ['a heading without an id', '## ひとつめ\n\n確かめ方: 契約', /Not a requirement heading/],
    ['a lowercase id', '## ab-1 x\n\n確かめ方: 契約', /Not a requirement heading/],
    ...['### AB-2 y', '# AB-2 y', '##AB-2 y', ' ## AB-2 y'].flatMap((h): [string, string, RegExp][] => [
      [`"${h}" after a requirement`, `${ONE}\n\n${h}\n\n確かめ方: 契約`, /Not a requirement heading/],
      [`"${h}" before the first one`, `${h}\n\n${ONE}`, /Not a requirement heading/],
    ]),
    ['no "確かめ方"', '## AB-1 x', /exactly one/],
    ['two "確かめ方"', `${ONE}\n確かめ方: 例`, /exactly one/],
    ['an unknown "確かめ方"', '## AB-1 x\n\n確かめ方: 目視', /write "確かめ方/],
    ['an indented "確かめ方"', '## AB-1 x\n\n 確かめ方: 契約', /write "確かめ方/],
    ['a "確かめ方" named like an object member', '## AB-1 x\n\n確かめ方: constructor', /write "確かめ方/],
    ['a "確かめ方" before the first requirement', `確かめ方: 契約\n\n${ONE}`, /write "確かめ方/],
    ['an id used twice', `${ONE}\n\n${ONE}`, /used twice/],
    ['a table that would not run', `${ONE}\n\n| a |\n| --- |\n| \`1\` |`, /would not run/],
    ['examples without rows', table('| a |', '| --- |'), /at least one row/],
    ['a table without the "---" row', table('| a |', '| `1` |', '| `2` |'), /starts with a header/],
    ['a cell that is not in backticks', table('| a |', '| --- |', '| 1 |'), /JSON in backticks/],
    ['a cell that is not JSON', table('| a |', '| --- |', '| `x` |'), /not JSON/],
    ['an indented row', table('| a |', '| --- |', '| `1` |', ' | `2` |'), /JSON in backticks/],
    ['a row without its first pipe', table('| a |', '| --- |', '| `1` |', '`2` |'), /JSON in backticks/],
    ['an empty cell', table('| a | b |', '| --- | --- |', '| `1` || `2` |'), /JSON in backticks/],
    ['a missing cell', table('| a | b |', '| --- | --- |', '| `1` |'), /1 cells under 2 columns/],
    ['an extra cell', table('| a |', '| --- |', '| `1` | `2` |'), /2 cells under 1 columns/],
    ['a row of cells without pipes around them', table('| a |', '| --- |', '| `1` |', '`2` | `3`'), /JSON in backticks/],
    ['a last row that is one piece of code', table('| a | b |', '| --- | --- |', '| `1` | `2` |', '`"x" | "y"`'), /JSON in backticks/],
    ['a last row that lost its outer bars', table('| a | b |', '| --- | --- |', '| `1` | `2` |', '1` | `2`'), /JSON in backticks/],
    ['a last row with full-width bars', table('| a |', '| --- |', '| `1` |', '｜ `2` ｜'), /JSON in backticks/],
    ['a last row without bars', table('| a |', '| --- |', '| `1` |', '`2`'), /JSON in backticks/],
    ['a heading before the first requirement that is not the title', `### 要件 AB-0 y\n\n${ONE}`, /Not a requirement heading/],
    ['a comment inside a line', `${ONE}\n\n補足 <!-- メモ -->`, /no code fences/],
    ['a code fence', `${ONE}\n\n\`\`\`\n## AB-2 y\n\`\`\``, /no code fences/],
    ['a comment', `<!-- ${ONE} -->`, /no code fences/],
    ['an empty document', '', /No requirements/],
  ];
  for (const [name, body, message] of bad) it(`refuses ${name}`, () => { expect(() => parseRequirements(doc(body))).toThrow(message); });

  it('pairUp names what is written but unchecked, and checked but unwritten', () => {
    const reqs = parseRequirements(doc('## AB-1 x\n\n確かめ方: 契約\n\n## AB-2 y\n\n確かめ方: 契約'));
    expect(pairUp(reqs, 'contract', { 'AB-2': 1, 'AB-3': 1 })).toEqual({ missing: ['AB-1'], unwritten: ['AB-3'] });
  });
});

describe('docs/requirements', () => {
  /** Written before requirements ran as tests. Do not add to this list: a new document is written as in docs/spec-as-test.md. */
  const NOT_CONVERTED = ['image-storage.md'];
  const files = import.meta.glob<string>('../../docs/requirements/**/*.md', { eager: true, query: '?raw', import: 'default' });
  const docs = Object.entries(files).map(([path, text]) => ({ name: path.replace('../../docs/requirements/', ''), text })).filter((d) => !NOT_CONVERTED.includes(d.name));
  const specs = Object.values(import.meta.glob<string>('../*.spec.test.ts', { eager: true, query: '?raw', import: 'default' })).join('\n');

  for (const { name, text } of docs) {
    const run = specs.includes(`docs/requirements/${name}?raw`);
    it(`${name} can be read, and a test runs it`, () => {
      const reqs = parseRequirements(text);
      expect(run || reqs.every((r) => r.todo), 'needs a tests/*.spec.test.ts that reads it').toBe(true);
    });
    // agreed, nothing built yet: no spec file lists these, so they are listed here
    if (!run) for (const m of text.matchAll(/^## (.+)$/gm)) it.todo(m[1]);
  }

  it('an id belongs to one document', () => {
    const ids = docs.flatMap((d) => parseRequirements(d.text).map((r) => r.id));
    expect(ids).toEqual([...new Set(ids)]);
  });
});

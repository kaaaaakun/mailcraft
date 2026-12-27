import { describe, expect, it } from 'vitest';
import { pairUp, parseRequirements } from './requirements';

const doc = (body: string) => `# 要件\n\n前書き\n\n${body}\n`;

describe('requirements reader', () => {
  it('reads id, sentence, how it is checked and the example rows', () => {
    expect(parseRequirements(doc('## AB-1 ひとつめ\n\n確かめ方: 契約\n\n## AB-2 ふたつめ\n\n確かめ方: 例\n\n| 入力 | 結果 |\n| --- | --- |\n| `" a|b "` | `3` |'))).toEqual([
      { id: 'AB-1', title: 'ひとつめ', by: 'contract', todo: false, rows: [] },
      { id: 'AB-2', title: 'ふたつめ', by: 'examples', todo: false, rows: [[' a|b ', 3]] },
    ]);
  });

  it('a requirement agreed but not built yet is a todo, not a failure; once it is checked it must lose the mark', () => {
    const reqs = parseRequirements(doc('## AB-1 x\n\n確かめ方: 契約(未実装)'));
    expect(reqs[0].todo).toBe(true);
    expect(pairUp(reqs, 'contract', {})).toEqual({ missing: [], unwritten: [] });
    expect(pairUp(reqs, 'contract', { 'AB-1': 1 })).toEqual({ missing: [], unwritten: ['AB-1'] });
  });

  // a requirement must never be dropped silently
  const bad: [string, string, RegExp][] = [
    ['a heading without an id', '## ひとつめ\n\n確かめ方: 契約', /Not a requirement heading/],
    ['no "確かめ方"', '## AB-1 x', /needs a line/],
    ['an unknown "確かめ方"', '## AB-1 x\n\n確かめ方: 目視', /needs a line/],
    ['an id used twice', '## AB-1 x\n\n確かめ方: 契約\n\n## AB-1 y\n\n確かめ方: 契約', /used twice/],
    ['examples without rows', '## AB-1 x\n\n確かめ方: 例\n\n| 入力 |\n| --- |', /at least one row/],
    ['a table that would not run', '## AB-1 x\n\n確かめ方: 契約\n\n| a |\n| --- |\n| `1` |', /would not run/],
    ['a cell that is not JSON', '## AB-1 x\n\n確かめ方: 例\n\n| a |\n| --- |\n| 1 |', /JSON in backticks/],
    ['an empty document', '', /No requirements/],
  ];
  for (const [name, body, message] of bad) it(`refuses ${name}`, () => { expect(() => parseRequirements(doc(body))).toThrow(message); });

  it('pairUp names what is written but unchecked, and checked but unwritten', () => {
    const reqs = parseRequirements(doc('## AB-1 x\n\n確かめ方: 契約\n\n## AB-2 y\n\n確かめ方: 契約'));
    expect(pairUp(reqs, 'contract', { 'AB-2': 1, 'AB-3': 1 })).toEqual({ missing: ['AB-1'], unwritten: ['AB-3'] });
  });
});

describe('every document that says it runs as tests does', () => {
  const docs = import.meta.glob<string>('../../docs/requirements/*.md', { eager: true, query: '?raw', import: 'default' });
  const specs = Object.values(import.meta.glob<string>('../*.spec.test.ts', { eager: true, query: '?raw', import: 'default' })).join('\n');
  for (const [path, text] of Object.entries(docs)) {
    if (!text.includes('この文書はテストとして実行されます')) continue; // older documents, not converted
    const name = path.split('/').pop()!;
    const run = specs.includes(`docs/requirements/${name}?raw`);
    it(name, () => {
      const reqs = parseRequirements(text);
      expect(run || reqs.every((r) => r.todo), 'needs a tests/*.spec.test.ts that reads it').toBe(true);
    });
    // agreed, nothing built yet: no spec file lists these, so they are listed here
    if (!run) for (const m of text.matchAll(/^## (.+)$/gm)) it.todo(m[1]);
  }
});

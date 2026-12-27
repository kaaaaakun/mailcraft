/**
 * docs/requirements/saved-sections.md, run as tests (docs/spec-as-test.md):
 *   document ─▶ contract (tests/contracts/sections-adapter.ts) ─▶ every implementation
 *            └▶ example tables ─▶ the concrete functions
 */
import { describe, expect, it } from 'vitest';
import doc from '../docs/requirements/saved-sections.md?raw';
import { createLocalStorageSectionsAdapter } from '../demo/sections-local';
import { createMemorySectionsAdapter, type SectionsAdapter } from '../src/editor/sections';
import { createSectionsHost, createSectionsProxy, sectionsCaps } from '../src/embed/sections-proxy';
import { rowsWith, sectionsAdapterContract } from './contracts/sections-adapter';
import { pairUp, parseRequirements, type Cell } from './spec/requirements';

const reqs = parseRequirements(doc);

// ---------------------------------------------------------------- contract x implementations
const overIframe = (adapter: SectionsAdapter): SectionsAdapter => {
  const host = createSectionsHost(adapter);
  return createSectionsProxy({ request: <T>(m: string, p?: Record<string, unknown>) => host.handle(m, structuredClone(p ?? {})) as Promise<T> }, sectionsCaps(adapter)!);
};
const implementations: Record<string, () => SectionsAdapter> = {
  'in memory': () => createMemorySectionsAdapter(),
  'over the iframe': () => overIframe(createMemorySectionsAdapter()),
  // the list comes from a new adapter each time, as after a page reload: it must really be in localStorage
  'demo (localStorage), reloaded': () => {
    localStorage.clear();
    return { ...createLocalStorageSectionsAdapter(), list: (p) => createLocalStorageSectionsAdapter().list(p) };
  },
};

// ---------------------------------------------------------------- examples: concrete functions
/** The value a word in the document stands for; a word nobody defined is an error, not a guess. */
function meaning<T>(word: Cell, words: Record<string, T>): T {
  if (typeof word !== 'string' || !Object.hasOwn(words, word)) throw new Error(`"${String(word)}" is not one of: ${Object.keys(words).join(', ')}`);
  return words[word];
}
const examples: Record<string, (...row: Cell[]) => void | Promise<void>> = {
  'SEC-6': async (input, name) => {
    for (const make of Object.values(implementations)) {
      const a = make();
      const { id } = await a.save({ name: input as string, rows: rowsWith('x') });
      const stored = async () => (await a.list({})).items.find((s) => s.id === id)?.name;
      expect(await stored()).toBe(name);
      await a.rename!(id, { name: 'other' });
      await a.rename!(id, { name: input as string });
      expect(await stored()).toBe(name);
    }
  },
  'SEC-7': async (item, max, over) => {
    const n = max as number;
    const draft = (size: number) => meaning(item, {
      名前: { name: 'n'.repeat(size), rows: rowsWith('x') },
      カテゴリ: { name: 'x', category: 'n'.repeat(size), rows: rowsWith('x') },
      行: { name: 'x', rows: rowsWith('x', size) },
    });
    const field = meaning(item, { 名前: 'name', カテゴリ: 'category', 行: 'rows' } as const);
    const tooLong = meaning(over, { 切る: n, 保存しない: 'refused' as const });
    for (const make of Object.values(implementations)) {
      const a = make();
      /** What the list shows after `write`, or 'refused' (and then nothing was stored). */
      const after = async (write: () => Promise<{ id: string }>) => {
        const before = (await a.list({})).items.length;
        const id = await write().then((s) => s.id, () => null);
        const { items } = await a.list({});
        if (id !== null) return items.find((s) => s.id === id)?.[field]?.length;
        expect(items).toHaveLength(before);
        return 'refused';
      };
      expect(await after(() => a.save(draft(n)))).toBe(n);
      expect(await after(() => a.save(draft(n + 1)))).toBe(tooLong);
      if (field === 'rows') continue; // a rename does not change the rows
      const { id } = await a.save({ name: 'x', rows: rowsWith('x') });
      expect(await after(async () => { await a.rename!(id, draft(n + 1)); return { id }; })).toBe(tooLong);
    }
  },
};

describe('保存セクションの要件', () => {
  it('every requirement is checked, and every check is written down', () => {
    expect(pairUp(reqs, 'contract', sectionsAdapterContract)).toEqual({ missing: [], unwritten: [] });
    expect(pairUp(reqs, 'examples', examples)).toEqual({ missing: [], unwritten: [] });
  });

  for (const r of reqs) if (r.todo) it.todo(`${r.id} ${r.title}`); else describe(`${r.id} ${r.title}`, () => {
    if (r.by === 'contract') for (const [name, make] of Object.entries(implementations)) {
      it(name, async () => {
        const clause = sectionsAdapterContract[r.id];
        const adapter = make();
        if (clause.needs) expect(adapter, 'our own adapters implement every optional method').toHaveProperty(clause.needs);
        await clause.check(adapter);
      });
    }
    for (const row of r.rows) it(row.map((c) => JSON.stringify(c)).join(' → '), () => examples[r.id](...row));
  });
});

// ---------------------------------------------------------------- the contract itself: does each clause catch a broken adapter?
/** One adapter per clause that breaks that clause and nothing else. */
const broken: Record<string, () => SectionsAdapter> = {
  'SEC-1': () => { const a = createMemorySectionsAdapter(); return { ...a, save: ({ name, rows }) => a.save({ name, rows }) }; }, // loses the category
  'SEC-2': () => { // keeps the caller's objects instead of copies
    const items: Awaited<ReturnType<SectionsAdapter['save']>>[] = [];
    return { list: async () => ({ items }), save: async (d) => { const s = { id: `s${items.length}`, ...d }; items.push(s); return s; } };
  },
  'SEC-3': () => { // "rename" = save a copy under the new name
    const a = createMemorySectionsAdapter();
    return { ...a, rename: async (id, p) => { const old = a.items.find((s) => s.id === id)!; await a.delete!(id); return a.save({ ...old, ...p }); } };
  },
  'SEC-4': () => ({ ...createMemorySectionsAdapter(), delete: async () => { /* says ok, does nothing */ } }),
  'SEC-5': () => { // finds only the exact upper / lower case
    const a = createMemorySectionsAdapter();
    return { ...a, list: async ({ query }) => ({ items: (await a.list({})).items.filter((s) => s.name.includes(query ?? '')) }) };
  },
};

describe('the SectionsAdapter contract catches a broken adapter', () => {
  it('every clause has a broken adapter that proves it', () => {
    expect(Object.keys(broken)).toEqual(Object.keys(sectionsAdapterContract));
  });
  for (const [id, make] of Object.entries(broken)) it(`${id}, and only ${id}`, async () => {
    const failed: string[] = [];
    for (const [clause, { needs, check }] of Object.entries(sectionsAdapterContract)) {
      const adapter = make();
      if (needs && !adapter[needs]) continue;
      await check(adapter).catch((e: unknown) => {
        if ((e as Error).name !== 'AssertionError') throw e; // a crash proves nothing
        failed.push(clause);
      });
    }
    expect(failed).toEqual([id]);
  });
});

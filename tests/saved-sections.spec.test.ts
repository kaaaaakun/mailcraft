/**
 * docs/requirements/saved-sections.md, run as tests (docs/spec-as-test.md):
 *   document ─▶ contract (tests/contracts/sections-adapter.ts) ─▶ every implementation
 *            └▶ example tables ─▶ the concrete functions
 */
import { describe, expect, it } from 'vitest';
import doc from '../docs/requirements/saved-sections.md?raw';
import { createLocalStorageSectionsAdapter } from '../demo/sections-local';
import { cleanSectionText, createMemorySectionsAdapter, sanitizeDraft, SECTION_LIMITS, type SectionsAdapter } from '../src/editor/sections';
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
  'demo (localStorage)': () => { localStorage.clear(); return createLocalStorageSectionsAdapter(); },
};

// ---------------------------------------------------------------- examples: concrete functions
const examples: Record<string, (...row: Cell[]) => void> = {
  'SEC-6': (input, name) => { expect(cleanSectionText(input, SECTION_LIMITS.name)).toBe(name); },
  'SEC-7': (key, max, over) => {
    const n = max as number;
    const draft = (size: number) => sanitizeDraft(key === 'rows' ? { name: 'x', rows: rowsWith('x', size) } : { name: 'x', rows: rowsWith('x'), [key as string]: 'n'.repeat(size) });
    const sizeOf = (d: ReturnType<typeof draft>) => d?.[key as 'name' | 'category' | 'rows']?.length;
    expect(sizeOf(draft(n))).toBe(n);
    expect(sizeOf(draft(n + 1))).toBe(over === '切る' ? n : undefined);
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
    for (const row of r.rows) it(row.map((c) => JSON.stringify(c)).join(' → '), () => { examples[r.id](...row); });
  });
});

// ---------------------------------------------------------------- the contract itself: does each clause catch a broken adapter?
const broken: Record<string, () => SectionsAdapter> = {
  'SEC-1': () => { const a = createMemorySectionsAdapter(); return { ...a, list: async () => ({ items: [] }) }; }, // forgets
  'SEC-2': () => { // keeps the caller's objects instead of copies
    const items: Awaited<ReturnType<SectionsAdapter['save']>>[] = [];
    return { list: async () => ({ items }), save: async (d) => { const s = { id: `s${items.length}`, ...d }; items.push(s); return s; } };
  },
  'SEC-3': () => { // "rename" = save a copy under the new name
    const a = createMemorySectionsAdapter();
    return { ...a, rename: async (id, p) => { const old = a.items.find((s) => s.id === id)!; await a.delete!(id); return a.save({ ...old, ...p }); } };
  },
  'SEC-4': () => ({ ...createMemorySectionsAdapter(), delete: async () => { /* says ok, does nothing */ } }),
  'SEC-5': () => { const a = createMemorySectionsAdapter(); return { ...a, list: async ({ query }) => ({ items: a.items.filter((s) => s.name.includes(query ?? '')) }) }; }, // case-sensitive
};

describe('the SectionsAdapter contract catches a broken adapter', () => {
  it('every clause has a broken adapter that proves it', () => {
    expect(Object.keys(broken)).toEqual(Object.keys(sectionsAdapterContract));
  });
  for (const [id, make] of Object.entries(broken)) it(id, async () => {
    await expect(sectionsAdapterContract[id].check(make())).rejects.toThrow();
  });
});

/**
 * The contract of `SectionsAdapter` (src/editor/sections.ts): what every storage for saved sections must do, whoever wrote
 * it. The interface fixes the shape; these clauses fix the behavior. Keys are the requirement ids of
 * docs/requirements/saved-sections.md ("確かめ方: 契約").
 *
 * A clause gets a fresh adapter, may find items already in it, and only relies on what the document says.
 */
import { expect } from 'vitest';
import { createBlock, createRow } from '../../src/core/defaults';
import type { Row } from '../../src/core/types';
import type { SectionsAdapter } from '../../src/editor/sections';

export interface Clause<T> {
  /** An optional method the clause needs; the clause does not apply to an implementation without it. */
  needs?: keyof T;
  check(subject: T): Promise<void>;
}

export const rowsWith = (text: string, n = 1): Row[] => Array.from({ length: n }, () => {
  const row = createRow([1]);
  row.columns[0].blocks.push({ ...createBlock('heading'), type: 'heading', text } as Row['columns'][0]['blocks'][0]);
  return row;
});
const find = async (a: SectionsAdapter, id: string) => (await a.list({})).items.find((s) => s.id === id);

export const sectionsAdapterContract: Record<string, Clause<SectionsAdapter>> = {
  'SEC-1': {
    async check(a) {
      const saved = await a.save({ name: 'Footer', category: 'Footers', rows: rowsWith('hello') });
      expect(await find(a, saved.id)).toMatchObject({ name: 'Footer', category: 'Footers' });
      expect(JSON.stringify((await find(a, saved.id))?.rows)).toContain('hello');
    },
  },
  'SEC-2': {
    async check(a) {
      const rows = rowsWith('before');
      const saved = await a.save({ name: 'Footer', rows });
      const edit = (r: Row[]) => { (r[0].columns[0].blocks[0] as { text: string }).text = 'after'; };
      edit(rows); // the email the section came from
      edit(saved.rows); // what save() answered
      edit((await find(a, saved.id))!.rows); // a copy taken from the list
      expect(JSON.stringify((await find(a, saved.id))?.rows)).toContain('before');
      expect(JSON.stringify((await find(a, saved.id))?.rows)).not.toContain('after');
    },
  },
  'SEC-3': {
    needs: 'rename',
    async check(a) {
      const saved = await a.save({ name: 'Footer', rows: rowsWith('hello') });
      const ids = async () => (await a.list({})).items.map((s) => s.id).sort();
      const [idsBefore, before] = [await ids(), (await find(a, saved.id))?.rows];
      await a.rename!(saved.id, { name: 'Footer 2027' });
      expect((await find(a, saved.id))?.name).toBe('Footer 2027');
      expect((await find(a, saved.id))?.rows).toEqual(before);
      expect(await ids()).toEqual(idsBefore); // renamed, not copied
    },
  },
  'SEC-4': {
    needs: 'delete',
    async check(a) {
      const gone = await a.save({ name: 'Gone', rows: rowsWith('x') });
      const kept = await a.save({ name: 'Kept', rows: rowsWith('y') });
      await a.delete!(gone.id);
      expect(await find(a, gone.id)).toBeUndefined();
      expect((await find(a, kept.id))?.name).toBe('Kept');
    },
  },
  'SEC-5': {
    async check(a) {
      const saved = await a.save({ name: 'Autumn Footer', rows: rowsWith('x') });
      // an adapter may leave the filtering to the editor, so extra items are fine; a missing match is not
      for (const query of ['', 'foot', 'AUTUMN']) expect((await a.list({ query })).items.map((s) => s.id)).toContain(saved.id);
    },
  },
};

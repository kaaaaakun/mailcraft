import { createMemorySectionsAdapter, createSampleDesign, type SavedSection, type SectionsAdapter } from '../src';

/**
 * Demo SectionsAdapter: the reference in-memory adapter persisted to localStorage (one JSON array). A real app keeps
 * sections on its server per user / team (see `SectionsAdapter` and docs/EMBEDDING.md). First visit: one example section
 * (the sample email's footer) so "My sections" is not empty.
 */
const KEY = 'mailcraft-demo-sections';

export function createLocalStorageSectionsAdapter(): SectionsAdapter {
  let initial: SavedSection[] = [];
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) initial = JSON.parse(raw) as SavedSection[];
    else {
      const rows = createSampleDesign().rows;
      initial = [{ id: 'example-footer', name: 'Footer (example)', category: 'Footers', rows: rows.slice(-1), createdAt: new Date().toISOString() }];
    }
  } catch { initial = []; }
  const persist = (items: SavedSection[]) => {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* quota / private mode: keep in memory */ }
  };
  const a = createMemorySectionsAdapter({ initial, onChange: persist });
  return { list: a.list, save: a.save, delete: a.delete, rename: a.rename };
}

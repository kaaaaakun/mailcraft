import { createMemoryRevisionsAdapter, type AutosaveOptions, type Design, type Revision, type RevisionsAdapter } from '../src';

/**
 * Demo storage for autosave and saved versions, in localStorage. A real app saves to its server (see `AutosaveOptions` /
 * `RevisionsAdapter` and docs/EMBEDDING.md).
 *
 *   autosave (every change, debounced) ─▶ DRAFT_KEY { design, savedAt }
 *   page hidden / closed, saveNow()    ─▶ DESIGN_KEY (the "saved" copy the demo opens with) + DRAFT_KEY removed
 *
 * So after a normal reload there is no draft; after a crash / killed tab the draft is newer than the saved copy and the
 * editor offers to restore it.
 */
export const DESIGN_KEY = 'mailcraft-demo-design';
const DRAFT_KEY = 'mailcraft-demo-draft';
const VERSIONS_KEY = 'mailcraft-demo-versions';

const read = <T>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null; } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota / private mode */ } };

export function createLocalStorageAutosave(): AutosaveOptions {
  return {
    save(design: Design, meta) {
      if (meta.reason === 'idle') write(DRAFT_KEY, { design, savedAt: meta.time });
      else { write(DESIGN_KEY, design); localStorage.removeItem(DRAFT_KEY); }
    },
    recover: () => read<{ design: Design; savedAt: number }>(DRAFT_KEY),
    discard: () => localStorage.removeItem(DRAFT_KEY),
  };
}

export function createLocalStorageRevisions(): RevisionsAdapter {
  const a = createMemoryRevisionsAdapter({ initial: read<Revision[]>(VERSIONS_KEY) ?? [], max: 20, onChange: (items) => write(VERSIONS_KEY, items) });
  return { list: a.list, load: a.load, save: a.save, delete: a.delete };
}

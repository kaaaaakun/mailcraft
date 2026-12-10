import { createMemoryRevisionsAdapter, type AutosaveOptions, type Design, type Revision, type RevisionsAdapter } from '../src';

/**
 * Demo storage for autosave and saved versions, in localStorage. A real app saves to its server (see `AutosaveOptions` /
 * `RevisionsAdapter` and docs/EMBEDDING.md).
 *
 *   autosave (every change, debounced) ─▶ DRAFT_KEY { design, savedAt }
 *   page hidden / closed, saveNow()    ─▶ DESIGN_KEY (the "saved" copy the demo opens with) + DRAFT_KEY removed
 *                                        (kept while a recovered draft waits for the user: meta.draftPending)
 *
 * So after a normal reload there is no draft; after a crash / killed tab the draft is newer than the saved copy and the
 * editor offers to restore it.
 */
export const DESIGN_KEY = 'mailcraft-demo-design';
const DRAFT_KEY = 'mailcraft-demo-draft';
const VERSIONS_KEY = 'mailcraft-demo-versions';

const read = (k: string): unknown => { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota / private mode */ } };

export function createLocalStorageAutosave(): AutosaveOptions {
  return {
    save(design: Design, meta) {
      if (meta.reason === 'idle') write(DRAFT_KEY, { design, savedAt: meta.time });
      else {
        write(DESIGN_KEY, design);
        // a recovered draft still waiting for Restore / Discard is kept (meta.draftPending)
        if (!meta.draftPending) localStorage.removeItem(DRAFT_KEY);
      }
    },
    recover: () => read(DRAFT_KEY) as { design: Design; savedAt: number } | null, // validated by the editor
    discard: () => localStorage.removeItem(DRAFT_KEY),
  };
}

export function createLocalStorageRevisions(): RevisionsAdapter {
  const a = createMemoryRevisionsAdapter({ initial: (read(VERSIONS_KEY) as Revision[] | null) ?? [], max: 20, onChange: (items) => write(VERSIONS_KEY, items) });
  return a;
}

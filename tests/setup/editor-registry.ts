/**
 * Test guard: every editor a test file creates must be destroyed by the end of that file.
 *
 * An editor left alive keeps its timers (e.g. the debounced checks run, AUDIT_DEBOUNCE_MS) and listeners; when one fires
 * after the jsdom environment is torn down it fails with "document is not defined" in whichever file happens to run then.
 * `createEditor` is wrapped (for `../src`, `../src/editor/editor` and the embed backend alike, since they all share the
 * module) to track live instances; `destroy()` removes them. At the end of a file the leftovers are destroyed and the file
 * fails, naming how many were leaked and where they were created. Fix a failure by destroying them: in the test, with
 * `afterEach(() => ed?.destroy())`, or with `afterEach(destroyLiveEditors)` from this module.
 */
import { afterAll, vi } from 'vitest';

/** Live editors -> where they were created (the first stack frame outside src/ and this file). */
const live = new Map<{ destroy(): void }, string>();
const origin = () => (new Error().stack ?? '').split('\n').find((l) => /tests\//.test(l) && !l.includes('editor-registry'))?.trim().replace(/^at\s+/, '') ?? '?';

vi.mock('../../src/editor/editor', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/editor/editor')>();
  const createEditor: typeof mod.createEditor = (...args) => {
    const ed = mod.createEditor(...args);
    const destroy = ed.destroy;
    live.set(ed, origin());
    ed.destroy = () => { live.delete(ed); destroy(); };
    return ed;
  };
  return { ...mod, createEditor };
});

/** Destroy every editor still alive (for `afterEach(destroyLiveEditors)` in files whose tests create editors ad hoc). */
export function destroyLiveEditors() {
  for (const ed of [...live.keys()]) ed.destroy();
}

afterAll(() => {
  const n = live.size;
  if (!n) return;
  const where = [...new Set(live.values())].slice(0, 5).join('; ');
  for (const ed of [...live.keys()]) { try { ed.destroy(); } catch { /* already half torn down */ } }
  throw new Error(`${n} editor(s) created in this file were never destroyed, created at: ${where} (destroy them, e.g. afterEach; see tests/setup/editor-registry.ts)`);
});

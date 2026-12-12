import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEditor, createMailcraft, createSampleDesign, lockViolations, type EditorInstance } from '../src';
import { clipboardMemory } from '../src/editor/clipboard';
import type { Design } from '../src/core/types';

const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
const clip = (target: EventTarget, type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}) => {
  const store = { ...data };
  const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { setData: (t: string, v: string) => { store[t] = v; }, getData: (t: string) => store[t] ?? '' };
  target.dispatchEvent(e);
  return store;
};
let host: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;

/** The sample design with its first row locked in place and its first block frozen. */
function locked(): Design {
  const d = createSampleDesign();
  d.rows[0].lock = { move: true, remove: true };
  d.rows[0].columns[0].blocks[0].lock = { remove: true, edit: 'none' };
  return d;
}
const selectRow = (n: number) => {
  const r = host.querySelectorAll<HTMLElement>('.mc-row')[n];
  r.click();
  const sel = q('.mc-row.selected');
  sel.focus();
  return sel;
};

beforeEach(() => { host = document.createElement('div'); document.body.append(host); clipboardMemory.clear(); });
afterEach(() => { (ed as EditorInstance | undefined)?.destroy(); document.body.innerHTML = ''; });

describe('content locking in the editor', () => {
  it("enforce (default): Delete on a locked row is refused, told, no undo step; the row's locks survive loadDesign / getDesign", () => {
    ed = createEditor(host, { locale: 'en', design: locked() });
    const id = ed.getDesign().rows[0].id;
    key(selectRow(0), 'Delete');
    expect(ed.getDesign().rows[0].id).toBe(id);
    expect(ed.getHistory().entries).toHaveLength(0);
    expect(q('.mc-notice').textContent).toContain('This row is locked and cannot be deleted.');
    expect(q('.mc-row.selected').dataset.id ?? q('.mc-row.selected').getAttribute('data-row-id')).toBeTruthy(); // still selected
    expect(ed.getDesign().rows[0].lock).toEqual({ move: true, remove: true });
    // Alt+Down: locked in place
    key(selectRow(0), 'ArrowDown', { altKey: true });
    expect(ed.getDesign().rows[0].id).toBe(id);
    expect(q('.mc-notice').textContent).toContain('This row is locked in place.');
  });

  it('enforce: a cut of a locked row removes nothing; a paste of it comes back without locks', () => {
    ed = createEditor(host, { locale: 'en', design: locked() });
    const before = ed.getDesign();
    const data = clip(selectRow(0), 'cut');
    expect(ed.getDesign().rows.length).toBe(before.rows.length);
    clip(selectRow(1), 'paste', data);
    const after = ed.getDesign();
    expect(after.rows.length).toBe(before.rows.length + 1);
    expect(after.rows.filter((r) => r.lock)).toHaveLength(1); // only the original
    expect(JSON.stringify(after.rows[2])).not.toContain('"lock"');
    expect(lockViolations(before, after)).toEqual([]);
  });

  it("author: nothing is refused (locks are the author's to change)", () => {
    ed = createEditor(host, { locale: 'en', design: locked(), locking: 'author' });
    const n = ed.getDesign().rows.length;
    key(selectRow(0), 'Delete');
    expect(ed.getDesign().rows.length).toBe(n - 1);
    ed.undo();
    expect(ed.getDesign().rows[0].lock).toEqual({ move: true, remove: true });
  });

  it("a design cannot make the editor an author's: unknown option values and design keys are ignored", () => {
    for (const locking of ['AUTHOR', 'none', true, 1] as never[]) {
      const d = locked() as Design & { locking?: string };
      d.locking = 'author';
      (d.body as unknown as Record<string, unknown>).locking = 'author';
      ed = createEditor(host, { locale: 'en', design: d, locking });
      const n = ed.getDesign().rows.length;
      key(selectRow(0), 'Delete');
      expect(ed.getDesign().rows.length).toBe(n);
      ed.destroy();
      host.replaceChildren();
    }
    // a design loaded later neither
    ed = createEditor(host, { locale: 'en' });
    ed.loadDesign(locked());
    const n = ed.getDesign().rows.length;
    key(selectRow(0), 'Delete');
    expect(ed.getDesign().rows.length).toBe(n);
  });

  it("SDK: only locking: 'author' selects the author's editor (anything else enforces)", async () => {
    for (const [locking, deleted] of [['author', true], ['enforce', false], ['Author', false], [undefined, false]] as const) {
      const el = document.createElement('div');
      host.append(el);
      const inst = createMailcraft({ container: el, design: locked(), locale: 'en', ...(locking ? { locking: locking as 'author' } : {}) });
      await inst.ready;
      const n = (await inst.saveDesign()).rows.length;
      const row = el.querySelector<HTMLElement>('.mc-row');
      row?.click();
      const sel = el.querySelector<HTMLElement>('.mc-row.selected');
      sel?.focus();
      if (sel) key(sel, 'Delete');
      expect((await inst.saveDesign()).rows.length, String(locking)).toBe(deleted ? n - 1 : n);
      inst.destroy();
    }
  });
});

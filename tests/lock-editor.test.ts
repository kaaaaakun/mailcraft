import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEditor, createMailcraft, createSampleDesign, lockViolations, normalizeDesign, type EditorInstance } from '../src';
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

  describe('after a refusal (PR #137 review M2 / m1 / m2): no success, no side effect, the selection stays', () => {
    /** The sample design with its second row content-only. */
    const contentRow = (): Design => { const d = createSampleDesign(); d.rows[1].lock = { edit: 'content' }; return d; };
    const live = () => q('.mc-live').textContent;

    it('paste into a content-locked row: told, not announced as pasted, the block stays selected and focused', () => {
      ed = createEditor(host, { locale: 'en', design: contentRow() });
      const d = ed.getDesign();
      const target = d.rows[1].columns[0].blocks[0].id;
      const other = host.querySelector<HTMLElement>(`.mc-block[data-id="${d.rows[0].columns[0].blocks[0].id}"]`)!;
      other.click();
      const data = clip(q('.mc-block.selected'), 'copy');
      host.querySelector<HTMLElement>(`.mc-block[data-id="${target}"]`)!.click();
      const sel = q('.mc-block.selected');
      sel.focus();
      q('.mc-live').textContent = '';
      clip(sel, 'paste', data);
      expect(ed.getDesign()).toEqual(d);
      expect(live()).not.toMatch(/pasted/i);
      expect(q('.mc-notice').textContent).toContain('This row is locked');
      expect(q('.mc-block.selected').dataset.id).toBe(target);
    });

    it('cut of a remove-locked row: the refusal is told, "cut" is not announced', () => {
      ed = createEditor(host, { locale: 'en', design: locked() });
      q('.mc-live').textContent = '';
      clip(selectRow(0), 'cut');
      expect(live()).not.toMatch(/\bcut\b/i);
      expect(q('.mc-notice').textContent).toContain('This row is locked and cannot be deleted.');
    });

    it('a refused change calls no onChange and keeps the design object (in place); an accepted one still does', () => {
      const changes: unknown[] = [];
      ed = createEditor(host, { locale: 'en', design: locked(), onChange: (x) => changes.push(x) });
      const store = (ed as unknown as { store?: { design: Design } }).store;
      const before = store?.design;
      const sel = selectRow(0);
      const n = changes.length; // (a selection notifies too)
      key(sel, 'Delete');
      expect(changes).toHaveLength(n);
      if (store) expect(store.design).toBe(before);
      key(selectRow(1), 'Delete');
      expect(changes.length).toBeGreaterThan(0);
    });

    it('choosing an image for a content-only block replaces it and keeps its width (picker, media library, image editor)', async () => {
      const { applyImage } = await import('../src/editor/select-image');
      const { keepsField } = await import('../src/editor/locks');
      const { EditorStore } = await import('../src/core/store');
      const { lockGuard } = await import('../src/core/lock');
      const d = normalizeDesign({ version: 1, body: {}, rows: [{ id: 'r', lock: { edit: 'content' }, columns: [{ id: 'c', blocks: [{ id: 'img', type: 'image', src: 'https://example.com/old.png', alt: '', widthPercent: 40 }] }] }] });
      const img = d.rows[0].columns[0].blocks[0];
      const store = new EditorStore(d);
      store.guard = lockGuard();
      const ctx = { store, options: {} } as unknown as Parameters<typeof keepsField>[0];
      expect(keepsField(ctx, img.id, 'widthPercent')).toBe(true);
      expect(keepsField(ctx, img.id, 'src')).toBe(false);
      expect(keepsField({ store, options: { locking: 'author' } } as unknown as Parameters<typeof keepsField>[0], img.id, 'widthPercent')).toBe(false);
      const width = (img as { widthPercent?: number }).widthPercent;
      // without keeping the width the whole change is refused (the review's repro) …
      expect(applyImage(store, img.id, { src: 'https://example.com/a.png', alt: 'a', width: 123 })).toBe(false);
      // … keeping it, the image is replaced
      expect(applyImage(store, img.id, { src: 'https://example.com/a.png', alt: 'a', width: 123 }, true)).toBe(true);
      const now = store.design.rows.flatMap((r) => r.columns).flatMap((c) => c.blocks).find((b) => b.id === img.id) as { src: string; widthPercent?: number };
      expect(now.src).toBe('https://example.com/a.png');
      expect(now.widthPercent).toBe(width);
    });

    it('store.allows is a dry run: it tells why and changes nothing (uploads are checked before they start)', async () => {
      const { EditorStore } = await import('../src/core/store');
      const { lockGuard } = await import('../src/core/lock');
      const d = locked();
      const store = new EditorStore(d);
      store.guard = lockGuard();
      const told: unknown[] = [];
      store.subscribeRefused((r) => told.push(r));
      const snapshot = structuredClone(store.design);
      expect(store.allows((x) => { x.rows.splice(0, 1); })).toBe(false);
      expect(told).toHaveLength(1);
      expect(store.design).toEqual(snapshot);
      expect(store.allows((x) => { x.rows.splice(1, 1); })).toBe(true);
      expect(store.design).toEqual(snapshot);
    });

    it('every editor caller of store.change() reads its result, or is a field write that announces nothing', () => {
      const sources = import.meta.glob<string>('../src/editor/*.ts', { eager: true, query: '?raw', import: 'default' });
      // writes whose refusal needs nothing more than the redraw the store does: panel fields, typing, the upload's
      // follow-up write (its insert was checked), the history doc comment
      const exempt = new Set(['panel.ts', 'text-edit.ts', 'image-upload.ts', 'history.ts']);
      const bad: string[] = [];
      expect(Object.keys(sources).length).toBeGreaterThan(30);
      for (const [path, src] of Object.entries(sources)) {
        const f = path.slice(path.lastIndexOf('/') + 1);
        src.split('\n').forEach((line, i) => {
          if (!/\bstore\.change\(/.test(line) || exempt.has(f)) return;
          if (/if \(!(ctx\.)?store\.change\(|(const|let) \w+ = (ctx\.)?store\.change\(|\bok = |return (ctx\.)?store\.change\(/.test(line)) return;
          bad.push(`${f}:${i + 1}: ${line.trim()}`);
        });
      }
      expect(bad).toEqual([]);
    });
  });
});


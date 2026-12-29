import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEditor, createMailcraft, createSampleDesign, lockViolations, normalizeDesign, type EditorInstance } from '../src';
import { clipboardMemory } from '../src/editor/clipboard';
import { applyStyleVariation } from '../src/core/style-variations';
import { lockIndex } from '../src/core/lock';
import { shiftBlock, shiftRow } from '../src/core/ops';
import { h } from '../src/editor/dom';
import { restyleDesign } from '../src/core/restyle';
import { starterStyleVariations } from '../src/templates';
import type { Design } from '../src/core/types';
import { defineBlocks } from '../src';
import { videoBlock } from '../src/blocks';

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
/** A toolbar action a lock forbids: aria-disabled (still focusable), described by its reason (PR #143 review m1). */
const off = (scope: ParentNode, act: string): boolean => {
  const b = scope.querySelector<HTMLButtonElement>(`[data-act="${act}"]`)!;
  if (b.disabled) throw new Error(`${act}: disabled removes it from the tab order`);
  const on = b.getAttribute('aria-disabled') === 'true';
  if (on && !document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent) throw new Error(`${act}: no reason`);
  return on;
};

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

  describe('what the UI shows (stage 2)', () => {
    /** Row 0 content-only with a heading; row 1 frozen; block b2 locked in place. */
    function design(): Design {
      const d = createSampleDesign();
      const head = d.rows.find((r) => r.columns.some((c) => c.blocks.some((b) => b.type === 'heading')))!;
      d.rows = [head, d.rows[d.rows.length - 1], ...d.rows.filter((r) => r !== head).slice(0, 1)];
      d.rows[0].lock = { edit: 'content' };
      d.rows[1].lock = { edit: 'none', remove: true };
      d.rows[2].columns[0].blocks[0].lock = { move: true };
      return d;
    }
    const selectBlock = (id: string) => { q(`.mc-block[data-id="${id}"]`).click(); };

    it('content-only row: a heading keeps its text field, its style fields are disabled and described by the note', () => {
      ed = createEditor(host, { locale: 'en', design: design() });
      const hb = ed.getDesign().rows[0].columns.flatMap((c) => c.blocks).find((b) => b.type === 'heading')!;
      selectBlock(hb.id);
      const text = q<HTMLInputElement>('.mc-panel [data-heading-text]');
      expect(text.matches(':disabled')).toBe(false);
      const color = q<HTMLInputElement>('.mc-panel input[type=color]');
      expect(color.matches(':disabled')).toBe(true);
      const note = q('.mc-panel .mc-lock-note');
      expect(note.textContent).toContain('only the text');
      expect(color.closest('fieldset')!.getAttribute('aria-describedby')).toBe(note.id);
      // no `+` in the row, chrome: no move / delete / duplicate
      const chrome = q('.mc-block.selected > .mc-chrome');
      for (const a of ['up', 'down', 'dup', 'del']) expect(off(chrome, a), a).toBe(true);
      expect(chrome.querySelector('[data-act="insert"]')).toBeNull();
      expect(host.querySelectorAll('.mc-row')[0].querySelectorAll('.mc-ins-blk').length).toBe(0);
    });

    it('frozen row: its blocks are not editable in place and every panel field is disabled; badges and names', () => {
      ed = createEditor(host, { locale: 'en', design: design() });
      const fb = ed.getDesign().rows[1].columns[0].blocks[0];
      selectBlock(fb.id);
      expect(host.querySelector('.mc-block.selected [contenteditable="true"]')).toBeNull();
      expect(Array.from(host.querySelectorAll<HTMLInputElement>('.mc-panel input, .mc-panel select')).filter((x) => !x.matches(':disabled'))).toHaveLength(0);
      const rows = host.querySelectorAll('.mc-row');
      expect(rows[1].getAttribute('aria-label')).toContain('(locked)');
      expect(rows[1].querySelector(':scope > .mc-lock-badge')).not.toBeNull();
      expect(rows[2].querySelector(':scope > .mc-lock-badge')).toBeNull();
    });

    it('a block locked in place: its handle is a lock, up / down disabled, delete allowed', () => {
      ed = createEditor(host, { locale: 'en', design: design() });
      const b = ed.getDesign().rows[2].columns[0].blocks[0];
      selectBlock(b.id);
      const chrome = q('.mc-block.selected > .mc-chrome');
      expect(chrome.querySelector('[data-act="handle"]')).toBeNull();
      expect(chrome.querySelector('[data-act="handle-locked"]')!.getAttribute('aria-label')).toBe('This block is locked in place.');
      expect(off(chrome, 'up')).toBe(true);
      expect(off(chrome, 'del')).toBe(false);
      expect(q('.mc-block.selected').getAttribute('aria-label')).toContain('(locked)');
    });

    it('own: shown as locked by a flag this version knows, not by one of a newer version only (NFR-1); the author keeps that one', () => {
      const own = (lock: unknown) => {
        const d = design();
        d.rows[2].lock = lock as never;
        d.rows[2].columns[0].blocks[0].lock = lock as never;
        const ix = lockIndex(d);
        return [ix.get(d.rows[2].id)!.own, ix.get(d.rows[2].columns[0].blocks[0].id)!.own];
      };
      for (const known of [{ move: true }, { remove: true }, { edit: 'content' }]) expect(own(known)).toEqual([true, true]);
      for (const none of [undefined, {}, { future: true }]) expect(own(none)).toEqual([false, false]);

      const d = design();
      d.rows[2].lock = { future: false } as never;
      ed = createEditor(host, { locale: 'en', design: d, locking: 'author' });
      q(`.mc-row[data-id="${d.rows[2].id}"]`).click();
      for (const checked of [true, false]) {
        const move = q<HTMLInputElement>('.mc-panel [data-field="lock.move"]');
        move.checked = checked;
        move.dispatchEvent(new Event('change', { bubbles: true }));
        expect(ed.getDesign().rows[2].lock).toEqual({ ...(checked ? { move: true } : {}), future: false });
      }
    });

    it("author: no disabled fields; the Lock section sets / clears a lock in one undo step each", () => {
      const dz = design();
      ed = createEditor(host, { locale: 'en', design: dz, locking: 'author' });
      const row = ed.getDesign().rows[2];
      q(`.mc-row[data-id="${row.id}"]`).click();
      expect(host.querySelector('.mc-panel .mc-lock-fixed, .mc-panel .mc-lock-note')).toBeNull();
      const remove = q<HTMLInputElement>('.mc-panel [data-field="lock.remove"]');
      remove.checked = true;
      remove.dispatchEvent(new Event('change', { bubbles: true }));
      expect(ed.getDesign().rows[2].lock).toEqual({ remove: true });
      const edit = q<HTMLSelectElement>('.mc-panel [data-field="lock.edit"]');
      edit.value = 'none';
      edit.dispatchEvent(new Event('change', { bubbles: true }));
      expect(ed.getDesign().rows[2].lock).toEqual({ remove: true, edit: 'none' });
      expect(ed.getHistory().entries.map((e) => e.label)).toEqual(['Lock', 'Lock']);
      ed.undo();
      ed.undo();
      expect(ed.getDesign().rows[2].lock).toBeUndefined();
      // in enforce mode there is no Lock section
      ed.destroy();
      host.replaceChildren();
      ed = createEditor(host, { locale: 'en', design: dz });
      q(`.mc-row[data-id="${row.id}"]`).click();
      expect(host.querySelector('.mc-panel [data-field^="lock."]')).toBeNull();
    });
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

  describe('style variations and "Apply to existing blocks" keep locked blocks as they are (#141 follow-up)', () => {
    /** The product-launch sample with its first row content-only: its text / heading / button blocks keep their styles. */
    const withLockedRow = () => {
      const d = createSampleDesign();
      const i = d.rows.findIndex((r) => r.columns.some((c) => c.blocks.some((b) => b.type === 'heading' || b.type === 'button' || b.type === 'text')));
      d.rows[i].lock = { edit: 'content' };
      return { d, i };
    };
    const navy = starterStyleVariations.find((v) => v.id === 'navy')!;

    it('core: keepLocked leaves blocks with a content lock (theirs or their row\'s) untouched, restyles the rest, counts them', () => {
      const { d, i } = withLockedRow();
      const before = structuredClone(d);
      const res = applyStyleVariation(d, navy, { keepLocked: true });
      expect(res.locked).toBeGreaterThan(0);
      expect(res.changed).toBeGreaterThan(0);
      expect(d.rows[i]).toEqual(before.rows[i]); // locked row: every block as it was
      expect(lockViolations(before, d)).toEqual([]); // so the store guard accepts it
      // without keepLocked (the API default / 'author'): the locked row is restyled too, which the guard would refuse
      const plain = structuredClone(before);
      expect(applyStyleVariation(plain, navy).locked).toBeUndefined();
      expect(lockViolations(before, plain).length).toBeGreaterThan(0);
      // a block's own lock counts as well
      const own = structuredClone(before);
      delete own.rows[i].lock;
      const b = own.rows[i].columns.flatMap((c) => c.blocks).find((x) => x.type === 'heading' || x.type === 'button' || x.type === 'text')!;
      b.lock = { edit: 'none' };
      const ownBefore = structuredClone(own);
      expect(restyleDesign(own, { keepLocked: true }).locked).toBe(0); // (no styles yet: nothing to apply)
      own.body.styles = structuredClone(navy.styles);
      const r2 = restyleDesign(own, { keepLocked: true });
      expect(r2.locked).toBe(1);
      expect(lockViolations(ownBefore, own)).toEqual([]);
    });

    it('editor (enforce): a style variation switches in one undo step, locked blocks keep their styles, and says how many', () => {
      const { d, i } = withLockedRow();
      ed = createEditor(host, { locale: 'en', design: d, styleVariations: starterStyleVariations });
      const before = ed.getDesign();
      const steps = ed.getHistory().entries.length;
      q<HTMLButtonElement>('.mc-panel .mc-sv[data-style-variation="navy"]').click();
      const after = ed.getDesign();
      expect(after.body.styles).toEqual(navy.styles);
      expect(after.rows[i]).toEqual(before.rows[i]);
      expect(after.rows).not.toEqual(before.rows);
      expect(ed.getHistory().entries.length).toBe(steps + 1);
      expect(q('.mc-live').textContent).toMatch(/"Navy" applied: \d+ blocks restyled.*\d+ locked blocks were left as they are\./);
      expect(host.querySelector('.mc-notice')?.textContent ?? '').not.toContain('locked'); // nothing was refused
    });

    it('editor (author): the locked row is restyled like any other', () => {
      const { d, i } = withLockedRow();
      ed = createEditor(host, { locale: 'en', design: d, styleVariations: starterStyleVariations, locking: 'author' });
      const before = ed.getDesign();
      q<HTMLButtonElement>('.mc-panel .mc-sv[data-style-variation="navy"]').click();
      expect(ed.getDesign().rows[i]).not.toEqual(before.rows[i]);
      expect(q('.mc-live').textContent).not.toMatch(/locked/);
    });
  });

  it("display conditions (#130): a locked row's condition picker is in the disabled group; other rows / author keep it", () => {
    const conds = [{ id: 'vip', label: 'VIP', before: '{% if vip %}', after: '{% endif %}' }];
    const d = createSampleDesign();
    d.rows[0].lock = { edit: 'content' };
    d.rows[1].lock = { move: true }; // a lock without `edit`: settings stay editable
    const picker = (n: number) => {
      const r = host.querySelectorAll<HTMLElement>('.mc-row')[n];
      const box = r; box.click();
      return q<HTMLSelectElement>('.mc-panel select[data-field="row.condition"]');
    };
    ed = createEditor(host, { locale: 'en', design: structuredClone(d), displayConditions: conds });
    const locked = picker(0);
    expect(locked.matches(':disabled')).toBe(true);
    expect(locked.closest('fieldset.mc-lock-fixed')!.getAttribute('aria-describedby')).toBe(q('.mc-panel .mc-lock-note').id);
    expect(picker(1).matches(':disabled')).toBe(false);
    expect(picker(2).matches(':disabled')).toBe(false);
    ed.destroy();
    host.replaceChildren();
    ed = createEditor(host, { locale: 'en', design: structuredClone(d), displayConditions: conds, locking: 'author' });
    expect(picker(0).matches(':disabled')).toBe(false);
  });

  describe('what the guard would refuse is not offered (PR #143 review M1 / m1 / m2)', () => {
    const frame = () => new Promise((r) => setTimeout(r, 40));
    /** Rows [A, L, B, …]: L locked in place; in L's column (heading, text, button) the text locked in place. */
    function moveDesign(): Design {
      const d = createSampleDesign();
      d.rows[1].lock = { move: true };
      d.rows[1].columns[0].blocks[1].lock = { move: true }; // (heading, text, button: the text)
      return d;
    }
    const chromeOf = (sel: string) => { q(sel).click(); return q(`${sel} > .mc-chrome`); };

    it('core lockIndex: up / down name the item that forbids them (itself or the locked neighbour)', () => {
      const d = moveDesign();
      const ix = lockIndex(d);
      const [a, l, b] = d.rows;
      expect(ix.get(a.id)).toMatchObject({ up: null, down: l.id });
      expect(ix.get(l.id)).toMatchObject({ up: l.id, down: l.id, move: true });
      expect(ix.get(b.id)).toMatchObject({ up: l.id, down: null });
      const col = d.rows.flatMap((r) => r.columns).find((c) => c.blocks.some((x) => x.lock?.move))!;
      const [x, y, z] = col.blocks;
      expect(ix.get(x.id)).toMatchObject({ up: null, down: y.id });
      expect(ix.get(z.id)).toMatchObject({ up: y.id });
      // the UI and the guard agree: every move it offers is accepted, every one it withholds is refused
      for (const [id, lk] of ix) for (const [k, delta] of [['up', -1], ['down', 1]] as const) {
        const isRow = d.rows.some((r) => r.id === id);
        const after = structuredClone(d);
        if (isRow) shiftRow(after, id, delta); else shiftBlock(after, id, delta);
        if (JSON.stringify(after) === JSON.stringify(d)) continue; // (an edge: nothing moves)
        expect(lockViolations(d, after).length > 0, `${id} ${k}`).toBe(lk[k] !== null);
      }
    });

    it('move up / down next to a locked neighbour: aria-disabled with its reason (naming the neighbour); activating only announces', () => {
      ed = createEditor(host, { locale: 'en', design: moveDesign() });
      const d = ed.getDesign();
      const chrome = chromeOf(`.mc-row[data-id="${d.rows[2].id}"]`);
      expect(off(chrome, 'up')).toBe(true);
      expect(off(chrome, 'down')).toBe(false);
      const up = chrome.querySelector<HTMLButtonElement>('[data-act="up"]')!;
      expect(document.getElementById(up.getAttribute('aria-describedby')!)!.textContent).toBe('Row 2 is locked in place: nothing can be moved across it.');
      up.click();
      expect(ed.getDesign()).toEqual(d);
      expect(q('.mc-live').textContent).toContain('Row 2 is locked in place');
      expect(host.querySelector('.mc-notice')?.textContent ?? '').toBe(''); // nothing was tried, nothing refused
      // the keyboard path still goes to the guard: its notice names the locked row too
      key(q('.mc-row.selected'), 'ArrowUp', { altKey: true });
      expect(ed.getDesign()).toEqual(d);
      expect(q('.mc-notice').textContent).toContain('Row 2 is locked in place: nothing can be moved across it.');
      // a block below a block locked in place
      const col = d.rows.flatMap((r) => r.columns).find((c) => c.blocks.some((x) => x.lock?.move))!;
      const bc = chromeOf(`.mc-block[data-id="${col.blocks[2].id}"]`);
      expect(off(bc, 'up')).toBe(true);
      expect(document.getElementById(bc.querySelector('[data-act="up"]')!.getAttribute('aria-describedby')!)!.textContent).toMatch(/is locked in place: nothing can be moved across it\.$/);
    });

    it('text toolbar on a content-only text: alignment is off (reason, no change); inline formatting stays', async () => {
      const d = createSampleDesign();
      const r = d.rows.find((x) => x.columns.some((c) => c.blocks.some((b) => b.type === 'text')))!;
      r.lock = { edit: 'content' };
      ed = createEditor(host, { locale: 'en', design: d });
      const before = ed.getDesign();
      const blk = Array.from(host.querySelectorAll<HTMLElement>('.mc-block')).find((b) => b.querySelector('[data-editable]'))!;
      blk.click();
      const el = q('[data-editable][contenteditable="true"]');
      el.focus();
      const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
      const range = document.createRange(); range.setStart(node, 0); range.setEnd(node, Math.min(3, node.textContent!.length));
      getSelection()!.removeAllRanges(); getSelection()!.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      await frame();
      const right = q<HTMLButtonElement>('[data-tt="align-right"]');
      expect(right.getAttribute('aria-disabled')).toBe('true');
      expect(document.getElementById(right.getAttribute('aria-describedby')!)!.textContent).toContain('only its text');
      expect(q('[data-tt="bold"]').hasAttribute('aria-disabled')).toBe(false);
      right.click();
      expect(ed.getDesign()).toEqual(before);
      expect(ed.getHistory().entries).toHaveLength(0);
      expect(q('.mc-live').textContent).toContain('only its text');
    });

    it('inserting next to a block of a content-only row: the palette click goes after the row; "/" does not open the menu', async () => {
      const d = createSampleDesign();
      const ri = d.rows.findIndex((x) => x.columns.some((c) => c.blocks.some((b) => b.type === 'text')));
      d.rows[ri].lock = { edit: 'content' };
      ed = createEditor(host, { locale: 'en', design: d });
      const blk = Array.from(host.querySelectorAll<HTMLElement>('.mc-block')).find((b) => b.querySelector('[data-editable]'))!;
      blk.click();
      q('[data-block-type="divider"]').click(); // palette tile: "after the selected block"
      const after = ed.getDesign();
      expect(after.rows).toHaveLength(d.rows.length + 1);
      expect(after.rows[ri + 1].columns[0].blocks[0].type).toBe('divider'); // a new row right after the locked one
      expect(after.rows[ri]).toEqual(ed.getDesign().rows[ri]);
      expect(host.querySelector('.mc-notice')?.textContent ?? '').toBe('');
      // "/" in the locked text: just text
      host.querySelector<HTMLElement>(`.mc-block[data-id="${d.rows[ri].columns.flatMap((c) => c.blocks).find((b) => b.type === 'text')!.id}"]`)!.click();
      await Promise.resolve();
      const el = q('.mc-block.selected [data-editable]');
      el.focus();
      const tn = document.createTextNode('/'); el.replaceChildren(h('p', {}, tn));
      const r = document.createRange(); r.setStart(tn, 1); r.collapse(true); getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '/' }));
      expect(host.querySelector('.mc-ins-pop:not([hidden])')).toBeNull();
      // its columns take no drop, and an empty one does not say "Drop a block here"
      expect(host.querySelectorAll(`.mc-row[data-id="${d.rows[ri].id}"] .mc-col:not([data-no-blocks])`)).toHaveLength(0);
    });

    it('list view: an item locked in place is not draggable; the others are (and author: all)', () => {
      const d = moveDesign();
      ed = createEditor(host, { locale: 'en', design: d });
      q('[data-tab="list"]').click();
      const node = (id: string) => host.querySelector<HTMLElement>(`.mc-lv-node[data-id="${id}"]`)!;
      expect(node(d.rows[1].id).getAttribute('draggable')).toBeNull();
      expect(node(d.rows[0].id).getAttribute('draggable')).toBe('true');
      const locked = d.rows.flatMap((r) => r.columns).flatMap((c) => c.blocks).find((b) => b.lock?.move)!;
      expect(node(locked.id).getAttribute('draggable')).toBeNull();
      ed.destroy(); host.replaceChildren();
      ed = createEditor(host, { locale: 'en', design: d, locking: 'author' });
      q('[data-tab="list"]').click();
      expect(host.querySelector<HTMLElement>(`.mc-lv-node[data-id="${d.rows[1].id}"]`)!.getAttribute('draggable')).toBe('true');
    });
  });

  it("a frozen image's URL field is disabled and described by its own messages and the lock note (#140); content-only keeps it", () => {
    const mk = (edit: 'none' | 'content') => normalizeDesign({ version: 1, body: {}, rows: [{ id: 'r', columns: [{ id: 'c', blocks: [{ id: 'img1', type: 'image', src: 'https://example.com/a.png', alt: 'a', lock: { edit } }] }] }] });
    ed = createEditor(host, { locale: 'en', design: mk('none') });
    q('.mc-block[data-id="img1"]').click();
    const f = q<HTMLInputElement>('.mc-panel input[data-image-url]');
    expect(f.matches(':disabled')).toBe(true);
    const ids = f.getAttribute('aria-describedby')!.split(' ');
    expect(ids).toContain('mc-imgurl-img1');
    expect(ids).toContain(q('.mc-panel .mc-lock-note').id);
    ed.destroy(); host.replaceChildren();
    ed = createEditor(host, { locale: 'en', design: mk('content') });
    q('.mc-block[data-id="img1"]').click();
    expect(q<HTMLInputElement>('.mc-panel input[data-image-url]').matches(':disabled')).toBe(false);
  });
  it('a plugin block from main (mailcraft/video, #146): frozen disables every field, its image URL field included; content-only keeps them', () => {
    const blocks = defineBlocks([videoBlock]);
    const mk = (edit: 'none' | 'content') => {
      const d = normalizeDesign({ version: 1, body: {}, rows: [{ id: 'r', columns: [{ id: 'c', blocks: [] }] }] });
      d.rows[0].columns[0].blocks.push({ id: 'v1', type: 'mailcraft/video', padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', thumbnail: 'https://example.com/t.png', alt: 'Film' }, lock: { edit } } as never);
      return d;
    };
    ed = createEditor(host, { locale: 'en', design: mk('none'), blocks });
    q('.mc-block[data-id="v1"]').click();
    const fields = [...host.querySelectorAll<HTMLInputElement>('.mc-panel input, .mc-panel select, .mc-panel textarea')];
    expect(fields.length).toBeGreaterThan(3);
    expect(fields.filter((f) => !f.matches(':disabled'))).toEqual([]);
    // the disabled group is described by the lock note (fields without their own description rely on it)
    expect(q('.mc-panel input[data-attr="thumbnail"]').closest('fieldset.mc-lock-fixed')!.getAttribute('aria-describedby')).toBe(q('.mc-panel .mc-lock-note').id);
    ed.destroy(); host.replaceChildren();
    ed = createEditor(host, { locale: 'en', design: mk('content'), blocks });
    q('.mc-block[data-id="v1"]').click();
    expect(q<HTMLInputElement>('.mc-panel input[data-attr="thumbnail"]').matches(':disabled')).toBe(false);
  });
});

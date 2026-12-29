import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createMemoryRevisionsAdapter, createSampleDesign, RevisionError, REVISION_LIMITS, type AutosaveOptions, type Design, type EditorInstance, type RevisionsAdapter } from '../src';
import { EditorStore } from '../src/core/store';
import { createAutosave, sanitizeDraftResult, sanitizeRevisionList, sanitizeStoredDesign, type SaveState } from '../src/editor/revisions';
import { destroyLiveEditors } from './setup/editor-registry';

afterEach(destroyLiveEditors);

const sample = () => createSampleDesign('en');
const flush = async (n = 4) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const tick = () => new Promise((r) => setTimeout(r, 0));
const withText = (d: Design, text: string): Design => {
  const c = structuredClone(d);
  const b = c.rows[1].columns[0].blocks.find((x) => x.type === 'text') as { html: string } | undefined;
  if (b) b.html = `<p>${text}</p>`;
  else c.body.preheader = text;
  return c;
};

// ---------------------------------------------------------------- pure
describe('revisions: sanitize', () => {
  it('version lists: bad entries skipped, duplicate ids dropped, newest first, plain-text label / author, capped', () => {
    const r = sanitizeRevisionList({
      items: [
        { id: 'a', createdAt: '2026-01-01T10:00:00Z', label: ' Before\u0000 sale ‮x ', author: 'Ann' },
        { id: 'b', createdAt: 1767268800000 + 3600_000 },
        { id: 'a', createdAt: '2026-02-01T00:00:00Z' },
        { id: '', createdAt: 1 },
        { id: 'c', createdAt: 'not a date' },
        { id: 'd\u0001e', createdAt: '2026-03-01T00:00:00Z', label: 'L'.repeat(999) },
        'junk', null,
      ],
    });
    expect(r.items.map((x) => x.id)).toEqual(['de', 'b', 'a']);
    expect(r.items[2].label).toBe('Before sale x');
    expect(r.items[2].author).toBe('Ann');
    expect(r.items[0].label).toHaveLength(REVISION_LIMITS.label);
    expect(sanitizeRevisionList(null).items).toEqual([]);
    expect(sanitizeRevisionList({ items: Array.from({ length: 900 }, (_, i) => ({ id: `v${i}`, createdAt: i + 1 })) }).items).toHaveLength(REVISION_LIMITS.items);
  });

  it('stored designs are validated, sanitized and size-capped', () => {
    const d = sample();
    (d.rows[1].columns[0].blocks.find((b) => b.type === 'text') as { html: string }).html = '<p>x<img src=x onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">y</a></p>';
    const out = JSON.stringify(sanitizeStoredDesign(d));
    expect(out).not.toMatch(/onerror|<script|javascript:/i);
    expect(sanitizeStoredDesign({ rows: 'nope' })!.rows).toEqual([]); // normalized like loadDesign
    expect(sanitizeStoredDesign(null)).toBeNull();
    const huge = sample();
    huge.body.preheader = 'x'.repeat(REVISION_LIMITS.bytes);
    expect(sanitizeStoredDesign(huge)).toBeNull();
    expect(sanitizeDraftResult({ design: sample(), savedAt: '2026-01-01T00:00:00Z' })!.savedAt).toBe(Date.parse('2026-01-01T00:00:00Z'));
    expect(sanitizeDraftResult({ design: 'x' })).toBeNull();
  });
});

// ---------------------------------------------------------------- autosave controller
describe('autosave controller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(o: Partial<AutosaveOptions> = {}) {
    const store = new EditorStore(sample());
    const saved: { design: Design; reason: string; id: string; draftPending?: boolean }[] = [];
    const states: SaveState[] = [];
    const opts: AutosaveOptions = { save: (d, m) => { saved.push({ design: d, reason: m.reason, id: m.id, draftPending: m.draftPending }); }, ...o };
    const a = createAutosave(store, opts, (s) => states.push(s));
    const edit = (s: string) => store.change((d) => { d.body.preheader = s; });
    return { store, saved, states, a, edit };
  }

  it('saves once after the quiet time; selection changes and unchanged designs do not save', async () => {
    const { store, saved, a, edit } = setup({ debounceMs: 1000 });
    store.select({ kind: 'row', id: store.design.rows[0].id });
    vi.advanceTimersByTime(5000);
    expect(saved).toHaveLength(0);
    edit('a'); vi.advanceTimersByTime(500); edit('ab'); vi.advanceTimersByTime(999);
    expect(saved).toHaveLength(0);
    expect(a.state().status).toBe('pending');
    vi.advanceTimersByTime(1);
    await flush();
    expect(saved.map((s) => [s.reason, s.design.body.preheader])).toEqual([['idle', 'ab']]);
    expect(a.state().status).toBe('saved');
    store.change((d) => { d.body.preheader = 'ab'; }); // no-op change
    vi.advanceTimersByTime(5000);
    expect(saved).toHaveLength(1);
  });

  it('a change during a running save is saved right after it (one save in flight)', async () => {
    let release!: () => void;
    const calls: string[] = [];
    const { a, edit } = setup({ debounceMs: 200, save: (d) => { calls.push(d.body.preheader); return new Promise<void>((r) => { release = r; }); } });
    edit('one');
    vi.advanceTimersByTime(200); await flush();
    expect(calls).toEqual(['one']);
    expect(a.state().status).toBe('saving');
    edit('two');
    vi.advanceTimersByTime(200); await flush();
    expect(calls).toEqual(['one']); // waits for the running save
    release(); await flush(8);
    vi.advanceTimersByTime(200); await flush(8);
    expect(calls).toEqual(['one', 'two']);
    release(); await flush(8);
    expect(a.state().status).toBe('saved');
  });

  it('a failing save shows error; retry saves; saveNow flushes with reason "manual"', async () => {
    let fail = true;
    const reasons: string[] = [];
    const { a, edit } = setup({ debounceMs: 200, save: (_d, m) => { reasons.push(m.reason); if (fail) throw new Error('x'); } });
    edit('x'); vi.advanceTimersByTime(200); await flush();
    expect(a.state().status).toBe('error');
    fail = false;
    await a.retry();
    expect(a.state().status).toBe('saved');
    edit('y');
    await a.saveNow();
    expect(reasons).toEqual(['idle', 'manual', 'manual']);
  });

  it('markSaved (loadDesign) does not save the loaded design; destroy saves a pending change once (review of #92: M1)', async () => {
    const { store, saved, a, edit } = setup({ debounceMs: 200 });
    store.replace(withText(sample(), 'loaded'));
    a.markSaved();
    vi.advanceTimersByTime(1000);
    expect(saved).toHaveLength(0);
    edit('z');
    a.destroy(); // an unmount / route change before the quiet time
    expect(saved.map((x) => [x.reason, x.design.body.preheader])).toEqual([['hidden', 'z']]);
    vi.advanceTimersByTime(1000); await flush();
    expect(saved).toHaveLength(1); // nothing after destroy
    a.destroy();
    expect(saved).toHaveLength(1);
  });

  it('page hide while a save is running sends the last design at once, not queued behind it (m1)', async () => {
    const calls: string[] = [];
    const { edit } = setup({ debounceMs: 200, save: (d) => { calls.push(d.body.preheader); return new Promise<void>(() => { /* never settles */ }); } });
    edit('one');
    vi.advanceTimersByTime(200); await flush();
    edit('two');
    window.dispatchEvent(new Event('pagehide'));
    expect(calls).toEqual(['one', 'two']);
  });

  it('loadDesign during a running save does not autosave the loaded design again (m2)', async () => {
    let release!: () => void;
    const calls: string[] = [];
    const { store, a, edit } = setup({ debounceMs: 200, save: (d) => { calls.push(d.body.preheader); return new Promise<void>((r) => { release = r; }); } });
    edit('one');
    vi.advanceTimersByTime(200); await flush();
    store.replace(withText(sample(), 'LOADED'));
    a.markSaved();
    release(); await flush(8);
    vi.advanceTimersByTime(5000); await flush(8);
    expect(calls).toEqual(['one']);
    expect(a.state().status).toBe('saved');
  });

  it('a retry of the same content keeps the save id; new content gets a new one (m6)', async () => {
    let fail = true;
    const { saved, a, edit } = setup({ debounceMs: 200, save: (d, m) => { saved.push({ design: d, reason: m.reason, id: m.id }); if (fail) throw new Error('x'); } });
    edit('x'); vi.advanceTimersByTime(200); await flush();
    fail = false;
    await a.retry();
    edit('y'); await a.saveNow();
    expect(saved[1].id).toBe(saved[0].id);
    expect(saved[2].id).not.toBe(saved[0].id);
  });

  it('hold (a recovered draft is undecided): idle saves wait; page hide still saves, marked draftPending; release schedules', async () => {
    const { saved, a, edit } = setup({ debounceMs: 200 });
    a.hold(true);
    expect(a.state().draftPending).toBe(true);
    edit('x');
    vi.advanceTimersByTime(5000); await flush();
    expect(saved).toHaveLength(0);
    expect(a.state().status).toBe('pending');
    window.dispatchEvent(new Event('pagehide'));
    expect(saved.map((x) => [x.reason, x.draftPending])).toEqual([['hidden', true]]);
    edit('y');
    a.hold(false);
    vi.advanceTimersByTime(200); await flush();
    expect(saved.map((x) => [x.reason, x.draftPending])).toEqual([['hidden', true], ['idle', undefined]]);
  });

  it('page hidden saves at once; warnUnsaved asks before leaving with unsaved changes only', async () => {
    const { saved, edit } = setup({ debounceMs: 60_000, warnUnsaved: true });
    const ev = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    expect(ev()).toBe(false);
    edit('x');
    expect(ev()).toBe(true);
    window.dispatchEvent(new Event('pagehide'));
    await flush();
    expect(saved.map((s) => s.reason)).toEqual(['hidden']);
    expect(ev()).toBe(false);
  });
});

// ---------------------------------------------------------------- in the editor
let el: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
const qa = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(el.querySelectorAll<T>(sel));
beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });

describe('autosave in the editor', () => {
  it('status bar: Saving… → Saved; error shows Retry; nothing without the option', async () => {
    let fail = false;
    const save = vi.fn(async () => { if (fail) throw new RevisionError('network'); });
    ed = createEditor(el, { locale: 'en', design: sample(), autosave: { save, debounceMs: 200 } });
    expect(q('.mc-save').hidden).toBe(true);
    ed.loadDesign(withText(sample(), 'changed')); // loadDesign = saved
    expect(ed.getSaveState().status).toBe('idle');
    fail = true;
    ed.getDesign(); // (no-op)
    await ed.saveNow();
    expect(q('.mc-save').dataset.state).toBe('error');
    expect(q('.mc-save').textContent).toContain('Not saved');
    fail = false;
    q('[data-action="save-retry"]').click();
    await tick(); await tick();
    expect(q('.mc-save').dataset.state).toBe('saved');
    expect(q('.mc-save').textContent).toMatch(/^Saved /);
    expect(save).toHaveBeenCalledTimes(2);
    ed.destroy();
    ed = createEditor(el, { locale: 'en', design: sample() });
    expect(el.querySelector('.mc-save')).toBeNull();
    expect(el.querySelector('.mc-draft')).toBeNull();
  });

  it('in the stacked layout the draft bar comes before the floating checks badge, which would cover its buttons', async () => {
    const draft = withText(sample(), 'drafted');
    ed = createEditor(el, { locale: 'en', design: sample(), layout: { mode: 'stacked' }, autosave: { save: () => {}, recover: async () => ({ design: draft }) } });
    await tick();
    const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(p: string, e: string): string };
    el.append(Object.assign(document.createElement('style'), { textContent: fs.readFileSync('src/editor/styles/checks.css', 'utf8') })); // style sheets are empty in tests
    const order = (sel: string) => Number(getComputedStyle(q(sel)).order || 0);
    expect(q('.mc-draft').parentElement).toBe(q('.mc-ck-badge').parentElement);
    expect(order('.mc-draft')).toBeLessThan(order('.mc-ck-badge'));
    expect(order('.mc-ck-badge')).toBeLessThan(order('.mc-canvas-wrap'));
  });

  it('draft recovery: a different stored draft is offered; Restore is one undo step; Discard calls discard()', async () => {
    const draft = withText(sample(), 'From the draft');
    const discard = vi.fn();
    ed = createEditor(el, { locale: 'en', design: sample(), autosave: { save: () => {}, recover: async () => ({ design: draft, savedAt: Date.now() - 60_000 }), discard } });
    await tick();
    expect(q('.mc-draft').textContent).toContain('An unsaved draft from');
    q('[data-action="draft-restore"]').click();
    expect(JSON.stringify(ed.getDesign())).toContain('From the draft');
    expect(ed.getHistory().entries.at(-1)!.label).toBe('Restore draft');
    expect(el.querySelector('.mc-draft')).toBeNull();
    expect(ed.getSaveState().status).not.toBe('pending'); // the restored draft is what is stored
    ed.undo();
    expect(JSON.stringify(ed.getDesign())).not.toContain('From the draft');
    ed.destroy();
    ed = createEditor(el, { locale: 'en', design: sample(), autosave: { save: () => {}, recover: () => ({ design: draft }), discard } });
    await tick();
    q('[data-action="draft-discard"]').click();
    await tick();
    expect(discard).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.mc-draft')).toBeNull();
    expect(JSON.stringify(ed.getDesign())).not.toContain('From the draft');
  });

  it('no banner when the draft equals the design, is unusable, or recover throws', async () => {
    const same = sample();
    const cases: AutosaveOptions['recover'][] = [
      () => ({ design: structuredClone(same) }),
      () => ({ design: 'nope' as unknown as Design }),
      () => { throw new Error('x'); },
      () => null,
    ];
    for (const recover of cases) {
      ed = createEditor(el, { locale: 'en', design: structuredClone(same), autosave: { save: () => {}, recover } });
      await tick();
      expect(el.querySelector('.mc-draft')).toBeNull();
      ed.destroy();
    }
  });

  it('Unlayer-style flow: empty editor, then loadDesign(server copy) → the differing draft is offered; equal → nothing (M2)', async () => {
    const save = vi.fn();
    ed = createEditor(el, { locale: 'en', autosave: { save, recover: () => ({ design: withText(sample(), 'UNSAVED DRAFT') }), debounceMs: 200 } });
    await tick();
    ed.loadDesign(withText(sample(), 'server copy'));
    await tick();
    expect(el.querySelector('.mc-draft')).toBeTruthy();
    ed.destroy();
    const same = withText(sample(), 'same');
    ed = createEditor(el, { locale: 'en', autosave: { save, recover: () => ({ design: structuredClone(same) }) } });
    await tick();
    expect(el.querySelector('.mc-draft')).toBeTruthy(); // the empty start differs
    ed.loadDesign(structuredClone(same));
    expect(el.querySelector('.mc-draft')).toBeNull(); // nothing to decide any more
  });

  it('slow recover + the user edits meanwhile: the draft is still offered and never overwritten until decided (M2)', async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (v: { design: Design }) => void;
      const saves: { text: string; reason: string; draftPending?: boolean }[] = [];
      const discard = vi.fn();
      ed = createEditor(el, { locale: 'en', design: sample(), autosave: {
        save: (d, m) => { saves.push({ text: d.body.preheader, reason: m.reason, draftPending: m.draftPending }); },
        recover: () => new Promise((r) => { resolve = r; }), discard, debounceMs: 200,
      } });
      ed.loadDesign(withText(sample(), 'typed meanwhile')); // (as if the user changed it)
      resolve({ design: withText(sample(), 'old draft') });
      await vi.advanceTimersByTimeAsync(0);
      expect(el.querySelector('.mc-draft')).toBeTruthy();
      // an edit while undecided: no idle save (it would overwrite the draft) …
      ed.loadDesign({ ...withText(sample(), 'edited'), body: { ...sample().body, preheader: 'edited' } }); // (a changed design)
      await vi.advanceTimersByTimeAsync(5000);
      expect(saves.filter((x) => x.reason === 'idle')).toHaveLength(0);
      // … but saveNow still saves, marked draftPending
      await ed.saveNow();
      expect(saves.at(-1)).toMatchObject({ reason: 'manual', draftPending: true });
      q('[data-action="draft-discard"]').click();
      await vi.advanceTimersByTimeAsync(0);
      expect(discard).toHaveBeenCalled();
      expect(ed.getSaveState().draftPending).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('the status text has no live role (announced only on failure / recovery) (m3)', () => {
    ed = createEditor(el, { locale: 'en', design: sample(), autosave: { save: () => {} } });
    expect(q('.mc-save').getAttribute('role')).toBeNull();
  });
});

describe('versions dialog', () => {
  function adapter(extra: Partial<RevisionsAdapter> = {}) {
    const a = createMemoryRevisionsAdapter({
      initial: [
        { id: 'v1', createdAt: '2026-01-01T09:00:00Z', label: 'First draft', author: 'Ann', design: withText(sample(), 'Version one') },
        { id: 'v2', createdAt: '2026-01-02T09:00:00Z', design: withText(sample(), 'Version two') },
      ],
    });
    return Object.assign(a, extra);
  }
  const openDialog = async () => {
    q('[data-action=history]').click();
    q('[data-action=versions]').click();
    await tick(); await tick();
  };

  it('History popover offers "Versions…" only with an adapter (and is enabled before any edit)', () => {
    ed = createEditor(el, { locale: 'en', design: sample(), revisions: adapter() });
    expect(q<HTMLButtonElement>('[data-action=history]').disabled).toBe(false);
    q('[data-action=history]').click();
    expect(q('[data-action=versions]').textContent).toBe('Versions…');
    ed.destroy();
    ed = createEditor(el, { locale: 'en', design: sample() });
    expect(q<HTMLButtonElement>('[data-action=history]').disabled).toBe(true);
    ed.openRevisions();
    expect(el.querySelector('.mc-rv')).toBeNull();
  });

  it('lists newest first, previews in a sandboxed frame, restores as one undo step, focus returns on Escape', async () => {
    ed = createEditor(el, { locale: 'en', design: sample(), revisions: adapter() });
    await openDialog();
    const dlg = q('.mc-rv');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    const names = qa('.mc-rv-name').map((n) => n.textContent);
    expect(names[1]).toBe('First draft');
    expect(qa('.mc-rv-item')[0].getAttribute('aria-selected')).toBe('true');
    expect(qa('.mc-rv-meta')[1].textContent).toContain('Ann');
    await tick();
    expect(q('.mc-gl-pane iframe').getAttribute('sandbox')).toBe('');
    expect(q('.mc-gl-pane iframe').getAttribute('srcdoc')).toContain('Version two');
    qa('.mc-rv-item')[1].click();
    await tick(); await tick();
    expect(q('.mc-gl-pane iframe').getAttribute('srcdoc')).toContain('Version one');
    q('[data-action="restore"]').click();
    expect(el.querySelector('.mc-rv')).toBeNull();
    expect(JSON.stringify(ed.getDesign())).toContain('Version one');
    expect(ed.getHistory().entries.at(-1)!.label).toBe('Restore version: First draft');
    ed.undo();
    expect(JSON.stringify(ed.getDesign())).not.toContain('Version one');
    ed.openRevisions();
    await tick();
    q('.mc-rv').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(el.querySelector('.mc-rv')).toBeNull();
  });

  it('save version (with a name) and delete (with confirmation) when the adapter has them', async () => {
    const a = adapter();
    ed = createEditor(el, { locale: 'en', design: withText(sample(), 'Now'), revisions: a });
    await openDialog();
    q('[data-action="save-version"]').click();
    q<HTMLInputElement>('.mc-rv-input').value = 'Before <b>launch</b>';
    q('.mc-rv-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick(); await tick();
    expect(qa('.mc-rv-name').map((n) => n.textContent)[0]).toBe('Before <b>launch</b>');
    expect(el.querySelector('.mc-rv b')).toBeNull();
    expect(a.items[0].label).toBe('Before <b>launch</b>');
    expect(JSON.stringify(a.items[0].design)).toContain('Now');
    q('[data-action="delete"]').click();
    expect(q('.mc-gl-confirm').textContent).toContain('cannot be undone');
    q('[data-action="delete-yes"]').click();
    await tick(); await tick();
    expect(a.items.map((x) => x.id).sort()).toEqual(['v1', 'v2']); // the selected (just saved) one is gone
    expect(qa('.mc-rv-item')).toHaveLength(2);
  });

  it('read-only adapters show no Save / Delete; errors show a message with Retry; unusable versions cannot be restored', async () => {
    let failList = true;
    const base = adapter();
    const ro: RevisionsAdapter = {
      list: async (p) => { if (failList) throw new RevisionError('network'); return base.list(p); },
      load: async (id, p) => (id === 'v2' ? { design: { rows: 'x'.repeat(REVISION_LIMITS.bytes) } as unknown as Design } : base.load(id, p)),
    };
    ed = createEditor(el, { locale: 'en', design: sample(), revisions: ro });
    await openDialog();
    expect(el.querySelector('[data-action="save-version"]')).toBeNull();
    expect(q('.mc-rv [role=alert]').textContent).toContain('Network problem');
    failList = false;
    q('[data-action="retry"]').click();
    await tick(); await tick(); await tick();
    expect(qa('.mc-rv-item')).toHaveLength(2);
    expect(el.querySelector('[data-action="delete"]')).toBeNull();
    expect(q('.mc-gl-pane [role=alert]').textContent).toContain('could not be read');
    expect(q<HTMLButtonElement>('[data-action="restore"]').disabled).toBe(true);
  });

  it('a list answer that arrives after a save does not drop the saved version', async () => {
    const base = adapter();
    let release!: () => void;
    const slow: RevisionsAdapter = {
      list: (p) => new Promise((r) => { release = () => void base.list(p).then(r, () => { /* aborted by the save */ }); }),
      load: base.load, save: base.save,
    };
    ed = createEditor(el, { locale: 'en', design: sample(), revisions: slow });
    q('[data-action=history]').click();
    q('[data-action=versions]').click();
    q('[data-action="save-version"]').click();
    q('.mc-rv-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick(); await tick();
    release();
    await tick(); await tick();
    expect(qa('.mc-rv-item')).toHaveLength(1); // the stale list (started before the save) was dropped
  });
});

// ---------------------------------------------------------------- embed (SDK, postMessage proxy)
describe('autosave / versions over the embed SDK', () => {
  it('host methods are allow-listed; designs are sanitized on the host; errors cross as codes only', async () => {
    const { REVISIONS_HOST_METHODS, createRevisionsHost, createRevisionsProxy, createAutosaveProxy, autosaveCaps, revisionsCaps } = await import('../src/embed/revisions-proxy');
    const { HOST_METHODS, FRAME_EVENTS } = await import('../src/embed/frame');
    for (const m of REVISIONS_HOST_METHODS) expect(HOST_METHODS as readonly string[]).toContain(m);
    expect(FRAME_EVENTS as readonly string[]).toContain('save:status');

    const saved: { design: Design; reason: string }[] = [];
    const auto: AutosaveOptions = {
      save: (d, m) => { saved.push({ design: d, reason: m.reason }); },
      recover: () => ({ design: withText(sample(), 'draft'), savedAt: 5 }),
      debounceMs: 900,
    };
    const mem = createMemoryRevisionsAdapter({ initial: [{ id: 'v1', createdAt: 1, label: 'One', design: withText(sample(), 'v1') }] });
    const ro: RevisionsAdapter = { list: (p) => mem.list(p), load: (id, p) => mem.load(id, p), save: (d) => mem.save(d) };
    const host = createRevisionsHost(auto, ro);
    const peer = { request: <T>(m: string, p: Record<string, unknown> = {}) => host.handle(m, structuredClone(p)) as Promise<T> };
    expect(autosaveCaps(auto)).toEqual({ recover: true, discard: false, debounceMs: 900 });
    expect(revisionsCaps(ro)).toEqual({ save: true, delete: false });

    const ap = createAutosaveProxy(peer, autosaveCaps(auto)!);
    expect(ap.discard).toBeUndefined();
    const evil = sample();
    (evil.rows[1].columns[0].blocks.find((b) => b.type === 'text') as { html: string }).html = '<p>x<img src=x onerror="alert(1)"></p>';
    await ap.save(evil, { reason: 'manual', time: 1, id: 'abc' });
    expect(saved[0].reason).toBe('manual');
    expect(JSON.stringify(saved[0].design)).not.toContain('onerror');
    expect(await host.handle('autosave:save', { design: 'nope' })).toEqual({ error: 'invalid' });
    expect(JSON.stringify((await ap.recover!())!.design)).toContain('draft');

    const rp = createRevisionsProxy(peer, revisionsCaps(ro)!);
    expect(rp.delete).toBeUndefined();
    expect((await rp.list({})).items.map((x) => x.id)).toEqual(['v1']);
    expect(JSON.stringify((await rp.load('v1', {})).design)).toContain('v1');
    await expect(rp.load('missing', {})).rejects.toMatchObject({ code: 'not_found' });
    const m = await rp.save!({ design: withText(sample(), 'new'), label: 'L' });
    expect(m.label).toBe('L');
    expect(await host.handle('revisions:delete', { id: 'v1' })).toEqual({ error: 'invalid' }); // the host adapter has no delete
    await expect(host.handle('revisions:list', {})).rejects.toThrow(); // opId required
    const noHooks = createRevisionsHost(undefined, undefined);
    await expect(noHooks.handle('autosave:save', {})).rejects.toThrow();
    await expect(noHooks.handle('revisions:list', { opId: 'a' })).rejects.toThrow();
  });

  it('getSaveState().id: the id the pending design is saved with; design:updated carries it only internally (#98)', async () => {
    const ids: string[] = [];
    ed = createEditor(el, { locale: 'en', design: sample(), autosave: { save: (_d, m) => { ids.push(m.id); }, debounceMs: 200 } });
    expect(ed.getSaveState().id).toBeUndefined(); // nothing unsaved
    ed.loadDesign(withText(sample(), 'x'));
    expect(ed.getSaveState().id).toBeUndefined(); // loaded = saved
    q('.mc-palette [data-block-type="divider"]').click();
    const id = ed.getSaveState().id;
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(ed.getSaveState().id).toBe(id); // stable for the same content
    await ed.saveNow();
    expect(ids).toEqual([id]);
    expect(ed.getSaveState().id).toBeUndefined();
    ed.destroy();
    // the SDK takes the internal saveId off design:updated before host listeners see it
    const { createMailcraft } = await import('../src');
    const mc = createMailcraft({ container: el, design: sample(), locale: 'en', autosave: { save: () => {} }, updateDebounceMs: 0 });
    await mc.ready;
    const seen: unknown[] = [];
    mc.on('design:updated', (d) => seen.push(d));
    q('.mc-palette [data-block-type="divider"]').click();
    await new Promise((r) => setTimeout(r, 30));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((d) => !('saveId' in (d as object)))).toBe(true);
    mc.destroy();
  });

  it('inline SDK: saveNow / openRevisions / save:status (and onStatus)', async () => {
    const { createMailcraft } = await import('../src');
    const onStatus = vi.fn();
    const save = vi.fn();
    const mc = createMailcraft({ container: el, design: sample(), locale: 'en', autosave: { save, onStatus }, revisions: createMemoryRevisionsAdapter() });
    await mc.ready;
    const seen: string[] = [];
    mc.on('save:status', (s) => seen.push(s.status));
    await mc.saveNow();
    expect(save).toHaveBeenCalledTimes(1);
    expect(seen).toContain('saved');
    expect(onStatus).toHaveBeenCalledWith(expect.objectContaining({ status: 'saved' }));
    await mc.openRevisions();
    await tick();
    expect(el.querySelector('.mc-rv')).toBeTruthy();
    mc.destroy();
  });
});

// ---------------------------------------------------------------- React
describe('React props', () => {
  it('autosave / revisions props: latest functions are called; openRevisions / saveNow on the ref', async () => {
    const { render, cleanup } = await import('@testing-library/react');
    const { createElement, createRef } = await import('react');
    const { MailcraftEditor } = await import('../src/react');
    type Api = import('../src/react').MailcraftEditorApi;
    const ref = createRef<Api>();
    const a = vi.fn();
    const b = vi.fn();
    const revisions = createMemoryRevisionsAdapter();
    const r = render(createElement(MailcraftEditor, { ref, design: sample(), locale: 'en', autosave: { save: a }, revisions }));
    await ref.current!.ready();
    const editor = ref.current!.editor;
    r.rerender(createElement(MailcraftEditor, { ref, design: sample(), locale: 'en', autosave: { save: b }, revisions }));
    await ref.current!.saveNow();
    expect(ref.current!.editor).toBe(editor); // a new function does not recreate the editor
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    await ref.current!.openRevisions();
    await tick();
    expect(document.querySelector('.mc-rv')).toBeTruthy();
    cleanup();
  });
});

describe('review of #92: re-creation and cache', () => {
  it('React re-creation: the pending edit is saved by the old editor, the new one offers no (older) draft (M1)', async () => {
    const { render, cleanup, act } = await import('@testing-library/react');
    const { createElement, createRef } = await import('react');
    const { MailcraftEditor } = await import('../src/react');
    const ref = createRef<import('../src/react').MailcraftEditorApi>();
    let stored = withText(sample(), 'STORED DRAFT');
    const save = vi.fn((d: Design) => { stored = d; });
    const recover = vi.fn(() => ({ design: stored }));
    const props = (debounceMs: number) => ({ ref, design: sample(), locale: 'en', autosave: { save, recover, debounceMs } });
    const r = render(createElement(MailcraftEditor, props(5000)));
    await ref.current!.ready();
    act(() => { document.querySelector<HTMLElement>('[data-action="draft-discard"]')?.click(); });
    await tick();
    await ref.current!.loadDesign(withText(sample(), 'base'));
    const before = ref.current!.editor;
    // a pending (not yet saved) change, then a prop change that recreates the editor
    act(() => { Array.from(document.querySelectorAll<HTMLElement>('[data-block-type]')).find((i) => i.dataset.blockType === 'divider')!.click(); });
    const pendingJson = JSON.stringify(await ref.current!.getDesign());
    expect(save).not.toHaveBeenCalled(); // still pending (debounce 5 s)
    r.rerender(createElement(MailcraftEditor, props(300)));
    await new Promise((res) => setTimeout(res, 50));
    await ref.current!.ready();
    expect(ref.current!.editor).not.toBe(before);
    expect(JSON.stringify(stored)).toBe(pendingJson); // saved by the old editor's destroy
    expect(recover).toHaveBeenCalledTimes(1); // only the first editor asks
    expect(document.querySelector('.mc-draft')).toBeNull();
    cleanup();
  });

  it('version previews: at most 10 kept (least recently shown dropped) (m4)', async () => {
    const initial = Array.from({ length: 12 }, (_, i) => ({ id: `v${i}`, createdAt: i + 1, design: withText(sample(), `V${i}`) }));
    const mem = createMemoryRevisionsAdapter({ initial });
    const loads: string[] = [];
    ed = createEditor(el, { locale: 'en', design: sample(), revisions: { list: (p) => mem.list(p), load: (id, p) => { loads.push(id); return mem.load(id, p); } } });
    ed.openRevisions();
    await tick(); await tick();
    const items = () => Array.from(el.querySelectorAll<HTMLElement>('.mc-rv-item'));
    for (const it of items()) { it.click(); await tick(); await tick(); }
    const n = loads.length;
    items()[0].click(); await tick(); await tick(); // the first one shown is no longer kept
    expect(loads.length).toBe(n + 1);
    items()[11].click(); await tick(); await tick(); // a recent one is
    expect(loads.length).toBe(n + 1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createSampleDesign, createMemorySectionsAdapter, type EditorInstance, type Row } from '../src';
import {
  cloneSectionRows, filterSections, sanitizeDraft, sanitizeSection, sanitizeSectionList, sectionErrorCode, SectionError, SECTION_LIMITS,
  type SavedSection, type SectionsAdapter,
} from '../src/editor/sections';
import { createSectionsHost, createSectionsProxy, sectionsCaps, SECTIONS_HOST_METHODS } from '../src/embed/sections-proxy';
import { HOST_METHODS } from '../src/embed/frame';
import { sectionsPendingEdits } from '../src/editor/sections-ui';

const sample = () => createSampleDesign();
const twoRows = (): Row[] => structuredClone(sample().rows.slice(0, 2));
const ids = (rows: Row[]) => rows.flatMap((r) => [r.id, ...r.columns.flatMap((c) => [c.id, ...c.blocks.map((b) => b.id)])]);
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------- pure
describe('sections: sanitize / caps', () => {
  it('names and categories are plain text: control and bidi-override characters removed, whitespace collapsed, capped', () => {
    const s = sanitizeSection({ id: 'a', name: '  Foo\u0000‮ bar\n<b>x</b> ', category: 'x'.repeat(500), rows: twoRows() })!;
    expect(s.name).toBe('Foo bar <b>x</b>'); // kept as text; the UI renders it with textContent
    expect(s.category).toHaveLength(SECTION_LIMITS.category);
    expect(sanitizeSection({ id: 'a', name: 'n'.repeat(999), rows: twoRows() })!.name).toHaveLength(SECTION_LIMITS.name);
  });

  it('rejects sections without id, name or usable rows; too many rows; non-objects', () => {
    expect(sanitizeSection({ name: 'x', rows: twoRows() })).toBeNull();
    expect(sanitizeSection({ id: 'a', name: ' \u0000 ', rows: twoRows() })).toBeNull();
    expect(sanitizeSection({ id: 'a', name: 'x', rows: [] })).toBeNull();
    expect(sanitizeSection({ id: 'a', name: 'x', rows: 'nope' })).toBeNull();
    expect(sanitizeSection({ id: 'a', name: 'x', rows: Array.from({ length: SECTION_LIMITS.rows + 1 }, () => sample().rows[0]) })).toBeNull();
    expect(sanitizeSection(null)).toBeNull();
    expect(sanitizeSection('x')).toBeNull();
  });

  it('rich text / HTML blocks in saved rows are sanitized (no script, no event handlers, no javascript: URLs)', () => {
    const rows = twoRows();
    const blk = rows[0].columns[0].blocks[0] as { type: string; html?: string };
    blk.type = 'text';
    blk.html = '<p>Hi<img src=x onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">x</a></p>';
    const s = sanitizeSection({ id: 'a', name: 'x', rows })!;
    const html = (s.rows[0].columns[0].blocks[0] as { html: string }).html;
    expect(html).not.toMatch(/onerror|<script|javascript:/i);
    expect(html).toContain('Hi');
  });

  it('lists: bad items skipped, duplicate ids dropped, capped at SECTION_LIMITS.items', () => {
    const ok = (id: string) => ({ id, name: id, rows: twoRows() });
    const r = sanitizeSectionList({ items: [ok('a'), { bad: 1 }, ok('a'), ok('b')] });
    expect(r.items.map((s) => s.id)).toEqual(['a', 'b']);
    expect(sanitizeSectionList(null).items).toEqual([]);
    const many = sanitizeSectionList({ items: Array.from({ length: SECTION_LIMITS.items + 5 }, (_, i) => ({ id: `s${i}`, name: 'n', rows: [sample().rows[0]] })) });
    expect(many.items).toHaveLength(SECTION_LIMITS.items);
  });

  it('drafts need a name and rows; the category is optional', () => {
    expect(sanitizeDraft({ name: 'F', rows: twoRows() })).toEqual({ name: 'F', rows: expect.any(Array) });
    expect(sanitizeDraft({ name: 'F', category: ' Footers ', rows: twoRows() })!.category).toBe('Footers');
    expect(sanitizeDraft({ name: '', rows: twoRows() })).toBeNull();
    expect(sanitizeDraft({ name: 'x', rows: [] })).toBeNull();
  });

  it('cloneSectionRows gives deep copies with fresh ids every time', () => {
    const s = sanitizeSection({ id: 'a', name: 'x', rows: twoRows() })!;
    const a = cloneSectionRows(s);
    const b = cloneSectionRows(s);
    const all = [...ids(s.rows), ...ids(a), ...ids(b)];
    expect(new Set(all).size).toBe(all.length);
    a[0].columns[0].blocks.length = 0;
    expect(s.rows[0].columns[0].blocks.length).toBeGreaterThan(0);
  });

  it('error codes: known codes pass, AbortError → aborted, anything else → failed', () => {
    expect(sectionErrorCode(new SectionError('forbidden'))).toBe('forbidden');
    expect(sectionErrorCode({ code: 'rate_limited' })).toBe('rate_limited');
    expect(sectionErrorCode(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe('aborted');
    expect(sectionErrorCode(new Error('secret server detail'))).toBe('failed');
    expect(sectionErrorCode({ code: '<b>' })).toBe('failed');
  });

  it('filterSections matches name and category, case-insensitive', () => {
    const list = [{ id: '1', name: 'Footer', rows: [] }, { id: '2', name: 'Hero', category: 'Headers', rows: [] }] as SavedSection[];
    expect(filterSections(list, 'foot').map((s) => s.id)).toEqual(['1']);
    expect(filterSections(list, 'HEAD').map((s) => s.id)).toEqual(['2']);
    expect(filterSections(list, ' ')).toHaveLength(2);
  });
});

describe('createMemorySectionsAdapter', () => {
  it('save / list (newest first, filtered) / rename / delete, with onChange and copies', async () => {
    const onChange = vi.fn();
    const a = createMemorySectionsAdapter({ onChange });
    const s1 = await a.save({ name: 'Footer', rows: twoRows() });
    const s2 = await a.save({ name: 'Hero', category: 'Headers', rows: twoRows() });
    expect((await a.list({})).items.map((s) => s.id)).toEqual([s2.id, s1.id]);
    expect((await a.list({ query: 'head' })).items.map((s) => s.id)).toEqual([s2.id]);
    (await a.list({})).items[0].name = 'mutated';
    expect(a.items[0].name).toBe('Hero');
    const r = await a.rename!(s1.id, { name: 'Footer 2', category: 'Footers' });
    expect(r).toMatchObject({ name: 'Footer 2', category: 'Footers' });
    await a.delete!(s2.id);
    expect(a.items.map((s) => s.id)).toEqual([s1.id]);
    expect(onChange).toHaveBeenCalledTimes(4);
    await expect(a.delete!('nope')).rejects.toMatchObject({ code: 'not_found' });
    await expect(a.save({ name: '', rows: twoRows() })).rejects.toMatchObject({ code: 'invalid' });
    const ac = new AbortController(); ac.abort();
    await expect(a.list({ signal: ac.signal })).rejects.toMatchObject({ code: 'aborted' });
  });

  it('initial items are sanitized', async () => {
    const a = createMemorySectionsAdapter({ initial: [{ id: 'x', name: 'Ok', rows: twoRows() }, { id: '', name: 'bad', rows: [] }] });
    expect((await a.list({})).items.map((s) => s.id)).toEqual(['x']);
  });
});

// ---------------------------------------------------------------- embed proxy
describe('sections proxy (iframe isolation)', () => {
  const wire = (adapter: SectionsAdapter) => {
    const host = createSectionsHost(adapter);
    const peer = { request: <T>(m: string, p: Record<string, unknown> = {}) => host.handle(m, structuredClone(p)) as Promise<T> };
    return { host, proxy: createSectionsProxy(peer, sectionsCaps(adapter)!) };
  };

  it('every sections:* method is allow-listed for the frame', () => {
    for (const m of SECTIONS_HOST_METHODS) expect(HOST_METHODS as readonly string[]).toContain(m);
  });

  it('list / save / rename / delete reach the host adapter; results are sanitized on both sides', async () => {
    const mem = createMemorySectionsAdapter();
    const { proxy } = wire(mem);
    const rows = twoRows();
    (rows[0].columns[0].blocks[0] as { type: string; html?: string }).type = 'html';
    (rows[0].columns[0].blocks[0] as { html?: string }).html = '<div onclick="x()">a</div><script>b()</script>';
    const saved = await proxy.save({ name: 'Foot‮er', rows });
    expect(saved.name).toBe('Footer');
    expect(JSON.stringify(mem.items[0].rows)).not.toMatch(/onclick|<script/);
    expect((await proxy.list({ query: 'foo' })).items.map((s) => s.id)).toEqual([saved.id]);
    expect((await proxy.rename!(saved.id, { name: 'F2' }))!.name).toBe('F2');
    await proxy.delete!(saved.id);
    expect(mem.items).toHaveLength(0);
  });

  it('the host re-validates drafts (a compromised frame cannot store unsanitized rows) and errors cross as a code only', async () => {
    const mem = createMemorySectionsAdapter();
    const host = createSectionsHost(mem);
    expect(await host.handle('sections:save', { name: 'x', rows: 'nope' })).toEqual({ error: 'invalid' });
    const bad: SectionsAdapter = { list: async () => { throw new Error('db password=hunter2'); }, save: async () => { throw new SectionError('forbidden'); } };
    const { proxy } = wire(bad);
    await expect(proxy.list({})).rejects.toMatchObject({ code: 'failed', message: 'failed' });
    await expect(proxy.save({ name: 'x', rows: twoRows() })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(host.handle('sections:list', {})).rejects.toThrow(); // opId required
    await expect(host.handle('sections:nope', {})).rejects.toThrow();
  });

  it('optional methods follow the host capabilities', () => {
    const { proxy } = wire({ list: async () => ({ items: [] }), save: async () => { throw new Error(); } });
    expect(proxy.delete).toBeUndefined();
    expect(proxy.rename).toBeUndefined();
  });

  it('aborting a list aborts the host request', async () => {
    let seen: AbortSignal | undefined;
    const adapter: SectionsAdapter = {
      list: ({ signal } = {}) => new Promise((_, rej) => { seen = signal; signal!.addEventListener('abort', () => rej(new Error('x'))); }),
      save: async () => { throw new Error(); },
    };
    const { proxy } = wire(adapter);
    const ac = new AbortController();
    const p = proxy.list({ signal: ac.signal });
    await tick();
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    expect(seen?.aborted).toBe(true);
  });
});

// ---------------------------------------------------------------- UI
let el: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
const qa = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(el.querySelectorAll<T>(sel));
beforeEach(() => { el = document.createElement('div'); document.body.append(el); });
afterEach(() => { ed?.destroy(); el.remove(); document.body.innerHTML = ''; });

async function mount(adapter?: SectionsAdapter, extra: Parameters<typeof createEditor>[1] = {}) {
  ed = createEditor(el, { locale: 'en', design: sample(), ...(adapter ? { sections: adapter } : {}), ...extra });
  await tick();
}
const selectRow = (i: number) => qa('.mc-row')[i].querySelector<HTMLElement>(':scope > .mc-row-gutter')!.click();
const rowsTab = () => q('[data-tab="rows"]').click();

describe('saved sections UI', () => {
  it('without an adapter the feature is hidden', async () => {
    await mount();
    selectRow(1);
    expect(el.querySelector('[data-sec-save]')).toBeNull();
    rowsTab();
    expect(el.querySelector('.mc-sec-group')).toBeNull();
    q('.mc-row > .mc-ins-after .mc-ins-rbtn').click();
    q('[data-ins-tab="patterns"]').click();
    expect(el.querySelector('.mc-ins-opt[data-ins-item^="section:"]')).toBeNull();
  });

  it('save dialog: modal (inert siblings, name focused), validation, saves the chosen rows, focus returns', async () => {
    const mem = createMemorySectionsAdapter();
    await mount(mem);
    selectRow(1);
    const btn = q('[data-sec-save]');
    btn.focus();
    btn.click();
    const dlg = q('.mc-sec-dialog');
    expect(dlg.getAttribute('role')).toBe('dialog');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(Array.from(q('.mc-root').children).filter((c) => !c.classList.contains('mc-sec-layer') && !c.classList.contains('mc-live')).every((c) => (c as HTMLElement).inert)).toBe(true);
    expect(document.activeElement).toBe(dlg.querySelector('input[type=text]'));
    const checked = qa<HTMLInputElement>('.mc-sec-row input:checked').map((c) => c.value);
    expect(checked).toEqual([ed.getDesign().rows[1].id]);
    // empty name → error, nothing saved
    dlg.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(q('.mc-sec-err').textContent).toBe('Enter a name.');
    expect(mem.items).toHaveLength(0);
    // add row 3, name it with markup (stays text)
    qa<HTMLInputElement>('.mc-sec-row input')[2].checked = true;
    q<HTMLInputElement>('.mc-sec-dialog input[type=text]').value = '<img src=x onerror=alert(1)> Promo';
    q<HTMLInputElement>('.mc-sec-dialog input[list]').value = 'Promos';
    dlg.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    expect(mem.items).toHaveLength(1);
    expect(mem.items[0]).toMatchObject({ name: '<img src=x onerror=alert(1)> Promo', category: 'Promos' });
    expect(mem.items[0].rows.map((r) => r.id)).toEqual([ed.getDesign().rows[1].id, ed.getDesign().rows[2].id]);
    expect(el.querySelector('.mc-sec-dialog')).toBeNull();
    expect(Array.from(q('.mc-root').children).some((c) => (c as HTMLElement).inert)).toBe(false);
    expect(document.activeElement).toBe(q('[data-sec-save]'));
    // the palette shows it as text
    rowsTab();
    const tile = q('.mc-sec-insert');
    expect(tile.querySelector('.mc-sec-name')!.textContent).toBe('<img src=x onerror=alert(1)> Promo');
    expect(el.querySelector('.mc-sec-group img')).toBeNull();
  });

  it('Escape closes the dialog without saving; a narrow editor shows it as a bottom sheet', async () => {
    const mem = createMemorySectionsAdapter();
    await mount(mem, { layout: { breakpoints: { sheet: 100000 } } });
    selectRow(0);
    q('[data-sec-save]').click();
    expect(q('.mc-sec-layer').classList.contains('mc-sec-sheet')).toBe(true);
    q('.mc-sec-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(el.querySelector('.mc-sec-layer')).toBeNull();
    expect(mem.items).toHaveLength(0);
  });

  it('a failed save keeps the dialog open with the error message (code only)', async () => {
    const adapter: SectionsAdapter = { list: async () => ({ items: [] }), save: async () => { throw new SectionError('unauthorized', 'token=abc'); } };
    await mount(adapter);
    selectRow(0);
    q('[data-sec-save]').click();
    q<HTMLInputElement>('.mc-sec-dialog input[type=text]').value = 'X';
    q('.mc-sec-dialog').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    expect(q('.mc-sec-err').textContent).toBe('You are not allowed to do this. Sign in again or ask an administrator.');
    expect(q('.mc-sec-err').textContent).not.toContain('token');
  });

  it('palette: insert after the selection as one undo step with fresh ids; rename and delete', async () => {
    const mem = createMemorySectionsAdapter({ initial: [{ id: 's1', name: 'Footer', category: 'Footers', rows: twoRows() }] });
    await mount(mem);
    const before = ed.getDesign().rows.length;
    selectRow(0);
    rowsTab();
    q('[data-sec-insert="s1"]').click();
    const rows = ed.getDesign().rows;
    expect(rows).toHaveLength(before + 2);
    expect(ids(rows.slice(1, 3)).some((id) => ids(mem.items[0].rows).includes(id))).toBe(false);
    expect(ed.getHistory().entries.at(-1)!.label).toBe('Insert section: Footer');
    ed.undo();
    expect(ed.getDesign().rows).toHaveLength(before);
    // rename
    rowsTab();
    q('[data-sec-action="rename"][data-sec="s1"]').click();
    const form = q<HTMLFormElement>('.mc-sec-rename');
    form.querySelector<HTMLInputElement>('input')!.value = 'Footer v2';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    expect(mem.items[0].name).toBe('Footer v2');
    expect(q('[data-sec-insert="s1"] .mc-sec-name').textContent).toBe('Footer v2');
    // delete needs a confirmation
    q('[data-sec-action="delete"][data-sec="s1"]').click();
    q('[data-sec-action="delete-yes"]').click();
    await tick();
    expect(mem.items).toHaveLength(0);
    expect(q('.mc-sec-empty').textContent).toContain('No saved sections yet');
  });

  it('inserter: "My sections" in the Patterns tab and in search; inserting is one labeled undo step', async () => {
    const mem = createMemorySectionsAdapter({ initial: [{ id: 's1', name: 'Social footer', rows: twoRows() }] });
    await mount(mem);
    const before = ed.getDesign().rows.length;
    q('.mc-row > .mc-ins-after .mc-ins-rbtn').click();
    q('[data-ins-tab="patterns"]').click();
    const opt = q('.mc-ins-opt[data-ins-item="section:s1"]');
    expect(opt.textContent).toContain('Social footer');
    expect(opt.querySelector('iframe')?.getAttribute('sandbox')).toBe('');
    opt.click();
    expect(ed.getDesign().rows).toHaveLength(before + 2);
    expect(ed.getHistory().entries.at(-1)!.label).toBe('Insert section: Social footer');
    ed.undo();
    expect(ed.getDesign().rows).toHaveLength(before);
  });

  it('slash: "/social" lists the section and Enter inserts its rows', async () => {
    const mem = createMemorySectionsAdapter({ initial: [{ id: 's1', name: 'Social footer', rows: twoRows() }] });
    await mount(mem);
    const before = ed.getDesign().rows.length;
    const blk = qa('.mc-block').find((b) => b.querySelector('[data-editable]') && b.dataset.type !== 'heading')!;
    blk.click();
    await Promise.resolve();
    const edt = q('.mc-block.selected [data-editable]');
    edt.innerHTML = '';
    edt.focus();
    const r = document.createRange(); r.setStart(edt, 0); r.collapse(true);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
    for (const ch of '/social') {
      const s = getSelection()!; let rg = s.getRangeAt(0); let node = rg.startContainer; let off = rg.startOffset;
      if (node.nodeType !== Node.TEXT_NODE) { const tn = document.createTextNode(''); node.insertBefore(tn, node.childNodes[off] ?? null); node = tn; off = 0; }
      (node as Text).insertData(off, ch);
      rg = document.createRange(); rg.setStart(node, off + 1); rg.collapse(true); s.removeAllRanges(); s.addRange(rg);
      edt.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
    }
    const opts = qa('.mc-ins-opt').map((o) => o.dataset.insItem);
    expect(opts).toContain('section:s1');
    while (q('.mc-ins-opt.on').dataset.insItem !== 'section:s1') edt.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    edt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const after = ed.getDesign().rows.length;
    expect(after - before).toBeGreaterThanOrEqual(1); // the emptied text block's row may be replaced
    expect(ed.getHistory().entries.at(-1)!.label).toBe('Insert section: Social footer');
  });

  it('rename keeps the section id even when the adapter answers with another id (no duplicates)', async () => {
    const items: SavedSection[] = [{ id: 'a', name: 'A', rows: twoRows() }, { id: 'p', name: 'P', rows: twoRows() }];
    const adapter: SectionsAdapter = {
      list: async () => ({ items: structuredClone(items) }), save: async () => { throw new Error(); },
      rename: async (id, patch) => { items.find((x) => x.id === id)!.name = patch.name; return { id: 'p', name: patch.name, rows: twoRows() }; },
    };
    await mount(adapter);
    rowsTab();
    q('[data-sec-action="rename"][data-sec="a"]').click();
    const form = q<HTMLFormElement>('.mc-sec-rename');
    form.querySelector<HTMLInputElement>('input')!.value = 'A2';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    expect(qa('[data-sec-insert]').map((b) => b.dataset.secInsert)).toEqual(['a', 'p']);
    expect(q('[data-sec-insert="a"] .mc-sec-name').textContent).toBe('A2');
  });

  it('thumbnails follow the email body settings (cache keyed on content + body)', async () => {
    const mem = createMemorySectionsAdapter({ initial: [{ id: 's1', name: 'Footer', rows: twoRows() }] });
    await mount(mem);
    const doc = () => {
      q('.mc-row > .mc-ins-after .mc-ins-rbtn').click();
      q('[data-ins-tab="patterns"]').click();
      const d = q('.mc-ins-opt[data-ins-item="section:s1"] iframe').getAttribute('srcdoc')!;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return d;
    };
    const before = doc();
    ed.loadDesign({ ...ed.getDesign(), body: { ...ed.getDesign().body, contentBackgroundColor: '#fef3c7' } });
    const after = doc();
    expect(after).not.toBe(before);
    expect(after.toLowerCase()).toContain('#fef3c7');
  });

  it('custom (vendor/name) blocks in a section are kept as data (#62: plugin blocks survive validation, unknown keys too)', () => {
    const rows = twoRows();
    rows[0].columns[0].blocks.push({ id: 'x', type: 'acme/countdown', props: { until: '2026-12-31' }, attrs: { until: '2026-12-31' } } as never);
    const s = sanitizeSection({ id: 'a', name: 'With custom block', rows })!;
    expect(s).not.toBeNull();
    const kept = s.rows[0].columns[0].blocks.at(-1) as unknown as Record<string, unknown>;
    expect(kept).toMatchObject({ type: 'acme/countdown', props: { until: '2026-12-31' }, attrs: { until: '2026-12-31' } });
    expect(s.rows[0].columns[0].blocks.length).toBe(twoRows()[0].columns[0].blocks.length + 1);
  });

  it('My sections is fetched again each time it is shown (Rows tab, inserter): changed data appears', async () => {
    let data: SavedSection[] = [{ id: 'a', name: 'First', rows: twoRows() }];
    const list = vi.fn(async () => ({ items: structuredClone(data) }));
    await mount({ list, save: async () => { throw new Error(); } });
    rowsTab();
    await tick();
    expect(qa('.mc-sec-name').map((n) => n.textContent)).toEqual(['First']);
    data = [{ id: 'b', name: 'Second', rows: twoRows() }];
    q('[data-tab="content"]').click();
    rowsTab();
    expect(qa('.mc-sec-name').map((n) => n.textContent)).toEqual(['First']); // old list stays until the answer
    await tick(); await tick();
    expect(qa('.mc-sec-name').map((n) => n.textContent)).toEqual(['Second']);
    const calls = list.mock.calls.length;
    data = [{ id: 'c', name: 'Third', rows: twoRows() }];
    q('.mc-row > .mc-ins-after .mc-ins-rbtn').click();
    expect(list.mock.calls.length).toBe(calls + 1);
    q('[data-ins-tab="patterns"]').click();
    await tick(); await tick();
    expect(el.querySelector('.mc-ins-opt[data-ins-item="section:c"]')).toBeTruthy(); // the open popover was refreshed
  });

  describe('a slow refresh never overwrites a newer save / rename / delete (review of #76)', () => {
    /** Adapter whose `list` calls wait until `flush(snapshot)` answers them (oldest first) with the given items. */
    function deferred(initial: SavedSection[]) {
      const store = structuredClone(initial);
      const pending: ((items: SavedSection[]) => void)[] = [];
      const adapter: SectionsAdapter = {
        list: () => new Promise((res) => pending.push((items) => res({ items: structuredClone(items) }))),
        save: async (d) => { const x = { id: `n${store.length}`, ...d } as SavedSection; store.unshift(x); return structuredClone(x); },
        rename: async (id, patch) => { const x = store.find((i) => i.id === id)!; x.name = patch.name; return structuredClone(x); },
        delete: async (id) => { store.splice(store.findIndex((i) => i.id === id), 1); },
      };
      /** Answer every waiting `list` call with `items`. */
      const flush = async (items: SavedSection[]) => { for (const r of pending.splice(0)) r(items); await tick(); await tick(); };
      return { adapter, store, pending, flush };
    }
    const names = () => qa('.mc-sec-name').map((n) => n.textContent);
    const reopen = () => { q('[data-tab="content"]').click(); rowsTab(); };
    const A = (): SavedSection => ({ id: 'a', name: 'Alpha', rows: twoRows() });
    const B = (): SavedSection => ({ id: 'b', name: 'Beta', rows: twoRows() });

    async function start() {
      const d = deferred([A(), B()]);
      await mount(d.adapter);
      await d.flush([A(), B()]); // initial load
      rowsTab();
      await tick();
      expect(names()).toEqual(['Alpha', 'Beta']);
      reopen(); // refresh pending (stale snapshot answered later)
      await tick();
      expect(d.pending.length).toBeGreaterThan(0);
      return d;
    }

    // PR #100 review m1: a failed refresh drops the edits it would have replayed (they are not kept until the next success)
    it('a refresh that fails clears the pending local edits (the shown list stays)', async () => {
      const calls: { res: (v: { items: SavedSection[] }) => void; rej: (e: Error) => void }[] = [];
      const adapter: SectionsAdapter = {
        list: () => new Promise((res, rej) => calls.push({ res, rej })),
        save: async (x) => ({ id: 'n', ...x }) as SavedSection,
        delete: async () => {},
      };
      await mount(adapter);
      calls.shift()!.res({ items: [A(), B()] });
      await tick(); await tick();
      rowsTab();
      await tick();
      reopen(); // a refresh in flight
      await tick();
      expect(calls.length).toBeGreaterThan(0);
      const pending = () => sectionsPendingEdits.get(q('.mc-root'))!();
      q('[data-sec-action="delete"][data-sec="a"]').click();
      q('[data-sec-action="delete-yes"]').click();
      await tick();
      expect(pending()).toBeGreaterThan(0);
      // every list call in flight fails (the newest one is the one that counts)
      for (const c of calls.splice(0)) c.rej(new Error('offline'));
      await tick(); await tick();
      expect(pending()).toBe(0);
      expect(names()).toEqual(['Beta']);
    });

    it('delete during a pending refresh: the deleted section does not come back', async () => {
      const d = await start();
      q('[data-sec-action="delete"][data-sec="a"]').click();
      q('[data-sec-action="delete-yes"]').click();
      await tick();
      expect(names()).toEqual(['Beta']);
      await d.flush([A(), B()]);
      expect(names()).toEqual(['Beta']);
    });

    it('save during a pending refresh: the new section stays', async () => {
      const d = await start();
      selectRow(0);
      q('[data-sec-save]').click();
      q<HTMLInputElement>('.mc-sec-dialog input[type=text]').value = 'Fresh';
      q('.mc-sec-dialog').dispatchEvent(new Event('submit', { cancelable: true }));
      await tick();
      rowsTab();
      expect(names()).toContain('Fresh');
      await d.flush([B()]);
      expect(names()).toContain('Fresh');
    });

    it('rename during a pending refresh: the new name stays', async () => {
      const d = await start();
      q('[data-sec-action="rename"][data-sec="b"]').click();
      const form = q<HTMLFormElement>('.mc-sec-rename');
      form.querySelector<HTMLInputElement>('input')!.value = 'Beta 2';
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      await tick();
      await d.flush([A(), B()]);
      expect(names()).toEqual(['Alpha', 'Beta 2']);
    });

    it('save during the very first load: the loaded list gets the new section merged in', async () => {
      const d = deferred([A(), B()]);
      await mount(d.adapter);
      selectRow(0);
      q('[data-sec-save]').click();
      q<HTMLInputElement>('.mc-sec-dialog input[type=text]').value = 'Fresh';
      q('.mc-sec-dialog').dispatchEvent(new Event('submit', { cancelable: true }));
      await tick();
      await d.flush([A(), B()]); // the first list answers late, without "Fresh"
      rowsTab();
      await tick();
      expect(names()).toEqual(['Fresh', 'Alpha', 'Beta']);
    });

    it('other order: a refresh started after the delete shows the server state', async () => {
      const d = deferred([A(), B()]);
      await mount(d.adapter);
      await d.flush([A(), B()]);
      rowsTab();
      await tick();
      await d.flush([A(), B()]);
      q('[data-sec-action="delete"][data-sec="a"]').click();
      q('[data-sec-action="delete-yes"]').click();
      await tick();
      reopen();
      await tick();
      await d.flush(d.store);
      expect(names()).toEqual(['Beta']);
    });
  });

  it('ids lose control characters', () => {
    expect(sanitizeSection({ id: 'a\u0000b\u001fc', name: 'x', rows: twoRows() })!.id).toBe('abc');
  });

  it('a failing list shows an error with Retry', async () => {
    let fail = true;
    const adapter: SectionsAdapter = { list: async () => { if (fail) throw new Error('x'); return { items: [] }; }, save: async () => { throw new Error(); } };
    await mount(adapter);
    rowsTab();
    expect(q('.mc-sec-group [role=alert]').textContent).toContain('Could not load your sections.');
    fail = false;
    q('[data-sec-action="retry"]').click();
    await tick();
    expect(q('.mc-sec-empty')).toBeTruthy();
  });
});

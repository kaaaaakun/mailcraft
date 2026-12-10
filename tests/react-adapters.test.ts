/**
 * Issue #75: `media` / `sections` adapters through React props.
 * - A new adapter object on every render (identity churn) never recreates the editor; calls go to the latest adapter.
 * - Adding / removing an adapter, or one of its optional methods, recreates the editor with the design carried over.
 * - iframe mode: the host announces the capabilities in `init` and answers the frame's `media:*` with the latest adapter.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { createElement, createRef } from 'react';
import { createDesign, createMemoryMediaAdapter, type Design, type MediaAdapter } from '../src';
import { createBackend, type Backend, type BackendMethod } from '../src/embed/backend';
import { PROTOCOL, PROTOCOL_VERSION } from '../src/embed/protocol';
import { MailcraftEditor, type MailcraftEditorApi, type MailcraftEditorProps, type MailcraftReactSectionsAdapter } from '../src/react';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const clickTile = (type: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-block-type]')).find((i) => i.dataset.blockType === type)!.click();
const types = (d: Design) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => b.type)));

// (a real frame's editor dies with its iframe; the loopback frames below run in this window, so destroy what is left)
const loops: { backend: { destroy(): void } | null }[] = [];
afterEach(() => { cleanup(); vi.restoreAllMocks(); for (const l of loops.splice(0)) l.backend?.destroy(); document.body.replaceChildren(); });

function mount(props: MailcraftEditorProps) {
  const ref = createRef<MailcraftEditorApi>();
  const r = render(createElement(MailcraftEditor, { ...props, ref }));
  const rerender = (p: MailcraftEditorProps) => r.rerender(createElement(MailcraftEditor, { ...p, ref }));
  return { ref, ...r, rerender };
}

/** A memory adapter that records which instance served each call. */
function tracked(name: string, log: string[], extra: Partial<MediaAdapter> = {}): MediaAdapter {
  const mem = createMemoryMediaAdapter({ measure: false });
  return {
    list: (p) => { log.push(`${name}:list`); return mem.list(p); },
    upload: (f, o) => { log.push(`${name}:upload`); return mem.upload(f, o); },
    ...extra,
  };
}

describe('media prop (inline)', () => {
  it('a new adapter object on each render keeps the editor; the library uses the latest adapter', async () => {
    const log: string[] = [];
    const onChange = vi.fn();
    const base: MailcraftEditorProps = { design: createDesign(), onChange, updateDebounceMs: 0, locale: 'en' };
    const { ref, rerender } = mount({ ...base, media: tracked('a', log) });
    await ref.current!.ready();
    const editor = ref.current!.editor;
    expect(document.querySelector('[data-block-type]')).toBeTruthy();
    for (const n of ['b', 'c', 'd']) rerender({ ...base, media: tracked(n, log) });
    await tick(20);
    expect(ref.current!.editor).toBe(editor);
    act(() => clickTile('image'));
    await waitFor(() => expect(document.querySelector('.mc-panel [data-media-open]')).toBeTruthy());
    act(() => document.querySelector<HTMLElement>('.mc-panel [data-media-open]')!.click());
    await waitFor(() => expect(log).toContain('d:list'));
    expect(log.filter((x) => x.endsWith(':list')).every((x) => x === 'd:list')).toBe(true);
  });

  it('adding an optional method (delete) or removing the adapter recreates the editor with the design kept', async () => {
    const log: string[] = [];
    const onChange = vi.fn();
    const base: MailcraftEditorProps = { design: createDesign(), onChange, updateDebounceMs: 0, locale: 'en' };
    const { ref, rerender } = mount({ ...base, media: tracked('a', log) });
    await ref.current!.ready();
    act(() => clickTile('button'));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const first = ref.current!.editor;
    rerender({ ...base, media: tracked('b', log, { delete: async () => {} }) });
    await waitFor(() => expect(ref.current!.editor).not.toBe(first));
    await ref.current!.ready();
    expect(types(await ref.current!.getDesign())).toEqual(['button']);
    const second = ref.current!.editor;
    rerender({ ...base });
    await waitFor(() => expect(ref.current!.editor).not.toBe(second));
    await ref.current!.ready();
    expect(types(await ref.current!.getDesign())).toEqual(['button']);
    act(() => clickTile('image'));
    await tick(20);
    expect(document.querySelector('.mc-panel [data-media-open]')).toBeNull(); // no adapter: no library button
  });
});

describe('sections prop', () => {
  const sec = (): MailcraftReactSectionsAdapter => ({ list: async () => ({ items: [] }), save: async () => { throw new Error('n/a'); } });
  it('identity churn keeps the editor; adding rename recreates it (design kept)', async () => {
    const onChange = vi.fn();
    const base: MailcraftEditorProps = { design: createDesign(), onChange, updateDebounceMs: 0, locale: 'en' };
    const { ref, rerender } = mount({ ...base, sections: sec() });
    await ref.current!.ready();
    act(() => clickTile('divider'));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const editor = ref.current!.editor;
    rerender({ ...base, sections: sec() });
    rerender({ ...base, sections: sec() });
    await tick(20);
    expect(ref.current!.editor).toBe(editor);
    rerender({ ...base, sections: { ...sec(), rename: async () => undefined } });
    await waitFor(() => expect(ref.current!.editor).not.toBe(editor));
    await ref.current!.ready();
    expect(types(await ref.current!.getDesign())).toEqual(['divider']);
  });
});

describe('sections prop end to end (<MailcraftEditor sections>)', () => {
  it('lists through the adapter, inserts a section as one undo step, and a swapped adapter shows its own data on reopen', async () => {
    const { createMemorySectionsAdapter } = await import('../src');
    const rows = createDesign().rows.length ? createDesign().rows : (await import('../src/templates')).createSampleDesign('en').rows.slice(0, 1);
    const a = createMemorySectionsAdapter({ initial: [{ id: 'a1', name: 'Store A footer', rows: structuredClone(rows) }] });
    const b = createMemorySectionsAdapter({ initial: [{ id: 'b1', name: 'Store B hero', rows: structuredClone(rows) }] });
    const onChange = vi.fn();
    const base: MailcraftEditorProps = { design: createDesign(), onChange, updateDebounceMs: 0, locale: 'en' };
    const { ref, rerender } = mount({ ...base, sections: a });
    await ref.current!.ready();
    const editor = ref.current!.editor;
    act(() => document.querySelector<HTMLElement>('[data-tab="rows"]')!.click());
    await waitFor(() => expect(document.querySelector('[data-sec-insert="a1"]')).toBeTruthy());
    act(() => document.querySelector<HTMLElement>('[data-sec-insert="a1"]')!.click());
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect((await ref.current!.getDesign()).rows.length).toBe(rows.length);
    expect((await ref.current!.getHistory()).entries.at(-1)!.label).toBe('Insert section: Store A footer');
    // another store: same editor, its list on the next open
    rerender({ ...base, sections: b });
    await tick(20);
    expect(ref.current!.editor).toBe(editor);
    act(() => document.querySelector<HTMLElement>('[data-tab="content"]')!.click());
    act(() => document.querySelector<HTMLElement>('[data-tab="rows"]')!.click());
    await waitFor(() => expect(document.querySelector('[data-sec-insert="b1"]')).toBeTruthy());
    expect(document.querySelector('[data-sec-insert="a1"]')).toBeNull();
  });
});

// ---------- iframe: loopback frame that records init and lets the frame send requests ----------
const FRAME = 'https://frame.example';
function connect(api: MailcraftEditorApi) {
  const inst = api.editor!;
  const win = inst.iframe!.contentWindow!;
  const channel = inst.iframe!.name.replace('mailcraft:', '');
  const msg = (m: Record<string, unknown>) => ({ mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel, ...m });
  const deliver = (data: unknown) => window.dispatchEvent(new MessageEvent('message', { data, origin: FRAME, source: win }));
  const el = document.createElement('div');
  document.body.append(el);
  const loop = { backend: null as Backend | null, inits: [] as Record<string, unknown>[], replies: new Map<string, unknown>() };
  loops.push(loop);
  vi.spyOn(win, 'postMessage').mockImplementation(((m: { type: string; id: string; method: string; params: Record<string, unknown>; ok?: boolean; result?: unknown; error?: unknown }) => {
    if (m.type === 'res') { loop.replies.set(m.id, m.ok ? m.result : { error: m.error }); return; }
    if (m.type !== 'req') return;
    queueMicrotask(() => {
      try {
        let result: unknown;
        if (m.method === 'init') {
          loop.inits.push(m.params);
          loop.backend = createBackend(el, m.params.options as never, {
            emit: (event, data) => deliver(msg({ type: 'evt', event, data: structuredClone(data) })),
            uploadImage: () => Promise.reject(new Error('n/a')),
          });
          result = { initial: loop.backend.initial };
        } else if (m.method === 'destroy') { loop.backend?.destroy(); loop.backend = null; result = { ok: true }; }
        else result = loop.backend!.handlers[m.method as BackendMethod](m.params);
        deliver(msg({ type: 'res', id: m.id, ok: true, result: structuredClone(result) }));
      } catch (e) { deliver(msg({ type: 'res', id: m.id, ok: false, error: String(e) })); }
    });
  }) as never);
  deliver(msg({ type: 'hello' }));
  /** The frame asks the host (as frame.ts's media proxy would). */
  const ask = async (id: string, method: string, params: Record<string, unknown>) => {
    deliver(msg({ type: 'req', id, method, params }));
    await waitFor(() => expect(loop.replies.has(id)).toBe(true));
    return loop.replies.get(id);
  };
  return { ...loop, ask };
}

describe('media prop (iframe)', () => {
  it('init announces the capabilities; media:list is served by the latest adapter without a new frame', async () => {
    const log: string[] = [];
    const base: MailcraftEditorProps = { mode: 'iframe', frameUrl: `${FRAME}/editor.html`, timeoutMs: 500, readyTimeoutMs: 1000 };
    const { ref, rerender } = mount({ ...base, media: tracked('a', log, { delete: async () => {} }) });
    await waitFor(() => expect(ref.current!.editor?.iframe).toBeTruthy());
    const loop = connect(ref.current!);
    await ref.current!.ready();
    expect(loop.inits[0].media).toEqual({ delete: true, update: false });
    const frame = ref.current!.editor!.iframe;
    rerender({ ...base, media: tracked('b', log, { delete: async () => {} }) });
    await tick(20);
    expect(ref.current!.editor!.iframe).toBe(frame);
    const res = await loop.ask('q1', 'media:list', { opId: 'op1', query: '', limit: 10 }) as { items: unknown[] };
    expect(Array.isArray(res.items)).toBe(true);
    expect(log).toEqual(['b:list']);
  });
});

describe('onSelectImage prop (stage 2, F13)', () => {
  it('the latest function is called without recreating; adding / removing it recreates (design kept)', async () => {
    const calls: string[] = [];
    const picker = (name: string) => async () => { calls.push(name); return { src: `https://cms.example/${name}.png`, assetId: `cms-${name}` }; };
    const base: MailcraftEditorProps = { design: createDesign(), updateDebounceMs: 0, locale: 'en' };
    const { ref, rerender } = mount({ ...base, onSelectImage: picker('a') });
    await ref.current!.ready();
    const editor = ref.current!.editor;
    rerender({ ...base, onSelectImage: picker('b') });
    await tick(20);
    expect(ref.current!.editor).toBe(editor);
    act(() => clickTile('image'));
    await waitFor(() => expect(document.querySelector('.mc-panel [data-media-open]')).toBeTruthy());
    act(() => document.querySelector<HTMLElement>('.mc-panel [data-media-open]')!.click());
    await waitFor(() => expect(calls).toEqual(['b']));
    const design = await ref.current!.saveDesign();
    const img = design.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.type === 'image') as { src: string; assetId?: string };
    expect(img).toMatchObject({ src: 'https://cms.example/b.png', assetId: 'cms-b' });
    rerender({ ...base });
    await waitFor(() => expect(ref.current!.editor).not.toBe(editor));
    await ref.current!.ready();
    expect(types(await ref.current!.saveDesign())).toContain('image');
  });
});

/**
 * PR #66 review: changing a creation-time prop must never lose the user's work.
 * - `statusBar` / `messages` / `maxImageBytes` / `updateDebounceMs` are applied in place (same editor, design and undo
 *   history kept), in inline and iframe mode.
 * - Props that do recreate (`mode`, iframe URLs / origin / attributes, a live prop back to `undefined`) carry the current
 *   design over, deliver a pending (debounced) onChange first, and later onChange calls build on it (no regression).
 * - StrictMode: ref calls made before the simulated unmount go to the next editor (no `destroyed` rejection).
 * - The iframe ready timeout reaches onError once.
 * The iframe tests use a loopback frame: the iframe's postMessage is answered by a real backend (createBackend).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { createElement, createRef, StrictMode, useEffect, useRef, type ReactElement } from 'react';
import { createDesign, type Design } from '../src';
import { createBackend, type Backend, type BackendMethod } from '../src/embed/backend';
import { PROTOCOL, PROTOCOL_VERSION } from '../src/embed/protocol';
import { MailcraftEditor, type MailcraftEditorApi, type MailcraftEditorProps } from '../src/react';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const clickTile = (type: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-block-type]')).find((i) => i.dataset.blockType === type)!.click();
const blocks = (d: Design) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
const types = (d: Design) => blocks(d).map((b) => b.type);

// (a real frame's editor dies with its iframe; these loopback frames run in this window, so destroy what is left)
afterEach(() => { cleanup(); vi.restoreAllMocks(); for (const l of loops.splice(0)) l.backend?.destroy(); document.body.replaceChildren(); });

function mount(props: MailcraftEditorProps) {
  const ref = createRef<MailcraftEditorApi>();
  const r = render(createElement(MailcraftEditor, { ...props, ref }));
  const rerender = (p: MailcraftEditorProps) => r.rerender(createElement(MailcraftEditor, { ...p, ref }));
  return { ref, ...r, rerender };
}

// ---------- loopback frame ----------
const FRAME = 'https://frame.example';
interface Loop { backend: Backend | null; el: HTMLElement; inits: Record<string, unknown>[]; silent: Set<string> }
const loops: Loop[] = [];
/** Answer the frame side of the instance that `api` currently holds (call right after it was created). */
function connect(api: MailcraftEditorApi): Loop {
  const inst = api.editor!;
  const win = inst.iframe!.contentWindow!;
  const channel = inst.iframe!.name.replace('mailcraft:', '');
  const msg = (m: Record<string, unknown>) => ({ mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel, ...m });
  const deliver = (data: unknown) => window.dispatchEvent(new MessageEvent('message', { data, origin: FRAME, source: win }));
  const loop: Loop = { backend: null, el: document.createElement('div'), inits: [], silent: new Set() };
  document.body.append(loop.el);
  loops.push(loop);
  vi.spyOn(win, 'postMessage').mockImplementation(((m: { type: string; id: string; method: string; params: Record<string, unknown> }) => {
    if (m.type !== 'req' || loop.silent.has(m.method)) return; // `silent`: a frame that stops answering
    queueMicrotask(() => {
      try {
        let result: unknown;
        if (m.method === 'init') {
          loop.inits.push(m.params.options as Record<string, unknown>);
          loop.backend = createBackend(loop.el, m.params.options as never, {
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
  return loop;
}
const iframeProps: MailcraftEditorProps = { mode: 'iframe', frameUrl: `${FRAME}/editor.html`, timeoutMs: 500, readyTimeoutMs: 1000 };
const clickInFrame = (loop: Loop, type: string) =>
  Array.from(loop.el.querySelectorAll<HTMLElement>('[data-block-type]')).find((i) => i.dataset.blockType === type)!.click();

describe('creation-time props applied in place (no re-creation)', () => {
  const cases: [string, MailcraftEditorProps, (root: ParentNode) => void][] = [
    ['statusBar', { statusBar: false }, (root) => expect(root.querySelector('.mc-statusbar')).toBeNull()],
    ['messages', { locale: 'en', messages: { en: { tabRows: 'Sections (custom)' } } }, (root) => expect(root.textContent).toContain('Sections (custom)')],
    ['maxImageBytes', { maxImageBytes: 1234 }, () => {}],
    ['updateDebounceMs', { updateDebounceMs: 5 }, () => {}],
  ];
  for (const [name, change, check] of cases) {
    it(`inline: ${name} — same editor, design and undo history kept`, async () => {
      const onChange = vi.fn();
      const base: MailcraftEditorProps = { design: createDesign(), onChange, updateDebounceMs: 0, locale: 'en' };
      const { ref, rerender } = mount(base);
      await ref.current!.ready();
      const editor = ref.current!.editor;
      act(() => clickTile('button'));
      await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
      const history = (await ref.current!.getHistory()).entries.length;
      rerender({ ...base, ...change });
      await tick(20);
      expect(ref.current!.editor).toBe(editor);
      expect(types(await ref.current!.getDesign())).toEqual(['button']);
      expect((await ref.current!.getHistory()).entries.length).toBe(history);
      check(document.body);
      act(() => clickTile('heading'));
      await waitFor(() => expect(types(onChange.mock.lastCall![0])).toEqual(['button', 'heading']));
    });

    it(`iframe: ${name} — same frame, design kept`, async () => {
      const onChange = vi.fn();
      const base: MailcraftEditorProps = { ...iframeProps, design: createDesign(), onChange, updateDebounceMs: 0, locale: 'en' };
      const { ref, rerender } = mount(base);
      const loop = connect(ref.current!);
      await ref.current!.ready();
      const frame = ref.current!.editor!.iframe;
      act(() => clickInFrame(loop, 'button'));
      await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
      rerender({ ...base, ...change });
      await tick(20);
      expect(ref.current!.editor!.iframe).toBe(frame);
      expect(loop.inits).toHaveLength(1);
      expect(types(await ref.current!.getDesign())).toEqual(['button']);
      check(loop.el);
    });
  }
});

describe('re-creation carries the design over', () => {
  it('inline: a live prop back to undefined — pending debounced edit delivered, new editor starts from it, onChange does not regress', async () => {
    const onChange = vi.fn();
    const base: MailcraftEditorProps = { design: createDesign(), onChange, updateDebounceMs: 10_000 };
    const { ref, rerender } = mount({ ...base, locale: 'ja' });
    await ref.current!.ready();
    const editor = ref.current!.editor;
    act(() => clickTile('button')); // still inside the 10 s debounce
    expect(onChange).not.toHaveBeenCalled();
    rerender(base); // locale → default: re-creation
    await waitFor(() => expect(ref.current!.editor).not.toBe(editor));
    await ref.current!.ready();
    expect(onChange).toHaveBeenCalledTimes(1); // the pending edit was delivered before the old editor went away
    expect(types(onChange.mock.calls[0][0])).toEqual(['button']);
    expect(types(await ref.current!.getDesign())).toEqual(['button']);
    expect(document.querySelectorAll('.mc-root')).toHaveLength(1);
    rerender({ ...base, updateDebounceMs: 0 });
    act(() => clickTile('heading'));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(types(onChange.mock.calls[1][0])).toEqual(['button', 'heading']);
  });

  it('iframe: frameUrl change — the new frame is initialized with the edited design, pending edit delivered', async () => {
    const onChange = vi.fn();
    const base: MailcraftEditorProps = { ...iframeProps, design: createDesign(), onChange, updateDebounceMs: 10_000 };
    const { ref, rerender } = mount(base);
    const first = connect(ref.current!);
    await ref.current!.ready();
    act(() => clickInFrame(first, 'button'));
    rerender({ ...base, frameUrl: `${FRAME}/editor2.html` });
    await waitFor(() => expect(ref.current!.editor?.iframe?.src).toContain('editor2'));
    const second = connect(ref.current!);
    await ref.current!.ready();
    expect(second.inits).toHaveLength(1);
    expect(types(second.inits[0].design as Design)).toEqual(['button']);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(types(onChange.mock.calls[0][0])).toEqual(['button']);
    expect(types(await ref.current!.getDesign())).toEqual(['button']);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('iframe: the frame does not answer saveDesign — falls back to the last onChange design and reports recreate-save-timeout', async () => {
    const onChange = vi.fn();
    const onError = vi.fn();
    const base: MailcraftEditorProps = { ...iframeProps, timeoutMs: 200, design: createDesign(), onChange, onError, updateDebounceMs: 0 };
    const { ref, rerender } = mount(base);
    const first = connect(ref.current!);
    await ref.current!.ready();
    act(() => clickInFrame(first, 'button'));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1)); // reported: [button]
    rerender({ ...base, updateDebounceMs: 10_000 });
    await tick(20);
    act(() => clickInFrame(first, 'heading')); // inside the debounce: not reported yet
    first.silent.add('saveDesign');
    rerender({ ...base, updateDebounceMs: 10_000, frameUrl: `${FRAME}/editor2.html` });
    await waitFor(() => expect(onError).toHaveBeenCalled(), { timeout: 2000 });
    expect(onError.mock.calls[0][0]).toMatchObject({ code: 'recreate-save-timeout' });
    expect(onError.mock.calls[0][0].message).toMatch(/edits made since that onChange are lost/);
    await waitFor(() => expect(ref.current!.editor?.iframe?.src).toContain('editor2'));
    const second = connect(ref.current!);
    await ref.current!.ready();
    expect(types(second.inits[0].design as Design)).toEqual(['button']); // the documented loss: the heading
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('inline → iframe (mode) carries the design over too', async () => {
    const onChange = vi.fn();
    const base: MailcraftEditorProps = { design: createDesign(), onChange, updateDebounceMs: 0 };
    const { ref, rerender } = mount(base);
    await ref.current!.ready();
    act(() => clickTile('button'));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    rerender({ ...base, ...iframeProps });
    await waitFor(() => expect(ref.current!.editor?.isolation).toBe('iframe'));
    const loop = connect(ref.current!);
    await ref.current!.ready();
    expect(types(loop.inits[0].design as Design)).toEqual(['button']);
    expect(onChange).toHaveBeenCalledTimes(1); // nothing pending: no extra call
  });

  it('a design prop change while the editor is being replaced wins over the carried-over design', async () => {
    const base: MailcraftEditorProps = { design: createDesign(), updateDebounceMs: 0 };
    const { ref, rerender } = mount({ ...base, locale: 'ja' });
    await ref.current!.ready();
    act(() => clickTile('button'));
    const external = createDesign();
    external.body.backgroundColor = '#123456';
    rerender({ ...base, design: external }); // locale reset (re-creation) + a new design at once
    await waitFor(() => expect(ref.current!.editor).not.toBeNull());
    await ref.current!.ready();
    const d = await ref.current!.getDesign();
    expect(d.body.backgroundColor).toBe('#123456');
  });
});

describe('StrictMode and errors', () => {
  it('ref calls made in a parent mount effect under StrictMode resolve (no destroyed rejection)', async () => {
    const results: string[] = [];
    function Parent(): ReactElement {
      const ref = useRef<MailcraftEditorApi>(null);
      useEffect(() => {
        ref.current!.ready().then(() => results.push('ready'), (e: { code?: string }) => results.push(`rejected:${e.code}`));
        ref.current!.loadDesign(createDesign()).then(() => results.push('loaded'), (e: { code?: string }) => results.push(`rejected:${e.code}`));
      }, []);
      return createElement(MailcraftEditor, { ref });
    }
    render(createElement(StrictMode, null, createElement(Parent)));
    await waitFor(() => expect(results.filter((r) => r === 'loaded')).toHaveLength(2));
    await tick(20);
    expect(results.filter((r) => r.startsWith('rejected'))).toEqual([]);
    expect(document.querySelectorAll('.mc-root')).toHaveLength(1);
  });

  it('a real unmount still rejects pending calls', async () => {
    const { ref, unmount } = mount({ ...iframeProps });
    const p = ref.current!.ready();
    // never connected: the frame stays silent
    unmount();
    await expect(p).rejects.toMatchObject({ code: 'destroyed' });
  });

  it('iframe ready timeout reaches onError once', async () => {
    const onError = vi.fn();
    mount({ ...iframeProps, readyTimeoutMs: 50, onError });
    await waitFor(() => expect(onError).toHaveBeenCalled());
    await tick(100);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(String(onError.mock.calls[0][0].message)).toMatch(/timed out/);
  });
});

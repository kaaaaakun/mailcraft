/**
 * `mailcraft/react` in jsdom with @testing-library/react: mount / unmount, StrictMode double mount, ref methods,
 * callbacks, live option changes without remount, controlled `design` (echo skipped, loop warning), useMailcraft.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { createElement, createRef, StrictMode, useState, type ReactElement } from 'react';
import { createDesign, createSampleDesign, type Design } from '../src';
import { MailcraftEditor, useMailcraft, type MailcraftEditorApi, type MailcraftEditorProps } from '../src/react';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const clickTile = (root: HTMLElement, type: string) =>
  Array.from(root.querySelectorAll<HTMLElement>('[data-block-type]')).find((i) => i.dataset.blockType === type)!.click();
const blocks = (d: Design) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
const editorRoots = () => document.querySelectorAll('.mc-root');

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function mount(props: MailcraftEditorProps = {}, strict = false) {
  const ref = createRef<MailcraftEditorApi>();
  const el = createElement(MailcraftEditor, { ...props, ref });
  const r = render(strict ? createElement(StrictMode, null, el) : el);
  return { ref, ...r };
}

describe('<MailcraftEditor>', () => {
  it('mounts the editor in its container, calls onReady with the API, and unmount destroys it', async () => {
    const onReady = vi.fn();
    const onLoad = vi.fn();
    const { ref, container, unmount } = mount({ design: createSampleDesign(), onReady, onLoad, className: 'host', style: { height: 600 } });
    await waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    expect(onLoad).toHaveBeenCalledOnce();
    expect(onReady.mock.calls[0][0]).toBe(ref.current);
    const host = container.querySelector<HTMLElement>('[data-mailcraft-react]')!;
    expect(host.className).toBe('host');
    expect(host.style.height).toBe('600px');
    expect(host.style.minHeight).toBe('500px');
    expect(host.querySelector('.mc-root')).not.toBeNull();
    expect(ref.current!.editor?.isolation).toBe('none');
    unmount();
    expect(editorRoots()).toHaveLength(0);
  });

  it('StrictMode double mount: one live editor, ready once per live instance, no leaked roots', async () => {
    const onReady = vi.fn();
    const { ref, unmount } = mount({ onReady }, true);
    await waitFor(() => expect(onReady).toHaveBeenCalled());
    await tick(10);
    expect(editorRoots()).toHaveLength(1);
    expect(onReady).toHaveBeenCalledTimes(1); // the first (StrictMode) instance was destroyed before it got ready
    expect(blocks(await ref.current!.getDesign())).toHaveLength(0);
    unmount();
    expect(editorRoots()).toHaveLength(0);
  });

  it('ref methods mirror the SDK: exportHtml (promise + Unlayer callback), saveDesign, loadDesign, renderHtml, audit, undo/redo, history', async () => {
    const { ref } = mount({ design: createSampleDesign() });
    const api = ref.current!;
    // calls before ready wait for it
    const early = api.exportHtml();
    expect((await early).html).toContain('<!DOCTYPE html>');
    const cb = vi.fn();
    const res = await api.exportHtml(cb, { title: 'T' });
    expect(cb).toHaveBeenCalledWith(res);
    expect(res.html).toContain('<title>T</title>');
    const saved = vi.fn();
    const design = await api.saveDesign(saved);
    expect(saved).toHaveBeenCalledWith(design);
    expect(await api.getDesign()).toEqual(design);
    expect(await api.renderHtml({ minify: true })).not.toContain('\n<body');
    const { issues, counts } = await api.audit();
    expect(Array.isArray(issues)).toBe(true);
    expect(typeof counts.error).toBe('number');
    const empty = createDesign();
    expect((await api.loadDesign(empty)).warnings).toEqual([]);
    expect(blocks(await api.getDesign())).toHaveLength(0);
    clickTile(document.body, 'button');
    expect(blocks(await api.getDesign())).toHaveLength(1);
    await api.undo();
    expect(blocks(await api.getDesign())).toHaveLength(0);
    await api.redo();
    expect(blocks(await api.getDesign())).toHaveLength(1);
    const h = await api.getHistory();
    expect(h.entries.length).toBeGreaterThan(0);
  });

  it('onChange / onHistoryChange / onAudit fire with the latest callbacks', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const onHistoryChange = vi.fn();
    const onAudit = vi.fn();
    const { ref, rerender } = mount({ onChange: first, onHistoryChange, onAudit, updateDebounceMs: 0 });
    await ref.current!.ready();
    await waitFor(() => expect(onAudit).toHaveBeenCalledTimes(1));
    rerender(createElement(MailcraftEditor, { onChange: second, onHistoryChange, onAudit, updateDebounceMs: 0, ref }));
    act(() => clickTile(document.body, 'button'));
    await waitFor(() => expect(second).toHaveBeenCalled());
    expect(first).not.toHaveBeenCalled();
    expect(second.mock.calls[0][1]).toBe('content:added');
    expect(blocks(second.mock.calls[0][0])).toHaveLength(1);
    expect(onHistoryChange).toHaveBeenCalled();
    await waitFor(() => expect(onAudit).toHaveBeenCalledTimes(2)); // result changed (a button with the example.com link)
  });

  it('locale / theme / layout props apply without remounting; mode change remounts', async () => {
    const onReady = vi.fn();
    const props: MailcraftEditorProps = { locale: 'en', onReady };
    const { ref, rerender } = mount(props);
    await ref.current!.ready();
    const root = document.querySelector('.mc-root')!;
    expect(root.getAttribute('lang')).toBe('en');
    const editor = ref.current!.editor;
    rerender(createElement(MailcraftEditor, { ...props, locale: 'ja', theme: { accent: '#ff0000' }, ref }));
    await waitFor(() => expect(document.querySelector('.mc-root')!.getAttribute('lang')).toBe('ja'));
    expect(document.querySelector('.mc-root')).toBe(root); // same DOM, no remount
    expect(ref.current!.editor).toBe(editor);
    expect(onReady).toHaveBeenCalledOnce();
    // a live prop back to undefined → its default (a new editor, the design carried over)
    rerender(createElement(MailcraftEditor, { ...props, locale: 'ja', ref }));
    await waitFor(() => expect(ref.current!.editor).not.toBe(editor));
    await ref.current!.ready();
    expect(editorRoots()).toHaveLength(1);
    expect(document.querySelector('.mc-root')!.getAttribute('lang')).toBe('ja');
    rerender(createElement(MailcraftEditor, { ref }));
    await waitFor(() => expect(document.querySelector('.mc-root')!.getAttribute('lang')).toBe('en'));
  });

  it('mergeTags / mergeTagSyntax props: chips at mount, a change applies in place (setMergeTags), also on the ref', async () => {
    const d = createDesign();
    d.rows.push({ id: 'r', ratios: [1], backgroundColor: '', padding: { top: 0, right: 0, bottom: 0, left: 0 }, stackOnMobile: true,
      columns: [{ id: 'c', blocks: [{ id: 't', type: 'text', html: '<p>Hi {{first_name}} *|FNAME|*</p>', color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left', padding: { top: 0, right: 0, bottom: 0, left: 0 } }] }] } as Design['rows'][number]);
    const chips = () => Array.from(document.querySelectorAll<HTMLElement>('.mc-canvas span[data-merge-tag]')).map((c) => c.dataset.mergeTag);
    const props: MailcraftEditorProps = { design: d, mergeTags: [{ name: 'First', value: '{{first_name}}' }] };
    const { ref, rerender } = mount(props);
    await ref.current!.ready();
    expect(chips()).toEqual(['{{first_name}}']);
    const root = document.querySelector('.mc-root');
    rerender(createElement(MailcraftEditor, { ...props, mergeTags: { FNAME: { name: 'First' } }, mergeTagSyntax: 'mailchimp', ref }));
    await waitFor(() => expect(chips()).toEqual(['*|FNAME|*']));
    expect(document.querySelector('.mc-root')).toBe(root); // in place, no remount
    await ref.current!.setMergeTags([{ name: 'First', value: '{{first_name}}' }], 'curly');
    expect(chips()).toEqual(['{{first_name}}']);
  });

  it('controlled design: echo of onChange is skipped, an external change is loaded, a reload loop warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let setDesign!: (d: Design) => void;
    let api!: MailcraftEditorApi;
    function App(): ReactElement {
      const [design, set] = useState<Design>(createDesign());
      setDesign = set;
      return createElement(MailcraftEditor, { design, onChange: (d: Design) => set(d), updateDebounceMs: 0, ref: (r: MailcraftEditorApi | null) => { if (r) api = r; } });
    }
    render(createElement(App));
    await waitFor(() => expect(api).toBeTruthy());
    await api.ready();
    const load = vi.spyOn(api.editor!, 'loadDesign');
    act(() => clickTile(document.body, 'button'));
    await tick(20);
    expect(load).not.toHaveBeenCalled(); // the echo is recognized
    expect((await api.getHistory()).entries.length).toBe(1); // history kept
    const external = createSampleDesign();
    act(() => setDesign(external));
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    expect(blocks(await api.getDesign()).length).toBe(blocks(external).length);
    expect(warn).not.toHaveBeenCalled();
    for (let i = 0; i < 6; i++) {
      const d = createDesign();
      d.body.preheader = `p${i}`;
      act(() => setDesign(d));
      await tick();
    }
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0][0])).toContain('uncontrolled');
  });

  it('calls after unmount reject with MailcraftError("destroyed"); registerCallback survives re-creation', async () => {
    const { ref, unmount, rerender } = mount({});
    const api = ref.current!;
    const image = vi.fn(() => 'https://cdn.example.org/x.png');
    api.registerCallback('image', image);
    await api.ready();
    const spy = vi.spyOn(api.editor!, 'registerCallback');
    rerender(createElement(MailcraftEditor, { locale: 'ja', ref }));
    rerender(createElement(MailcraftEditor, { ref })); // back to the default locale → a new editor
    await waitFor(() => expect(api.editor).not.toBeNull());
    await waitFor(() => expect(spy.mock.instances).toHaveLength(0));
    expect(spy).not.toHaveBeenCalled(); // old instance untouched; the new one got it at creation
    expect(() => api.registerCallback('image', 'x' as never)).toThrow(TypeError);
    unmount();
    await expect(api.exportHtml()).rejects.toMatchObject({ code: 'destroyed' });
  });

  it('openTemplateGallery on the ref (templates prop); a change of template ids recreates with the design kept', async () => {
    const { starterTemplates } = await import('../src/templates');
    const { ref, rerender } = mount({ templates: starterTemplates, updateDebounceMs: 0 });
    await ref.current!.ready();
    expect(document.querySelector('.mc-gl-chip')).toBeNull();
    await ref.current!.openTemplateGallery();
    await waitFor(() => expect(document.querySelector('.mc-gl-chip')).not.toBeNull());
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    act(() => clickTile(document.body, 'button'));
    const editor = ref.current!.editor;
    rerender(createElement(MailcraftEditor, { templates: starterTemplates.slice(0, 2), updateDebounceMs: 0, ref }));
    await waitFor(() => expect(ref.current!.editor).not.toBe(editor));
    await ref.current!.ready();
    expect(blocks(await ref.current!.getDesign()).map((b) => b.type)).toEqual(['button']);
  });

  it('blocks prop (inline): custom blocks on the palette, canvas and export; a new registry with the same types does not recreate', async () => {
    const { defineBlocks } = await import('../src');
    const { productCard } = await import('../examples/plugins/acme-product-card');
    const d = createDesign();
    d.rows = [{ id: 'r1', ratios: [1], padding: { top: 0, right: 0, bottom: 0, left: 0 }, columns: [{ id: 'c1', blocks: [{ id: 'b1', type: 'acme/product-card', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { name: 'Wool hat', price: '$20' } } as never] }] } as never];
    const { ref, rerender, container } = mount({ design: d, blocks: defineBlocks([productCard]), updateDebounceMs: 0 });
    await ref.current!.ready();
    expect(container.querySelector('.mc-palette [data-block-type="acme/product-card"]')).not.toBeNull();
    expect(container.querySelector('.mc-block[data-id="b1"]')?.textContent).toContain('Wool hat');
    expect((await ref.current!.exportHtml()).html).toContain('Wool hat');
    expect(await ref.current!.renderHtml()).toContain('Wool hat');
    const editor = ref.current!.editor;
    // identity churn (defineBlocks during render): same types / versions / trust -> same editor
    for (let i = 0; i < 3; i++) rerender(createElement(MailcraftEditor, { blocks: defineBlocks([productCard]), updateDebounceMs: 0, ref }));
    await tick(20);
    expect(ref.current!.editor).toBe(editor);
    // trusting the type changes the registry's shape -> recreated, design kept
    rerender(createElement(MailcraftEditor, { blocks: defineBlocks([productCard], { trustedBlocks: ['acme/product-card'] }), updateDebounceMs: 0, ref }));
    await waitFor(() => expect(ref.current!.editor).not.toBe(editor));
    await ref.current!.ready();
    expect(blocks(await ref.current!.getDesign()).map((b) => b.type)).toEqual(['acme/product-card']);
    // removing the prop recreates without the plugin (the block is kept as data, not rendered as a product card)
    const e2 = ref.current!.editor;
    rerender(createElement(MailcraftEditor, { updateDebounceMs: 0, ref }));
    await waitFor(() => expect(ref.current!.editor).not.toBe(e2));
    await ref.current!.ready();
    expect(container.querySelector('.mc-palette [data-block-type="acme/product-card"]')).toBeNull();
    expect(blocks(await ref.current!.getDesign()).map((b) => b.type)).toEqual(['acme/product-card']);
  });

  it('iframe mode needs frameUrl / scriptUrl: the SDK error goes to onError, nothing throws during render', async () => {
    const onError = vi.fn();
    mount({ mode: 'iframe', onError });
    await waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
  });
});

describe('useMailcraft()', () => {
  it('renders into your own container and exposes a stable api + ready flag', async () => {
    const apis: MailcraftEditorApi[] = [];
    const readies: boolean[] = [];
    function Host(): ReactElement {
      const mc = useMailcraft({ design: createSampleDesign() });
      apis.push(mc.api);
      readies.push(mc.ready);
      return createElement('section', { ref: mc.containerRef, id: 'mine' });
    }
    const { unmount } = render(createElement(StrictMode, null, createElement(Host)));
    await waitFor(() => expect(readies.at(-1)).toBe(true));
    expect(new Set(apis.slice(-2)).size).toBe(1);
    expect(document.querySelector('#mine .mc-root')).not.toBeNull();
    expect(blocks(await apis.at(-1)!.getDesign()).length).toBeGreaterThan(0);
    unmount();
    expect(editorRoots()).toHaveLength(0);
  });
});

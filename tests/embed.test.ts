import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMailcraft, createMemoryMediaAdapter, createSampleDesign, mailcraft, type MailcraftInstance } from '../src';
import { collectExportWarnings, appearanceToTheme, classifyChange } from '../src/embed/backend';
import { MailcraftError } from '../src/embed/errors';
import { debounce } from '../src/embed/emitter';
import { parseMessage, Peer, PROTOCOL, PROTOCOL_VERSION, TimeoutError } from '../src/embed/protocol';
import { buildSrcdoc, checkUploadFile } from '../src/embed/host';
import { startFrame } from '../src/embed/frame';
import { runImageCallback } from '../src/embed/sdk';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const clickTile = (root: HTMLElement, type: string) =>
  Array.from(root.querySelectorAll<HTMLElement>('[data-block-type]')).find((i) => i.dataset.blockType === type)!.click();

let el: HTMLElement;
let inst: MailcraftInstance | null = null;
beforeEach(() => { el = document.createElement('div'); el.id = 'editor-container'; document.body.append(el); });
afterEach(() => { inst?.destroy(); inst = null; el.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('mailcraft.init (inline)', () => {
  it('mounts by id, fires editor:ready then design:loaded with validation warnings', async () => {
    const seen: string[] = [];
    const sample = createSampleDesign();
    const bad = { ...sample, rows: [...sample.rows, 'junk'] } as never;
    inst = mailcraft.init({ id: 'editor-container', design: bad, projectId: 123 });
    inst.addEventListener('editor:ready', () => seen.push('ready'));
    inst.on('design:loaded', (d) => seen.push(`loaded:${d.warnings.length}`));
    await inst.ready;
    await tick();
    expect(seen).toEqual(['ready', 'loaded:1']);
    expect(el.querySelector('.mc-root')).not.toBeNull();
    // late listener for editor:ready is still called
    const late = vi.fn();
    inst.on('editor:ready', late);
    await tick();
    expect(late).toHaveBeenCalledOnce();
  });

  it('accepts a container element and rejects unknown containers / display modes', () => {
    expect(() => createMailcraft({ id: 'nope' })).toThrow(/not found/);
    expect(() => createMailcraft({ container: el, displayMode: 'web' as never })).toThrow(/displayMode/);
    inst = createMailcraft({ container: el });
    expect(inst.isolation).toBe('none');
    expect(inst.iframe).toBeNull();
  });

  it('saveDesign / exportHtml support both callbacks (Unlayer) and promises', async () => {
    inst = createMailcraft({ container: el, design: createSampleDesign() });
    const cb = vi.fn();
    const d = await inst.saveDesign(cb);
    expect(cb).toHaveBeenCalledWith(d);
    expect(d.rows).toHaveLength(6);

    const exported = vi.fn();
    inst.on('html:exported', exported);
    const cb2 = vi.fn();
    const r1 = await inst.exportHtml(cb2, { title: 'Hello' });
    expect(cb2).toHaveBeenCalledWith(r1);
    expect(r1.html).toContain('<title>Hello</title>');
    expect(r1.design.rows).toHaveLength(6);
    const r2 = await inst.exportHtml({ title: 'X' });
    expect(r2.html).toContain('<title>X</title>');
    expect(exported).toHaveBeenCalledTimes(2);
  });

  it('loadDesign validates and reports warnings; does not fire design:updated', async () => {
    inst = createMailcraft({ container: el, updateDebounceMs: 0 });
    const updated = vi.fn();
    const loaded = vi.fn();
    inst.on('design:updated', updated);
    inst.on('design:loaded', loaded);
    const sample = createSampleDesign();
    const res = await inst.loadDesign({ ...sample, rows: [...sample.rows, 'junk'] });
    expect(res.warnings.length).toBeGreaterThan(0);
    await tick();
    expect(loaded).toHaveBeenCalledOnce();
    expect(updated).not.toHaveBeenCalled();
    expect((await inst.saveDesign()).rows).toHaveLength(6);
  });

  it.each([['null', null], ['number', 42], ['string', 'x'], ['array', []], ['rows not an array', { rows: 'nope' }], ['no rows', {}]])(
    'loadDesign(%s) rejects with invalid-design and keeps the current design',
    async (_n, bad) => {
      inst = createMailcraft({ container: el, design: createSampleDesign() });
      const loaded = vi.fn();
      inst.on('design:loaded', loaded);
      await inst.ready;
      await tick();
      loaded.mockClear();
      const err = await inst.loadDesign(bad).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MailcraftError);
      expect((err as MailcraftError).code).toBe('invalid-design');
      expect((await inst.saveDesign()).rows).toHaveLength(6);
      expect(loaded).not.toHaveBeenCalled();
    },
  );

  it('an invalid initial design throws synchronously', () => {
    expect(() => createMailcraft({ container: el, design: null as never })).toThrow(MailcraftError);
    expect(el.children).toHaveLength(0);
  });

  it('design:updated carries an Unlayer-style type', async () => {
    inst = createMailcraft({ container: el, design: createSampleDesign(), updateDebounceMs: 0 });
    const types: string[] = [];
    inst.on('design:updated', (d) => types.push(d.type));
    clickTile(el, 'button');
    await tick();
    await inst.undo();
    await tick();
    expect(types).toEqual(['content:added', 'content:removed']);
  });

  it('destroy() before ready rejects ready and pending calls (StrictMode mount/unmount)', async () => {
    inst = createMailcraft({ container: el });
    const ready = vi.fn();
    inst.on('editor:ready', ready);
    const before = inst.saveDesign(); // inline calls run synchronously, so this one still answers
    inst.destroy();
    const e1 = await inst.ready.catch((e: unknown) => e);
    expect((e1 as MailcraftError).code).toBe('destroyed');
    await expect(before).resolves.toMatchObject({ rows: [] });
    await expect(inst.saveDesign()).rejects.toMatchObject({ code: 'destroyed' });
    expect(ready).not.toHaveBeenCalled();
    inst = null;
  });

  it('inline calls run the handler synchronously, like the old async transport (no extra microtask)', async () => {
    inst = createMailcraft({ container: el, design: createSampleDesign() });
    await inst.ready;
    await tick();
    const sample = createSampleDesign();
    const p = inst.loadDesign({ ...sample, rows: sample.rows.slice(0, 1) });
    const late = vi.fn();
    inst.on('design:loaded', late); // registered after the call: the load already happened
    await p;
    await tick();
    expect(late).not.toHaveBeenCalled();
    // a call made just before destroy() still runs (and answers)
    const q = inst.loadDesign({ ...sample, rows: sample.rows.slice(0, 2) });
    inst.destroy();
    await expect(q).resolves.toMatchObject({ warnings: [] });
    inst = null;
  });

  it('debounces design:updated', async () => {
    vi.useFakeTimers();
    inst = createMailcraft({ container: el, updateDebounceMs: 200 });
    const updated = vi.fn();
    inst.on('design:updated', updated);
    clickTile(el, 'button');
    clickTile(el, 'divider');
    vi.advanceTimersByTime(150);
    clickTile(el, 'spacer');
    vi.advanceTimersByTime(150);
    expect(updated).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(updated).toHaveBeenCalledOnce();
    const blocks = updated.mock.calls[0][0].design.rows.flatMap((r: { columns: { blocks: unknown[] }[] }) => r.columns.flatMap((c) => c.blocks));
    expect(blocks).toHaveLength(3);
  });

  it('loadDesign cancels a pending design:updated', async () => {
    vi.useFakeTimers();
    inst = createMailcraft({ container: el, updateDebounceMs: 100 });
    const updated = vi.fn();
    inst.on('design:updated', updated);
    clickTile(el, 'button');
    await inst.loadDesign(createSampleDesign());
    vi.advanceTimersByTime(500);
    expect(updated).not.toHaveBeenCalled();
  });

  it('off / removeEventListener stop delivery; a throwing listener does not break others', async () => {
    inst = createMailcraft({ container: el, updateDebounceMs: 0 });
    const a = vi.fn(() => { throw new Error('boom'); });
    const b = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    inst.on('design:updated', a);
    const offB = inst.on('design:updated', b);
    clickTile(el, 'button');
    await tick();
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
    offB();
    inst.removeEventListener('design:updated', a);
    clickTile(el, 'divider');
    await tick();
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
  });

  it('passes setLocale / setAppearance / setTheme / setLayout through, undo/redo work', async () => {
    inst = createMailcraft({ container: el, locale: 'en' });
    await inst.setLocale('ja');
    expect(el.querySelector('.mc-root')!.getAttribute('lang')).toBe('ja');
    await inst.setAppearance({ theme: 'modern_dark' });
    expect((el.querySelector('.mc-root') as HTMLElement).style.getPropertyValue('--mc-bg')).toBe('#14171d');
    await inst.setTheme({ accent: '#ff0000' });
    expect((el.querySelector('.mc-root') as HTMLElement).style.getPropertyValue('--mc-accent')).toBe('#ff0000');
    await inst.setLayout({ mode: 'stacked' });
    expect((await inst.getLayout()).resolved).toBe('stacked');
    await expect(inst.setLocale(5 as never)).rejects.toThrow(/string/);
    clickTile(el, 'button');
    await inst.undo();
    expect((await inst.saveDesign()).rows).toHaveLength(0);
    await inst.redo();
    expect((await inst.saveDesign()).rows).toHaveLength(1);
  });

  it('showPreview renders a sandboxed iframe overlay, hidePreview removes it', async () => {
    inst = createMailcraft({ container: el, design: createSampleDesign(), locale: 'ja' });
    await inst.showPreview('mobile');
    const frame = el.querySelector<HTMLIFrameElement>('.mc-embed-preview iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.srcdoc).toContain('autumn collection');
    expect(el.querySelector('[data-action=close]')!.textContent).toBe('プレビューを終了');
    inst.hidePreview();
    expect(el.querySelector('.mc-embed-preview')).toBeNull();
  });

  it('registerCallback validates its arguments', () => {
    inst = createMailcraft({ container: el });
    expect(() => inst!.registerCallback('selectImage' as never, (() => {}) as never)).toThrow(/unsupported/);
    expect(() => inst!.registerCallback('image', 5 as never)).toThrow(/function/);
  });

  it('destroy empties the container and rejects later calls', async () => {
    inst = createMailcraft({ container: el });
    inst.destroy();
    expect(el.children).toHaveLength(0);
    await expect(inst.saveDesign()).rejects.toThrow(/destroyed/);
    inst = null;
  });
});

describe('setOptions (PR #66 review: creation options without re-creation)', () => {
  it('statusBar / messages / maxImageBytes / updateDebounceMs change in place; design and history stay; undefined restores the default', async () => {
    inst = createMailcraft({ container: el, locale: 'en', updateDebounceMs: 10_000 });
    await inst.ready;
    const updates: number[] = [];
    const count = (d: { rows: { columns: { blocks: unknown[] }[] }[] }) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).length;
    inst.on('design:updated', ({ design }) => updates.push(count(design)));
    clickTile(el, 'button');
    expect(updates).toEqual([]); // pending (10 s)
    await inst.setOptions({ updateDebounceMs: 0 });
    expect(updates).toEqual([1]); // the pending update went out when the delay changed
    clickTile(el, 'heading');
    await tick();
    expect(updates).toEqual([1, 2]);

    expect(el.querySelector('.mc-statusbar')).not.toBeNull();
    await inst.setOptions({ statusBar: false });
    expect(el.querySelector('.mc-statusbar')).toBeNull();
    await inst.setOptions({ statusBar: undefined });
    expect(el.querySelector('.mc-statusbar')).not.toBeNull();

    await inst.setOptions({ messages: { en: { tabRows: 'Sections' } } });
    expect(el.textContent).toContain('Sections');
    await inst.setOptions({ messages: undefined });
    expect(el.textContent).not.toContain('Sections');

    const before = (await inst.getHistory()).entries.length;
    await inst.setOptions({ maxImageBytes: 10 });
    expect((await inst.getHistory()).entries.length).toBe(before);
    expect(count(await inst.saveDesign())).toBe(2);
  });

  it("statusBar 'false' (string, e.g. from untyped config / the wire) hides the bar, at init and in setOptions", async () => {
    inst = createMailcraft({ container: el, statusBar: 'false' as never });
    await inst.ready;
    expect(el.querySelector('.mc-statusbar')).toBeNull();
    await inst.setOptions({ statusBar: true });
    expect(el.querySelector('.mc-statusbar')).not.toBeNull();
    await inst.setOptions({ statusBar: 'false' as never });
    expect(el.querySelector('.mc-statusbar')).toBeNull();
  });

  it('updateDebounceMs is capped at 10000 (init and setOptions)', async () => {
    vi.useFakeTimers();
    for (const viaSet of [false, true]) {
      inst?.destroy();
      el.replaceChildren();
      inst = createMailcraft({ container: el, updateDebounceMs: viaSet ? 0 : 1e9 });
      await inst.ready;
      if (viaSet) await inst.setOptions({ updateDebounceMs: 1e9 });
      const updates = vi.fn();
      inst.on('design:updated', updates);
      clickTile(el, 'button');
      await vi.advanceTimersByTimeAsync(9_999);
      expect(updates, `viaSet=${viaSet}`).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(updates, `viaSet=${viaSet}`).toHaveBeenCalledOnce();
    }
  });

  it('maxImageBytes applies to the next upload', async () => {
    const { createEditor } = await import('../src');
    const ed = createEditor(el, { maxImageBytes: 10 });
    const big = new File([new Uint8Array(100)], 'a.png', { type: 'image/png' });
    const drop = () => {
      const dt = { files: [big], types: ['Files'], items: [], getData: () => '' };
      el.querySelector('.mc-canvas')!.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dt, clientX: 0, clientY: 0 }));
    };
    drop();
    expect(el.querySelector('.mc-notices')!.textContent).toMatch(/too large/);
    el.querySelector('.mc-notices')!.replaceChildren();
    ed.setOptions({ maxImageBytes: 1000 });
    drop();
    expect(el.querySelector('.mc-notices')!.textContent).not.toMatch(/too large/);
    ed.destroy();
  });
});

describe('helpers', () => {
  it('classifyChange picks the most significant change', () => {
    const a = createSampleDesign();
    const clone = () => structuredClone(a);
    let b = clone(); b.rows[0].columns[0].blocks.push({ ...structuredClone(b.rows[0].columns[0].blocks[0]), id: 'new1' });
    expect(classifyChange(a, b)).toBe('content:added');
    b = clone(); b.rows[0].columns[0].blocks.pop();
    expect(classifyChange(a, b)).toBe('content:removed');
    b = clone(); b.rows.push({ ...structuredClone(b.rows[0]), id: 'r-new', columns: [{ id: 'c-new', blocks: [] }], ratios: [1] });
    expect(classifyChange(a, b)).toBe('row:added');
    b = clone(); const empty = { ...structuredClone(a.rows[0]), id: 'r-empty', columns: [{ id: 'c-e', blocks: [] }], ratios: [1] }; a.rows.push(empty);
    expect(classifyChange(a, b)).toBe('row:removed');
    a.rows.pop();
    b = clone(); const blk = b.rows[1].columns[0].blocks[0]; if (blk.type === 'heading') blk.text = 'changed'; else blk.padding.top += 1;
    expect(classifyChange(a, b)).toBe('content:modified');
    b = clone(); b.rows.reverse();
    expect(classifyChange(a, b)).toBe('row:modified');
    b = clone(); b.body.backgroundColor = '#000000';
    expect(classifyChange(a, b)).toBe('body:modified');
    expect(classifyChange(a, clone())).toBe('design:updated');
  });

  it('checkUploadFile accepts PNG/JPEG/GIF/WebP within the limit only', () => {
    expect(checkUploadFile(new File(['x'], 'a.png', { type: 'image/png' }), 10).name).toBe('a.png');
    expect(checkUploadFile(new File(['x'], 'a.jpg'), 10).name).toBe('a.jpg'); // type from extension
    for (const [f, re] of [
      [new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }), /unsupported/],
      [new File(['x'], 'a.html', { type: 'text/html' }), /unsupported/],
      [new File(['x'.repeat(11)], 'a.png', { type: 'image/png' }), /larger/],
      ['nope', /expected a File/],
    ] as const) {
      expect(() => checkUploadFile(f, 10)).toThrow(re);
      try { checkUploadFile(f, 10); } catch (e) { expect((e as MailcraftError).code).toBe('invalid-file'); }
    }
  });

  it('buildSrcdoc only accepts http(s) script / style URLs', () => {
    expect(() => buildSrcdoc('javascript:alert(1)', undefined, 'https://h.example')).toThrow(/http/);
    expect(() => buildSrcdoc('/a.js', 'data:text/css,x', 'https://h.example')).toThrow(/http/);
  });

  it('runImageCallback accepts done(), a URL, { url } or a promise; ignores progress < 100; rejects empty results', async () => {
    const f = new File(['x'], 'a.png');
    await expect(runImageCallback((_d, done) => { done({ progress: 50, url: 'https://x/partial' }); done({ progress: 100, url: 'https://x/a' }); }, f)).resolves.toBe('https://x/a');
    await expect(runImageCallback(() => 'https://x/b', f)).resolves.toBe('https://x/b');
    await expect(runImageCallback(() => Promise.resolve({ url: 'https://x/c' }), f)).resolves.toBe('https://x/c');
    await expect(runImageCallback(() => ({ url: '' }), f)).rejects.toThrow(/no url/);
    await expect(runImageCallback(() => { throw new Error('upload failed'); }, f)).rejects.toThrow('upload failed');
    await expect(runImageCallback((d) => Promise.reject(new Error(d.file.name)), f)).rejects.toThrow('a.png');
  });

  it('collectExportWarnings flags empty designs, data: images and sanitized custom HTML', () => {
    const d = createSampleDesign();
    const col = d.rows[0].columns[0];
    col.blocks.push({ id: 'img1', type: 'image', src: 'data:image/png;base64,AAAA', alt: '', href: '', widthPercent: 100, align: 'center', padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    col.blocks.push({ id: 'h1', type: 'html', html: '<p>ok</p><script>x()</script>', padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    const codes = collectExportWarnings(d).map((w) => w.code);
    expect(codes).toContain('data-image');
    expect(codes).toContain('html-sanitized');
    expect(collectExportWarnings(d, { trustedHtml: true }).map((w) => w.code)).not.toContain('html-sanitized');
    expect(collectExportWarnings({ ...d, rows: [] }).map((w) => w.code)).toEqual(['empty-design']);
  });

  it('appearanceToTheme maps Unlayer theme names', () => {
    expect(appearanceToTheme({ theme: 'modern_dark' })?.mode).toBe('dark');
    expect(appearanceToTheme({ theme: 'classic_light' })?.mode).toBe('light');
    expect(appearanceToTheme({ theme: { accent: '#000' } })).toEqual({ accent: '#000' });
    expect(appearanceToTheme({ theme: 'weird' as never })).toBeUndefined();
    expect(appearanceToTheme(undefined)).toBeUndefined();
  });

  it('debounce with 0ms coalesces into one microtask call', async () => {
    const fn = vi.fn();
    const d = debounce(fn, 0);
    d.call(1); d.call(2); d.call(3);
    expect(fn).not.toHaveBeenCalled();
    await tick();
    expect(fn).toHaveBeenCalledExactlyOnceWith(3);
  });

  it('buildSrcdoc escapes URLs and the origin', () => {
    const html = buildSrcdoc('/a.js?x="><script>', '/s.css', 'https://h.example</script>');
    expect(html).not.toContain('"><script>');
    expect(html).not.toContain('</script>"');
    expect(html).toContain('\\u003c/script\\u003e');
  });
});

describe('protocol: parseMessage', () => {
  const base = { mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel: 'abc' };
  it('accepts well-formed messages', () => {
    expect(parseMessage({ ...base, type: 'hello' }, 'abc')?.type).toBe('hello');
    expect(parseMessage({ ...base, type: 'req', id: 'r1', method: 'saveDesign' }, 'abc')).toMatchObject({ params: {} });
    expect(parseMessage({ ...base, type: 'res', id: 'r1', ok: false, error: 'x'.repeat(5000) }, 'abc')).toMatchObject({ ok: false });
    expect((parseMessage({ ...base, type: 'res', id: 'r1', ok: false, error: 'x'.repeat(5000) }, 'abc') as { error: string }).error).toHaveLength(2000);
    expect(parseMessage({ ...base, type: 'evt', event: 'design:updated', data: {} }, 'abc')?.type).toBe('evt');
  });
  it.each([
    ['null', null],
    ['string', 'hello'],
    ['array', [1]],
    ['wrong marker', { ...base, mailcraft: 'other', type: 'hello' }],
    ['future version', { ...base, v: 2, type: 'hello' }],
    ['other channel', { ...base, channel: 'zzz', type: 'hello' }],
    ['unknown type', { ...base, type: 'eval' }],
    ['req without id', { ...base, type: 'req', method: 'undo' }],
    ['req bad id', { ...base, type: 'req', id: 'a b', method: 'undo' }],
    ['req bad method', { ...base, type: 'req', id: 'r', method: 'x();' }],
    ['req params array', { ...base, type: 'req', id: 'r', method: 'undo', params: [] }],
    ['res without ok', { ...base, type: 'res', id: 'r' }],
    ['evt bad name', { ...base, type: 'evt', event: '<x>' }],
    ['custom prototype', Object.assign(Object.create({ inherited: 1 }), { ...base, type: 'hello' })],
    ['class instance', Object.assign(new (class X {})(), { ...base, type: 'hello' })],
  ])('rejects %s', (_n, data) => {
    expect(parseMessage(data, 'abc')).toBeNull();
  });
});

/** A jsdom iframe window acts as the peer; incoming messages are simulated with MessageEvent. */
function fakePeerWindow() {
  const f = document.createElement('iframe');
  document.body.append(f);
  const win = f.contentWindow!;
  const sent: { msg: Record<string, unknown>; origin: string }[] = [];
  vi.spyOn(win, 'postMessage').mockImplementation(((msg: Record<string, unknown>, origin: string) => { sent.push({ msg, origin }); }) as never);
  const deliver = (data: unknown, origin: string, source: Window | null = win) =>
    window.dispatchEvent(new MessageEvent('message', { data, origin, source }));
  return { f, win, sent, deliver };
}

describe('protocol: Peer', () => {
  const env = (o: Partial<ConstructorParameters<typeof Peer>[0]> = {}) => {
    const w = fakePeerWindow();
    const onRequest = vi.fn((m: string) => (m === 'boom' ? Promise.reject(new Error('bad')) : { m }));
    const onInvalid = vi.fn();
    const peer = new Peer({ channel: 'c1', target: () => w.win, origins: ['https://ok.example'], methods: ['ping', 'boom'], events: ['tick'], onRequest, onInvalid, timeoutMs: 50, ...o });
    const msg = (m: Record<string, unknown>) => ({ mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel: 'c1', ...m });
    return { ...w, peer, onRequest, onInvalid, msg };
  };

  it('ignores other sources, rejects bad origins, locks to the first good origin', async () => {
    const e = env();
    e.deliver(e.msg({ type: 'req', id: 'a', method: 'ping' }), 'https://ok.example', window); // wrong source
    e.deliver(e.msg({ type: 'req', id: 'a', method: 'ping' }), 'https://evil.example');
    await tick();
    expect(e.onRequest).not.toHaveBeenCalled();
    expect(e.onInvalid).toHaveBeenCalledWith(expect.stringMatching(/origin/), expect.anything());
    e.deliver(e.msg({ type: 'req', id: 'a', method: 'ping' }), 'https://ok.example');
    await tick();
    expect(e.onRequest).toHaveBeenCalledOnce();
    expect(e.sent.at(-1)).toMatchObject({ origin: 'https://ok.example', msg: { type: 'res', id: 'a', ok: true, result: { m: 'ping' } } });
    expect(e.peer.origin).toBe('https://ok.example');
    e.peer.close();
  });

  it('answers unknown methods and handler failures with error responses', async () => {
    const e = env();
    e.deliver(e.msg({ type: 'req', id: 'u', method: 'eval' }), 'https://ok.example');
    e.deliver(e.msg({ type: 'req', id: 'b', method: 'boom' }), 'https://ok.example');
    await tick();
    expect(e.onRequest).toHaveBeenCalledTimes(1);
    expect(e.sent.map((s) => s.msg)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'u', ok: false, error: 'unknown method eval' }),
      expect.objectContaining({ id: 'b', ok: false, error: 'bad' }),
    ]));
    e.peer.close();
  });

  it('reports malformed messages that claim the protocol, silently drops foreign ones', () => {
    const e = env();
    e.deliver({ some: 'other library' }, 'https://ok.example');
    expect(e.onInvalid).not.toHaveBeenCalled();
    e.deliver({ mailcraft: PROTOCOL, v: 1, channel: 'c1', type: 'req', id: '!!' }, 'https://ok.example');
    expect(e.onInvalid).toHaveBeenCalledWith('malformed message', expect.anything());
    e.peer.close();
  });

  it('requests resolve by id, time out, and ignore late responses', async () => {
    const e = env();
    e.deliver(e.msg({ type: 'hello' }), 'https://ok.example');
    const p = e.peer.request('x', { a: 1 });
    const req = e.sent.at(-1)!.msg;
    expect(req).toMatchObject({ type: 'req', method: 'x', params: { a: 1 } });
    e.deliver(e.msg({ type: 'res', id: req.id, ok: true, result: 42 }), 'https://ok.example');
    await expect(p).resolves.toBe(42);

    const slow = e.peer.request('slow');
    const slowId = e.sent.at(-1)!.msg.id;
    await expect(slow).rejects.toBeInstanceOf(TimeoutError);
    e.deliver(e.msg({ type: 'res', id: slowId, ok: true, result: 1 }), 'https://ok.example'); // late: ignored, no throw
    e.peer.close();
  });

  it('refuses to send requests before the handshake and rejects pending ones on close', async () => {
    const e = env();
    await expect(e.peer.request('x')).rejects.toThrow(/not connected/);
    e.deliver(e.msg({ type: 'hello' }), 'https://ok.example');
    const p = e.peer.request('x');
    e.peer.close();
    await expect(p).rejects.toThrow(/closed/);
  });

  it("origins '*' accepts any origin but then locks to it", async () => {
    const e = env({ origins: '*' });
    e.deliver(e.msg({ type: 'hello' }), 'https://a.example');
    e.deliver(e.msg({ type: 'req', id: 'z', method: 'ping' }), 'https://b.example');
    await tick();
    expect(e.onRequest).not.toHaveBeenCalled();
    expect(e.peer.origin).toBe('https://a.example');
    e.peer.close();
  });

  it('drops events that are not allow-listed', () => {
    const onEvent = vi.fn();
    const e = env({ onEvent });
    e.deliver(e.msg({ type: 'evt', event: 'tick', data: { n: 1 } }), 'https://ok.example');
    e.deliver(e.msg({ type: 'evt', event: 'other', data: {} }), 'https://ok.example');
    expect(onEvent).toHaveBeenCalledExactlyOnceWith('tick', { n: 1 });
    e.peer.close();
  });
});

describe("isolation: 'iframe' (host side)", () => {
  const FRAME = 'https://frame.example';
  const setup = (extra: Record<string, unknown> = {}) => {
    inst = createMailcraft({ container: el, isolation: 'iframe', frameUrl: `${FRAME}/editor.html`, timeoutMs: 80, readyTimeoutMs: 300, ...extra });
    const win = inst.iframe!.contentWindow!;
    const sent: { msg: Record<string, unknown>; origin: string }[] = [];
    vi.spyOn(win, 'postMessage').mockImplementation(((msg: Record<string, unknown>, origin: string) => { sent.push({ msg, origin }); }) as never);
    const channel = inst.iframe!.name.replace('mailcraft:', '');
    const msg = (m: Record<string, unknown>) => ({ mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel, ...m });
    const deliver = (data: unknown, origin = FRAME) => window.dispatchEvent(new MessageEvent('message', { data, origin, source: win }));
    /** Answer the next request the host sends. */
    const answer = async (result: unknown, ok = true) => {
      await tick();
      const req = sent.at(-1)!.msg;
      deliver(msg({ type: 'res', id: req.id, ok, ...(ok ? { result } : { error: String(result) }) }));
      return req;
    };
    return { win, sent, msg, deliver, answer, channel };
  };

  it('specialLinks (6-2) go to the frame with the init options', async () => {
    const links = [{ label: { en: 'Unsubscribe', ja: '配信停止' }, url: '{{unsubscribe_url}}', required: true }];
    const s = setup({ specialLinks: links });
    s.deliver(s.msg({ type: 'hello' }));
    const init = await s.answer({ initial: { design: createSampleDesign(), warnings: [] } });
    expect((init.params as { options: { specialLinks: unknown } }).options.specialLinks).toEqual(links);
    await inst!.ready;
  });

  it('styleVariations (4-5) go to the frame with the init options', async () => {
    const list = [{ id: 'navy', title: { en: 'Navy' }, styles: { heading: { color: '#1e3a5f' } } }];
    const s = setup({ styleVariations: list });
    s.deliver(s.msg({ type: 'hello' }));
    const init = await s.answer({ initial: { design: createSampleDesign(), warnings: [] } });
    expect((init.params as { options: { styleVariations: unknown } }).options.styleVariations).toEqual(list);
    await inst!.ready;
  });

  it('destroy() before ready rejects ready and queued calls instead of hanging', async () => {
    setup();
    const pending = inst!.saveDesign();
    inst!.destroy();
    await expect(inst!.ready).rejects.toMatchObject({ code: 'destroyed' });
    await expect(pending).rejects.toMatchObject({ code: 'destroyed' });
    inst = null;
  });

  it('destroy() during the init round-trip rejects ready', async () => {
    const s = setup();
    s.deliver(s.msg({ type: 'hello' }));
    await tick();
    expect(s.sent.at(-1)!.msg.method).toBe('init');
    inst!.destroy();
    await expect(inst!.ready).rejects.toMatchObject({ code: 'destroyed' });
    inst = null;
  });

  it("rejects opaque ('null') origins up front and fails fast when the frame turns out opaque", async () => {
    expect(() => createMailcraft({ container: el, isolation: 'iframe', frameUrl: `${FRAME}/e.html`, frameOrigin: 'null' })).toThrow(/opaque/);
    expect(() => createMailcraft({ container: el, isolation: 'iframe', frameUrl: `${FRAME}/e.html`, iframeAttributes: { sandbox: 'allow-scripts' } })).toThrow(/allow-same-origin/);
    expect(() => createMailcraft({ container: el, isolation: 'iframe', frameUrl: `${FRAME}/e.html`, iframeAttributes: { SANDBOX: 'allow-same-origin' } })).toThrow(/allow-scripts/);
    const s = setup({ frameOrigin: '*', readyTimeoutMs: 5000 });
    const t0 = Date.now();
    s.deliver(s.msg({ type: 'hello' }), 'null');
    await expect(inst!.ready).rejects.toMatchObject({ code: 'opaque-origin' });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(s.sent).toHaveLength(0);
  });

  it('a sandbox with allow-scripts allow-same-origin is accepted', () => {
    inst = createMailcraft({ container: el, isolation: 'iframe', frameUrl: `${FRAME}/e.html`, iframeAttributes: { sandbox: 'allow-scripts allow-same-origin allow-forms' } });
    expect(inst.iframe!.getAttribute('sandbox')).toContain('allow-same-origin');
  });

  it('stops listening after the ready timeout (a late hello gets no init)', async () => {
    const s = setup({ readyTimeoutMs: 50 });
    await expect(inst!.ready).rejects.toMatchObject({ code: 'timeout' });
    s.deliver(s.msg({ type: 'hello' }));
    await tick(10);
    expect(s.sent).toHaveLength(0);
  });

  it('propagates error codes from the frame (loadDesign invalid-design)', async () => {
    const s = setup();
    s.deliver(s.msg({ type: 'hello' }));
    await s.answer({ initial: null });
    await inst!.ready;
    const p = inst!.loadDesign({ rows: 1 });
    await tick();
    const req = s.sent.at(-1)!.msg;
    s.deliver(s.msg({ type: 'res', id: req.id, ok: false, error: 'mailcraft: design.rows must be an array', code: 'invalid-design' }));
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailcraftError);
    expect((err as MailcraftError).code).toBe('invalid-design');
    // unknown codes are dropped (plain Error)
    const p2 = inst!.undo();
    await tick();
    s.deliver(s.msg({ type: 'res', id: s.sent.at(-1)!.msg.id, ok: false, error: 'x', code: 'evil' }));
    const err2 = await p2.catch((e: unknown) => e);
    expect(err2).not.toBeInstanceOf(MailcraftError);
  });

  it('re-checks image type and size on the host before calling the upload callback', async () => {
    const s = setup({ maxImageBytes: 4 });
    s.deliver(s.msg({ type: 'hello' }));
    await s.answer({ initial: null });
    await inst!.ready;
    const cb = vi.fn(() => 'https://cdn.example/x.png');
    inst!.registerCallback('image', cb);
    s.deliver(s.msg({ type: 'req', id: 'big', method: 'callback:image', params: { file: new File(['12345'], 'a.png', { type: 'image/png' }) } }));
    s.deliver(s.msg({ type: 'req', id: 'svg', method: 'callback:image', params: { file: new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }) } }));
    await tick();
    const byId = (id: string) => s.sent.find((x) => x.msg.id === id)!.msg;
    expect(byId('big')).toMatchObject({ ok: false, code: 'invalid-file' });
    expect(byId('svg')).toMatchObject({ ok: false, code: 'invalid-file' });
    expect(cb).not.toHaveBeenCalled();
    expect((inst!.iframe!.contentWindow!.postMessage as unknown as { mock: unknown }).mock).toBeTruthy();
  });

  it('requires frameUrl or scriptUrl and an http(s) frameUrl', () => {
    expect(() => createMailcraft({ container: el, isolation: 'iframe' })).toThrow(/frameUrl/);
    expect(() => createMailcraft({ container: el, isolation: 'iframe', frameUrl: 'javascript:alert(1)' })).toThrow(/http/);
  });

  it('creates a named iframe, strips handler / src attributes, handshakes and proxies calls', async () => {
    const s = setup({ iframeAttributes: { onload: 'alert(1)', src: 'https://evil.example', allow: 'clipboard-write' }, design: createSampleDesign() });
    const f = inst!.iframe!;
    expect(f.getAttribute('onload')).toBeNull();
    expect(f.src).toBe(`${FRAME}/editor.html`);
    expect(f.getAttribute('allow')).toBe('clipboard-write');
    expect(s.channel).toMatch(/^[A-Za-z0-9]{8,}$/);

    const events: string[] = [];
    inst!.on('editor:ready', () => events.push('ready'));
    inst!.on('design:loaded', () => events.push('loaded'));
    s.deliver(s.msg({ type: 'hello' }));
    const init = await s.answer({ initial: { design: createSampleDesign(), warnings: [] } });
    expect(init).toMatchObject({ type: 'req', method: 'init' });
    expect((init.params as { options: { design: unknown } }).options.design).toBeTruthy();
    expect(s.sent.every((x) => x.origin === FRAME)).toBe(true);
    await inst!.ready;
    expect(events).toEqual(['ready', 'loaded']);

    const p = inst!.exportHtml({ title: 'T' });
    const req = await s.answer({ html: '<html></html>', design: createSampleDesign(), warnings: [] });
    expect(req).toMatchObject({ method: 'exportHtml', params: { opts: { title: 'T' } } });
    expect((await p).html).toBe('<html></html>');

    const failing = inst!.setLocale('xx');
    await s.answer('nope', false);
    await expect(failing).rejects.toThrow('nope');
  });

  it('ignores hello from a wrong origin (reports an error event) and times out', async () => {
    const s = setup();
    const errors: string[] = [];
    inst!.on('error', (e) => errors.push(e.message));
    s.deliver(s.msg({ type: 'hello' }), 'https://evil.example');
    await expect(inst!.ready).rejects.toBeInstanceOf(TimeoutError);
    expect(s.sent).toHaveLength(0); // never talked to the wrong origin
    expect(errors.some((m) => /unexpected origin/.test(m))).toBe(true);
  });

  it('rejects requests that get no response within timeoutMs', async () => {
    const s = setup();
    s.deliver(s.msg({ type: 'hello' }));
    await s.answer({ initial: null });
    await inst!.ready;
    await expect(inst!.saveDesign()).rejects.toBeInstanceOf(TimeoutError);
  });

  it('forwards allow-listed events and bridges the image callback (Unlayer done() form)', async () => {
    const s = setup();
    s.deliver(s.msg({ type: 'hello' }));
    await s.answer({ initial: null });
    await inst!.ready;
    const updated = vi.fn();
    inst!.on('design:updated', updated);
    s.deliver(s.msg({ type: 'evt', event: 'design:updated', data: { design: { rows: [] } } }));
    s.deliver(s.msg({ type: 'evt', event: 'html:exported', data: {} })); // host-only event: not accepted from the frame
    expect(updated).toHaveBeenCalledOnce();

    inst!.registerCallback('image', (data, done) => { setTimeout(() => done({ progress: 100, url: `https://cdn.example/${data.attachments[0].name}` }), 5); });
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    s.deliver(s.msg({ type: 'req', id: 'img1', method: 'callback:image', params: { file } }));
    await tick(30);
    expect(s.sent.at(-1)!.msg).toMatchObject({ type: 'res', id: 'img1', ok: true, result: { url: 'https://cdn.example/a.png' } });

    s.deliver(s.msg({ type: 'req', id: 'img2', method: 'callback:image', params: { file: 'not a file' } }));
    await tick();
    expect(s.sent.at(-1)!.msg).toMatchObject({ id: 'img2', ok: false });
  });

  it('media: the host announces its adapter capabilities and serves media:* requests (progress events, host-side file checks)', async () => {
    const media = createMemoryMediaAdapter({ initial: [{ id: 'a1', url: 'https://cdn.example/1.png', name: 'one.png' }], measure: false, latencyMs: 20 });
    delete (media as { update?: unknown }).update;
    const s = setup({ media, maxImageBytes: 100 });
    s.deliver(s.msg({ type: 'hello' }));
    await tick();
    expect(s.sent.at(-1)!.msg).toMatchObject({ method: 'init', params: { media: { delete: true, update: false } } });
    s.deliver(s.msg({ type: 'res', id: s.sent.at(-1)!.msg.id, ok: true, result: { initial: null } }));
    await inst!.ready;
    s.deliver(s.msg({ type: 'req', id: 'l1', method: 'media:list', params: { opId: 'op1', query: 'one' } }));
    await tick(10);
    expect(s.sent.find((x) => x.msg.id === 'l1')!.msg).toMatchObject({ ok: true, result: { items: [{ id: 'a1', name: 'one.png' }] } });
    s.deliver(s.msg({ type: 'req', id: 'u1', method: 'media:upload', params: { opId: 'op2', file: new File(['abc'], 'up.png', { type: 'image/png' }) } }));
    await tick(80);
    expect(s.sent.some((x) => x.msg.type === 'evt' && x.msg.event === 'media:progress' && (x.msg.data as { opId: string }).opId === 'op2')).toBe(true);
    expect(s.sent.find((x) => x.msg.id === 'u1')!.msg).toMatchObject({ ok: true, result: { asset: { name: 'up.png' } } });
    s.deliver(s.msg({ type: 'req', id: 'u2', method: 'media:upload', params: { opId: 'op3', file: new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' }) } }));
    await tick(10);
    expect(s.sent.find((x) => x.msg.id === 'u2')!.msg).toMatchObject({ ok: false });
    s.deliver(s.msg({ type: 'req', id: 'u3', method: 'media:upload', params: { opId: 'bad id!', file: new File(['a'], 'a.png', { type: 'image/png' }) } }));
    await tick(10);
    expect(s.sent.find((x) => x.msg.id === 'u3')!.msg).toMatchObject({ ok: false });
  });

  it('media: without an adapter the host refuses media:* requests', async () => {
    const s = setup();
    s.deliver(s.msg({ type: 'hello' }));
    await tick();
    expect((s.sent.at(-1)!.msg.params as { media: unknown }).media).toBeNull();
    s.deliver(s.msg({ type: 'res', id: s.sent.at(-1)!.msg.id, ok: true, result: { initial: null } }));
    await inst!.ready;
    s.deliver(s.msg({ type: 'req', id: 'l1', method: 'media:list', params: { opId: 'op1' } }));
    await tick();
    expect(s.sent.find((x) => x.msg.id === 'l1')!.msg).toMatchObject({ ok: false });
  });

  it('destroy removes the iframe and rejects in-flight calls', async () => {
    const s = setup();
    s.deliver(s.msg({ type: 'hello' }));
    await s.answer({ initial: null });
    await inst!.ready;
    const p = inst!.saveDesign();
    await tick();
    inst!.destroy();
    await expect(p).rejects.toThrow(/closed/);
    expect(el.querySelector('iframe')).toBeNull();
    inst = null;
  });
});

describe('startFrame (frame side)', () => {
  it('refuses to run outside an iframe or without allowedOrigins / channel', () => {
    expect(() => startFrame({ allowedOrigins: ['https://h.example'] })).toThrow(/inside an iframe/);
    const parent = fakePeerWindow();
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent.win as never);
    expect(() => startFrame({ allowedOrigins: [] })).toThrow(/allowedOrigins/);
    expect(() => startFrame({ allowedOrigins: ['null'], channel: 'ok1' })).toThrow(/opaque/);
    expect(() => startFrame({ allowedOrigins: ['https://h.example'], channel: 'bad id!' })).toThrow(/channel/);
  });

  it('says hello to each allowed origin, mounts on init from an allowed origin only, serves requests', async () => {
    const parent = fakePeerWindow();
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent.win as never);
    const handle = startFrame({ allowedOrigins: ['https://a.example', 'https://b.example/path'], channel: 'ch1', container: el });
    expect(parent.sent.map((s) => [s.msg.type, s.origin])).toEqual([['hello', 'https://a.example'], ['hello', 'https://b.example']]);
    const msg = (m: Record<string, unknown>) => ({ mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel: 'ch1', ...m });

    parent.deliver(msg({ type: 'req', id: 'i0', method: 'init', params: {} }), 'https://evil.example');
    await tick();
    expect(el.querySelector('.mc-root')).toBeNull();

    parent.deliver(msg({ type: 'req', id: 'i1', method: 'init', params: { options: { design: createSampleDesign(), updateDebounceMs: 0 } } }), 'https://b.example');
    await handle.ready;
    await tick();
    expect(el.querySelector('.mc-root')).not.toBeNull();
    expect(parent.sent.at(-1)).toMatchObject({ origin: 'https://b.example', msg: { id: 'i1', ok: true } });

    parent.deliver(msg({ type: 'req', id: 'i2', method: 'init', params: {} }), 'https://b.example');
    parent.deliver(msg({ type: 'req', id: 'e1', method: 'exportHtml', params: {} }), 'https://b.example');
    await tick();
    const byId = (id: string) => parent.sent.find((s) => s.msg.id === id)!.msg;
    expect(byId('i2')).toMatchObject({ ok: false, error: 'already initialized' });
    expect((byId('e1').result as { html: string }).html).toContain('autumn collection');

    clickTile(el, 'button');
    await tick();
    expect(parent.sent.at(-1)!.msg).toMatchObject({ type: 'evt', event: 'design:updated' });
    expect(parent.sent.at(-1)!.origin).toBe('https://b.example');
    handle.destroy();
  });

  it('media: with announced capabilities the frame editor offers the library and proxies calls to the host', async () => {
    const parent = fakePeerWindow();
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent.win as never);
    const handle = startFrame({ allowedOrigins: ['https://h.example'], channel: 'ch2', container: el });
    const msg = (m: Record<string, unknown>) => ({ mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel: 'ch2', ...m });
    const d = createSampleDesign();
    parent.deliver(msg({ type: 'req', id: 'i1', method: 'init', params: { options: { design: d }, media: { delete: false, update: false } } }), 'https://h.example');
    await handle.ready;
    await tick();
    clickTile(el, 'image');
    await tick();
    const open = el.querySelector<HTMLElement>('.mc-panel [data-media-open]');
    expect(open).not.toBeNull();
    open!.click();
    await tick();
    const req = parent.sent.find((x) => x.msg.method === 'media:list')!.msg;
    expect(req.params).toMatchObject({ query: '', limit: 30, opId: expect.stringMatching(/^[A-Za-z0-9_-]+$/) });
    parent.deliver(msg({ type: 'res', id: req.id, ok: true, result: { items: [{ id: 'a', url: 'https://cdn.example/a.png', name: 'a.png' }, { id: 'b', url: 'javascript:alert(1)', name: 'b' }] } }), 'https://h.example');
    await tick();
    expect(Array.from(el.querySelectorAll<HTMLElement>('.mc-ml-item')).map((x) => x.dataset.mediaId)).toEqual(['a']);
    expect(el.querySelector('[data-ml="delete"]')).toBeNull();
    handle.destroy();
  });
});

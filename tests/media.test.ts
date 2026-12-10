import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createMemoryMediaAdapter, MediaError, sanitizeAsset, type EditorInstance, type MediaAdapter, type MediaAsset } from '../src';
import { createLimiter, sanitizeList } from '../src/editor/media';
import { columnWidthOf, fitWidthPercent } from '../src/editor/media-library';
import { createMediaHost, createMediaProxy, MEDIA_HOST_METHODS } from '../src/embed/media-proxy';
import { HOST_METHODS } from '../src/embed/frame';
import type { Design } from '../src/core/types';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Wait for a condition instead of a fixed delay (timing-independent under load). */
async function until(cond: () => boolean, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (!cond()) { if (Date.now() > end) throw new Error('condition not met in time'); await tick(5); }
}
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const asset = (i: number, extra: Partial<MediaAsset> = {}): MediaAsset => ({ id: `a${i}`, url: `https://cdn.example/${i}.png`, name: `photo-${i}.png`, width: 300, height: 200, size: 1234, ...extra });
const png = (name = 'new.png', bytes = 10) => new File([new Uint8Array(bytes)], name, { type: 'image/png' });

/** One image block (empty) in a 600px single column, plus a text block. */
function design(): Design {
  const pad = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    version: 1,
    body: { backgroundColor: '#ffffff', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', textColor: '#000000', linkColor: '#0000ff', padding: pad, preheader: '' },
    rows: [{ id: 'r1', ratios: [1], backgroundColor: '', padding: pad, stackOnMobile: true, columns: [{ id: 'c1', blocks: [
      { id: 'img', type: 'image', src: '', alt: '', href: '', widthPercent: 100, align: 'center', padding: pad },
      { id: 't1', type: 'text', html: '<p>Hi</p>', color: '#000000', fontSize: 14, lineHeight: 1.5, align: 'left', padding: pad },
    ] }] }],
  } as unknown as Design;
}

describe('sanitizing what an adapter returns', () => {
  it('keeps https / safe data URLs, drops javascript: / svg / missing ids, caps and cleans names', () => {
    expect(sanitizeAsset({ id: 'x', url: 'javascript:alert(1)', name: 'a' })).toBeNull();
    expect(sanitizeAsset({ id: 'x', url: 'data:image/svg+xml;base64,PHN2Zz4=', name: 'a' })).toBeNull();
    expect(sanitizeAsset({ url: 'https://x/a.png' })).toBeNull();
    const a = sanitizeAsset({ id: 'x', url: PNG, thumbUrl: 'javascript:1', name: 'a‮gnp.exe\u0000', width: -5, height: 20.4, type: 'text/html', alt: 7 })!;
    expect(a.url).toBe(PNG);
    expect(a.thumbUrl).toBe(PNG); // bad thumbnail -> the URL
    expect(a.name).toBe('agnp.exe');
    expect(a.width).toBeUndefined();
    expect(a.height).toBe(20);
    expect(a.type).toBeUndefined();
    expect(a.alt).toBeUndefined();
    expect(sanitizeAsset({ id: 'x'.repeat(500), url: 'https://x/a.png', name: 'n'.repeat(999) })!.name).toHaveLength(300);
  });
  it('merge tags are not asset URLs (issue #69): the asset is refused, a tagged thumbnail falls back to the URL', () => {
    expect(sanitizeAsset({ id: 'x', url: 'https://cdn.example/{{user_id}}.png', name: 'a' })).toBeNull();
    expect(sanitizeAsset({ id: 'x', url: 'https://cdn.example/a.png?u={{ id }}', name: 'a' })).toBeNull();
    expect(sanitizeAsset({ id: 'x', url: 'https://cdn.example/a}}.png', name: 'a' })).toBeNull();
    expect(sanitizeAsset({ id: 'x', url: 'https://cdn.example/a.png', thumbUrl: 'https://cdn.example/{{t}}.png', name: 'a' })!.thumbUrl).toBe('https://cdn.example/a.png');
    expect(sanitizeAsset({ id: 'x', url: 'https://cdn.example/a{b}.png', name: 'a' })).not.toBeNull(); // single braces are fine
  });

  it('a list page: bad items skipped, at most 200, cursor a bounded string', () => {
    const r = sanitizeList({ items: [asset(1), { id: 'bad', url: 'javascript:1' }, ...Array.from({ length: 300 }, (_, i) => asset(i + 10))], nextCursor: 'c'.repeat(3000) });
    expect(r.items.length).toBeLessThanOrEqual(200);
    expect(r.items.some((x) => x.id === 'bad')).toBe(false);
    expect(r.nextCursor).toBeNull();
    expect(sanitizeList(null)).toEqual({ items: [], nextCursor: null });
  });
});

describe('createMemoryMediaAdapter', () => {
  it('lists newest first with an offset cursor and name search; uploads with progress; delete / update', async () => {
    const m = createMemoryMediaAdapter({ initial: Array.from({ length: 5 }, (_, i) => asset(i)), measure: false });
    const p1 = await m.list({ limit: 2 });
    expect(p1.items.map((x) => x.id)).toEqual(['a0', 'a1']);
    const p2 = await m.list({ limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((x) => x.id)).toEqual(['a2', 'a3']);
    expect((await m.list({ query: 'PHOTO-4' })).items.map((x) => x.id)).toEqual(['a4']);
    const prog: number[] = [];
    const up = await m.upload(png('cat.png', 20), { onProgress: (l) => prog.push(l) });
    expect(up.name).toBe('cat.png');
    expect(up.url.startsWith('data:image/png;base64,')).toBe(true);
    expect(prog.at(-1)).toBe(20);
    expect((await m.list({})).items[0].id).toBe(up.id);
    await m.update!(up.id, { alt: 'A cat' });
    expect(m.assets[0].alt).toBe('A cat');
    await m.delete!(up.id);
    await expect(m.delete!(up.id)).rejects.toMatchObject({ code: 'not_found' });
  });
  it('honours AbortSignal', async () => {
    const m = createMemoryMediaAdapter({ latencyMs: 50 });
    const ac = new AbortController();
    const p = m.upload(png(), { signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    expect(m.assets).toHaveLength(0);
  });
});

describe('createLimiter', () => {
  it('runs at most n at once, keeps order, refuses beyond the queue with rate_limited, drops aborted waiters', async () => {
    const lim = createLimiter(2, 2);
    const started: number[] = [];
    const done: (() => void)[] = [];
    const task = (i: number) => () => new Promise<number>((res) => { started.push(i); done[i] = () => res(i); });
    const ac = new AbortController();
    const p = [lim.run(task(0)), lim.run(task(1)), lim.run(task(2), ac.signal), lim.run(task(3))];
    await expect(lim.run(task(4))).rejects.toMatchObject({ code: 'rate_limited' });
    expect(started).toEqual([0, 1]);
    expect([lim.active, lim.queued]).toEqual([2, 2]);
    ac.abort();
    await expect(p[2]).rejects.toMatchObject({ code: 'aborted' });
    done[0]();
    await tick();
    expect(started).toEqual([0, 1, 3]);
    done[1](); done[3]();
    expect(await Promise.all([p[0], p[1], p[3]])).toEqual([0, 1, 3]);
    expect([lim.active, lim.queued]).toEqual([0, 0]);
  });
});

describe('sizing helpers', () => {
  it('fitWidthPercent never upscales; columnWidthOf follows the row ratios', () => {
    expect(fitWidthPercent(300, 600)).toBe(50);
    expect(fitWidthPercent(900, 600)).toBe(100);
    expect(fitWidthPercent(undefined, 600)).toBe(100);
    expect(fitWidthPercent(10, 600)).toBe(5);
    const d = design();
    d.rows[0].ratios = [1, 2];
    d.rows[0].columns.push({ id: 'c2', blocks: [] });
    expect(columnWidthOf(d, 'img')).toBe(200);
  });
});

// ---------------------------------------------------------------- the dialog in the editor
describe('Media Library dialog', () => {
  let el: HTMLElement;
  let ed: EditorInstance | null = null;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s);
  const qa = (s: string) => Array.from(el.querySelectorAll<HTMLElement>(s));
  const key = (t: Element, k: string, o: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }); t.dispatchEvent(e); return e; };
  const img = () => ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { src: string; alt: string; widthPercent: number };
  beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => { ed?.destroy(); ed = null; });

  function mount(media?: MediaAdapter, extra: Record<string, unknown> = {}) {
    ed = createEditor(el, { design: design(), locale: 'en', ...(media ? { media } : {}), ...extra });
    q('.mc-canvas .mc-block[data-id="img"]')!.click();
  }
  async function openLib(media: MediaAdapter) {
    mount(media);
    q('.mc-panel [data-media-open]')!.click();
    await tick();
    return q('.mc-ml')!;
  }

  it('without `media`: no library entry points (the plain upload stays)', () => {
    mount();
    expect(q('[data-media-open]')).toBeNull();
    expect(q('.mc-panel input[type=file]')).not.toBeNull();
  });

  it('opens from the image properties: modal dialog, focus in search, thumbnails lazy, names as text', async () => {
    const m = createMemoryMediaAdapter({ initial: [asset(1), asset(2, { name: '<img src=x onerror=alert(1)>' }), { id: 'evil', url: 'javascript:alert(1)', name: 'x' }] });
    const dlg = await openLib(m);
    expect(dlg.getAttribute('role')).toBe('dialog');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)!.textContent).toBe('Media library');
    expect(document.activeElement).toBe(q('.mc-ml-search'));
    const items = qa('.mc-ml-item');
    expect(items).toHaveLength(2); // the javascript: one is dropped
    expect(q('.mc-ml-grid')!.getAttribute('role')).toBe('listbox');
    expect(items.every((i) => i.getAttribute('role') === 'option')).toBe(true);
    expect(items[0].querySelector('img')!.getAttribute('loading')).toBe('lazy');
    expect(items[1].querySelector('.mc-ml-name')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(el.querySelector('img[onerror]')).toBeNull();
    // the rest of the editor is inert behind it
    const others = Array.from(q('.mc-root')!.children).filter((c) => !c.classList.contains('mc-ml-layer') && !c.classList.contains('mc-live'));
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((c) => (c as HTMLElement).inert)).toBe(true);
  });

  it('keyboard: ↓ from search to the grid, arrows move, Enter sets src / alt / natural width as one undo step; focus returns', async () => {
    const m = createMemoryMediaAdapter({ initial: Array.from({ length: 6 }, (_, i) => asset(i, i === 5 ? { alt: 'Stored alt' } : {})) });
    await openLib(m);
    const opener = q('.mc-panel [data-media-open]');
    key(q('.mc-ml-search')!, 'ArrowDown');
    expect((document.activeElement as HTMLElement).dataset.mediaId).toBe('a0');
    key(document.activeElement!, 'ArrowRight');
    key(document.activeElement!, 'ArrowDown'); // 4 per row in jsdom -> a5
    const cur = document.activeElement as HTMLElement;
    expect(cur.dataset.mediaId).toBe('a5');
    expect(cur.getAttribute('aria-selected')).toBe('true');
    expect(cur.getAttribute('tabindex')).toBe('0');
    expect((q('[data-ml="alt"]') as HTMLInputElement).value).toBe('Stored alt');
    key(cur, 'Enter');
    expect(q('.mc-ml')).toBeNull();
    expect(img()).toMatchObject({ src: 'https://cdn.example/5.png', alt: 'Stored alt', widthPercent: 50 });
    expect(ed!.getHistory().entries.at(-1)!.label).toBe('Choose image');
    expect(el.querySelector('.mc-live')!.textContent).toContain('Image set: photo-5.png');
    expect(document.activeElement === opener || el.contains(document.activeElement)).toBe(true);
    ed!.undo();
    expect(img().src).toBe('');
  });

  it('alt text edited in the dialog goes into the block and back to the library (update)', async () => {
    const m = createMemoryMediaAdapter({ initial: [asset(1)] });
    const update = vi.spyOn(m, 'update');
    await openLib(m);
    qa('.mc-ml-item')[0].click();
    const alt = q<HTMLInputElement>('[data-ml="alt"]')!;
    alt.value = 'A red bicycle';
    q('[data-ml="use"]')!.click();
    expect(img().alt).toBe('A red bicycle');
    expect(update).toHaveBeenCalledWith('a1', { alt: 'A red bicycle' });
  });

  it('search is debounced and goes to the adapter; "Load more" pages with the cursor', async () => {
    const m = createMemoryMediaAdapter({ initial: Array.from({ length: 45 }, (_, i) => asset(i)) });
    const list = vi.spyOn(m, 'list');
    await openLib(m);
    expect(qa('.mc-ml-item')).toHaveLength(30);
    const more = q<HTMLButtonElement>('[data-ml="more"]')!;
    expect(more.hidden).toBe(false);
    more.click();
    await tick();
    expect(qa('.mc-ml-item')).toHaveLength(45);
    expect(q<HTMLButtonElement>('[data-ml="more"]')!.hidden).toBe(true);
    expect(list.mock.calls[1][0]).toMatchObject({ cursor: '30' });
    const s = q<HTMLInputElement>('.mc-ml-search')!;
    s.value = 'photo-4'; s.dispatchEvent(new Event('input'));
    s.value = 'photo-44'; s.dispatchEvent(new Event('input'));
    await tick(300);
    expect(list).toHaveBeenCalledTimes(3); // one call for both keystrokes
    expect(list.mock.calls[2][0]).toMatchObject({ query: 'photo-44', type: 'image' });
    expect(qa('.mc-ml-item').map((x) => x.dataset.mediaId)).toEqual(['a44']);
    s.value = 'zzz'; s.dispatchEvent(new Event('input'));
    await tick(300);
    expect(q('.mc-ml-state')!.textContent).toContain('No images match');
  });

  it('a failing list shows an error with Retry; the editor keeps working', async () => {
    let fail = true;
    const m: MediaAdapter = { list: async () => { if (fail) throw new MediaError('network'); return { items: [asset(1)] }; }, upload: async () => asset(9) };
    await openLib(m);
    expect(q('.mc-ml-state')!.textContent).toContain('Network error');
    fail = false;
    q('[data-ml="retry"]')!.click();
    await tick();
    expect(qa('.mc-ml-item')).toHaveLength(1);
  });

  it('uploads with a progress bar, then selects the new image; Cancel aborts (adapter gets the signal)', async () => {
    let release!: () => void;
    let seen: AbortSignal | undefined;
    const m: MediaAdapter = {
      list: async () => ({ items: [asset(1)] }),
      upload: (file, o) => new Promise<MediaAsset>((res, rej) => {
        seen = o.signal;
        o.onProgress?.(5, 10);
        o.signal?.addEventListener('abort', () => rej(new MediaError('aborted')));
        release = () => res(asset(7, { name: file.name }));
      }),
    };
    await openLib(m);
    const input = q<HTMLInputElement>('.mc-ml input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [png('beach.png')] });
    input.dispatchEvent(new Event('change'));
    await tick();
    const bar = q('.mc-ml-progress')!;
    expect(bar.getAttribute('role')).toBe('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('50');
    release();
    await tick();
    expect(q('.mc-ml-progress')).toBeNull();
    expect(q('.mc-ml-item[aria-selected="true"]')!.dataset.mediaId).toBe('a7');
    expect(el.querySelector('.mc-live')!.textContent).toContain('beach.png uploaded');
    // second upload, cancelled
    Object.defineProperty(input, 'files', { configurable: true, value: [png('slow.png')] });
    input.dispatchEvent(new Event('change'));
    await tick();
    q('[data-ml="cancel-upload"]')!.click();
    await tick();
    expect(seen!.aborted).toBe(true);
    expect(q('.mc-ml-up')).toBeNull();
    expect(el.querySelector('.mc-live')!.textContent).toContain('canceled');
  });

  it('an empty library does not say "No images yet" while an upload is running (back after a cancel)', async () => {
    const m: MediaAdapter = { list: async () => ({ items: [] }), upload: (_f, o) => new Promise((_, rej) => { o.signal?.addEventListener('abort', () => rej(new MediaError('aborted'))); }) };
    await openLib(m);
    const state = () => (q('.mc-ml-state')!.hidden ? '' : q('.mc-ml-state')!.textContent);
    expect(state()).toContain('No images yet');
    const input = q<HTMLInputElement>('.mc-ml input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [png('first.png')] });
    input.dispatchEvent(new Event('change'));
    await tick();
    expect(q('.mc-ml-up')).not.toBeNull();
    expect(state()).toBe('');
    q('[data-ml="cancel-upload"]')!.click();
    await tick();
    expect(state()).toContain('No images yet');
  });

  it('files are validated before the adapter runs (type / size); failures stay as a dismissable tile', async () => {
    const m = createMemoryMediaAdapter({ measure: false });
    const up = vi.spyOn(m, 'upload');
    mount(m, { maxImageBytes: 5 });
    q('.mc-panel [data-media-open]')!.click();
    await tick();
    const input = q<HTMLInputElement>('.mc-ml input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' }), png('big.png', 50)] });
    input.dispatchEvent(new Event('change'));
    await tick();
    expect(up).not.toHaveBeenCalled();
    const tiles = qa('.mc-ml-up-err');
    expect(tiles).toHaveLength(2);
    expect(tiles[0].textContent).toContain('unsupported file type');
    expect(tiles[1].textContent).toContain('too large');
    tiles[0].querySelector<HTMLElement>('[data-ml="dismiss"]')!.click();
    expect(qa('.mc-ml-up-err')).toHaveLength(1);
  });

  it('files dropped on the dialog are uploaded there (not turned into canvas blocks)', async () => {
    const m = createMemoryMediaAdapter({ measure: false });
    const dlg = await openLib(m);
    const n = ed!.getDesign().rows[0].columns[0].blocks.length;
    const dt = { types: ['Files'], files: [png('drop.png')], dropEffect: '' };
    const fire = (type: string) => { const e = new Event(type, { bubbles: true, cancelable: true }); Object.assign(e, { dataTransfer: dt }); dlg.dispatchEvent(e); return e; };
    fire('dragenter');
    expect(dlg.classList.contains('mc-ml-dragging')).toBe(true);
    expect(fire('dragover').defaultPrevented).toBe(true);
    fire('drop');
    await until(() => m.assets.length === 1);
    expect(m.assets.map((a) => a.name)).toEqual(['drop.png']);
    expect(ed!.getDesign().rows[0].columns[0].blocks.length).toBe(n);
  });

  it('delete asks first (warns when in use); Esc backs out of the question, then closes the dialog', async () => {
    const m = createMemoryMediaAdapter({ initial: [asset(1), asset(2)] });
    const d = design();
    (d.rows[0].columns[0].blocks[0] as unknown as { src: string }).src = 'https://cdn.example/1.png';
    ed = createEditor(el, { design: d, locale: 'en', media: m });
    q('.mc-canvas .mc-block[data-id="img"]')!.click();
    q('.mc-panel [data-media-open]')!.click();
    await tick();
    qa('.mc-ml-item')[0].click();
    q('[data-ml="delete"]')!.click();
    expect(q('.mc-ml-confirm')!.textContent).toContain('used in this email');
    expect(document.activeElement).toBe(q('[data-ml="delete-yes"]'));
    key(document.activeElement!, 'Escape');
    expect(q('.mc-ml-confirm')).toBeNull();
    expect(q('.mc-ml')).not.toBeNull();
    q('[data-ml="delete"]')!.click();
    q('[data-ml="delete-yes"]')!.click();
    await tick();
    expect(m.assets.map((a) => a.id)).toEqual(['a2']);
    expect(qa('.mc-ml-item').map((x) => x.dataset.mediaId)).toEqual(['a2']);
    key(document.activeElement!, 'Escape');
    expect(q('.mc-ml')).toBeNull();
  });

  it('Tab is trapped in the dialog; editor shortcuts do not run behind it', async () => {
    const m = createMemoryMediaAdapter({ initial: [asset(1)] });
    await openLib(m);
    const close = q('[data-ml="close"]')!;
    const focusables = Array.from(q('.mc-ml')!.querySelectorAll<HTMLElement>('button:not(:disabled):not([hidden]), input:not(:disabled), [tabindex="0"]')).filter((n) => !n.closest('[hidden]'));
    focusables.at(-1)!.focus();
    const e = key(document.activeElement!, 'Tab');
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(focusables[0]);
    key(focusables[0], 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(focusables.at(-1));
    const blocks = ed!.getDesign().rows[0].columns[0].blocks.length;
    key(close, 'Delete');
    key(close, 'z', { ctrlKey: true });
    expect(ed!.getDesign().rows[0].columns[0].blocks.length).toBe(blocks);
  });

  it('the empty image placeholder offers the library (mouse / touch)', async () => {
    const m = createMemoryMediaAdapter({ initial: [asset(1)] });
    mount(m);
    const b = q('.mc-canvas .mc-img-ph [data-media-open]')!;
    expect(b.getAttribute('tabindex')).toBe('-1');
    b.click();
    await tick();
    expect(q('.mc-ml')).not.toBeNull();
  });

  it('panel uploads go through the adapter too (one path)', async () => {
    const m = createMemoryMediaAdapter({ measure: false });
    mount(m);
    const input = q<HTMLInputElement>('.mc-panel input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [png('p.png')] });
    input.dispatchEvent(new Event('change'));
    await until(() => m.assets.length === 1 && img().src === m.assets[0].url);
    expect(m.assets).toHaveLength(1);
    expect(img().src).toBe(m.assets[0].url);
  });

  it('closing with uploads in flight keeps them running (notice), shows them again on reopen, reports the result (issue #69)', async () => {
    const release: (() => void)[] = [];
    const signals: AbortSignal[] = [];
    let n = 0;
    const m: MediaAdapter = {
      list: async () => ({ items: [] }),
      upload: (file, o) => new Promise<MediaAsset>((res, rej) => {
        signals.push(o.signal!);
        o.signal?.addEventListener('abort', () => rej(new MediaError('aborted')));
        const i = ++n;
        release.push(() => res(asset(100 + i, { name: file.name })));
      }),
    };
    await openLib(m);
    // the empty-library text is hidden while an upload tile shows
    expect(q('.mc-ml-state')!.textContent).toContain('No images yet');
    const input = q<HTMLInputElement>('.mc-ml input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [png('one.png'), png('two.png')] });
    input.dispatchEvent(new Event('change'));
    await tick();
    expect(qa('.mc-ml-up')).toHaveLength(2);
    expect(q<HTMLElement>('.mc-ml-state')!.hidden).toBe(true);
    q('[data-ml="close"]')!.click();
    expect(q('.mc-ml')).toBeNull();
    expect(signals.every((s) => !s.aborted)).toBe(true); // not canceled by closing
    expect(q('.mc-notices')!.textContent).toContain('Uploads continue in the background (2)');
    release[0]();
    await tick(350);
    expect(q('.mc-notices')!.textContent).toContain('one.png was added to the media library');
    // reopen: the running upload is shown again and lands in the grid when it finishes
    q('.mc-panel [data-media-open]')!.click();
    await tick();
    expect(qa('.mc-ml-up').map((t) => t.textContent)).toEqual([expect.stringContaining('two.png')]);
    release[1]();
    await tick();
    expect(q('.mc-ml-up')).toBeNull();
    expect(q('.mc-ml-item[aria-selected="true"]')!.dataset.mediaId).toBe('a102');
  });

  it('many files: at most 4 adapter uploads at once, the rest wait their turn', async () => {
    let active = 0;
    let finished = 0;
    let peak = 0;
    const m: MediaAdapter = {
      list: async () => ({ items: [] }),
      upload: async (file) => { active++; peak = Math.max(peak, active); await tick(5); active--; finished++; return asset(Number(file.name.replace(/\D/g, '')), { name: file.name }); },
    };
    await openLib(m);
    const input = q<HTMLInputElement>('.mc-ml input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: Array.from({ length: 10 }, (_, i) => png(`f${i + 200}.png`)) });
    input.dispatchEvent(new Event('change'));
    await until(() => finished === 10 && qa('.mc-ml-item').length === 10);
    expect(peak).toBe(4);
    expect(qa('.mc-ml-item')).toHaveLength(10);
  });

  it('library images do not send a Referer', async () => {
    await openLib(createMemoryMediaAdapter({ initial: [asset(1)], measure: false }));
    expect(q('.mc-ml-item img')!.getAttribute('referrerpolicy')).toBe('no-referrer');
    q('.mc-ml-item')!.click();
    expect(q('.mc-ml-preview img')!.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('a bottom sheet on small widths', async () => {
    const w = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      await openLib(createMemoryMediaAdapter({ measure: false }));
      expect(q('.mc-ml-layer')!.classList.contains('mc-ml-sheet')).toBe(true);
    } finally { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); }
  });

  it('destroy while an upload runs aborts it', async () => {
    let sig: AbortSignal | undefined;
    const m: MediaAdapter = { list: async () => ({ items: [] }), upload: (_f, o) => { sig = o.signal; return new Promise(() => {}); } };
    await openLib(m);
    const input = q<HTMLInputElement>('.mc-ml input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [png()] });
    input.dispatchEvent(new Event('change'));
    await tick();
    ed!.destroy(); ed = null;
    expect(sig!.aborted).toBe(true);
  });
});

// ---------------------------------------------------------------- embed proxy
describe('embed: media over postMessage', () => {
  /** Host and proxy connected directly (the Peer transport itself is covered in embed.test.ts). */
  function wire(adapter: MediaAdapter, maxImageBytes = 1000) {
    let proxy!: ReturnType<typeof createMediaProxy>;
    const host = createMediaHost(adapter, { maxImageBytes: () => maxImageBytes, emit: (_e, d) => proxy.onProgress(d) });
    const peer = { request: <T>(method: string, params: Record<string, unknown> = {}) => host.handle(method, params) as Promise<T> };
    proxy = createMediaProxy(peer as never, { delete: !!adapter.delete, update: !!adapter.update });
    return { host, proxy: proxy.adapter };
  }

  it('the media methods are allow-listed host methods', () => {
    for (const m of MEDIA_HOST_METHODS) expect(HOST_METHODS).toContain(m);
  });

  it('list / upload (progress) / update / delete round-trip; values are capped and sanitized', async () => {
    const m = createMemoryMediaAdapter({ initial: [asset(1)], measure: false });
    const list = vi.spyOn(m, 'list');
    const { proxy } = wire(m);
    const page = await proxy.list({ query: 'x'.repeat(500), cursor: 'c'.repeat(5000), limit: 9999 });
    expect(list.mock.calls[0][0]).toMatchObject({ query: 'x'.repeat(200), type: 'image', limit: 100 });
    expect(list.mock.calls[0][0].cursor).toHaveLength(2048);
    expect(page.items).toEqual([]);
    const prog: number[] = [];
    const a = await proxy.upload(png('h.png', 30), { onProgress: (l) => prog.push(l) });
    expect(a.name).toBe('h.png');
    expect(prog.at(-1)).toBe(30);
    await proxy.update!(a.id, { alt: 'Alt' });
    expect(m.assets[0].alt).toBe('Alt');
    await proxy.delete!(a.id);
    expect(m.assets.map((x) => x.id)).toEqual(['a1']);
  });

  it('the host re-checks files (type / size) and adapter errors cross as a code only', async () => {
    const m: MediaAdapter = { list: async () => { throw Object.assign(new Error('secret server detail'), { code: 'forbidden' }); }, upload: async () => asset(1) };
    const upload = vi.spyOn(m, 'upload');
    const { proxy } = wire(m, 20);
    await expect(proxy.list({})).rejects.toMatchObject({ code: 'forbidden', message: 'forbidden' });
    await expect(proxy.upload(new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }), {})).rejects.toMatchObject({ code: 'failed' });
    await expect(proxy.upload(png('big.png', 50), {})).rejects.toMatchObject({ code: 'failed' });
    expect(upload).not.toHaveBeenCalled();
    expect(proxy.delete).toBeUndefined(); // capability not announced
  });

  it('the host caps concurrent frame uploads: 4 run, 16 wait, the rest get rate_limited (issue #69)', async () => {
    let active = 0;
    let peak = 0;
    const release: (() => void)[] = [];
    const m: MediaAdapter = { list: async () => ({ items: [] }), upload: (f) => new Promise((res) => { active++; peak = Math.max(peak, active); release.push(() => { active--; res(asset(release.length, { name: f.name })); }); }) };
    const { host } = wire(m);
    const calls = Array.from({ length: 300 }, (_, i) => host.handle('media:upload', { opId: `op${i}`, file: png(`p${i}.png`) }) as Promise<Record<string, unknown>>);
    await tick();
    expect(peak).toBe(4);
    const refused = (await Promise.all(calls.slice(20))).filter((r) => r.error === 'rate_limited');
    expect(refused).toHaveLength(280);
    // the waiting ones run as slots free up
    for (let i = 0; i < 20; i++) { release[i](); await tick(); }
    const ok = await Promise.all(calls.slice(0, 20));
    expect(ok.every((r) => r.asset)).toBe(true);
    expect(peak).toBe(4);
    // an aborted waiter leaves the queue
    const a = Array.from({ length: 6 }, (_, i) => host.handle('media:upload', { opId: `q${i}`, file: png() }) as Promise<Record<string, unknown>>);
    await tick();
    await host.handle('media:abort', { opId: 'q5' });
    expect(await a[5]).toEqual({ error: 'aborted' });
    host.destroy();
  });

  it('cancellation reaches the host adapter', async () => {
    let sig: AbortSignal | undefined;
    const m: MediaAdapter = { list: async () => ({ items: [] }), upload: (_f, o) => new Promise((_, rej) => { sig = o.signal; o.signal?.addEventListener('abort', () => rej(new MediaError('aborted'))); }) };
    const { proxy } = wire(m);
    const ac = new AbortController();
    const p = proxy.upload(png(), { signal: ac.signal });
    await tick();
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    expect(sig!.aborted).toBe(true);
  });

  it('an asset with an unsafe URL from the host is refused', async () => {
    const m: MediaAdapter = { list: async () => ({ items: [{ id: 'x', url: 'javascript:alert(1)', name: 'x' } as MediaAsset] }), upload: async () => ({ id: 'y', url: 'data:text/html,<script>', name: 'y' }) };
    const { proxy } = wire(m);
    expect((await proxy.list({})).items).toEqual([]);
    await expect(proxy.upload(png(), {})).rejects.toMatchObject({ code: 'failed' });
  });
});

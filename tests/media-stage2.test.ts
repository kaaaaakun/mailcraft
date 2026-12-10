/**
 * Media stage 2 (docs/requirements/image-storage.md F12 / F13) and the PR #79 review leftovers (issue #69):
 * ImageBlock.assetId, onSelectImage (inline + over postMessage), merge-tag syntaxes, one announcement channel,
 * destroyed guard, failed background uploads kept until dismissed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createMemoryMediaAdapter, designJsonSchema, MediaError, normalizeDesign, renderHtml, renderPlainText, sanitizeAsset, validateDesign, type EditorInstance, type MediaAdapter, type MediaAsset } from '../src';
import { cleanAssetId, hasMergeTag } from '../src/editor/media';
import { hostKeptFocus, sanitizeSelection, type SelectImageContext } from '../src/editor/select-image';
import { createSelectHost, createSelectProxy, SELECT_HOST_METHODS } from '../src/embed/select-proxy';
import { HOST_METHODS } from '../src/embed/frame';
import type { Design, ImageBlock } from '../src/core/types';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const asset = (i: number, extra: Partial<MediaAsset> = {}): MediaAsset => ({ id: `a${i}`, url: `https://cdn.example/${i}.png`, name: `photo-${i}.png`, width: 300, height: 200, ...extra });
const png = (name = 'new.png') => new File([new Uint8Array(10)], name, { type: 'image/png' });
const pad = { top: 0, right: 0, bottom: 0, left: 0 };

function design(img: Partial<ImageBlock> = {}): Design {
  return {
    version: 1,
    body: { backgroundColor: '#ffffff', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', textColor: '#000000', linkColor: '#0000ff', padding: pad, preheader: '' },
    rows: [{ id: 'r1', ratios: [1], backgroundColor: '', padding: pad, stackOnMobile: true, columns: [{ id: 'c1', blocks: [
      { id: 'img', type: 'image', src: '', alt: '', href: '', widthPercent: 100, align: 'center', padding: pad, ...img },
    ] }] }],
  } as unknown as Design;
}

describe('ImageBlock.assetId (F12)', () => {
  it('optional: absent stays absent (same JSON as before), valid values round-trip, normalize is idempotent', () => {
    const plain = normalizeDesign(design({ src: 'https://cdn.example/1.png' }));
    expect('assetId' in plain.rows[0].columns[0].blocks[0]).toBe(false);
    const withId = normalizeDesign(design({ src: 'https://cdn.example/1.png', assetId: '1765000000000-AbC_d-123' }));
    expect((withId.rows[0].columns[0].blocks[0] as ImageBlock).assetId).toBe('1765000000000-AbC_d-123');
    expect(normalizeDesign(JSON.parse(JSON.stringify(withId)))).toEqual(withId);
    expect(validateDesign(withId).errors).toEqual([]);
  });
  it('invalid values are removed with a warning (type, length, control characters); empty is dropped silently', () => {
    for (const bad of [7, { x: 1 }, 'x'.repeat(201), 'a\nb', 'a\u0000', 'a\u202eb', 'a\u2066b']) {
      const r = validateDesign(design({ assetId: bad as never }));
      expect('assetId' in r.design!.rows[0].columns[0].blocks[0]).toBe(false);
      expect(r.errors.map((e) => e.path)).toContain('rows[0].columns[0].blocks[0].assetId');
    }
    const r = validateDesign(design({ assetId: '' }));
    expect(r.errors).toEqual([]);
    expect('assetId' in r.design!.rows[0].columns[0].blocks[0]).toBe(false);
  });
  it('never rendered: HTML and plain text are identical with and without it', () => {
    const a = design({ src: 'https://cdn.example/1.png', alt: 'A' });
    const b = design({ src: 'https://cdn.example/1.png', alt: 'A', assetId: 'secret-id-123' });
    expect(renderHtml(b)).toBe(renderHtml(a));
    expect(renderHtml(b)).not.toContain('secret-id-123');
    expect(renderPlainText(b)).toBe(renderPlainText(a));
  });
  it('in the JSON Schema of the image block, with a pattern matching the normalizer (no control / bidi characters)', () => {
    expect(JSON.stringify(designJsonSchema)).toContain('"assetId":{"type":"string","minLength":1,"maxLength":200');
    const find = (o: unknown): string | undefined => {
      if (!o || typeof o !== 'object') return undefined;
      const r = o as Record<string, unknown>;
      const a = (r.properties as Record<string, { pattern?: string }> | undefined)?.assetId;
      if (a?.pattern) return a.pattern;
      for (const v of Object.values(r)) { const f = find(v); if (f) return f; }
      return undefined;
    };
    const pattern = find(designJsonSchema);
    expect(pattern).toBeTruthy();
    const re = new RegExp(pattern!, 'u');
    for (const id of ['1765000000000-AbC_d-123', 'cms/42', '写真-1']) {
      expect(re.test(id)).toBe(true);
      expect(validateDesign(design({ assetId: id })).errors).toEqual([]);
    }
    for (const id of ['a\nb', 'a\u0000', 'a\u007f', 'a\u202eb', 'a\u2069b']) {
      expect(re.test(id)).toBe(false);
      expect(validateDesign(design({ assetId: id })).errors).not.toEqual([]);
    }
  });
  it('cleanAssetId (adapter / picker ids → assetId): ids with control / bidi characters or > 200 are not stored, never rewritten (review m3)', () => {
    expect(cleanAssetId('ok-1')).toBe('ok-1');
    expect(cleanAssetId('x'.repeat(200))).toBe('x'.repeat(200));
    // 'idx' and 'id\u0001x' must not end up as the same assetId
    for (const v of ['id\u0001x', 'a\u202eb', 'a\u2066c', 'a\u007f', 'x'.repeat(201), '', 7, null, undefined]) expect(cleanAssetId(v)).toBeUndefined();
    // whatever it returns, the normalizer keeps
    for (const raw of ['id\u0001x', 'a\u202eb', 'ok-1']) expect(validateDesign(design({ assetId: cleanAssetId(raw) })).errors).toEqual([]);
  });
});

describe('merge-tag syntaxes are not asset URLs (PR #79 review)', () => {
  it('{{ }}, {% %}, *|TAG|*, %%tag%% are detected; single braces, encoded braces and lone % / * are not', () => {
    for (const s of ['https://x/{{a}}.png', 'https://x/a}}', 'https://x/{% if x %}.png', 'https://x/*|FNAME|*.png', 'https://x/%%first_name%%.png']) {
      expect(hasMergeTag(s), s).toBe(true);
      expect(sanitizeAsset({ id: 'x', url: s, name: 'n' }), s).toBeNull();
    }
    for (const s of ['https://x/a{b}.png', 'https://x/%7B%7Ba%7D%7D.png', 'https://x/a%20b.png?q=50%25', 'https://x/a*b|c.png', 'https://x/%25%25.png']) {
      expect(hasMergeTag(s), s).toBe(false);
    }
  });
  it('linear on hostile input', () => {
    const t = performance.now();
    hasMergeTag('*|'.repeat(200_000));
    hasMergeTag('%%'.repeat(200_000) + ' ');
    hasMergeTag('*|' + 'a'.repeat(400_000));
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe('editor: assetId, onSelectImage and the library leftovers', () => {
  let el: HTMLElement;
  let ed: EditorInstance | null = null;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s);
  const qa = (s: string) => Array.from(el.querySelectorAll<HTMLElement>(s));
  const img = () => ed!.getDesign().rows[0].columns[0].blocks[0] as ImageBlock;
  beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => { ed?.destroy(); ed = null; });
  function mount(opts: Record<string, unknown> = {}, d = design()) {
    ed?.destroy();
    ed = createEditor(el, { design: d, locale: 'en', ...opts });
    q('.mc-canvas .mc-block[data-id="img"]')!.click();
  }
  const choose = () => q('.mc-panel [data-media-open]')!.click();

  it('choosing from the library stores the asset id; typing a URL removes it', async () => {
    mount({ media: createMemoryMediaAdapter({ initial: [asset(1)], measure: false }) });
    choose();
    await tick();
    qa('.mc-ml-item')[0].click();
    q('[data-ml="use"]')!.click();
    expect(img()).toMatchObject({ src: 'https://cdn.example/1.png', assetId: 'a1' });
    const url = qa('.mc-panel input[type=text]').find((i) => (i as HTMLInputElement).value === 'https://cdn.example/1.png') as HTMLInputElement;
    url.value = 'https://other.example/x.png';
    url.dispatchEvent(new Event('input', { bubbles: true }));
    url.dispatchEvent(new Event('change', { bubbles: true }));
    expect(img().src).toBe('https://other.example/x.png');
    expect('assetId' in img()).toBe(false);
  });

  it('a panel upload through the adapter stores the asset id with the URL (one undo step)', async () => {
    const m = createMemoryMediaAdapter({ measure: false });
    mount({ media: m });
    const input = q<HTMLInputElement>('.mc-panel input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [png('cat.png')] });
    input.dispatchEvent(new Event('change'));
    for (let i = 0; i < 100 && !m.assets.length; i++) await tick(10);
    await tick(10);
    expect(img().assetId).toBe(m.assets[0].id);
    expect(img().src).toBe(m.assets[0].url);
    ed!.undo();
    expect(img().src).toBe('');
    expect('assetId' in img()).toBe(false);
  });

  it('delete warns "in use" by assetId even when the stored URL changed (CDN move)', async () => {
    mount({ media: createMemoryMediaAdapter({ initial: [asset(1, { url: 'https://new-cdn.example/1.png' })], measure: false }) }, design({ src: 'https://old-cdn.example/1.png', assetId: 'a1' }));
    choose();
    await tick();
    qa('.mc-ml-item')[0].click();
    q('[data-ml="delete"]')!.click();
    expect(q('.mc-ml-confirm')!.textContent).toContain('used in this email');
  });

  it('onSelectImage: offered without media, gets the block context, its answer is applied as one undo step', async () => {
    const seen: SelectImageContext[] = [];
    const onSelectImage = vi.fn(async (c: SelectImageContext) => { seen.push(c); return { src: 'https://cms.example/p.jpg', alt: ' Product ', width: 300, assetId: 'cms-42' }; });
    mount({ onSelectImage }, design({ src: 'https://cdn.example/old.png', alt: 'old', assetId: 'old-id' }));
    expect(q('.mc-panel [data-media-open]')).not.toBeNull();
    choose();
    await tick();
    expect(seen[0]).toMatchObject({ blockId: 'img', src: 'https://cdn.example/old.png', alt: 'old', assetId: 'old-id', columnWidth: 600 });
    expect(seen[0].signal).toBeInstanceOf(AbortSignal);
    expect(img()).toMatchObject({ src: 'https://cms.example/p.jpg', alt: 'Product', widthPercent: 50, assetId: 'cms-42' });
    expect(ed!.getHistory().entries.at(-1)!.label).toBe('Choose image');
    expect(q('.mc-ml')).toBeNull(); // the built-in dialog is not used
    ed!.undo();
    expect(img()).toMatchObject({ src: 'https://cdn.example/old.png', assetId: 'old-id' });
  });

  it('onSelectImage wins over media; null = cancel; an unsafe answer is refused with a notice; no assetId clears it', async () => {
    const answers: unknown[] = [null, { src: 'javascript:alert(1)' }, { src: 'https://x.example/a.png' }];
    const onSelectImage = vi.fn(async () => answers.shift() as never);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    mount({ onSelectImage, media: createMemoryMediaAdapter() }, design({ src: 'https://cdn.example/1.png', assetId: 'a1' }));
    choose(); await tick();
    expect(img()).toMatchObject({ src: 'https://cdn.example/1.png', assetId: 'a1' });
    expect(q('.mc-ml')).toBeNull();
    choose(); await tick();
    expect(img().src).toBe('https://cdn.example/1.png');
    expect(q('.mc-notices')!.textContent).toContain('The selected image could not be used.');
    choose(); await tick();
    expect(img().src).toBe('https://x.example/a.png');
    expect('assetId' in img()).toBe(false);
    err.mockRestore();
  });

  it('the empty image placeholder opens the host picker too; destroy aborts a pending pick', async () => {
    let ctx!: SelectImageContext;
    mount({ onSelectImage: (c: SelectImageContext) => { ctx = c; return new Promise(() => {}); } });
    q('.mc-canvas [data-media-open]')!.click();
    await tick();
    expect(ctx.blockId).toBe('img');
    ed!.destroy(); ed = null;
    expect(ctx.signal.aborted).toBe(true);
  });

  it('an adapter id with control / bidi characters is not stored as assetId, and the saved design reloads without errors (review m3)', async () => {
    mount({ media: createMemoryMediaAdapter({ initial: [asset(1, { id: 'id\u0001\u202ex' })], measure: false }) });
    choose();
    await tick();
    qa('.mc-ml-item')[0].click();
    q('[data-ml="use"]')!.click();
    expect(img().src).toBe('https://cdn.example/1.png');
    expect('assetId' in img()).toBe(false);
    expect(validateDesign(JSON.parse(JSON.stringify(ed!.getDesign()))).errors).toEqual([]);
    // still counted as "in use" by the library (by URL)
    choose();
    await tick();
    qa('.mc-ml-item')[0].click();
    q('[data-ml="delete"]')!.click();
    expect(q('.mc-ml-confirm')!.textContent).toContain('used in this email');
  });

  it('focus returns to the trigger when the host picker left it on body (pick, cancel, failure); focus moved elsewhere on purpose stays (review m2)', async () => {
    const answers: unknown[] = [{ src: 'https://x.example/a.png' }, null, { src: 'javascript:1' }];
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    mount({ onSelectImage: async () => { (document.activeElement as HTMLElement | null)?.blur(); return answers.shift() as never; } });
    for (let i = 0; i < 3; i++) {
      const btn = q<HTMLButtonElement>('.mc-panel [data-media-open]')!;
      btn.focus();
      btn.click();
      await tick();
      const active = document.activeElement as HTMLElement;
      expect(el.contains(active)).toBe(true);
      expect(active.matches('.mc-panel [data-media-open]')).toBe(true); // the (possibly re-rendered) trigger
    }
    // the picker hid its overlay with display:none (or removed it) while its button kept the focus: restored
    for (const hide of ['display', 'remove', 'hidden'] as const) {
      const overlay = document.createElement('div');
      const okBtn = document.createElement('button');
      overlay.append(okBtn);
      document.body.append(overlay);
      mount({ onSelectImage: async () => {
        okBtn.focus();
        if (hide === 'display') overlay.style.display = 'none'; else if (hide === 'hidden') overlay.hidden = true; else overlay.remove();
        return null;
      } });
      q<HTMLButtonElement>('.mc-panel [data-media-open]')!.focus();
      q<HTMLButtonElement>('.mc-panel [data-media-open]')!.click();
      await tick();
      expect(document.activeElement!.matches('.mc-panel [data-media-open]'), hide).toBe(true);
      overlay.remove();
    }
    // a picker that fades out: its button is still shown when it answers, hidden / inert a moment later → restored
    for (const later of ['display', 'inert'] as const) {
      const overlay = document.createElement('div');
      const okBtn = document.createElement('button');
      overlay.append(okBtn);
      document.body.append(overlay);
      mount({ onSelectImage: async () => {
        okBtn.focus();
        setTimeout(() => { if (later === 'display') overlay.style.display = 'none'; else overlay.setAttribute('inert', ''); }, 120);
        return null;
      } });
      q<HTMLButtonElement>('.mc-panel [data-media-open]')!.focus();
      q<HTMLButtonElement>('.mc-panel [data-media-open]')!.click();
      await tick(20);
      expect(document.activeElement, later).toBe(okBtn); // not yet: the picker still shows it
      await tick(330);
      expect(document.activeElement!.matches('.mc-panel [data-media-open]'), later).toBe(true);
      overlay.remove();
    }
    // a transparent (or off-screen) element keeps its focus: skip links, visually hidden controls
    {
      const skip = document.createElement('a');
      skip.href = '#main'; skip.textContent = 'Skip'; skip.style.opacity = '0';
      document.body.append(skip);
      mount({ onSelectImage: async () => { skip.focus(); return null; } });
      q<HTMLButtonElement>('.mc-panel [data-media-open]')!.click();
      await tick(350);
      expect(document.activeElement).toBe(skip);
      skip.remove();
    }
    // the host moved focus to one of its own fields: not stolen back
    const field = document.createElement('input');
    document.body.append(field);
    mount({ onSelectImage: async () => { field.focus(); return { src: 'https://x.example/b.png' }; } });
    q<HTMLButtonElement>('.mc-panel [data-media-open]')!.focus();
    q<HTMLButtonElement>('.mc-panel [data-media-open]')!.click();
    await tick();
    expect(img().src).toBe('https://x.example/b.png');
    expect(document.activeElement).toBe(field);
    // a picker that moved focus somewhere inside the editor on purpose is left alone
    mount({ onSelectImage: async () => { q('.mc-canvas .mc-block[data-id="img"]')!.focus(); return null; } });
    q<HTMLButtonElement>('.mc-panel [data-media-open]')!.click();
    await tick();
    expect(document.activeElement!.matches('.mc-canvas .mc-block[data-id="img"]')).toBe(true);
    err.mockRestore();
  });

  it('sanitizeSelection: src required and safe, alt capped, width positive, assetId bounded', () => {
    expect(sanitizeSelection(null)).toBeNull();
    expect(sanitizeSelection(undefined)).toBeNull();
    for (const bad of [{}, { src: '' }, { src: 'data:text/html,x' }, { src: 7 }, 'https://x/a.png', [1]]) expect(() => sanitizeSelection(bad)).toThrow(TypeError);
    expect(sanitizeSelection({ src: ' {{hero_url}} ', alt: 'a'.repeat(2000), width: -3, assetId: 'x'.repeat(201), extra: 1 })).toEqual({ src: '{{hero_url}}', alt: 'a'.repeat(1000) });
    expect(sanitizeSelection({ src: '/img/a.png', width: 320.6, assetId: 'id-1' })).toEqual({ src: '/img/a.png', width: 321, assetId: 'id-1' });
    expect(sanitizeSelection({ src: '/a.png', assetId: 'cms\u202e-1' })).toEqual({ src: '/a.png' });
  });

  // ---- PR #79 leftovers
  /** An adapter whose uploads the test settles by hand; `ignoreAbort` models an adapter that does not honor the signal. */
  function manual(ignoreAbort = false) {
    const pending: { name: string; ok(): void; fail(): void }[] = [];
    const m: MediaAdapter = {
      list: async () => ({ items: [] }),
      upload: (file, o) => new Promise<MediaAsset>((res, rej) => {
        if (!ignoreAbort) o.signal?.addEventListener('abort', () => rej(new MediaError('aborted')));
        pending.push({ name: file.name, ok: () => res(asset(pending.length + 100, { name: file.name })), fail: () => rej(new MediaError('forbidden')) });
      }),
    };
    return { m, pending };
  }
  async function uploadInDialog(files: File[]) {
    choose();
    await tick();
    const input = q<HTMLInputElement>('.mc-ml input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: files });
    input.dispatchEvent(new Event('change'));
    await tick();
  }

  it('one announcement channel: background results and "uploads continue" go to the status notice, not also to the live region', async () => {
    const { m, pending } = manual();
    mount({ media: m });
    await uploadInDialog([png('one.png'), png('two.png')]);
    const live = q('.mc-live')!;
    live.textContent = '';
    q('[data-ml="close"]')!.click();
    expect(q('.mc-notice[role="status"]')!.textContent).toContain('Uploads continue in the background (2)');
    expect(live.textContent).not.toContain('Uploads continue');
    pending[0].ok(); pending[1].ok();
    await tick(350);
    expect(q('.mc-notice[role="status"]')!.textContent).toMatch(/one\.png.*two\.png/s);
    expect(live.textContent).toBe('');
  });

  it('a failure while closed stays as an error tile on reopen until dismissed', async () => {
    const { m, pending } = manual();
    mount({ media: m });
    await uploadInDialog([png('bad.png')]);
    q('[data-ml="close"]')!.click();
    pending[0].fail();
    await tick(350);
    expect(q('.mc-notice[role="alert"]')).not.toBeNull();
    choose(); await tick();
    const tile = q('.mc-ml-up.mc-ml-up-err')!;
    expect(tile.textContent).toMatch(/permission|sign in|access/i);
    // still there after another close / reopen
    q('[data-ml="close"]')!.click();
    choose(); await tick();
    q('.mc-ml-up-err [data-ml="dismiss"]')!.click();
    expect(q('.mc-ml-up')).toBeNull();
    q('[data-ml="close"]')!.click();
    choose(); await tick();
    expect(q('.mc-ml-up')).toBeNull();
  });

  it('an adapter that ignores abort and finishes after destroy leaves no notice or timer behind', async () => {
    const { m, pending } = manual(true);
    mount({ media: m });
    await uploadInDialog([png('late.png')]);
    const notices = q('.mc-notices')!;
    q('[data-ml="close"]')!.click();
    notices.replaceChildren();
    vi.useFakeTimers();
    try {
      ed!.destroy(); ed = null;
      pending[0].ok();
      await vi.advanceTimersByTimeAsync(1000);
      expect(notices.textContent).toBe('');
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe('onSelectImage over postMessage', () => {
  function wire(hook: Parameters<typeof createSelectHost>[0]) {
    const host = createSelectHost(hook);
    const calls: [string, Record<string, unknown>][] = [];
    const peer = { request: <T>(method: string, params: Record<string, unknown> = {}) => { calls.push([method, params]); return host.handle(method, params) as Promise<T>; } };
    return { host, calls, hook: createSelectProxy(peer) };
  }
  const ctx = (signal = new AbortController().signal): SelectImageContext => ({ blockId: 'img', src: 'https://a/b.png', alt: 'x', assetId: 'id1', columnWidth: 300, signal });

  it('allow-listed host methods', () => {
    for (const m of SELECT_HOST_METHODS) expect(HOST_METHODS).toContain(m);
  });
  it('the host picker runs in the host with the context; only the sanitized answer crosses back', async () => {
    const seen: SelectImageContext[] = [];
    const { hook } = wire(async (c) => { seen.push(c); return { src: 'https://cms/p.png', alt: 'P', width: 100, assetId: 'c1', onload: 'x' } as never; });
    expect(await hook(ctx())).toEqual({ src: 'https://cms/p.png', alt: 'P', width: 100, assetId: 'c1' });
    expect(seen[0]).toMatchObject({ blockId: 'img', src: 'https://a/b.png', alt: 'x', assetId: 'id1', columnWidth: 300 });
  });
  it('cancel → null; an unsafe answer or a throwing picker → error in the frame (generic)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await wire(async () => null).hook(ctx())).toBeNull();
    await expect(wire(async () => ({ src: 'javascript:1' })).hook(ctx())).rejects.toThrow();
    await expect(wire(async () => { throw new Error('secret host detail'); }).hook(ctx())).rejects.toThrow('image picker failed');
    err.mockRestore();
  });
  it('the frame takes the focus back only when the host left it on body or the iframe, not from a host field (review m2)', async () => {
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {});
    (document.activeElement as HTMLElement | null)?.blur();
    await wire(async () => null).hook(ctx());
    await wire(async () => ({ src: 'https://cms/p.png' })).hook(ctx());
    expect(focus).toHaveBeenCalledTimes(2);
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const host = createSelectHost(async () => { frame.focus(); return null; }, () => frame);
    expect(await host.handle('image:select', { opId: 'a1' })).toEqual({ selection: null, refocus: document.activeElement === frame });
    // a hidden picker button that kept the focus counts as "no focus"
    const overlay = document.createElement('div');
    const okBtn = document.createElement('button');
    overlay.append(okBtn);
    document.body.append(overlay);
    await wire(async () => { okBtn.focus(); overlay.style.display = 'none'; return null; }).hook(ctx());
    expect(focus).toHaveBeenCalledTimes(3);
    overlay.remove();
    const field = document.createElement('input');
    document.body.append(field);
    const w = wire(async () => { field.focus(); return { src: 'https://cms/p.png' }; });
    const sig = new AbortController().signal;
    await w.hook(ctx(sig));
    expect(document.activeElement).toBe(field);
    expect(focus).toHaveBeenCalledTimes(3); // not again
    expect(hostKeptFocus.has(sig)).toBe(true); // …and the frame's own restore stands down
    // the host's picker fades out: answered while still shown, hidden 100 ms later → the frame may take focus back
    const fade = document.createElement('div');
    const fadeBtn = document.createElement('button');
    fade.append(fadeBtn);
    document.body.append(fade);
    const sig2 = new AbortController().signal;
    await wire(async () => { fadeBtn.focus(); setTimeout(() => { fade.style.display = 'none'; }, 100); return null; }).hook(ctx(sig2));
    expect(focus).toHaveBeenCalledTimes(4);
    expect(hostKeptFocus.has(sig2)).toBe(false);
    fade.remove();
    frame.remove(); field.remove();
    focus.mockRestore();
  });
  it('a hostile frame cannot inject oversized values; the frame aborting reaches the host picker', async () => {
    let got!: SelectImageContext;
    const w = wire((c) => { got = c; return new Promise((r) => c.signal.addEventListener('abort', () => r(null))); });
    const ac = new AbortController();
    const p = w.hook({ ...ctx(ac.signal), src: 'x'.repeat(2_000_000), alt: 'a'.repeat(5000), columnWidth: 1e9 });
    await tick();
    expect(got.src.length).toBe(1_000_000);
    expect(got.alt.length).toBe(1000);
    expect(got.columnWidth).toBe(10_000);
    ac.abort();
    expect(await p).toBeNull();
    expect(got.signal.aborted).toBe(true);
    expect(w.calls.map((c) => c[0])).toEqual(['image:select', 'image:select-abort']);
    await expect(w.host.handle('image:select', { opId: '../bad' })).rejects.toThrow();
  });
});

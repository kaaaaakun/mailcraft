/**
 * Image editing lite (ROADMAP 5-5): geometry (crop / aspect / focal / keyboard / export size) and the dialog in the
 * editor. jsdom has no canvas / createImageBitmap: they are stubbed here (a recording 2d context, toBlob returning a
 * blob whose size we control). The real pixels are checked in the browser by tests/e2e/image-edit-real.mjs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createMemoryMediaAdapter, type EditorInstance, type MediaAsset } from '../src';
import { blobHeaderSize, canEditSrc, editedName, headerSize, MAX_SOURCE_BYTES } from '../src/editor/image-edit';
import { ASPECTS, applyAspect, fitAspect, keyStep, moveRect, outputSize, resizeRect, rotateBy, rotatedSize, shrinkStep, MIN_CROP } from '../src/editor/image-edit-geometry';
import type { Design, ImageBlock } from '../src/core/types';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (!cond()) { if (Date.now() > end) throw new Error('condition not met in time'); await tick(5); }
}
const pad = { top: 0, right: 0, bottom: 0, left: 0 };
function design(img: Partial<ImageBlock> = {}): Design {
  return {
    version: 1,
    body: { backgroundColor: '#ffffff', contentBackgroundColor: '#ffffff', contentWidth: 600, fontFamily: 'Arial, sans-serif', textColor: '#000000', linkColor: '#0000ff', padding: pad, preheader: '' },
    rows: [{ id: 'r1', ratios: [1], backgroundColor: '', padding: pad, stackOnMobile: true, columns: [{ id: 'c1', blocks: [
      { id: 'img', type: 'image', src: 'https://cdn.example/photo.jpg', alt: 'Photo', href: '', widthPercent: 100, align: 'center', padding: pad, ...img },
    ] }] }],
  } as unknown as Design;
}

describe('geometry', () => {
  const img = { w: 1600, h: 900 };
  it('aspect presets fit the largest rectangle, centred on the focal point within the edges', () => {
    expect(ASPECTS.map((a) => a.key)).toEqual(['free', '1:1', '16:9', '4:3', '3:2']);
    expect(fitAspect(img, null)).toEqual({ x: 0, y: 0, w: 1600, h: 900 });
    expect(fitAspect(img, 1)).toEqual({ x: 350, y: 0, w: 900, h: 900 });
    expect(fitAspect(img, 16 / 9)).toEqual({ x: 0, y: 0, w: 1600, h: 900 });
    expect(fitAspect(img, 4 / 3)).toEqual({ x: 200, y: 0, w: 1200, h: 900 });
    expect(fitAspect(img, 1, { x: 0.9, y: 0.5 })).toEqual({ x: 700, y: 0, w: 900, h: 900 }); // clamped at the right edge
    expect(fitAspect(img, 1, { x: 0.1, y: 0.5 })).toEqual({ x: 0, y: 0, w: 900, h: 900 });
    expect(fitAspect({ w: 900, h: 1600 }, 3 / 2, { x: 0.5, y: 0.2 })).toEqual({ x: 0, y: 20, w: 900, h: 600 });
  });
  it('changing the ratio keeps the centre; moves stay inside the image', () => {
    const r = applyAspect({ x: 100, y: 100, w: 400, h: 200 }, img, 1);
    expect(r.w).toBe(r.h);
    expect(r.x + r.w / 2).toBe(300);
    expect(moveRect({ x: 10, y: 10, w: 100, h: 100 }, -50, 9999, img)).toEqual({ x: 0, y: 800, w: 100, h: 100 });
  });
  it('corner resize keeps the opposite corner, respects the ratio, the edges and the minimum', () => {
    const r = { x: 100, y: 100, w: 400, h: 300 };
    expect(resizeRect(r, 'se', 100, 50, img, null)).toEqual({ x: 100, y: 100, w: 500, h: 350 });
    expect(resizeRect(r, 'nw', -50, -50, img, null)).toEqual({ x: 50, y: 50, w: 450, h: 350 });
    const sq = resizeRect({ x: 100, y: 100, w: 300, h: 300 }, 'se', 100, 0, img, 1);
    expect(sq).toEqual({ x: 100, y: 100, w: 400, h: 400 });
    expect(resizeRect(r, 'se', 99999, 99999, img, null)).toEqual({ x: 100, y: 100, w: 1500, h: 800 });
    const tiny = resizeRect(r, 'se', -99999, -99999, img, null);
    expect([tiny.w, tiny.h]).toEqual([MIN_CROP, MIN_CROP]);
    const ratioEdge = resizeRect({ x: 1000, y: 100, w: 300, h: 300 }, 'ne', 9999, 0, img, 1);
    expect(ratioEdge.x + ratioEdge.w).toBeLessThanOrEqual(1600);
    expect(ratioEdge.w).toBe(ratioEdge.h);
    expect(ratioEdge.y).toBeGreaterThanOrEqual(0);
  });
  it('rotation, keyboard steps, export size (never upscaled; 2x when there are pixels), shrink steps', () => {
    expect(rotateBy(0, -90)).toBe(270);
    expect(rotateBy(270, 90)).toBe(0);
    expect(rotatedSize({ w: 4, h: 3 }, 90)).toEqual({ w: 3, h: 4 });
    expect(keyStep(1600, false)).toBe(16);
    expect(keyStep(1600, true)).toBe(160);
    expect(keyStep(20, false)).toBe(1);
    expect(outputSize({ w: 1600, h: 900 }, 600, true)).toEqual({ width: 1200, height: 675, displayWidth: 600 });
    expect(outputSize({ w: 1600, h: 900 }, 600, false)).toEqual({ width: 600, height: 338, displayWidth: 600 });
    expect(outputSize({ w: 800, h: 400 }, 600, true)).toEqual({ width: 800, height: 400, displayWidth: 600 });
    expect(outputSize({ w: 300, h: 300 }, 600, true)).toEqual({ width: 300, height: 300, displayWidth: 300 });
    expect(shrinkStep('image/jpeg', 0.85, 1)).toEqual({ quality: 0.7, scale: 1 });
    expect(shrinkStep('image/jpeg', 0.55, 1)).toEqual({ quality: 0.55, scale: 0.8 });
    expect(shrinkStep('image/png', 1, 1)).toEqual({ quality: 1, scale: 0.8 });
    expect(shrinkStep('image/png', 1, 0.2)).toBeNull();
  });
  it('editable sources and the name of the edited copy', () => {
    for (const s of ['https://cdn.example/a.png', '/img/a.jpg', 'data:image/png;base64,AAAA', 'HTTP://X/a.gif']) expect(canEditSrc(s)).toBe(true);
    for (const s of ['', undefined, '{{hero}}', 'https://x/{{id}}.png', '*|IMG|*', 'javascript:alert(1)', 'data:image/svg+xml;base64,AA', '//evil.example/a.png', 'blob:https://x/1']) expect(canEditSrc(s)).toBe(false);
    expect(editedName('https://cdn.example/path/My%20Photo.JPG?x=1', 'image/jpeg')).toBe('My Photo-edited.jpg');
    expect(editedName('https://cdn.example/a-edited.png', 'image/png')).toBe('a-edited.png');
    expect(editedName('data:image/png;base64,AA', 'image/webp')).toBe('image-edited.webp');
    expect(editedName('https://x/%E2%80%AEgnp.exe', 'image/png')).toBe('gnp-edited.png');
    expect(editedName('https://cdn.example/8203-abc.jpeg', 'image/jpeg', 'Beach 2026.JPG')).toBe('Beach 2026-edited.jpg');
    // bidi marks (LRM / RLM / ALM), line / paragraph separators; at most 80 code points, never half a surrogate pair
    expect(editedName('', 'image/png', 'a\u200eb\u200fc\u061cd\u2028e\u2029f\u202eg\u2067h')).toBe('abcdefgh-edited.png');
    const emoji = editedName('', 'image/png', 'x' + '😀'.repeat(100));
    expect(Array.from(emoji.replace('-edited.png', ''))).toHaveLength(80);
    expect(emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });

  it('JPEG: the frame header is found after any amount of APPn data (5 × 64 KB APP2, issue #106)', async () => {
    const app2 = (n: number) => { const seg = new Uint8Array(n + 4); seg.set([0xff, 0xe2, ((n + 2) >> 8) & 255, (n + 2) & 255]); return seg; };
    const sof = new Uint8Array([0xff, 0xc0, 0, 17, 8, 0x3e, 0x80, 0x3e, 0x80, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const parts = [new Uint8Array([0xff, 0xd8]), ...Array.from({ length: 5 }, () => app2(65533)), sof, new Uint8Array([0xff, 0xda, 0, 2])];
    const blob = new Blob(parts, { type: 'image/jpeg' });
    expect(blob.size).toBeGreaterThan(256 * 1024);
    expect(await blobHeaderSize(blob)).toEqual({ w: 16000, h: 16000 });
    // the other formats still read their header; a chain without a frame header gives null
    const png = new Uint8Array(32); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 10, 0, 0, 0, 20]);
    expect(await blobHeaderSize(new Blob([png]))).toEqual({ w: 10, h: 20 });
    expect(await blobHeaderSize(new Blob([new Uint8Array([0xff, 0xd8]), app2(100), new Uint8Array([0xff, 0xd9])]))).toBeNull();
    expect(await blobHeaderSize(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 1])]))).toBeNull();
  });

  it('JPEG walk: fill-byte runs, RST floods and empty APPn are cheap; no frame header (cap, end, scan first) → null', async () => {
    const SOF = [0xff, 0xc0, 0, 17, 8, 0x3e, 0x80, 0x3e, 0x80, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const jpeg = (...parts: number[][]) => new Blob([new Uint8Array([0xff, 0xd8, ...parts.flat()])]);
    const big = { w: 16000, h: 16000 };
    // 5000 fill bytes / 5000 RST markers / 5000 empty APP1 segments before the frame header: still found
    expect(await blobHeaderSize(jpeg(Array<number>(5000).fill(0xff), SOF))).toEqual(big);
    expect(await blobHeaderSize(jpeg(Array.from({ length: 5000 }, () => [0xff, 0xd0]).flat(), SOF))).toEqual(big);
    expect(await blobHeaderSize(jpeg(Array.from({ length: 5000 }, () => [0xff, 0xe1, 0, 2]).flat(), SOF))).toEqual(big);
    // fail closed: too many markers (the cap), the end of the file, a scan before any frame header
    expect(await blobHeaderSize(jpeg(Array.from({ length: 70000 }, () => [0xff, 0xd0]).flat(), SOF))).toBeNull();
    expect(await blobHeaderSize(jpeg([0xff, 0xe1, 0, 4, 1, 2]))).toBeNull();
    expect(await blobHeaderSize(jpeg([0xff, 0xda, 0, 2], SOF))).toBeNull();
  });

  it('pixel size from the file header (PNG / GIF / JPEG / WebP), before any decoding', () => {
    const png = new Uint8Array(24); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x3e, 0x80, 0, 0, 0x3e, 0x80]);
    expect(headerSize(png)).toEqual({ w: 16000, h: 16000 });
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x1f, 0x20, 0x03]);
    expect(headerSize(gif)).toEqual({ w: 8000, h: 800 });
    // JPEG: SOI, an APP1 segment to skip, a fill byte, then SOF2 (progressive)
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 6, 1, 2, 3, 4, 0xff, 0xff, 0xc2, 0, 17, 8, 0x1b, 0x58, 0x2e, 0xe0, 3, 0, 0, 0, 0, 0, 0]);
    expect(headerSize(jpeg)).toEqual({ w: 12000, h: 7000 });
    expect(headerSize(new Uint8Array([0xff, 0xd8, 0xff, 0xc4, 0, 4, 0, 0, 0xff, 0xda, 0, 0, 0, 0]))).toBeNull(); // DHT then scan: no frame
    expect(headerSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 1, 0, 0, 0, 0, 0, 0]))).toBeNull(); // bad length
    const ascii = (x: string) => Array.from(x, (c) => c.charCodeAt(0));
    const riff = (kind: string, body: number[]) => { const b = new Uint8Array(30); b.set(ascii('RIFF')); b.set(ascii('WEBP'), 8); b.set(ascii(kind), 12); b.set(body, 20); return b; };
    expect(headerSize(riff('VP8X', [0, 0, 0, 0, 0x3f, 0x1f, 0, 0x3f, 0x1f, 0]))).toEqual({ w: 8000, h: 8000 });
    expect(headerSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x1f, 0x20, 0x03]))).toEqual({ w: 8000, h: 800 });
    const v = (8000 - 1) | ((800 - 1) << 14);
    expect(headerSize(riff('VP8L', [0x2f, v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]))).toEqual({ w: 8000, h: 800 });
    expect(headerSize(new Uint8Array(64))).toBeNull();
  });
});

// ---------------------------------------------------------------- the dialog in the editor
interface Ctx2d { calls: string[] }
function stubCanvas(opts: { sizeOf?: (w: number, h: number, type: string, q: number) => number } = {}) {
  const ctxs: Ctx2d[] = [];
  const blobs: { w: number; h: number; type: string; quality: number }[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const rec: Ctx2d = { calls: [] };
    ctxs.push(rec);
    const log = (n: string) => (...a: unknown[]) => { rec.calls.push(`${n}(${a.map((x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : typeof x)).join(',')})`); };
    return { fillRect: log('fillRect'), scale: log('scale'), translate: log('translate'), rotate: log('rotate'), drawImage: log('drawImage'), set fillStyle(v: string) { rec.calls.push(`fill=${v}`); }, imageSmoothingEnabled: true, imageSmoothingQuality: 'low' } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, type?: string, q?: number) {
    const t = type ?? 'image/png';
    blobs.push({ w: this.width, h: this.height, type: t, quality: q ?? 1 });
    const size = opts.sizeOf ? opts.sizeOf(this.width, this.height, t, q ?? 1) : 1000;
    setTimeout(() => cb(new Blob([new Uint8Array(size)], { type: t })), 0);
  });
  return { ctxs, blobs };
}
/** A file header with this pixel size (the editor reads it before decoding and refuses files without one). */
function fakeHeader(type: string, w: number, h: number): Uint8Array {
  const b = new Uint8Array(64);
  if (type === 'image/png') b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, w >> 8, w & 255, 0, 0, h >> 8, h & 255]);
  else if (type === 'image/gif') b.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, h & 255, h >> 8]);
  else if (type === 'image/webp') { b.set(Array.from('RIFF\0\0\0\0WEBPVP8X', (c) => c.charCodeAt(0))); b.set([0, 0, 0, 0, 0, 0, 0, 0, (w - 1) & 255, (w - 1) >> 8, 0, (h - 1) & 255, (h - 1) >> 8, 0], 16); }
  else { b.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3]); b.set([0xff, 0xda, 0, 2], 21); } // SOF0 (17 bytes), then the scan
  return b;
}
function stubSource(o: { width?: number; height?: number; type?: string; fail?: boolean; bytes?: Uint8Array; headers?: Record<string, string>; chunks?: number[] } = {}) {
  const bitmapCalls: unknown[] = [];
  const fetches: { url: string; init?: RequestInit }[] = [];
  const read: { chunks: number; cancelled: boolean } = { chunks: 0, cancelled: false };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    fetches.push({ url, init });
    if (o.fail) throw new TypeError('Failed to fetch (CORS)');
    const type = o.type ?? 'image/jpeg';
    const headers = new Headers({ 'content-type': type, ...o.headers });
    // a streamed body: `chunks` = sizes of the chunks (default: one chunk with `bytes`)
    const bytes = o.bytes ?? fakeHeader(type, o.width ?? 1600, o.height ?? 900);
    const sizes = o.chunks ?? [bytes.length];
    let i = 0;
    const body = {
      getReader: () => ({
        read: async () => {
          if (i >= sizes.length) return { done: true, value: undefined };
          read.chunks++;
          const n = sizes[i++];
          return { done: false, value: i === 1 && !o.chunks ? bytes : new Uint8Array(n) };
        },
        cancel: async () => { read.cancelled = true; },
      }),
      cancel: async () => { read.cancelled = true; },
    };
    return { ok: true, status: 200, headers, body } as unknown as Response; // jsdom's Blob: not a body Node's Response knows
  }));
  vi.stubGlobal('createImageBitmap', vi.fn(async (_b: Blob, opts: unknown) => { bitmapCalls.push(opts); return { width: o.width ?? 1600, height: o.height ?? 900, close: vi.fn() }; }));
  return { bitmapCalls, fetches, read };
}

describe('image editor dialog', () => {
  let el: HTMLElement;
  let ed: EditorInstance | null = null;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s);
  const qa = (s: string) => Array.from(el.querySelectorAll<HTMLElement>(s));
  const img = () => ed!.getDesign().rows[0].columns[0].blocks[0] as ImageBlock;
  beforeEach(() => { document.body.replaceChildren(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => { ed?.destroy(); ed = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  function mount(opts: Record<string, unknown> = {}, d = design()) {
    ed?.destroy();
    ed = createEditor(el, { design: d, locale: 'en', ...opts });
    q('.mc-canvas .mc-block[data-id="img"]')!.click();
  }
  const key = (target: HTMLElement, k: string, shift = false) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true, cancelable: true }));
  async function openEditor() {
    q<HTMLButtonElement>('.mc-panel [data-image-edit]')!.click();
    await until(() => !!q('[data-ie="apply"]') && !q<HTMLButtonElement>('[data-ie="apply"]')!.disabled).catch((e: unknown) => { throw new Error(`${String(e)}: ${q('.mc-ie')?.textContent ?? 'no dialog'}`); });
  }
  const cropLabel = () => q('[data-ie="crop"]')!.getAttribute('aria-label')!;

  it('"Edit image" is offered for editable sources only, and not with imageEditor: false', () => {
    mount();
    expect(q('.mc-panel [data-image-edit="img"]')).not.toBeNull();
    mount({}, design({ src: '{{hero_url}}' }));
    expect(q('.mc-panel [data-image-edit]')).toBeNull();
    mount({}, design({ src: '' }));
    expect(q('.mc-panel [data-image-edit]')).toBeNull();
    mount({ imageEditor: false });
    expect(q('.mc-panel [data-image-edit]')).toBeNull();
  });

  it('loads with CORS, no credentials, no referrer, EXIF orientation applied; keyboard crop and corner handles', async () => {
    stubCanvas();
    const s = stubSource();
    mount();
    await openEditor();
    expect(s.fetches[0].url).toBe('https://cdn.example/photo.jpg');
    expect(s.fetches[0].init).toMatchObject({ mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(s.bitmapCalls[0]).toEqual({ imageOrientation: 'from-image' });
    expect(q('[role="dialog"]')!.getAttribute('aria-modal')).toBe('true');
    const box = q('[data-ie="crop"]')!;
    expect(document.activeElement).toBe(box);
    expect(cropLabel()).toContain('1600 × 900 px');
    // 1:1 preset, then move with arrows (1 % / Shift 10 %)
    q<HTMLInputElement>('[data-aspect="1:1"]')!.click();
    expect(cropLabel()).toContain('900 × 900 px');
    const left0 = parseFloat(box.style.left);
    key(box, 'ArrowRight');
    expect(parseFloat(box.style.left)).toBeCloseTo(left0 + 1, 1);
    key(box, 'ArrowLeft', true);
    expect(parseFloat(box.style.left)).toBeCloseTo(left0 - 9, 1);
    // a corner handle resizes and keeps 1:1
    const se = q('[data-corner="se"]')!;
    key(se, 'ArrowLeft', true);
    expect(cropLabel()).toContain('740 × 740 px');
    // free: handles change one side
    q<HTMLInputElement>('[data-aspect="free"]')!.click();
    key(q('[data-corner="se"]')!, 'ArrowUp');
    expect(cropLabel()).toContain('740 × 731 px');
    // rotation swaps the sides and resets the crop
    q('[data-ie="rotate-right"]')!.click();
    expect(cropLabel()).toContain('900 × 1600 px');
    for (const c of ['nw', 'ne', 'sw', 'se']) expect(q(`[data-corner="${c}"]`)!.getAttribute('aria-label')).toMatch(/Resize from the .+ corner/);
  });

  it('apply: a new asset through the media adapter (original kept), size / format / width, one undo step', async () => {
    const { ctxs, blobs } = stubCanvas();
    stubSource();
    const original: MediaAsset = { id: 'orig', url: 'https://cdn.example/photo.jpg', name: 'photo.jpg' };
    const media = createMemoryMediaAdapter({ initial: [original], measure: false });
    mount({ media }, design({ assetId: 'orig', widthPercent: 50 }));
    await openEditor();
    expect(q('.mc-ie')!.textContent).toContain('the original stays unchanged');
    q<HTMLInputElement>('[data-aspect="16:9"]')!.click();
    q('[data-ie="rotate-left"]')!.click(); q('[data-ie="rotate-right"]')!.click(); // net 0
    expect((q('[data-ie="info"]')!.textContent)).toBe('Output: 600 × 338 px, shown at 300 px wide');
    // Wait: display width defaults to the block's (50 % of 600 = 300 px), 2x pixels → 600 px
    q('[data-ie="apply"]')!.click();
    await until(() => !q('.mc-ie'));
    expect(blobs.at(-1)).toEqual({ w: 600, h: 338, type: 'image/jpeg', quality: 0.85 });
    // the encoder painted white (JPEG has no alpha), then drew the crop
    expect(ctxs.at(-1)!.calls).toContain('fill=#ffffff');
    expect(ctxs.at(-1)!.calls.at(-1)).toBe('drawImage(object,0,0)');
    expect(media.assets.map((a) => a.name)).toEqual(['photo-edited.jpg', 'photo.jpg']);
    const created = media.assets[0];
    expect(img()).toMatchObject({ src: created.url, assetId: created.id, widthPercent: 50, alt: 'Photo' });
    expect(ed!.getHistory().entries.at(-1)!.label).toBe('Edit image');
    ed!.undo();
    expect(img()).toMatchObject({ src: 'https://cdn.example/photo.jpg', assetId: 'orig', widthPercent: 50 });
    // focus goes back to the "Edit image" button
    expect(document.activeElement!.matches('[data-image-edit="img"]')).toBe(true);
  });

  it('rotation is drawn into the export (90°: translate by the new width, rotate π/2)', async () => {
    const { ctxs } = stubCanvas();
    stubSource({ width: 400, height: 300, type: 'image/png' });
    mount();
    await openEditor();
    expect(q<HTMLSelectElement>('[data-ie="format"]')!.value).toBe('image/png'); // PNG stays PNG (transparency)
    q('[data-ie="rotate-right"]')!.click();
    q('[data-ie="apply"]')!.click();
    await until(() => !q('.mc-ie'));
    const calls = ctxs.at(-1)!.calls;
    expect(calls).not.toContain('fill=#ffffff');
    expect(calls.slice(-4)).toEqual(['translate(0,0)', 'translate(300,0)', 'rotate(1.571)', 'drawImage(object,0,0)']);
    expect(img().src).toMatch(/^data:image\/png;base64,/); // no media / imageUploader: a data URL
  });

  it('over maxImageBytes: lower quality, then smaller, else a clear error (nothing changes)', async () => {
    const { blobs } = stubCanvas({ sizeOf: (w, hh, _t, qq) => Math.round(w * hh * qq / 100) });
    stubSource();
    mount({ maxImageBytes: 2000 });
    await openEditor();
    q('[data-ie="apply"]')!.click();
    await until(() => !q('.mc-ie'));
    // 1200×675 at 0.85 / 0.7 / 0.55, then 80 % and 64 % of the size at 0.55: 768×432 is the first under 2,000 B
    expect(blobs.map((b) => [b.w, b.h, b.quality])).toEqual([[1200, 675, 0.85], [1200, 675, 0.7], [1200, 675, 0.55], [960, 540, 0.55], [768, 432, 0.55]]);
    // impossible: error, dialog stays, design unchanged
    stubCanvas({ sizeOf: () => 10_000_000 });
    q('.mc-canvas .mc-block[data-id="img"]')!.click();
    const before = img().src;
    await openEditor();
    q('[data-ie="apply"]')!.click();
    await until(() => !!q('.mc-ie-err p'));
    expect(q('.mc-ie-err')!.textContent).toContain('still larger than 2 KB');
    expect(img().src).toBe(before);
    expect(q<HTMLButtonElement>('[data-ie="apply"]')!.disabled).toBe(false);
  });

  it('a server without CORS: a clear message, nothing to apply; Esc closes and returns focus', async () => {
    stubCanvas();
    stubSource({ fail: true });
    mount();
    q<HTMLButtonElement>('.mc-panel [data-image-edit]')!.focus();
    q<HTMLButtonElement>('.mc-panel [data-image-edit]')!.click();
    await until(() => !!q('.mc-ie-err p'));
    expect(q('.mc-ie-err')!.textContent).toContain('does not allow it to be read (CORS)');
    expect(q<HTMLButtonElement>('[data-ie="apply"]')!.disabled).toBe(true);
    key(q('.mc-ie')!, 'Escape');
    expect(q('.mc-ie')).toBeNull();
    expect(document.activeElement!.matches('[data-image-edit="img"]')).toBe(true);
  });

  it('focal point: presets keep it in the picture; the marker moves with arrow keys', async () => {
    stubCanvas();
    stubSource();
    mount();
    await openEditor();
    const marker = q<HTMLButtonElement>('[data-ie="focal"]')!;
    expect(marker.hidden).toBe(true);
    q<HTMLInputElement>('[data-ie="focal-on"]')!.click();
    expect(marker.hidden).toBe(false);
    for (let i = 0; i < 20; i++) key(marker, 'ArrowRight', true); // all the way right
    expect(marker.getAttribute('aria-label')).toContain('100 %');
    q<HTMLInputElement>('[data-aspect="1:1"]')!.click();
    const box = q('[data-ie="crop"]')!;
    expect(parseFloat(box.style.left) + parseFloat(box.style.width)).toBeCloseTo(100, 1); // pushed to the right edge
  });

  it('WebP only with imageEditor: { webp: true }; the Media Library offers "Edit" for the selected asset', async () => {
    stubCanvas();
    stubSource();
    mount();
    await openEditor();
    expect(Array.from(q<HTMLSelectElement>('[data-ie="format"]')!.options).map((o) => o.value)).toEqual(['image/jpeg', 'image/png']);
    mount({ imageEditor: { webp: true } });
    await openEditor();
    expect(Array.from(q<HTMLSelectElement>('[data-ie="format"]')!.options).map((o) => o.value)).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    // from the library
    const media = createMemoryMediaAdapter({ initial: [{ id: 'lib1', url: 'https://cdn.example/lib1.jpg', name: 'lib1.jpg' }], measure: false });
    mount({ media });
    q<HTMLButtonElement>('.mc-panel [data-media-open]')!.click();
    await until(() => qa('.mc-ml-item').length === 1);
    qa('.mc-ml-item')[0].click();
    q<HTMLButtonElement>('[data-ml="edit"]')!.click();
    expect(q('.mc-ml:not(.mc-ie)')).toBeNull();
    await until(() => !!q('[data-ie="apply"]') && !q<HTMLButtonElement>('[data-ie="apply"]')!.disabled);
    q('[data-ie="apply"]')!.click();
    await until(() => !q('.mc-ie'));
    expect(media.assets.map((a) => a.name)).toEqual(['lib1-edited.jpg', 'lib1.jpg']);
    expect(img().src).toBe(media.assets[0].url);
  });

  it('a decompression bomb is refused from its header, before decoding; oversized bodies stop at the cap', async () => {
    stubCanvas();
    const png = new Uint8Array(64); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x3e, 0x80, 0, 0, 0x3e, 0x80]);
    let s = stubSource({ type: 'image/png', bytes: png });
    mount();
    q<HTMLButtonElement>('.mc-panel [data-image-edit]')!.click();
    await until(() => !!q('.mc-ie-err')?.textContent);
    expect(q('.mc-ie-err')!.textContent).toMatch(/too large/i);
    expect(s.bitmapCalls).toHaveLength(0); // never decoded
    // Content-Length over the cap: refused without reading the body
    q('[data-ie="cancel"]')!.click();
    vi.unstubAllGlobals();
    s = stubSource({ headers: { 'content-length': String(MAX_SOURCE_BYTES + 1) } });
    q<HTMLButtonElement>('.mc-panel [data-image-edit]')!.click();
    await until(() => !!q('.mc-ie-err')?.textContent);
    expect(q('.mc-ie-err')!.textContent).toMatch(/too large/i);
    expect(s.read.chunks).toBe(0);
    expect(s.read.cancelled).toBe(true);
    // no Content-Length: the stream is cancelled as soon as it passes the cap
    q('[data-ie="cancel"]')!.click();
    vi.unstubAllGlobals();
    const chunk = 8 * 1024 * 1024;
    s = stubSource({ chunks: Array<number>(20).fill(chunk) });
    q<HTMLButtonElement>('.mc-panel [data-image-edit]')!.click();
    await until(() => !!q('.mc-ie-err')?.textContent);
    expect(q('.mc-ie-err')!.textContent).toMatch(/too large/i);
    expect(s.read.chunks).toBe(Math.floor(MAX_SOURCE_BYTES / chunk) + 1);
    expect(s.read.cancelled).toBe(true);
    expect(s.bitmapCalls).toHaveLength(0);
  });

  it('a save that never finishes can be cancelled (Escape / × / Cancel / backdrop); nothing changes', async () => {
    stubCanvas();
    stubSource();
    let calls = 0;
    mount({ imageUploader: () => { calls++; return new Promise<string>(() => undefined); } });
    const before = img().src;
    for (const how of ['escape', 'x', 'cancel', 'backdrop'] as const) {
      await openEditor();
      q<HTMLButtonElement>('[data-ie="apply"]')!.focus();
      q('[data-ie="apply"]')!.click();
      await until(() => calls > 0 && q('.mc-ie-layer')!.getAttribute('aria-busy') === 'true' && q('.mc-ie [role="status"]')!.textContent.includes('Cancel stops it'));
      const n = calls;
      expect(document.activeElement!.getAttribute('data-ie')).toBe('cancel'); // not lost to <body> with the disabled Apply
      if (how === 'escape') key(document.activeElement as HTMLElement, 'Escape');
      else if (how === 'x') q('[data-ie="close"]')!.click();
      else if (how === 'cancel') q('[data-ie="cancel"]')!.click();
      else q('.mc-ie-layer .mc-ml-backdrop')!.click();
      expect(q('.mc-ie'), how).toBeNull();
      expect(qa('[inert]'), how).toHaveLength(0);
      expect(q('.mc-live')!.textContent).toContain('Nothing was changed');
      expect(calls).toBe(n);
      calls = 0;
    }
    expect(img().src).toBe(before);
    expect(ed!.getHistory().entries).toHaveLength(0);
  });

  it('cancel aborts the media adapter upload; a late result is ignored', async () => {
    stubCanvas();
    stubSource();
    let signal: AbortSignal | undefined;
    let finish: (a: MediaAsset) => void = () => undefined;
    const media = { list: async () => ({ items: [] }), upload: (_f: File, o: { signal?: AbortSignal }) => { signal = o.signal; return new Promise<MediaAsset>((res) => { finish = res; }); } };
    mount({ media });
    await openEditor();
    q('[data-ie="apply"]')!.click();
    await until(() => !!signal);
    key(q('[data-ie="crop"]')!, 'Escape');
    expect(signal!.aborted).toBe(true);
    finish({ id: 'late', url: 'https://cdn.example/late.jpg', name: 'late.jpg' }); // an adapter that ignores the abort
    await tick(10);
    expect(img().src).toBe('https://cdn.example/photo.jpg');
  });

  it('the design replaced during the upload: the result is dropped with a notice', async () => {
    stubCanvas();
    stubSource();
    let finish: (u: string) => void = () => undefined;
    mount({ imageUploader: () => new Promise<string>((res) => { finish = res; }) });
    await openEditor();
    q('[data-ie="apply"]')!.click();
    await tick(20);
    ed!.loadDesign(design({ src: 'https://cdn.example/other.jpg' })); // same block id, another image
    finish('https://cdn.example/edited.jpg');
    await until(() => !q('.mc-ie'));
    expect(img().src).toBe('https://cdn.example/other.jpg');
    expect(q('.mc-notice')!.textContent).toContain('design was replaced');
  });

  it('keyboard crop / focal changes are announced once per burst', async () => {
    stubCanvas();
    stubSource();
    mount();
    await openEditor();
    const live = q('.mc-live')!;
    const box = q('[data-ie="crop"]')!;
    key(q('[data-corner="se"]')!, 'ArrowLeft'); key(q('[data-corner="se"]')!, 'ArrowLeft'); key(q('[data-corner="se"]')!, 'ArrowUp');
    const early = live.textContent;
    await tick(450);
    expect(live.textContent).not.toBe(early);
    expect(live.textContent).toContain('1568 × 891 px');
    key(box, 'ArrowRight');
    await tick(450);
    expect(live.textContent).toContain('1568 × 891 px');
  });
  it('JPEG walk across windows: fill runs at every boundary, no size confusion, a second frame header, junk (review #108)', async () => {
    const SOF = (w: number, h: number) => [0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
    const SOS = [0xff, 0xda, 0, 2];
    const file = (...parts: (number[] | Uint8Array)[]) => new Blob([new Uint8Array([0xff, 0xd8]), ...parts.map((p) => (p instanceof Uint8Array ? p : new Uint8Array(p)))]);
    const fill = (n: number) => new Uint8Array(n).fill(0xff);
    for (const n of [65_535, 65_536, 65_537, 65_538, 65_539, 65_540, 131_071, 131_072, 131_073, 131_074, 131_075]) {
      expect(await blobHeaderSize(file(fill(n), SOF(16000, 16000), SOS)), String(n)).toEqual({ w: 16000, h: 16000 });
    }
    // the reviewer's shape: 65,537 fill bytes, then APP15 segments whose payload holds a fake 1×1 frame header where a
    // parser that lost its place would jump; the real frame header follows (what a decoder uses)
    const app15 = (payload: number[]) => [0xff, 0xef, ((payload.length + 2) >> 8) & 255, (payload.length + 2) & 255, ...payload];
    const decoy = Array<number>(300).fill(0).concat(SOF(1, 1), SOS, Array<number>(200).fill(0));
    expect(await blobHeaderSize(file(fill(65_537), app15(decoy), app15(decoy), SOF(16000, 16000), SOS))).toEqual({ w: 16000, h: 16000 });
    // a second frame header with other dimensions → refused; the same one again is fine
    expect(await blobHeaderSize(file(SOF(10, 10), SOF(16000, 16000), SOS))).toBeNull();
    expect(await blobHeaderSize(file(SOF(10, 10), SOF(10, 10), SOS))).toEqual({ w: 10, h: 10 });
    // junk between segments (e.g. leading 0x00 bytes) and an over-long fill run → refused
    expect(await blobHeaderSize(file([0, 0, 0], SOF(10, 10), SOS))).toBeNull();
    expect(await blobHeaderSize(file(fill(1024 * 1024 + 2), SOF(10, 10), SOS))).toBeNull();
  });

  it('the dialog refuses a file without a readable size before decoding it (fail closed)', async () => {
    stubCanvas();
    const flood = new Uint8Array(2 + 70000 * 2 + 19);
    flood.set([0xff, 0xd8]);
    for (let k = 0; k < 70000; k++) flood.set([0xff, 0xd0], 2 + k * 2);
    flood.set([0xff, 0xc0, 0, 17, 8, 0x3e, 0x80, 0x3e, 0x80, 3], 2 + 70000 * 2);
    for (const bytes of [flood, new Uint8Array(64)]) {
      vi.unstubAllGlobals();
      const s = stubSource({ bytes });
      mount();
      q<HTMLButtonElement>('.mc-panel [data-image-edit]')!.click();
      await until(() => !!q('.mc-ie-err')?.textContent);
      expect(q('.mc-ie-err')!.textContent).toMatch(/cannot be edited|could not be read|can.t be/i);
      expect(s.bitmapCalls).toHaveLength(0);
    }
  });

});

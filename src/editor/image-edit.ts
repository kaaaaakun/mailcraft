/**
 * Image editing lite (ROADMAP 5-5): crop (free / 1:1 / 16:9 / 4:3 / 3:2), rotate 90°, optional focal point, display
 * width with 2x pixels for sharp screens. Everything runs in the browser with a canvas; the result is a *new* file that
 * goes through the editor's one upload path (`media` adapter → new asset, `imageUploader`, or a data URL), so the
 * original stays untouched. Applying is one undo step.
 *
 *  ┌ dialog (role=dialog, aria-modal; full screen at <= layout.breakpoints.sheet) ────────────────────────────┐
 *  │ Edit image                                                                                   [×]   │
 *  │ ┌ stage ───────────────────────────────┐ ┌ controls ───────────────────────────────────────┐ │
 *  │ │ preview canvas (whole rotated image)  │ │ Aspect ratio  (•) Free ( ) 1:1 ( ) 16:9 …      │ │
 *  │ │   ┌ crop box (focusable: arrows) ┐    │ │ [⟲ Rotate left] [⟳ Rotate right]               │ │
 *  │ │   │  ◤ corner handles (buttons:  │    │ │ [ ] Focal point  (◎ marker: arrows / click)    │ │
 *  │ │   │     arrows resize)           │    │ │ Display width [600]  [x] 2× pixels             │ │
 *  │ │   └──────────────────────────────┘    │ │ Format [JPEG ▾]   Output: 1200 × 675 px …       │ │
 *  │ └───────────────────────────────────────┘ │ [Cancel] [Apply]                                │ │
 *  └────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Source pixels: `fetch` (CORS, no credentials, no referrer) → Blob → `createImageBitmap(…, {imageOrientation:
 * 'from-image'})`, so EXIF orientation is applied before anything else. A server that does not allow CORS cannot be
 * read (the canvas would be tainted): the dialog says so instead of failing silently.
 */
import { keepsField } from './locks.js';
import { findBlock } from '../core/ops.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { columnWidthOf, fitWidthPercent } from './media-library.js';
import { cleanAssetId, hasMergeTag } from './media.js';
import { formatBytes } from './upload.js';
import type { ImageUpload } from './image-upload.js';
import type { EditorCtx } from './context.js';
import {
  ASPECTS, applyAspect, arrow, fitAspect, keyStep, moveRect, outputSize, resizeRect, rotateBy, rotatedSize, shrinkStep,
  type Corner, type Point, type Rect, type Rotation, type Size,
} from './image-edit-geometry.js';

/** A decoded, EXIF-oriented source image. */
export interface EditSource { image: CanvasImageSource; width: number; height: number; type: string; close?(): void }
export interface EncodeJob { rotation: Rotation; crop: Rect; width: number; height: number; type: string; quality: number }

export interface ImageEditDeps {
  upload: Pick<ImageUpload, 'uploadFile' | 'maxImageBytes'>;
  announce: (msg: string) => void;
  /** Toast for results the user is no longer looking at (e.g. a save dropped because the design was replaced). */
  showNotice?: (msgs: string[]) => void;
  sheetBreakpoint?: () => number;
  /** Load + decode (tests inject a fake; jsdom has no canvas). */
  decode?: (src: string, signal: AbortSignal) => Promise<EditSource>;
  /** Draw + encode (tests inject a fake). */
  encode?: (source: EditSource, job: EncodeJob) => Promise<Blob>;
  /** Draw the preview (tests: no-op). */
  preview?: (canvas: HTMLCanvasElement, source: EditSource, rotation: Rotation, size: Size) => void;
}

/** Largest source file read (bytes) and decoded image (pixels): beyond this the browser may run out of memory. */
export const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
export const MAX_SOURCE_PIXELS = 40_000_000;
const SHEET_DEFAULT = 600;
/** Delay before a keyboard crop / focal change is announced (one announcement per burst of arrow presses). */
const ANNOUNCE_MS = 400;
const FORMATS = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP' } as const;
type OutType = keyof typeof FORMATS;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

class EditError extends Error { constructor(public key: 'ieLoadFailed' | 'ieTooBig' | 'ieEncodeFailed') { super(key); } }

/** Sources the editor can read pixels from: http(s), root-relative and image data URLs; never merge tags. */
export function canEditSrc(src: string | undefined): boolean {
  if (!src || hasMergeTag(src)) return false;
  return /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|gif|webp);)/i.test(src.trim());
}

/** File name for the edited copy: the asset's name when known (else the URL path's base name) + `-edited`. */
export function editedName(src: string, type: string, name?: string): string {
  let base = 'image';
  if (name?.trim()) base = name.trim().replace(/\.[a-z0-9]{1,5}$/i, '');
  else if (!/^data:/i.test(src)) {
    try {
      const last = new URL(src, 'https://x.invalid/').pathname.split('/').pop() ?? '';
      base = decodeURIComponent(last).replace(/\.[a-z0-9]{1,5}$/i, '');
    } catch { /* keep "image" */ }
  }
  // controls, bidi marks / overrides / isolates (LRM, RLM, ALM, U+202A–U+202E, U+2066–U+2069), line / paragraph separators,
  // path and reserved characters; then at most 80 code points (never half a surrogate pair)
  // eslint-disable-next-line no-control-regex
  base = Array.from(base.replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069/\\:*?"<>|]/g, '').trim()).slice(0, 80).join('').trim() || 'image';
  return `${base.replace(/-edited$/, '')}-edited.${EXT[type] ?? 'png'}`;
}

/**
 * Pixel size from the file header (PNG IHDR, GIF screen, JPEG SOFn, WebP VP8 / VP8L / VP8X), read before decoding so that a
 * decompression bomb (a small file with huge dimensions) is refused without allocating its pixels. null = not found.
 */
export function headerSize(b: Uint8Array): Size | null {
  const u16be = (i: number) => (b[i] << 8) | b[i + 1];
  const u16le = (i: number) => b[i] | (b[i + 1] << 8);
  const u24le = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const u32be = (i: number) => ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === 'PNG' && ascii(12, 4) === 'IHDR') return { w: u32be(16), h: u32be(20) };
  if (b.length >= 10 && ascii(0, 4) === 'GIF8') return { w: u16le(6), h: u16le(8) };
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const kind = ascii(12, 4);
    if (kind === 'VP8X') return { w: u24le(24) + 1, h: u24le(27) + 1 };
    if (kind === 'VP8L' && b[20] === 0x2f) { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 }; }
    if (kind === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { w: u16le(26) & 0x3fff, h: u16le(28) & 0x3fff };
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; } // fill byte
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } // no length
      if (m === 0xd9 || m === 0xda) return null; // end / scan before a frame header
      // SOF0–SOF15 except DHT (C4), JPG (C8), DAC (CC)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: u16be(i + 7), h: u16be(i + 5) };
      const len = u16be(i + 2);
      if (len < 2) return null;
      i += 2 + len;
    }
  }
  return null;
}

/** Most JPEG markers looked at before the frame header; beyond this the file is refused (fail closed). */
const JPEG_MAX_MARKERS = 65536;
/** Most 0xFF fill bytes accepted before one marker (beyond this: refused). */
const JPEG_MAX_FILL = 1024 * 1024;
/** Bytes read from the Blob at a time while walking the JPEG segment chain. */
const JPEG_WINDOW = 64 * 1024;

/**
 * `headerSize` for a whole Blob. A JPEG's frame header (SOFn) can come after any number of APPn segments (EXIF, ICC
 * profiles, XMP: often several 64 KB APP2 segments), so the segment chain is walked across the Blob in 64 KB windows
 * instead of looking at a fixed prefix (issue #106). Runs of 0xFF fill bytes are skipped, also across windows. The
 * size is the first frame header's, read up to the start of the scan; null = none found before the scan, the end of the
 * file, junk between segments, a second frame header with other dimensions, or too many markers / fill bytes: the
 * caller refuses the file (fail closed).
 */
export async function blobHeaderSize(blob: Blob): Promise<Size | null> {
  const read = async (from: number, n: number) => new Uint8Array(await blob.slice(from, from + n).arrayBuffer());
  const head = await read(0, 32);
  if (!(head[0] === 0xff && head[1] === 0xd8)) return headerSize(head);
  let buf = new Uint8Array(0);
  let base = 0;
  /** Offset of byte `i` in `buf`, with at least `n` bytes after it loaded (when the file has them). */
  const at = async (i: number, n: number) => {
    if (i < base || i + n > base + buf.length) { base = i; buf = await read(i, Math.max(JPEG_WINDOW, n)); }
    return i - base;
  };
  let i = 2;
  let first: Size | null = null;
  for (let k = 0; k < JPEG_MAX_MARKERS; k++) {
    let o = await at(i, 10);
    if (o >= buf.length) return first; // end of file
    if (buf[o] !== 0xff) return null; // junk between segments (also leading 0x00 bytes): refused
    // fill bytes: any number of 0xFF before the marker, also across window boundaries (bounded by JPEG_MAX_FILL)
    for (let fill = 0; ; ) {
      o = await at(i, 10);
      if (o + 1 >= buf.length) return first; // end of file (a truncated file still has its frame header, or none)
      if (buf[o + 1] !== 0xff) break;
      while (o + 1 < buf.length && buf[o + 1] === 0xff) { o++; i++; fill++; }
      if (fill > JPEG_MAX_FILL) return null;
    }
    o = await at(i, 10);
    const m = buf[o + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } // markers without a length
    // end / start of scan: the frame header must have come first
    if (m === 0xd9 || m === 0xda) return first;
    if (o + 4 > buf.length) return first; // end of file inside a segment header
    const len = (buf[o + 2] << 8) | buf[o + 3];
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (o + 9 > buf.length) return null;
      const size = { w: (buf[o + 7] << 8) | buf[o + 8], h: (buf[o + 5] << 8) | buf[o + 6] };
      // defense in depth: a second frame header with other dimensions (a decoder could pick either) → refused
      if (first && (first.w !== size.w || first.h !== size.h)) return null;
      first ??= size;
    }
    i += 2 + len;
  }
  return null;
}

/** Read the response body, refusing more than `max` bytes (Content-Length first, then while streaming). */
async function readCapped(res: Response, max: number, signal: AbortSignal): Promise<Blob> {
  const declared = Number(res.headers.get('content-length'));
  const type = res.headers.get('content-type') ?? '';
  if (declared > max) { void res.body?.cancel().catch(() => undefined); throw new EditError('ieTooBig'); }
  if (!res.body) {
    const blob = await res.blob();
    if (blob.size > max) throw new EditError('ieTooBig');
    return blob;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    if (signal.aborted) { void reader.cancel().catch(() => undefined); throw new DOMException('Aborted', 'AbortError'); }
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { void reader.cancel().catch(() => undefined); throw new EditError('ieTooBig'); }
    parts.push(value);
  }
  return new Blob(parts as BlobPart[], { type: type.split(';')[0].trim() });
}

async function defaultDecode(src: string, signal: AbortSignal): Promise<EditSource> {
  let blob: Blob;
  try {
    const res = await fetch(src, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    if (!res.ok) throw new EditError('ieLoadFailed');
    blob = await readCapped(res, MAX_SOURCE_BYTES, signal);
  } catch (e) {
    if (signal.aborted) throw e;
    if (e instanceof EditError) throw e;
    throw new EditError('ieLoadFailed');
  }
  const type = blob.type.toLowerCase();
  if (!/^image\/(png|jpeg|gif|webp)$/.test(type)) throw new EditError('ieLoadFailed');
  // refuse oversized dimensions before decoding (the JPEG frame header may sit after a large EXIF / ICC segment)
  const head = await blobHeaderSize(blob);
  // fail closed: without a readable size in the header the file is not decoded at all (it could be a bomb)
  if (!head || !(head.w > 0 && head.h > 0)) throw new EditError('ieLoadFailed');
  if (head.w * head.h > MAX_SOURCE_PIXELS) throw new EditError('ieTooBig');
  let image: CanvasImageSource, width: number, height: number, close: (() => void) | undefined;
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); // EXIF orientation applied
      image = bmp; width = bmp.width; height = bmp.height; close = () => bmp.close();
    } else {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.src = url;
      try { await img.decode(); } finally { URL.revokeObjectURL(url); }
      image = img; width = img.naturalWidth; height = img.naturalHeight; // <img> applies EXIF (image-orientation: from-image)
    }
  } catch { throw new EditError('ieLoadFailed'); }
  if (!(width > 0 && height > 0)) throw new EditError('ieLoadFailed');
  if (width * height > MAX_SOURCE_PIXELS) { close?.(); throw new EditError('ieTooBig'); }
  return { image, width, height, type, close };
}

/** Draw `crop` of the rotated source into `canvas` at `w × h`. */
function draw(canvas: HTMLCanvasElement, s: EditSource, rotation: Rotation, crop: Rect, w: number, hh: number, background?: string) {
  canvas.width = w; canvas.height = hh;
  const g = canvas.getContext('2d');
  if (!g) throw new EditError('ieEncodeFailed');
  if (background) { g.fillStyle = background; g.fillRect(0, 0, w, hh); }
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.scale(w / crop.w, hh / crop.h);
  g.translate(-crop.x, -crop.y);
  const r = rotatedSize({ w: s.width, h: s.height }, rotation);
  if (rotation === 90) { g.translate(r.w, 0); g.rotate(Math.PI / 2); }
  else if (rotation === 180) { g.translate(r.w, r.h); g.rotate(Math.PI); }
  else if (rotation === 270) { g.translate(0, r.h); g.rotate(-Math.PI / 2); }
  g.drawImage(s.image, 0, 0);
}

function defaultEncode(s: EditSource, j: EncodeJob): Promise<Blob> {
  const canvas = document.createElement('canvas');
  // JPEG has no transparency: paint white instead of the canvas' black
  draw(canvas, s, j.rotation, j.crop, j.width, j.height, j.type === 'image/jpeg' ? '#ffffff' : undefined);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new EditError('ieEncodeFailed'))), j.type, j.quality));
}

function defaultPreview(canvas: HTMLCanvasElement, s: EditSource, rotation: Rotation, size: Size) {
  const r = rotatedSize({ w: s.width, h: s.height }, rotation);
  draw(canvas, s, rotation, { x: 0, y: 0, w: r.w, h: r.h }, Math.max(1, Math.round(size.w)), Math.max(1, Math.round(size.h)));
}

export function createImageEditor(ctx: EditorCtx, deps: ImageEditDeps) {
  const { store } = ctx;
  const { root } = ctx.dom;
  const t = (k: Parameters<EditorCtx['t']>[0], p?: Record<string, string | number>) => ctx.t(k, p);
  const decode = deps.decode ?? defaultDecode;
  const encode = deps.encode ?? defaultEncode;
  const paint = deps.preview ?? defaultPreview;
  const settings = () => {
    const o = ctx.options.imageEditor;
    return { enabled: o !== false, webp: typeof o === 'object' && o.webp === true };
  };
  let seq = 0;

  // ---- state of the open dialog ----
  let el: HTMLElement | null = null;
  let opener: HTMLElement | null = null;
  let inerted: HTMLElement[] = [];
  let blockId = '';
  let srcUrl = '';
  let srcName: string | undefined;
  let source: EditSource | null = null;
  let loadAc: AbortController | null = null;
  let busy = false;
  /** The save in progress (encode + upload): Cancel / Escape / × / backdrop abort it. */
  let saveAc: AbortController | null = null;
  let rotation: Rotation = 0;
  let ratio: number | null = null;
  let crop: Rect = { x: 0, y: 0, w: 1, h: 1 };
  let focal: Point = { x: 0.5, y: 0.5 };
  let focalOn = false;
  let columnPx = 600;
  let displayWidth = 600;
  let retina = true;
  let outType: OutType = 'image/jpeg';

  // ---- elements ----
  let stage!: HTMLElement;
  let frame!: HTMLElement;
  let canvas!: HTMLCanvasElement;
  let box!: HTMLElement;
  let marker!: HTMLButtonElement;
  let info!: HTMLElement;
  let errEl!: HTMLElement;
  let applyBtn!: HTMLButtonElement;
  let statusEl!: HTMLElement;
  let widthInput!: HTMLInputElement;

  /** A call, not `el` itself: TypeScript would keep a narrowing of `el` across the awaits that can close the dialog. */
  const isOpen = () => el !== null;
  const img = (): Size => (source ? rotatedSize({ w: source.width, h: source.height }, rotation) : { w: 1, h: 1 });
  const isSheet = () => {
    const bp = deps.sheetBreakpoint ? deps.sheetBreakpoint() : SHEET_DEFAULT;
    if (!(bp > 0)) return false;
    const w = root.clientWidth || window.innerWidth || 0;
    return (w > 0 && w <= bp) || (window.innerWidth > 0 && window.innerWidth <= bp);
  };
  const cornerName = (c: Corner) => t(({ nw: 'ieCornerNw', ne: 'ieCornerNe', sw: 'ieCornerSw', se: 'ieCornerSe' } as const)[c]);

  // ---------------------------------------------------------------- rendering
  /** Size of the preview canvas: the rotated image fitted into the stage. */
  function stageFit(): Size {
    const r = img();
    const sw = stage.clientWidth || 480, sh = stage.clientHeight || 320;
    const s = Math.min(1, (sw - 24) / r.w, (sh - 24) / r.h);
    return { w: Math.max(1, Math.round(r.w * s)), h: Math.max(1, Math.round(r.h * s)) };
  }
  function renderPreview() {
    if (!source || !el) return;
    const fit = stageFit();
    frame.style.width = `${fit.w}px`;
    frame.style.height = `${fit.h}px`;
    try { paint(canvas, source, rotation, fit); } catch { /* preview only */ }
    renderBox();
  }
  function renderBox() {
    if (!el) return;
    const r = img();
    const pct = (v: number, of: number) => `${(v / of) * 100}%`;
    Object.assign(box.style, { left: pct(crop.x, r.w), top: pct(crop.y, r.h), width: pct(crop.w, r.w), height: pct(crop.h, r.h) });
    box.setAttribute('aria-label', t('ieCropArea', { w: crop.w, h: crop.h }));
    marker.hidden = !focalOn;
    Object.assign(marker.style, { left: `${focal.x * 100}%`, top: `${focal.y * 100}%` });
    marker.setAttribute('aria-label', t('ieFocalMarker', { x: Math.round(focal.x * 100), y: Math.round(focal.y * 100) }));
    const o = outputSize(crop, displayWidth, retina);
    info.textContent = t('ieOutput', { w: o.width, h: o.height, d: o.displayWidth });
  }
  function setCrop(r: Rect) { crop = r; renderBox(); }
  /** Keyboard changes: screen readers do not re-read a focused element's label, so say the new size (debounced). */
  let sayTimer: ReturnType<typeof setTimeout> | undefined;
  function saySoon(msg: () => string) {
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => { if (isOpen()) deps.announce(msg()); }, ANNOUNCE_MS);
  }
  const sayCrop = () => { saySoon(() => t('ieCropArea', { w: crop.w, h: crop.h })); };

  // ---------------------------------------------------------------- pointer (mouse / touch / pen)
  function drag(e: PointerEvent, onMove: (dx: number, dy: number) => void) {
    if (busy || !source) return;
    e.preventDefault();
    const target = e.currentTarget as HTMLElement;
    try { target.setPointerCapture(e.pointerId); } catch { /* not supported */ }
    const r = img();
    const scale = r.w / (frame.clientWidth || r.w);
    const sx = e.clientX, sy = e.clientY;
    const move = (ev: PointerEvent) => onMove((ev.clientX - sx) * scale, (ev.clientY - sy) * scale);
    const up = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', up); };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }
  function setFocalFromPoint(e: PointerEvent | MouseEvent) {
    const b = frame.getBoundingClientRect();
    if (!(b.width > 0 && b.height > 0)) return;
    setFocal({ x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height });
  }
  function setFocal(p: Point) {
    focal = { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) };
    if (ratio) crop = fitAspect(img(), ratio, focal);
    renderBox();
  }

  // ---------------------------------------------------------------- keyboard
  function onBoxKey(e: KeyboardEvent) {
    const d = arrow(e.key);
    if (!d) return;
    e.preventDefault();
    const r = img();
    setCrop(moveRect(crop, d[0] * keyStep(r.w, e.shiftKey), d[1] * keyStep(r.h, e.shiftKey), r));
    sayCrop();
  }
  function onHandleKey(e: KeyboardEvent, c: Corner) {
    const d = arrow(e.key);
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const r = img();
    setCrop(resizeRect(crop, c, d[0] * keyStep(r.w, e.shiftKey), d[1] * keyStep(r.h, e.shiftKey), r, ratio));
    sayCrop();
  }
  function onMarkerKey(e: KeyboardEvent) {
    const d = arrow(e.key);
    if (!d) return;
    e.preventDefault();
    const step = e.shiftKey ? 0.1 : 0.02;
    setFocal({ x: focal.x + d[0] * step, y: focal.y + d[1] * step });
    saySoon(() => t('ieFocalMarker', { x: Math.round(focal.x * 100), y: Math.round(focal.y * 100) }));
  }

  const FOCUSABLE = 'button:not(:disabled):not([hidden]), input:not(:disabled), select:not(:disabled), [tabindex="0"]';
  function onKeydown(e: KeyboardEvent) {
    e.stopPropagation(); // the editor's shortcuts never act behind the dialog
    if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); close(); return; }
    if (e.key === 'Tab' && el) {
      const list = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => !n.closest('[hidden]'));
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0].focus(); }
    }
  }
  const onFocusIn = (e: FocusEvent) => {
    if (!el) return;
    const tgt = e.target as Node;
    if (root.contains(tgt) && !el.contains(tgt)) el.querySelector<HTMLElement>('.mc-ie-close')?.focus({ preventScroll: true });
  };
  const onResize = () => { el?.classList.toggle('mc-ml-sheet', isSheet()); renderPreview(); };

  // ---------------------------------------------------------------- build
  function build(): HTMLElement {
    const uid = `mc-ie-${++seq}`;
    canvas = h('canvas', { class: 'mc-ie-canvas', 'aria-hidden': 'true' });
    box = h('div', { class: 'mc-ie-box', tabindex: '0', role: 'group', 'data-ie': 'crop', 'on:keydown': onBoxKey });
    box.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.mc-ie-h')) return;
      const start = crop;
      drag(e, (dx, dy) => setCrop(moveRect(start, dx, dy, img())));
    });
    for (const c of ['nw', 'ne', 'sw', 'se'] as Corner[]) {
      const hd = h('button', { type: 'button', class: `mc-ie-h mc-ie-${c}`, 'data-corner': c, 'aria-label': t('ieHandle', { corner: cornerName(c) }), 'on:keydown': (e: KeyboardEvent) => onHandleKey(e, c) });
      hd.addEventListener('pointerdown', (e) => { e.stopPropagation(); const start = crop; drag(e, (dx, dy) => setCrop(resizeRect(start, c, dx, dy, img(), ratio))); });
      box.append(hd);
    }
    marker = h('button', { type: 'button', class: 'mc-ie-focal', 'data-ie': 'focal', hidden: true, 'on:keydown': onMarkerKey }, icon('target', 18));
    marker.addEventListener('pointerdown', (e) => { e.stopPropagation(); drag(e, () => undefined); const move = (ev: PointerEvent) => setFocalFromPoint(ev); marker.addEventListener('pointermove', move); marker.addEventListener('pointerup', () => marker.removeEventListener('pointermove', move), { once: true }); });
    frame = h('div', { class: 'mc-ie-frame' }, canvas, box, marker);
    frame.addEventListener('pointerdown', (e) => { if (focalOn && (e.target === frame || e.target === canvas)) setFocalFromPoint(e); });
    stage = h('div', { class: 'mc-ie-stage' }, frame);

    const aspects = h('fieldset', { class: 'mc-ie-aspects' }, h('legend', { class: 'mc-ie-label' }, t('ieAspect')),
      ...ASPECTS.map((a) => {
        const input = h('input', { type: 'radio', name: `${uid}-aspect`, value: a.key, checked: a.ratio === ratio, 'data-aspect': a.key });
        input.addEventListener('change', () => { if (!input.checked) return; ratio = a.ratio; setCrop(focalOn ? fitAspect(img(), ratio, focal) : applyAspect(crop, img(), ratio)); });
        return h('label', { class: 'mc-ie-seg' }, input, h('span', {}, a.ratio ? a.key : t('ieFree')));
      }));
    const rotate = (deg: 90 | -90) => {
      if (!source || busy) return;
      rotation = rotateBy(rotation, deg);
      focal = deg === 90 ? { x: 1 - focal.y, y: focal.x } : { x: focal.y, y: 1 - focal.x };
      crop = fitAspect(img(), ratio, focal);
      renderPreview();
    };
    const focalBox = h('input', { type: 'checkbox', 'data-ie': 'focal-on' });
    focalBox.addEventListener('change', () => { focalOn = focalBox.checked; if (focalOn && ratio) crop = fitAspect(img(), ratio, focal); renderBox(); });
    widthInput = h('input', { type: 'number', class: 'mc-ml-input mc-ie-num', id: `${uid}-w`, min: '1', max: String(Math.round(columnPx)), step: '1', value: String(displayWidth), inputmode: 'numeric', 'data-ie': 'width' });
    widthInput.addEventListener('input', () => { const v = Math.round(Number(widthInput.value)); if (v >= 1) { displayWidth = Math.min(Math.round(columnPx), v); renderBox(); } });
    const retinaBox = h('input', { type: 'checkbox', checked: retina, 'data-ie': 'retina' });
    retinaBox.addEventListener('change', () => { retina = retinaBox.checked; renderBox(); });
    const types = (Object.keys(FORMATS) as OutType[]).filter((x) => x !== 'image/webp' || settings().webp);
    const fmt = h('select', { class: 'mc-ml-input', id: `${uid}-f`, 'data-ie': 'format' }, ...types.map((x) => h('option', { value: x, selected: x === outType }, FORMATS[x])));
    fmt.value = outType;
    fmt.addEventListener('change', () => { outType = fmt.value as OutType; });
    info = h('p', { class: 'mc-ml-muted mc-ie-info', 'data-ie': 'info' });
    errEl = h('div', { class: 'mc-ie-err', role: 'alert' });
    statusEl = h('p', { class: 'mc-ml-muted', role: 'status' });
    applyBtn = h('button', { type: 'button', class: 'mc-ml-btn mc-ml-primary', 'data-ie': 'apply', disabled: true, 'on:click': () => void apply() });
    applyBtn.textContent = t('ieApply');
    const controls = h('div', { class: 'mc-ie-controls' },
      aspects,
      h('div', { class: 'mc-ie-row' },
        h('button', { type: 'button', class: 'mc-ml-btn', 'data-ie': 'rotate-left', 'on:click': () => rotate(-90) }, icon('rotateLeft', 16), h('span', {}, t('ieRotateLeft'))),
        h('button', { type: 'button', class: 'mc-ml-btn', 'data-ie': 'rotate-right', 'on:click': () => rotate(90) }, icon('rotateRight', 16), h('span', {}, t('ieRotateRight')))),
      h('label', { class: 'mc-ie-check' }, focalBox, h('span', {}, t('ieFocal'))),
      h('p', { class: 'mc-ml-muted' }, t('ieFocalHint')),
      h('label', { class: 'mc-ie-label', for: `${uid}-w` }, t('ieWidth')), widthInput,
      h('label', { class: 'mc-ie-check' }, retinaBox, h('span', {}, t('ieRetina'))),
      h('label', { class: 'mc-ie-label', for: `${uid}-f` }, t('ieFormat')), fmt,
      info,
      ctx.options.media ? h('p', { class: 'mc-ml-muted' }, t('ieKeepsOriginal')) : null,
      errEl, statusEl,
      h('div', { class: 'mc-ml-actions' },
        h('button', { type: 'button', class: 'mc-ml-btn', 'data-ie': 'cancel', 'on:click': () => { close(); } }, t('ieCancel')),
        applyBtn));
    const titleId = `${uid}-title`;
    const dialog = h('div', { class: 'mc-ml mc-ie', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, 'on:keydown': onKeydown },
      h('div', { class: 'mc-ml-head' },
        h('h2', { class: 'mc-ml-title', id: titleId }, icon('crop', 18), h('span', {}, t('ieTitle'))),
        h('span', { style: 'flex:1' }),
        h('button', { type: 'button', class: 'mc-ml-x mc-ie-close', 'data-ie': 'close', 'aria-label': t('mediaClose'), title: t('mediaClose'), 'on:click': () => { close(); } }, '×')),
      h('div', { class: 'mc-ie-body' }, stage, controls));
    const backdrop = h('div', { class: 'mc-ml-backdrop', 'on:click': () => { close(); } });
    return h('div', { class: 'mc-ml-layer mc-ie-layer' + (isSheet() ? ' mc-ml-sheet' : '') }, backdrop, dialog);
  }

  const showError = (msg: string) => { errEl.replaceChildren(h('p', { class: 'mc-upload-error' }, icon('warn', 14), h('span', {}, msg))); };

  // ---------------------------------------------------------------- open / apply / close
  /** Open the editor for image block `id`, editing `src` (default: the block's own image); `name` names the copy. */
  async function open(id: string, src?: string, name?: string) {
    const loc = findBlock(store.design, id);
    if (loc?.block.type !== 'image' || !settings().enabled) return;
    const s = (src ?? loc.block.src).trim();
    if (!canEditSrc(s)) return;
    if (el) close(false);
    const a = document.activeElement as HTMLElement | null;
    opener = a && a !== document.body ? a : null;
    blockId = id; srcUrl = s; srcName = name;
    rotation = 0; ratio = null; focal = { x: 0.5, y: 0.5 }; focalOn = false; retina = true; busy = false;
    columnPx = Math.max(1, Math.round(columnWidthOf(store.design, id)));
    displayWidth = Math.max(1, Math.round(columnPx * (loc.block.widthPercent || 100) / 100));
    el = build();
    inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('mc-live') && !c.inert);
    for (const c of inerted) c.inert = true;
    root.append(el);
    root.classList.add('mc-ml-open');
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('resize', onResize);
    statusEl.textContent = t('ieLoading');
    el.querySelector<HTMLElement>('.mc-ie-close')?.focus({ preventScroll: true });
    const ac = new AbortController();
    loadAc = ac;
    try {
      const got = await decode(s, ac.signal);
      if (ac.signal.aborted || !isOpen()) { got.close?.(); return; }
      source = got;
      outType = got.type === 'image/png' || got.type === 'image/gif' ? 'image/png' : got.type === 'image/webp' && settings().webp ? 'image/webp' : 'image/jpeg';
      const fmtSel = el.querySelector<HTMLSelectElement>('[data-ie="format"]');
      if (fmtSel) fmtSel.value = outType;
      crop = fitAspect(img(), null);
      displayWidth = Math.min(displayWidth, crop.w); // never shown wider than the source's pixels
      widthInput.value = String(displayWidth);
      statusEl.textContent = '';
      applyBtn.disabled = false;
      renderPreview();
      box.focus({ preventScroll: true });
    } catch (e) {
      if (ac.signal.aborted || !isOpen()) return;
      statusEl.textContent = '';
      showError(t(e instanceof EditError ? e.key : 'ieLoadFailed'));
      deps.announce(t(e instanceof EditError ? e.key : 'ieLoadFailed'));
    } finally {
      if (loadAc === ac) loadAc = null;
    }
  }

  async function apply() {
    if (!source || busy || !el) return;
    const loc = findBlock(store.design, blockId);
    if (loc?.block.type !== 'image') { close(); return; }
    busy = true;
    const ac = new AbortController();
    saveAc = ac;
    /** The design being edited: `setDesign` / `loadDesign` replace the object (changes mutate it in place). */
    const design = store.design;
    // a disabled button loses focus (to <body>, outside the dialog's key handling): keep it on Cancel, which stops the save
    if (document.activeElement === applyBtn) el.querySelector<HTMLElement>('[data-ie="cancel"]')?.focus({ preventScroll: true });
    applyBtn.disabled = true;
    errEl.replaceChildren();
    statusEl.textContent = t('ieSaving');
    el.setAttribute('aria-busy', 'true');
    const max = deps.upload.maxImageBytes;
    const out = outputSize(crop, displayWidth, retina);
    let quality = outType === 'image/png' ? 1 : 0.85, scale = 1;
    let blob: Blob;
    /** Still the save the user is waiting for (not cancelled, dialog not closed or reopened). */
    const current = () => !ac.signal.aborted && saveAc === ac && isOpen();
    const done = (msg?: string) => {
      if (!current()) return;
      busy = false;
      saveAc = null;
      el?.removeAttribute('aria-busy');
      applyBtn.disabled = false;
      statusEl.textContent = '';
      if (msg) { showError(msg); deps.announce(msg); }
    };
    try {
      for (;;) {
        const w = Math.max(1, Math.round(out.width * scale)), hh = Math.max(1, Math.round(out.height * scale));
        blob = await encode(source, { rotation, crop, width: w, height: hh, type: outType, quality });
        if (!current()) return;
        if (blob.size <= max) break;
        const next = shrinkStep(outType, quality, scale);
        if (!next) { done(t('ieTooLarge', { max: formatBytes(max) })); return; }
        ({ quality, scale } = next);
      }
    } catch {
      done(t('ieEncodeFailed'));
      return;
    }
    // a lock that keeps this image: refuse before uploading (no orphan file on the host); the store tells why
    const keepWidth = keepsField(ctx, blockId, 'widthPercent');
    if (!store.allows((d) => { const l = findBlock(d, blockId); if (l?.block.type === 'image') l.block.src = `${l.block.src}#edited`; }, { label: { key: 'histEditImage' } })) {
      done();
      close();
      return;
    }
    const type = blob.type || outType; // a browser without WebP encoding falls back to PNG: name it accordingly
    const file = new File([blob], editedName(srcUrl, type, srcName), { type });
    // `media.upload` gets the signal; an `imageUploader` cannot be aborted, so stop waiting for it on cancel
    const aborted = new Promise<null>((res) => { ac.signal.addEventListener('abort', () => res(null), { once: true }); });
    const res = await Promise.race([deps.upload.uploadFile(file, { signal: ac.signal }), aborted]);
    if (!res || !current()) return; // cancelled / closed / destroyed meanwhile: do not touch the design
    if (!res.ok) { done(res.message); return; }
    if (store.design !== design) {
      // the host replaced the design during the upload: a block with the same id is not the image that was edited
      saveAc = null;
      busy = false;
      close();
      const msg = t('ieDesignChanged');
      deps.announce(msg);
      deps.showNotice?.([msg]);
      return;
    }
    const shown = Math.min(out.displayWidth, Math.round(out.width * scale));
    const columnNow = columnWidthOf(store.design, blockId);
    const ok = store.change((d) => {
      const l = findBlock(d, blockId);
      if (l?.block.type !== 'image') return;
      l.block.src = res.src;
      const aid = cleanAssetId(res.asset?.id);
      if (aid) l.block.assetId = aid; else delete l.block.assetId;
      if (!keepWidth) l.block.widthPercent = fitWidthPercent(shown, columnNow);
    }, { label: { key: 'histEditImage' } });
    saveAc = null;
    busy = false;
    close();
    if (ok) deps.announce(t('ieDone'));
  }

  /** `quiet`: no "cancelled" announcement (destroy). */
  function close(restoreFocus = true, quiet = false) {
    if (!el) return;
    loadAc?.abort(); loadAc = null;
    if (saveAc) { saveAc.abort(); saveAc = null; if (!quiet) deps.announce(t('ieSaveCanceled')); } // nothing was applied
    clearTimeout(sayTimer);
    source?.close?.(); source = null;
    busy = false;
    document.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('resize', onResize);
    for (const c of inerted) c.inert = false;
    inerted = [];
    el.remove();
    el = null;
    root.classList.remove('mc-ml-open');
    if (!restoreFocus) { opener = null; return; }
    // the panel re-renders after a change: fall back to the same "Edit" button, then the image block
    const back = (opener?.isConnected ? opener : null)
      ?? Array.from(root.querySelectorAll<HTMLElement>('[data-image-edit]')).find((b) => b.dataset.imageEdit === blockId)
      ?? Array.from(ctx.dom.canvas.querySelectorAll<HTMLElement>('.mc-block')).find((b) => b.dataset.id === blockId)
      ?? null;
    opener = null;
    back?.focus({ preventScroll: true });
  }

  return {
    open: (id: string, src?: string, name?: string) => void open(id, src, name),
    close: () => close(),
    isOpen: () => !!el,
    enabled: () => settings().enabled,
    canEdit: canEditSrc,
    destroy: () => close(false, true),
  };
}

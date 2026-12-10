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
  announce(msg: string): void;
  sheetBreakpoint?(): number;
  /** Load + decode (tests inject a fake; jsdom has no canvas). */
  decode?(src: string, signal: AbortSignal): Promise<EditSource>;
  /** Draw + encode (tests inject a fake). */
  encode?(source: EditSource, job: EncodeJob): Promise<Blob>;
  /** Draw the preview (tests: no-op). */
  preview?(canvas: HTMLCanvasElement, source: EditSource, rotation: Rotation, size: Size): void;
}

/** Largest source file read (bytes) and decoded image (pixels): beyond this the browser may run out of memory. */
export const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
export const MAX_SOURCE_PIXELS = 40_000_000;
const SHEET_DEFAULT = 600;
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
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩/\\:*?"<>|]/g, '').trim().slice(0, 80) || 'image';
  return `${base.replace(/-edited$/, '')}-edited.${EXT[type] ?? 'png'}`;
}

async function defaultDecode(src: string, signal: AbortSignal): Promise<EditSource> {
  let blob: Blob;
  try {
    const res = await fetch(src, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    if (!res.ok) throw new EditError('ieLoadFailed');
    blob = await res.blob();
  } catch (e) {
    if (signal.aborted) throw e;
    throw new EditError('ieLoadFailed');
  }
  if (blob.size > MAX_SOURCE_BYTES) throw new EditError('ieTooBig');
  const type = blob.type.toLowerCase();
  if (!/^image\/(png|jpeg|gif|webp)$/.test(type)) throw new EditError('ieLoadFailed');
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
    return { enabled: o !== false, webp: typeof o === 'object' && o !== null && o.webp === true };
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
  }
  function onHandleKey(e: KeyboardEvent, c: Corner) {
    const d = arrow(e.key);
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const r = img();
    setCrop(resizeRect(crop, c, d[0] * keyStep(r.w, e.shiftKey), d[1] * keyStep(r.h, e.shiftKey), r, ratio));
  }
  function onMarkerKey(e: KeyboardEvent) {
    const d = arrow(e.key);
    if (!d) return;
    e.preventDefault();
    const step = e.shiftKey ? 0.1 : 0.02;
    setFocal({ x: focal.x + d[0] * step, y: focal.y + d[1] * step });
  }

  const FOCUSABLE = 'button:not(:disabled):not([hidden]), input:not(:disabled), select:not(:disabled), [tabindex="0"]';
  function onKeydown(e: KeyboardEvent) {
    e.stopPropagation(); // the editor's shortcuts never act behind the dialog
    if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); if (!busy) close(); return; }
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
    marker = h('button', { type: 'button', class: 'mc-ie-focal', 'data-ie': 'focal', hidden: true, 'on:keydown': onMarkerKey }, icon('target', 18)) as HTMLButtonElement;
    marker.addEventListener('pointerdown', (e) => { e.stopPropagation(); drag(e, () => {}); const move = (ev: PointerEvent) => setFocalFromPoint(ev); marker.addEventListener('pointermove', move); marker.addEventListener('pointerup', () => marker.removeEventListener('pointermove', move), { once: true }); });
    frame = h('div', { class: 'mc-ie-frame' }, canvas, box, marker);
    frame.addEventListener('pointerdown', (e) => { if (focalOn && (e.target === frame || e.target === canvas)) setFocalFromPoint(e); });
    stage = h('div', { class: 'mc-ie-stage' }, frame);

    const aspects = h('fieldset', { class: 'mc-ie-aspects' }, h('legend', { class: 'mc-ie-label' }, t('ieAspect')),
      ...ASPECTS.map((a) => {
        const input = h('input', { type: 'radio', name: `${uid}-aspect`, value: a.key, checked: a.ratio === ratio, 'data-aspect': a.key }) as HTMLInputElement;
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
    const focalBox = h('input', { type: 'checkbox', 'data-ie': 'focal-on' }) as HTMLInputElement;
    focalBox.addEventListener('change', () => { focalOn = focalBox.checked; if (focalOn && ratio) crop = fitAspect(img(), ratio, focal); renderBox(); });
    widthInput = h('input', { type: 'number', class: 'mc-ml-input mc-ie-num', id: `${uid}-w`, min: '1', max: String(Math.round(columnPx)), step: '1', value: String(displayWidth), inputmode: 'numeric', 'data-ie': 'width' }) as HTMLInputElement;
    widthInput.addEventListener('input', () => { const v = Math.round(Number(widthInput.value)); if (v >= 1) { displayWidth = Math.min(Math.round(columnPx), v); renderBox(); } });
    const retinaBox = h('input', { type: 'checkbox', checked: retina, 'data-ie': 'retina' }) as HTMLInputElement;
    retinaBox.addEventListener('change', () => { retina = retinaBox.checked; renderBox(); });
    const types = (Object.keys(FORMATS) as OutType[]).filter((x) => x !== 'image/webp' || settings().webp);
    const fmt = h('select', { class: 'mc-ml-input', id: `${uid}-f`, 'data-ie': 'format' }, ...types.map((x) => h('option', { value: x, selected: x === outType }, FORMATS[x]))) as HTMLSelectElement;
    fmt.value = outType;
    fmt.addEventListener('change', () => { outType = fmt.value as OutType; });
    info = h('p', { class: 'mc-ml-muted mc-ie-info', 'data-ie': 'info' });
    errEl = h('div', { class: 'mc-ie-err', role: 'alert' });
    statusEl = h('p', { class: 'mc-ml-muted', role: 'status' });
    applyBtn = h('button', { type: 'button', class: 'mc-ml-btn mc-ml-primary', 'data-ie': 'apply', disabled: true, 'on:click': () => void apply() }) as HTMLButtonElement;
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
        h('button', { type: 'button', class: 'mc-ml-btn', 'data-ie': 'cancel', 'on:click': () => { if (!busy) close(); } }, t('ieCancel')),
        applyBtn));
    const titleId = `${uid}-title`;
    const dialog = h('div', { class: 'mc-ml mc-ie', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, 'on:keydown': onKeydown },
      h('div', { class: 'mc-ml-head' },
        h('h2', { class: 'mc-ml-title', id: titleId }, icon('crop', 18), h('span', {}, t('ieTitle'))),
        h('span', { style: 'flex:1' }),
        h('button', { type: 'button', class: 'mc-ml-x mc-ie-close', 'data-ie': 'close', 'aria-label': t('mediaClose'), title: t('mediaClose'), 'on:click': () => { if (!busy) close(); } }, '×')),
      h('div', { class: 'mc-ie-body' }, stage, controls));
    const backdrop = h('div', { class: 'mc-ml-backdrop', 'on:click': () => { if (!busy) close(); } });
    return h('div', { class: 'mc-ml-layer mc-ie-layer' + (isSheet() ? ' mc-ml-sheet' : '') }, backdrop, dialog);
  }

  const showError = (msg: string) => { errEl.replaceChildren(h('p', { class: 'mc-upload-error' }, icon('warn', 14), h('span', {}, msg))); };

  // ---------------------------------------------------------------- open / apply / close
  /** Open the editor for image block `id`, editing `src` (default: the block's own image); `name` names the copy. */
  async function open(id: string, src?: string, name?: string) {
    const loc = findBlock(store.design, id);
    if (!loc || loc.block.type !== 'image' || !settings().enabled) return;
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
    el.querySelector<HTMLElement>('.mc-ie-close')!.focus({ preventScroll: true });
    const ac = new AbortController();
    loadAc = ac;
    try {
      const got = await decode(s, ac.signal);
      if (ac.signal.aborted || !el) { got.close?.(); return; }
      source = got;
      outType = got.type === 'image/png' || got.type === 'image/gif' ? 'image/png' : got.type === 'image/webp' && settings().webp ? 'image/webp' : 'image/jpeg';
      el.querySelector<HTMLSelectElement>('[data-ie="format"]')!.value = outType;
      crop = fitAspect(img(), null);
      displayWidth = Math.min(displayWidth, crop.w); // never shown wider than the source's pixels
      widthInput.value = String(displayWidth);
      statusEl.textContent = '';
      applyBtn.disabled = false;
      renderPreview();
      box.focus({ preventScroll: true });
    } catch (e) {
      if (ac.signal.aborted || !el) return;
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
    if (!loc || loc.block.type !== 'image') { close(); return; }
    busy = true;
    applyBtn.disabled = true;
    errEl.replaceChildren();
    statusEl.textContent = t('ieSaving');
    el.setAttribute('aria-busy', 'true');
    const max = deps.upload.maxImageBytes;
    const out = outputSize(crop, displayWidth, retina);
    let quality = outType === 'image/png' ? 1 : 0.85, scale = 1;
    let blob: Blob | null = null;
    const done = (msg?: string) => {
      busy = false;
      if (!el) return;
      el.removeAttribute('aria-busy');
      applyBtn.disabled = false;
      statusEl.textContent = '';
      if (msg) { showError(msg); deps.announce(msg); }
    };
    try {
      for (;;) {
        const w = Math.max(1, Math.round(out.width * scale)), hh = Math.max(1, Math.round(out.height * scale));
        blob = await encode(source, { rotation, crop, width: w, height: hh, type: outType, quality });
        if (blob.size <= max) break;
        const next = shrinkStep(outType, quality, scale);
        if (!next) { done(t('ieTooLarge', { max: formatBytes(max) })); return; }
        ({ quality, scale } = next);
      }
    } catch {
      done(t('ieEncodeFailed'));
      return;
    }
    if (!el) return;
    const type = blob.type || outType; // a browser without WebP encoding falls back to PNG: name it accordingly
    const file = new File([blob], editedName(srcUrl, type, srcName), { type });
    const res = await deps.upload.uploadFile(file);
    if (!el) return; // closed / destroyed meanwhile: do not touch the design
    if (!res.ok) { done(res.message); return; }
    const shown = Math.min(out.displayWidth, Math.round(out.width * scale));
    const columnNow = columnWidthOf(store.design, blockId);
    store.change((d) => {
      const l = findBlock(d, blockId);
      if (!l || l.block.type !== 'image') return;
      l.block.src = res.src;
      const aid = cleanAssetId(res.asset?.id);
      if (aid) l.block.assetId = aid; else delete l.block.assetId;
      l.block.widthPercent = fitWidthPercent(shown, columnNow);
    }, { label: { key: 'histEditImage' } });
    busy = false;
    close();
    deps.announce(t('ieDone'));
  }

  function close(restoreFocus = true) {
    if (!el) return;
    loadAc?.abort(); loadAc = null;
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
    destroy: () => close(false),
  };
}
export type ImageEditor = ReturnType<typeof createImageEditor>;

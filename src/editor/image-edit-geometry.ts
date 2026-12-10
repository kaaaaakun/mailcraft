/**
 * Pure geometry of the image editor (image-edit.ts): crop rectangles in the pixel space of the *rotated* image, aspect
 * presets, focal-point centring, keyboard / pointer moves and the export size (display width, optional 2x pixels).
 * No DOM: unit-tested directly (tests/image-edit.test.ts).
 *
 *   source bitmap (EXIF-oriented) ──rotate 0/90/180/270──▶ rotated space (W × H) ──crop {x,y,w,h}──▶ scale ──▶ canvas
 */

export interface Size { w: number; h: number }
export interface Rect { x: number; y: number; w: number; h: number }
/** Focal point as fractions of the rotated image (0..1). */
export interface Point { x: number; y: number }
export type Rotation = 0 | 90 | 180 | 270;
export type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** Aspect presets of the crop tool (`null` = free). */
export const ASPECTS: readonly { key: string; ratio: number | null }[] = [
  { key: 'free', ratio: null },
  { key: '1:1', ratio: 1 },
  { key: '16:9', ratio: 16 / 9 },
  { key: '4:3', ratio: 4 / 3 },
  { key: '3:2', ratio: 3 / 2 },
];

/** Smallest crop side in pixels. */
export const MIN_CROP = 8;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const rotateBy = (r: Rotation, deg: 90 | -90): Rotation => (((r + deg) % 360 + 360) % 360) as Rotation;
export const rotatedSize = (s: Size, r: Rotation): Size => (r % 180 ? { w: s.h, h: s.w } : { w: s.w, h: s.h });

/** Integer rectangle inside the image, at least MIN_CROP (or the image) on each side. */
export function clampRect(r: Rect, img: Size): Rect {
  const minW = Math.min(MIN_CROP, img.w), minH = Math.min(MIN_CROP, img.h);
  const w = Math.round(clamp(r.w, minW, img.w)), h = Math.round(clamp(r.h, minH, img.h));
  return { x: Math.round(clamp(r.x, 0, img.w - w)), y: Math.round(clamp(r.y, 0, img.h - h)), w, h };
}

/** The largest rectangle of `ratio` (w / h) in the image, centred on `focal` as far as the edges allow. */
export function fitAspect(img: Size, ratio: number | null, focal: Point = { x: 0.5, y: 0.5 }): Rect {
  if (!ratio) return { x: 0, y: 0, w: img.w, h: img.h };
  let w = img.w, h = w / ratio;
  if (h > img.h) { h = img.h; w = h * ratio; }
  return clampRect({ x: focal.x * img.w - w / 2, y: focal.y * img.h - h / 2, w, h }, img);
}

/** Keep `r`'s centre, change it to `ratio` (fits inside the image). */
export function applyAspect(r: Rect, img: Size, ratio: number | null): Rect {
  if (!ratio) return clampRect(r, img);
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  let w = Math.max(r.w, r.h * ratio), h = w / ratio;
  if (w > img.w) { w = img.w; h = w / ratio; }
  if (h > img.h) { h = img.h; w = h * ratio; }
  return clampRect({ x: cx - w / 2, y: cy - h / 2, w, h }, img);
}

export function moveRect(r: Rect, dx: number, dy: number, img: Size): Rect {
  return clampRect({ ...r, x: r.x + dx, y: r.y + dy }, img);
}

/**
 * Drag one corner by (dx, dy); the opposite corner stays. With a ratio the larger relative change wins and the other
 * side follows; the result never leaves the image.
 */
export function resizeRect(r: Rect, corner: Corner, dx: number, dy: number, img: Size, ratio: number | null): Rect {
  const west = corner === 'nw' || corner === 'sw', north = corner === 'nw' || corner === 'ne';
  // the fixed corner
  const fx = west ? r.x + r.w : r.x, fy = north ? r.y + r.h : r.y;
  // room available from the fixed corner towards the dragged one
  const maxW = west ? fx : img.w - fx, maxH = north ? fy : img.h - fy;
  const minW = Math.min(MIN_CROP, img.w), minH = Math.min(MIN_CROP, img.h);
  let w = clamp(r.w + (west ? -dx : dx), minW, maxW);
  let h = clamp(r.h + (north ? -dy : dy), minH, maxH);
  if (ratio) {
    const byW = Math.abs(w - r.w) / r.w >= Math.abs(h - r.h) / r.h;
    if (byW) h = w / ratio; else w = h * ratio;
    if (w > maxW) { w = maxW; h = w / ratio; }
    if (h > maxH) { h = maxH; w = h * ratio; }
    if (w < minW) { w = minW; h = w / ratio; }
    if (h < minH) { h = minH; w = h * ratio; }
  }
  return clampRect({ x: west ? fx - w : fx, y: north ? fy - h : fy, w, h }, img);
}

/** Keyboard step in pixels: 1 % of the image side (Shift: 10 %), at least 1 px. */
export const keyStep = (side: number, big: boolean) => Math.max(1, Math.round(side * (big ? 0.1 : 0.01)));

/** Arrow key → direction, or null. */
export function arrow(key: string): [number, number] | null {
  switch (key) {
    case 'ArrowLeft': return [-1, 0];
    case 'ArrowRight': return [1, 0];
    case 'ArrowUp': return [0, -1];
    case 'ArrowDown': return [0, 1];
    default: return null;
  }
}

/**
 * Export size for a crop shown `displayWidth` CSS pixels wide: never upscaled (the display width shrinks to the crop
 * when the crop is smaller), and with `retina` up to twice the pixels when the crop has them.
 */
export function outputSize(crop: Size, displayWidth: number, retina: boolean): { width: number; height: number; displayWidth: number } {
  const display = Math.max(1, Math.round(Math.min(displayWidth, crop.w)));
  const px = Math.min(crop.w, display * (retina ? 2 : 1));
  const width = Math.max(1, Math.round(px));
  const height = Math.max(1, Math.round(width * crop.h / crop.w));
  return { width, height, displayWidth: display };
}

/** Next attempt when the encoded file is over the byte limit: lower the quality first (lossy formats), then the size. */
export function shrinkStep(type: string, quality: number, scale: number): { quality: number; scale: number } | null {
  if (type !== 'image/png' && quality > 0.55) return { quality: Math.round((quality - 0.15) * 100) / 100, scale };
  if (scale > 0.25) return { quality, scale: Math.round(scale * 0.8 * 1000) / 1000 };
  return null;
}

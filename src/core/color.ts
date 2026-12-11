/**
 * CSS color parsing + WCAG 2.x contrast: the single implementation shared by the editor theme (`src/editor/color.ts`
 * re-exports these) and `auditDesign`. Pure, DOM-free, never throws: invalid input yields `null` / `NaN`.
 *
 * Accepts `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()/rgba()`, `hsl()/hsla()` (comma or space syntax, hue in
 * deg / turn / rad / grad or unitless), the basic named colors and `transparent` (only through `parseColorAlpha`).
 */
export interface RGB { r: number; g: number; b: number }
export interface RGBA extends RGB { a: number }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const byte = (n: number) => Math.round(clamp(n, 0, 255));

export const NAMED_COLOR_HEX: Readonly<Record<string, string>> = {
  black: '#000000', silver: '#c0c0c0', gray: '#808080', grey: '#808080', white: '#ffffff', maroon: '#800000',
  red: '#ff0000', purple: '#800080', fuchsia: '#ff00ff', magenta: '#ff00ff', green: '#008000', lime: '#00ff00',
  olive: '#808000', yellow: '#ffff00', navy: '#000080', blue: '#0000ff', teal: '#008080', aqua: '#00ffff',
  cyan: '#00ffff', orange: '#ffa500', pink: '#ffc0cb', brown: '#a52a2a', indigo: '#4b0082', violet: '#ee82ee',
  gold: '#ffd700', coral: '#ff7f50', crimson: '#dc143c', tomato: '#ff6347', salmon: '#fa8072', beige: '#f5f5dc',
  ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa', whitesmoke: '#f5f5f5', lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', dimgray: '#696969', dimgrey: '#696969',
};

function hslToRgb(h: number, s: number, l: number): RGB {
  const hh = ((h % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + hh / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return { r: byte(f(0) * 255), g: byte(f(8) * 255), b: byte(f(4) * 255) };
}

const NUM_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(%|deg|turn|rad|grad)?$/; // unambiguous digits (no O(n) splits)
// No `\s*` around the arguments and no lazy group: `\(\s*([^()]*?)\s*\)` is cubic on `rgb(` + spaces + `x` (PR #72
// review: 4,000 spaces took 27-58 s through parseColor / the theme). parseParts trims the pieces instead.
const FN_RE = /^(rgba?|hsla?)\(([^()]*)\)$/;
/**
 * Longer input is not a color (the longest valid forms are ~60 characters); also bounds any regex work. Checked after
 * trim(); input over MAX_COLOR_INPUT before trimming is refused without looking at it.
 */
export const MAX_COLOR_LENGTH = 256;
export const MAX_COLOR_INPUT = 4096;

function parseParts(body: string): string[] | null {
  const [main, alpha, ...rest] = body.split('/') as [string, string?, ...string[]];
  if (rest.length) return null;
  // = split(/\s*,\s*|\s+/).filter(Boolean) (empty pieces dropped either way), without the overlapping alternatives
  const parts = main.trim().split(/[\s,]+/).filter(Boolean);
  if (alpha !== undefined) parts.push(alpha.trim());
  return parts.length === 3 || parts.length === 4 ? parts : null;
}

const hueDeg = (p: string) => {
  const n = parseFloat(p);
  return p.endsWith('grad') ? n * 0.9 : p.endsWith('turn') ? n * 360 : p.endsWith('rad') ? (n * 180) / Math.PI : n;
};

function parse(input: unknown, hueUnits: boolean): RGBA | null {
  if (typeof input !== 'string' || input.length > MAX_COLOR_INPUT) return null;
  let s = input.trim();
  if (s.length > MAX_COLOR_LENGTH) return null;
  s = s.toLowerCase();
  if (!s) return null;
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (NAMED_COLOR_HEX[s]) s = NAMED_COLOR_HEX[s];
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (!/^[0-9a-f]+$/.test(hex)) return null;
    if (hex.length === 3 || hex.length === 4) return { r: parseInt(hex[0] + hex[0], 16), g: parseInt(hex[1] + hex[1], 16), b: parseInt(hex[2] + hex[2], 16), a: hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1 };
    if (hex.length === 6 || hex.length === 8) return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16), a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1 };
    return null;
  }
  const m = FN_RE.exec(s);
  if (!m) return null;
  const parts = parseParts(m[2]);
  if (!parts?.every((p) => NUM_RE.test(p))) return null;
  if (!hueUnits && /(?:turn|rad|grad)$/.test(parts[0])) return null;
  const n = (p: string) => parseFloat(p);
  const unit = (p: string) => /[a-z%]+$/.exec(p)?.[0] ?? '';
  const alpha = parts[3] as string | undefined; // 3 or 4 parts
  if (alpha !== undefined && !['', '%'].includes(unit(alpha))) return null;
  const a = alpha === undefined ? 1 : clamp(alpha.endsWith('%') ? n(alpha) / 100 : n(alpha), 0, 1);
  if (m[1].startsWith('rgb')) {
    if (parts.slice(0, 3).some((p) => !['', '%'].includes(unit(p)))) return null;
    const ch = (p: string) => (p.endsWith('%') ? (n(p) / 100) * 255 : n(p));
    return { r: byte(ch(parts[0])), g: byte(ch(parts[1])), b: byte(ch(parts[2])), a };
  }
  if (!parts[1].endsWith('%') || !parts[2].endsWith('%') || parts[0].endsWith('%')) return null;
  return { ...hslToRgb(hueDeg(parts[0]), clamp(n(parts[1]), 0, 100) / 100, clamp(n(parts[2]), 0, 100) / 100), a };
}

/**
 * Parse a color including its alpha (0..1), as an email client would: `transparent` is `{0,0,0,0}` and the hue may use
 * deg / turn / rad / grad. Used by `auditDesign`.
 */
export function parseColorAlpha(input: unknown): RGBA | null {
  return parse(input, true);
}

/**
 * @experimental Exported for hosts while the theme API is discussed in issue #4; may change.
 * Parse a color, ignoring alpha (the editor theme's parser). Stricter than `parseColorAlpha`: `transparent` and hue
 * units other than `deg` are not accepted (such brand colors are passed through to CSS instead of being derived).
 * Strings longer than `MAX_COLOR_LENGTH` (256) after trimming, or `MAX_COLOR_INPUT` (4096) before, are not colors.
 */
export function parseColor(input: unknown): RGB | null {
  if (typeof input === 'string' && input.trim().toLowerCase() === 'transparent') return null;
  const c = parse(input, false);
  return c ? { r: c.r, g: c.g, b: c.b } : null;
}

const hex2 = (n: number) => byte(n).toString(16).padStart(2, '0');
export function toHex(c: RGB): string { return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`; }

/** `top` composited over an opaque `bottom` (alpha blending). */
export function over(top: RGBA, bottom: RGB): RGBA {
  return { r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 };
}

/** sRGB channel (0..255) → linear light (0..1), WCAG 2.x / IEC 61966-2-1 (threshold 0.04045). */
export const srgbToLinear = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };

/** WCAG 2.x relative luminance. */
export function relativeLuminance(c: RGB): number {
  return 0.2126 * srgbToLinear(c.r) + 0.7152 * srgbToLinear(c.g) + 0.0722 * srgbToLinear(c.b);
}

const toRgb = (x: string | RGB): RGB | null => (typeof x === 'string' ? parseColor(x) : x);

/** WCAG contrast ratio (1..21) between two opaque colors; `NaN` when either is invalid. */
export function contrastRatio(a: string | RGB, b: string | RGB): number {
  const ca = toRgb(a), cb = toRgb(b);
  if (!ca || !cb) return NaN;
  const la = relativeLuminance(ca), lb = relativeLuminance(cb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

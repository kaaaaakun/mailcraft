/**
 * Minimal CSS color parsing + WCAG 2.x contrast, DOM-free (used by `auditDesign`).
 * Accepts the same forms as `isSafeColor`: hex (3/4/6/8), rgb()/rgba(), hsl()/hsla() (deg / turn / rad / grad) and the
 * basic named colors. Returns null for anything else.
 */
export interface Rgba { r: number; g: number; b: number; a: number }

const NAMED: Record<string, string> = {
  transparent: '#0000', black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00',
  orange: '#ffa500', purple: '#800080', pink: '#ffc0cb', gray: '#808080', grey: '#808080', silver: '#c0c0c0', maroon: '#800000',
  navy: '#000080', teal: '#008080', olive: '#808000', lime: '#00ff00', aqua: '#00ffff', cyan: '#00ffff', magenta: '#ff00ff',
  fuchsia: '#ff00ff', brown: '#a52a2a', gold: '#ffd700', indigo: '#4b0082', violet: '#ee82ee', crimson: '#dc143c', coral: '#ff7f50',
  salmon: '#fa8072', tomato: '#ff6347', beige: '#f5f5dc', ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa', whitesmoke: '#f5f5f5',
  lightgray: '#d3d3d3', lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', dimgray: '#696969', dimgrey: '#696969',
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (s: string, max: number) => (s.endsWith('%') ? (parseFloat(s) / 100) * max : parseFloat(s));
const alpha = (s: string | undefined) => (s === undefined ? 1 : clamp(s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s), 0, 1));

function hue(h: string): number {
  const n = parseFloat(h);
  const unit = /[a-z]+$/i.exec(h)?.[0].toLowerCase() ?? 'deg';
  const t = unit === 'turn' ? n : unit === 'rad' ? n / (2 * Math.PI) : unit === 'grad' ? n / 400 : n / 360;
  return ((t % 1) + 1) % 1;
}

export function parseCssColor(input: string): Rgba | null {
  let v = input.trim().toLowerCase();
  if (NAMED[v]) v = NAMED[v];
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (m) {
    const h = m[1].length <= 4 ? m[1].split('').map((c) => c + c).join('') : m[1];
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  m = /^(rgba?|hsla?)\((.*)\)$/.exec(v);
  if (!m) return null;
  const p = m[2].split(/[\s,/]+/).filter(Boolean);
  if (p.length < 3 || p.slice(0, 3).some((x) => !Number.isFinite(parseFloat(x)))) return null;
  if (m[1].startsWith('rgb')) return { r: clamp(num(p[0], 255), 0, 255), g: clamp(num(p[1], 255), 0, 255), b: clamp(num(p[2], 255), 0, 255), a: alpha(p[3]) };
  const h = hue(p[0]);
  const s = clamp(parseFloat(p[1]) / 100, 0, 1);
  const l = clamp(parseFloat(p[2]) / 100, 0, 1);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const pp = 2 * l - q;
  const f = (t: number) => {
    t = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    return 255 * (t < 1 / 6 ? pp + (q - pp) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? pp + (q - pp) * (2 / 3 - t) * 6 : pp);
  };
  return { r: f(h + 1 / 3), g: f(h), b: f(h - 1 / 3), a: alpha(p[3]) };
}

/** `top` composited over an opaque `bottom`. */
export const over = (top: Rgba, bottom: Rgba): Rgba => ({
  r: top.r * top.a + bottom.r * (1 - top.a),
  g: top.g * top.a + bottom.g * (1 - top.a),
  b: top.b * top.a + bottom.b * (1 - top.a),
  a: 1,
});

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export const luminance = (c: Rgba) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);

/** WCAG 2.x contrast ratio (1..21) of two opaque colors. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const hex2 = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
export const toHex = (c: Rgba) => `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;

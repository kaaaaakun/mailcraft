/**
 * Global styles of a design (ROADMAP 4-1, WordPress `theme.json` for email): a brand palette, defaults for new text /
 * heading / button blocks, and web fonts. Stored as the optional `design.body.styles`; a design without it renders
 * exactly as before.
 *
 * Every value is validated here (colors with the shared color allow-list, numbers clamped, font names with the font-stack
 * allow-list) and web-font URLs are only ever emitted as a `<link href>` (never `@import` / `url()`), https only, on an
 * allow-listed host. DOM-free.
 */
import { err, isObj, LIMITS, type Ctx, type Obj } from './blocks/fields.js';
import { contrastRatio } from './color.js';
import { clampNum, isSafeColor, isSafeFontFamily, safeUrl, toNumber } from './safe.js';
import type { Block, Design } from './types.js';

/** One named color of the palette (shown as a swatch in every color picker). */
export interface PaletteColor {
  name: string;
  color: string;
}

/** A web font: `family` is the name used in the font stack, `url` the stylesheet that defines it (e.g. Google Fonts). */
export interface WebFont {
  family: string;
  url: string;
}

export interface DesignStyles {
  /** Brand colors (at most 16). */
  palette?: PaletteColor[];
  /** Defaults for new text blocks; `color` is also the inherited text color (Custom HTML, alt text) in the export. */
  text?: { color?: string; fontSize?: number; lineHeight?: number };
  /** Defaults for new headings. */
  heading?: { color?: string };
  /** Defaults for new buttons. */
  button?: { backgroundColor?: string; color?: string; borderRadius?: number };
  /** Web fonts loaded in clients that support them (at most 4). Outlook (Word) never loads them and uses the rest of the stack. */
  fonts?: WebFont[];
}

/** The body with its optional global styles (`styles` moves into `BodySettings` in core/types.ts after #62). */
export type BodyWithStyles = Design['body'] & { styles?: DesignStyles };

export const STYLE_LIMITS = { palette: 16, fonts: 4, name: 40, url: 500 } as const;

/** Hosts a web-font stylesheet may come from unless `RenderOptions.fontHosts` says otherwise. */
export const DEFAULT_FONT_HOSTS: readonly string[] = ['fonts.googleapis.com'];

export const stylesOf = (d: Design): DesignStyles | undefined => (d.body as BodyWithStyles).styles;

/** A single family name (no stack): the font-stack allow-list, no commas / quotes. */
export const isSafeFontName = (v: unknown): v is string => isSafeFontFamily(v) && !/[,'"]/.test(v) && v.trim().length <= STYLE_LIMITS.name;

/**
 * The stylesheet URL of a web font, or '' when it may not be used: `safeUrl`, `https:` only, no credentials / port,
 * host on the allow-list (exact match, lower case), and no characters that would need escaping in an attribute.
 */
export function webFontUrl(url: unknown, hosts: readonly string[] = DEFAULT_FONT_HOSTS): string {
  if (typeof url !== 'string' || url.length > STYLE_LIMITS.url) return '';
  const u = safeUrl(url.trim());
  if (!/^https:\/\//i.test(u) || /["'<>\s\\`]/.test(u)) return '';
  let parsed: URL;
  try { parsed = new URL(u); } catch { return ''; }
  if (parsed.username || parsed.password || parsed.port) return '';
  const allowed = hosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(parsed.hostname.toLowerCase()) ? u : '';
}

/** Fields of the default-style groups: a color, or a numeric range (`[range, integer]`). */
const GROUPS: Record<'text' | 'heading' | 'button', Record<string, 'color' | readonly [readonly [number, number], boolean]>> = {
  text: { color: 'color', fontSize: [LIMITS.fontSize, true], lineHeight: [LIMITS.lineHeight, false] },
  heading: { color: 'color' },
  button: { backgroundColor: 'color', color: 'color', borderRadius: [LIMITS.borderRadius, true] },
};

/**
 * Normalize `body.styles` (validate.ts): every invalid entry is dropped (or a number clamped) with an error. Returns
 * undefined when nothing valid is left, so a design without styles keeps exactly the same JSON.
 */
export function normalizeStyles(raw: unknown, c: Ctx, path = 'body.styles'): DesignStyles | undefined {
  if (raw === undefined) return undefined;
  const bad = (p: string, why = 'invalid; ignored') => err(c, p ? `${path}.${p}` : path, why);
  if (!isObj(raw)) { bad(''); return undefined; }
  const out: Obj = {};
  for (const [g, fields] of Object.entries(GROUPS)) {
    const o = raw[g];
    if (o === undefined) continue;
    if (!isObj(o)) { bad(g); continue; }
    const r: Obj = {};
    for (const [k, spec] of Object.entries(fields)) {
      const v = o[k];
      if (v === undefined) continue;
      if (spec === 'color') {
        if (isSafeColor(v)) r[k] = v.trim(); else bad(`${g}.${k}`);
        continue;
      }
      const n = toNumber(v);
      if (n === undefined) { bad(`${g}.${k}`); continue; }
      const [[lo, hi], int] = spec;
      if (n < lo || n > hi) bad(`${g}.${k}`, `out of range ${lo}..${hi}, clamped`);
      r[k] = clampNum(n, lo, hi, lo, int);
    }
    if (Object.keys(r).length) out[g] = r;
  }
  const list = (key: 'palette' | 'fonts', max: number, read: (o: Obj) => object | undefined) => {
    const v = raw[key];
    if (v === undefined) return;
    if (!Array.isArray(v)) { bad(key); return; }
    if (v.length > max) bad(key, `at most ${max}; the rest ignored`);
    const r = v.slice(0, max).flatMap((x, i) => { const y = isObj(x) ? read(x) : undefined; if (!y) bad(`${key}[${i}]`); return y ? [y] : []; });
    if (r.length) out[key] = r;
  };
  list('palette', STYLE_LIMITS.palette, (p) => isSafeColor(p.color) ? { name: typeof p.name === 'string' ? p.name.replace(/\s+/g, ' ').trim().slice(0, STYLE_LIMITS.name) : '', color: p.color.trim() } : undefined);
  // (the URL host is checked at render time against RenderOptions.fontHosts; here only its shape)
  list('fonts', STYLE_LIMITS.fonts, (f) => isSafeFontName(f.family) && typeof f.url === 'string' && webFontUrl(f.url, [hostOf(f.url)]) ? { family: f.family.trim(), url: f.url.trim() } : undefined);
  return Object.keys(out).length ? out : undefined;
}

const hostOf = (url: string): string => { try { return new URL(url.trim()).hostname; } catch { return ''; } };

/** A new block with the design's style defaults applied (only the keys the styles set; other blocks unchanged). */
export function applyStyles<T extends Block>(block: T, styles: DesignStyles | undefined): T {
  if (!styles) return block;
  const b = block as unknown as Record<string, unknown>;
  const set = (key: string, v: unknown) => { if (v !== undefined && key in b) b[key] = v; };
  if (block.type === 'text') { set('color', styles.text?.color); set('fontSize', styles.text?.fontSize); set('lineHeight', styles.text?.lineHeight); }
  if (block.type === 'heading') set('color', styles.heading?.color);
  if (block.type === 'button') { set('backgroundColor', styles.button?.backgroundColor); set('color', styles.button?.color); set('borderRadius', styles.button?.borderRadius); }
  return block;
}

/** `<link>` tags of the usable web fonts (hidden from Outlook, which would stall on them). '' when there are none. */
export function webFontLinks(styles: DesignStyles | undefined, hosts?: readonly string[]): string {
  const urls = [...new Set((styles?.fonts ?? []).map((f) => webFontUrl(f.url, hosts)).filter(Boolean))];
  if (!urls.length) return '';
  // (the URL has no quotes / angle brackets / whitespace: webFontUrl; `&` is escaped)
  return `<!--[if !mso]><!-->${urls.map((u) => `<link href="${u.replace(/&/g, '&amp;')}" rel="stylesheet" type="text/css">`).join('')}<!--<![endif]-->`;
}

/** The font stack without the web fonts (for Outlook, which falls back to Times New Roman on a font it cannot resolve). */
export function withoutWebFonts(stack: string, styles: DesignStyles | undefined): string {
  const names = new Set((styles?.fonts ?? []).map((f) => f.family.toLowerCase()));
  if (!names.size) return stack;
  const rest = stack.split(',').map((f) => f.trim()).filter((f) => f && !names.has(f.replace(/["']/g, '').trim().toLowerCase()));
  return rest.join(', ') || 'Arial, sans-serif';
}

/**
 * "Apply to existing blocks": restyle every text / heading / button with the defaults, in place. A color that would read
 * worse than WCAG AA on where the block sits (text 4.5:1, headings 3:1 on the row / content background; a button label
 * 4.5:1 on its fill) is left as it was, so a white heading on a dark hero stays white. Returns how many blocks changed and
 * how many kept a color for contrast. Pure apart from mutating `d`.
 */
export function restyleDesign(d: Design): { changed: number; kept: number } {
  const s = stylesOf(d);
  let changed = 0;
  let kept = 0;
  if (!s) return { changed, kept };
  for (const row of d.rows) {
    const bg = row.backgroundColor || d.body.contentBackgroundColor;
    for (const col of row.columns) col.blocks = col.blocks.map((b) => {
      const prev = JSON.stringify(b);
      const next = applyStyles(structuredClone(b), s);
      let keep = false;
      if ((next.type === 'text' || next.type === 'heading') && 'color' in b && next.color !== b.color) {
        const min = next.type === 'heading' ? 3 : 4.5;
        if (!(contrastRatio(next.color, bg) >= min)) { next.color = b.color; keep = true; }
      }
      if (next.type === 'button' && b.type === 'button' && !(contrastRatio(next.color, next.backgroundColor) >= 4.5)) {
        next.color = b.color;
        next.backgroundColor = b.backgroundColor;
        keep = true;
      }
      if (keep) kept++;
      if (JSON.stringify(next) !== prev) changed++;
      return next;
    });
  }
  return { changed, kept };
}

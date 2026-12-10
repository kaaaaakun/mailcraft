/**
 * Global styles of a design (ROADMAP 4-1, WordPress `theme.json` for email): a brand palette, defaults for new text /
 * heading / button blocks, and web fonts. Stored as the optional `design.body.styles`; a design without it renders
 * exactly as before.
 *
 * Every value is validated here (colors with the shared color allow-list, numbers clamped, font names with the font-stack
 * allow-list) and web-font URLs are only ever emitted as a `<link href>` (never `@import` / `url()`), https only, on an
 * allow-listed host. DOM-free.
 */
import { err, fColor, fNum, isObj, LIMITS, type Ctx, type Obj } from './blocks/fields.js';
import { contrastRatio } from './color.js';
import { isSafeColor, isSafeFontFamily } from './safe.js';
import type { Block, Design, DesignStyles, WebFont } from './types.js';

export const STYLE_LIMITS = { palette: 16, fonts: 4, name: 40, url: 500 } as const;

/** Hosts a web-font stylesheet may come from unless `RenderOptions.fontHosts` says otherwise. */
export const DEFAULT_FONT_HOSTS: readonly string[] = ['fonts.googleapis.com'];

export const stylesOf = (d: Design): DesignStyles | undefined => d.body.styles;

/** A single family name (no stack): the font-stack allow-list, no commas / quotes. */
export const isSafeFontName = (v: unknown): v is string => isSafeFontFamily(v) && !/[,'"]/.test(v) && v.trim().length <= STYLE_LIMITS.name;

/**
 * `https://` + a plain host (no credentials / port) + an optional path / query, with nothing that would need escaping in
 * an attribute (no quotes, angle brackets, backslash, backtick, control characters or spaces). Group 1 is the host.
 */
// eslint-disable-next-line no-control-regex
const FONT_URL = /^https:\/\/([a-z0-9.-]+)(?:[/?#][^"'<>\\`\u0000- \u007f]*)?$/i;

/** The stylesheet URL of a web font, or '' when it may not be used: FONT_URL shape, host on the allow-list (exact). */
export function webFontUrl(url: unknown, hosts: readonly string[] = DEFAULT_FONT_HOSTS): string {
  const u = typeof url === 'string' && url.length <= STYLE_LIMITS.url ? url.trim() : '';
  const host = FONT_URL.exec(u)?.[1].toLowerCase();
  return host && hosts.some((h) => h.trim().toLowerCase() === host) ? u : '';
}

/** Keys of the default-style groups (numbers are clamped to the block field ranges in `LIMITS`; the rest are colors). */
const GROUPS = { text: 'color fontSize lineHeight', heading: 'color', button: 'backgroundColor color borderRadius' };

/**
 * Normalize `body.styles` (validate.ts) with the block field helpers: an invalid color / entry is dropped and a number
 * clamped, with an error. Returns undefined when nothing valid is left, so a design without styles keeps the same JSON.
 */
export function normalizeStyles(raw: unknown, c: Ctx, path = 'body.styles'): DesignStyles | undefined {
  if (raw === undefined) return undefined;
  const bad = (p: string, why = 'invalid; ignored') => err(c, `${path}.${p}`, why);
  if (!isObj(raw)) { err(c, path, 'invalid; ignored'); return undefined; }
  const out: Obj = {};
  for (const [g, keys] of Object.entries(GROUPS)) {
    const o = raw[g];
    if (o === undefined) continue;
    if (!isObj(o)) { bad(g); continue; }
    const r: Obj = {};
    for (const k of keys.split(' ')) {
      const range = (LIMITS as Partial<Record<string, readonly [number, number]>>)[k];
      const v = range ? fNum(c, o, k, `${path}.${g}`, range, NaN, k !== 'lineHeight') : fColor(c, o, k, `${path}.${g}`, '');
      if (v === v && v !== '') r[k] = v; // (NaN / '': absent or invalid)
    }
    if (Object.keys(r).length) out[g] = r;
  }
  const list = (key: 'palette' | 'fonts', max: number, read: (o: Obj) => object | false) => {
    const v = raw[key];
    if (v === undefined) return;
    if (!Array.isArray(v)) { bad(key); return; }
    if (v.length > max) bad(key, `at most ${max}; the rest ignored`);
    const r = v.slice(0, max).filter((x, i) => (isObj(x) && read(x)) || bad(`${key}[${i}]`)).map((x: Obj) => read(x));
    if (r.length) out[key] = r;
  };
  const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, STYLE_LIMITS.name) : '');
  list('palette', STYLE_LIMITS.palette, (p) => isSafeColor(p.color) && { name: str(p.name), color: p.color.trim() });
  // (the URL host is checked at render time against RenderOptions.fontHosts; here only its shape)
  list('fonts', STYLE_LIMITS.fonts, (f) => fontOk(f) && webFont(f));
  return Object.keys(out).length ? out : undefined;
}

const fontOk = (f: unknown): f is WebFont => isObj(f) && isSafeFontName(f.family) && typeof f.url === 'string' && FONT_URL.test(f.url.trim());
const webFont = (f: WebFont): WebFont => ({ family: f.family.trim(), url: f.url.trim() });

/**
 * The part of `body.styles` the export uses (the web fonts), validated exactly like `normalizeStyles` but without the
 * editor-only parts (palette, defaults for new blocks: applied when a block is inserted) or error reports: `renderHtml` takes
 * this path so server-side renderers do not ship the full validator (bundle budget, tests/bundle.test.ts).
 */
export function exportStyles(raw: unknown): DesignStyles | undefined {
  const fonts = isObj(raw) && Array.isArray(raw.fonts) ? raw.fonts.slice(0, STYLE_LIMITS.fonts).filter(fontOk).map(webFont) : [];
  return fonts.length ? { fonts } : undefined;
}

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

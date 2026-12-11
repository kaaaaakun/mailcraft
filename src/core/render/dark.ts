/**
 * Dark-mode styles. Elements with optional `dark` colors get a generated class (`mc-dk0`, `mc-dk1`, ...) and the
 * matching `!important` overrides are emitted once in the `<head>`:
 *
 *   @media (prefers-color-scheme: dark) { .mc-dk0 { background-color: ... !important } }   Apple Mail, iOS, Outlook (macOS / iOS / Android), ...
 *   [data-ogsb] .mc-dk0 { background-color: ... !important }                                Outlook.com / new Outlook (marks recolored backgrounds)
 *   [data-ogsc] .mc-dk1 { color: ... !important }                                           Outlook.com / new Outlook (marks recolored text)
 *
 * Class names are generated (never user data) and every color has passed `isSafeColor` in `normalizeDesign`, which
 * excludes `;{}<>` so a value cannot leave its declaration or the `<style>` element.
 */
import { contrastRatio, over, parseColorAlpha, relativeLuminance, toHex, type RGB, type RGBA } from '../color.js';
import { isSafeColor } from '../safe.js';
import type { BodySettings, Row } from '../types.js';

// ---- painted backgrounds + default text colors (issue #23), shared by renderHtml and auditDesign ------------------
const WHITE: RGBA = { r: 255, g: 255, b: 255, a: 1 };
const col = (c: string | undefined) => (c ? parseColorAlpha(c) : null);
/** Defaults for text / links without their own color: light mode (also pinned on the wrapper), and on dark areas. */
export const LIGHT_TEXT = '#000000';
export const LIGHT_LINK = '#0000ee';
export const DARK_TEXT = '#ffffff';
export const DARK_LINK = '#8ab4f8';
/** Same threshold as WCAG's: white text reaches 4.5:1 below it, black text above it. */
export const isDarkBg = (c: RGB) => relativeLuminance(c) < 0.18;
/** Composited (painted) page / content backgrounds in light and dark mode; dark colors replace the light ones. */
export function backdrops(b: BodySettings) {
  const pageLight = over(col(b.backgroundColor) ?? WHITE, WHITE);
  const pageDark = over(col(b.dark?.backgroundColor) ?? pageLight, WHITE);
  return {
    pageLight,
    contentLight: over(col(b.contentBackgroundColor) ?? WHITE, pageLight),
    pageDark,
    contentDark: over(col(b.dark?.contentBackgroundColor) ?? col(b.contentBackgroundColor) ?? WHITE, pageDark),
  };
}
/** Painted background of a row over `base` (the content background of the same mode). */
export const rowBackdrop = (row: Row, base: RGBA, dark: boolean): RGBA => {
  const c = dark ? col(row.dark?.backgroundColor) ?? col(row.backgroundColor) : col(row.backgroundColor);
  return c ? over(c, base) : base;
};
/**
 * Dark-mode default text / link colors on a painted background: light ones (`body.dark.color` or #ffffff) on a dark
 * background, the light-mode ones otherwise (a light card stays black-on-light in dark mode).
 */
// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty color means unset
export const darkDefaults = (b: BodySettings, bg: RGB) => (isDarkBg(bg) ? { text: b.dark?.color || DARK_TEXT, link: DARK_LINK } : { text: LIGHT_TEXT, link: LIGHT_LINK });

/**
 * Dark-mode color for text that has a light-mode `color` but no `dark.color` of its own. Only when dark mode changes the
 * painted background behind it (`bgLight` → `bgDark`) and the light color would fall under WCAG AA there (4.5:1, 3:1
 * for large text): then the dark-mode default of that background (`darkDefaults`), if it reads better. Otherwise
 * undefined (the light color stays). Shared by the renderer and `auditDesign`, so the pre-send check judges what is
 * exported.
 */
export function autoDarkText(b: BodySettings, light: string, bgLight: RGBA, bgDark: RGBA, large: boolean): string | undefined {
  const fg = col(light);
  if (!fg || toHex(bgLight) === toHex(bgDark)) return undefined;
  const min = large ? 3 : 4.5;
  const before = contrastRatio(over(fg, bgDark), bgDark);
  if (before >= min) return undefined;
  const text = darkDefaults(b, bgDark).text;
  const t = col(text);
  return t && contrastRatio(over(t, bgDark), bgDark) > before ? text : undefined;
}

/** Whether exported (sanitized) markup has an `<a>` without its own inline `color` (it takes the inherited link color). */
export const hasUncoloredLink = (html: string) =>
  [...html.matchAll(/<a\b([^>]*)>/gi)].some((m) => !/style\s*=\s*["'](?:[^"']*[;\s])?color\s*:/i.test(m[1]));

export interface DarkDecl {
  color?: string;
  backgroundColor?: string;
  borderColor?: string;
  /** Color of links inside the element (`.mc-dkN a`, not `!important`: links with an inline color keep it). */
  link?: string;
}

export interface DarkSink {
  /** Registers overrides and returns the class name to put on the element ('' when there is nothing to override). */
  add(decl: DarkDecl): string;
  /** Number of registered elements. */
  readonly size: number;
  /** CSS for the `<style>` element ('' when nothing was registered). `nl` separates rules ('' when minifying). */
  css(nl: string): string;
  /** Painted backgrounds behind the blocks being rendered (set per row by renderRow); used by `autoText`. */
  backdrop: { body: BodySettings; light: RGBA; dark: RGBA } | null;
  /** `autoDarkText` for a block in the current row (undefined when there is no backdrop or nothing to fix). */
  autoText(light: string, large: boolean): string | undefined;
}

/** `enabled: false` (color scheme "light" / "light only") registers nothing: no classes, no CSS. */
export function createDarkSink(enabled = true): DarkSink {
  const media: string[] = [];
  const ogsb: string[] = [];
  const ogsc: string[] = [];
  let n = 0;
  return {
    add(d) {
      if (!enabled) return '';
      const ok = (v: string | undefined): v is string => !!v && isSafeColor(v);
      const decls: string[] = [];
      if (ok(d.color)) decls.push(`color:${d.color} !important;`);
      if (ok(d.backgroundColor)) decls.push(`background-color:${d.backgroundColor} !important;`);
      if (ok(d.borderColor)) decls.push(`border-color:${d.borderColor} !important;`);
      if (!decls.length && !ok(d.link)) return '';
      const cls = `mc-dk${n++}`;
      if (decls.length) media.push(`.${cls}{${decls.join('')}}`);
      if (ok(d.link)) media.push(`.${cls} a{color:${d.link};}`);
      if (ok(d.backgroundColor)) ogsb.push(`[data-ogsb] .${cls}{background-color:${d.backgroundColor} !important;}`);
      if (ok(d.color)) ogsc.push(`[data-ogsc] .${cls}{color:${d.color} !important;}`);
      if (ok(d.link)) ogsc.push(`[data-ogsc] .${cls} a{color:${d.link};}`);
      return cls;
    },
    get size() {
      return n;
    },
    backdrop: null,
    autoText(light, large) {
      const bd = this.backdrop;
      return enabled && bd ? autoDarkText(bd.body, light, bd.light, bd.dark, large) : undefined;
    },
    css(nl) {
      if (!n) return '';
      const ind = nl ? '    ' : '';
      return [`@media (prefers-color-scheme:dark){`, ...media.map((r) => ind + r), `}`, ...ogsb, ...ogsc].map((r) => (nl ? '  ' : '') + r).join(nl);
    },
  };
}

/** ` class="a b"` from the non-empty names, or ''. */
export const classAttr = (...names: (string | undefined)[]) => {
  const v = names.filter(Boolean).join(' ');
  return v ? ` class="${v}"` : '';
};

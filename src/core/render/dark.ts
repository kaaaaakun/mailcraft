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
import { isSafeColor } from '../safe.js';
import type { BodySettings } from '../types.js';

/** Dark-mode defaults for text / links without their own color when the content background turns dark (issue #23). */
export const DARK_TEXT = '#ffffff';
/**
 * Whether the content area is dark in dark mode, so that text without its own color needs the dark defaults: a dark
 * content background, or a dark page background showing through a `transparent` content background. Shared with
 * `auditDesign` (`dark-html-uncolored`), which measures the actual contrast.
 */
export const darkContent = (b: BodySettings) => !!(b.dark?.contentBackgroundColor || (b.dark?.backgroundColor && /^\s*transparent\s*$/i.test(b.contentBackgroundColor)));

export interface DarkDecl {
  color?: string;
  backgroundColor?: string;
  borderColor?: string;
}

export interface DarkSink {
  /** Registers overrides and returns the class name to put on the element ('' when there is nothing to override). */
  add(decl: DarkDecl): string;
  /** Number of registered elements. */
  readonly size: number;
  /** CSS for the `<style>` element ('' when nothing was registered). `nl` separates rules ('' when minifying). */
  css(nl: string): string;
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
      if (!decls.length) return '';
      const cls = `mc-dk${n++}`;
      media.push(`.${cls}{${decls.join('')}}`);
      if (ok(d.backgroundColor)) ogsb.push(`[data-ogsb] .${cls}{background-color:${d.backgroundColor} !important;}`);
      if (ok(d.color)) ogsc.push(`[data-ogsc] .${cls}{color:${d.color} !important;}`);
      return cls;
    },
    get size() {
      return n;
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

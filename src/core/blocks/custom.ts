/**
 * Custom blocks (ROADMAP Phase 3, stage 1): `defineBlocks([...])` turns plugin definitions into a `BlockRegistry` that is
 * passed per editor / per render (`createEditor(el, { blocks })`, `renderHtml(d, { blocks })`, `renderPlainText`,
 * `auditDesign`). Nothing is registered globally, so two editors (or tenants) on one page never see each other's blocks.
 *
 * Safety model (docs/PLUGINS.md):
 *  - attrs are normalized from the declared `attributes` before `render` / `plainText` / `audit` see them;
 *  - `render` returns `SafeHtml` built with `ctx.html\`...\`` (every interpolated value is escaped) and the ctx helpers;
 *    plain strings are not accepted;
 *  - the result is sanitized with the Custom HTML allow-list unless the HOST lists the type in `trustedBlocks`. Markup
 *    that the sanitizer would remove but email clients need (Outlook conditional comments, VML buttons, dark-mode classes)
 *    only comes from ctx helpers, as "islands" substituted after sanitizing, so plugins never write `<!--[if mso]>`;
 *  - icons are a small allow-listed SVG subset (or a built-in icon name).
 * Everything here is DOM-free (runs in Node). The render path only needs the `BlockRegistry` interface (custom-types.ts),
 * so renderHtml-only bundles do not include this file.
 */
import type { Delims } from '../render/wrap.js';
import { pad } from '../ids.js';
import { classAttr } from '../render/dark.js';
import { paddingCss, type ExportCtx } from '../render/shared.js';
import { esc, isSafeColor, safeImgSrc, safeUrl } from '../safe.js';
import { sanitizeHtml } from '../sanitize-html.js';
import { cutText } from '../text-cut.js';
import type { Align, CustomBlock, Padding } from '../types.js';
import { buttonBlock } from './button.js';
import { ALIGNS, err, fColor, fieldReader, fNum, fStr, isObj, keeper, newCtx, type Ctx, type Obj } from './fields.js';
import { imageBlock } from './image.js';
import type { BlockRegistry, CompiledBlock, CustomAuditFinding, IconShape } from './custom-types.js';

export type { BlockRegistry, IconShape } from './custom-types.js';

import { pickText, type LocalizedText } from '../localize.js';
export { pickText, type LocalizedText };

/** A declared single value. Values are coerced / clamped / allow-listed like the built-in blocks' fields. */
export type ScalarAttributeSpec =
  | { type: 'string'; default?: string; /** Default 5000 characters. */ maxLength?: number }
  | { type: 'number'; default?: number; min?: number; max?: number; /** Round to an integer (default true). */ integer?: boolean }
  | { type: 'boolean'; default?: boolean }
  | { type: 'color'; default?: string; /** Allow '' (no color). */ allowEmpty?: boolean }
  /** A link / image URL: http(s), mailto, tel, sms, #, /path or {{merge_tag}}; anything else becomes the default. */
  | { type: 'url'; default?: string }
  | { type: 'enum'; options: readonly string[]; default?: string };

/**
 * A repeatable list of items (e.g. a menu's links), each with the declared single values (no nested lists). The list
 * is cut to `max` (default 50, at most 200) and filled up to `min` (default 0) with default items.
 */
export interface ListAttributeSpec {
  type: 'list';
  item: Readonly<Record<string, ScalarAttributeSpec>>;
  min?: number;
  max?: number;
  default?: readonly ListItem[];
}

/**
 * A table of texts: `string[][]`, row by row. Saved data is never cut: rows and columns past `maxRows` (default 50, at most
 * 200) and `maxColumns` (default 6, at most 12) are only not editable, and rows can have different lengths. `render` gets
 * all of it, so it decides what to show.
 */
export interface TableAttributeSpec {
  type: 'table';
  maxRows?: number;
  maxColumns?: number;
  /** Most characters in one cell (default 5000). */
  maxLength?: number;
  default?: readonly (readonly string[])[];
}

/** Declared attribute. */
export type AttributeSpec = ScalarAttributeSpec | ListAttributeSpec | TableAttributeSpec;

/** One item of a list attribute. */
export type ListItem = Record<string, string | number | boolean>;
export type Attrs = Record<string, string | number | boolean | ListItem[] | string[][]>;

import { listBounds } from './list-bounds.js';

/** A control for a single value (also used inside a list item, where `key` is the item's value). */
export type CustomScalarField =
  | {
    kind: 'text' | 'url' | 'textarea'; key: string; label: LocalizedText; placeholder?: LocalizedText;
    /** The merge-tag `{ }` button next to the input when the editor has merge tags (default true; `false` hides it). */
    mergeTags?: boolean;
    /**
     * An image URL (`text` / `url`): like the image block's field, the panel says why the image cannot be shown (not
     * a usable URL, a web page, could not be loaded, merge tag) and fixes a missing https:// / full-width / spaces.
     */
    image?: boolean;
  }
  | { kind: 'number'; key: string; label: LocalizedText; min?: number; max?: number; step?: number }
  | { kind: 'color'; key: string; label: LocalizedText }
  | { kind: 'toggle'; key: string; label: LocalizedText }
  | { kind: 'select'; key: string; label: LocalizedText; options: readonly (readonly [string, LocalizedText])[] }
  | { kind: 'align'; key: string; label?: LocalizedText }
  | { kind: 'hint'; text: LocalizedText };

/**
 * An editor for a `list` attribute: one card per item with the item's `fields`, add / remove (within the attribute's
 * `min` / `max`) and reorder by the arrow buttons, the keyboard (arrow keys on the drag handle, Alt+Up / Alt+Down in an
 * item) or dragging the handle. Each add / remove / move is one undo step.
 */
export interface CustomListField {
  kind: 'list';
  key: string;
  label: LocalizedText;
  /** Controls per item; their `key`s are the item's values (declared in the attribute's `item`). */
  fields: readonly CustomScalarField[];
  /** What one item is called, numbered in its card ("Link" -> "Link 1"). Default "Item". */
  itemLabel?: LocalizedText;
  /** An item value shown next to the number and used in announcements (e.g. the link text). */
  titleKey?: string;
}

/** An editor for a `table` attribute: a grid of text cells, with buttons that add or remove the row or column of the current cell. */
export interface CustomTableField { kind: 'table'; key: string; label: LocalizedText }

/** A control in the properties panel (labels are text, per language). `key` is the attribute it edits. */
export type CustomPanelField = CustomScalarField | CustomListField | CustomTableField;

export interface CustomPanelSection {
  /** Stable id (keeps the user's collapsed state). */
  id: string;
  title: LocalizedText;
  fields: readonly CustomPanelField[];
}

/** Markup made only by `ctx.html` and the ctx helpers (plain strings are rejected). */
export interface SafeHtml { readonly __mcSafe: true }

export interface BoxOptions {
  backgroundColor?: string;
  color?: string;
  /** Pixels; a number = all sides. */
  padding?: number | Partial<Padding>;
  align?: Align;
  borderRadius?: number;
  /** Colors in dark mode (export only). */
  dark?: { backgroundColor?: string; color?: string };
}
export interface ButtonOptions {
  text: string; href: string;
  backgroundColor?: string; color?: string; borderRadius?: number; fontSize?: number;
  paddingX?: number; paddingY?: number; align?: Align;
  dark?: { backgroundColor?: string; color?: string };
}
export interface ImageOptions { src: string; alt: string; href?: string; widthPercent?: number; align?: Align }

/** What `render` gets besides the attrs. */
export interface CustomRenderCtx {
  /** Tagged template: `ctx.html\`<p style="color:${color}">${text}</p>\``. Values are escaped; SafeHtml / arrays are inserted. */
  html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml;
  /** Escape for text or a quoted attribute. */
  esc(v: unknown): string;
  /** A safe link URL (http(s), mailto, tel, sms, #, /path, {{merge_tag}}) or `fallback` (default '#'). Interpolate it with `html`. */
  url(v: unknown, fallback?: string): string;
  /** A safe image source (http(s), /path, {{merge_tag}}, raster data URL) or ''. */
  imageSrc(v: unknown): string;
  /** A validated CSS color or `fallback`. */
  color(v: unknown, fallback: string): string;
  /** The built-in, Outlook-proof button (VML for Outlook on export, dark-mode colors). */
  button(o: ButtonOptions): SafeHtml;
  /** The built-in image (pixel width for Outlook on export, optional link). */
  image(o: ImageOptions): SafeHtml;
  /** A full-width table cell with background / text color / padding / radius and dark-mode colors around `content`. */
  box(o: BoxOptions, content: SafeHtml): SafeHtml;
  /** Shown only by Outlook (Word engine) / hidden from it. */
  mso(content: SafeHtml): SafeHtml;
  notMso(content: SafeHtml): SafeHtml;
  /** True when rendering the export (false on the editor canvas). */
  readonly export: boolean;
  /** Width in px available to the block (export: column width minus padding; canvas: content width). */
  readonly width: number;
  /**
   * The email's font stack without web fonts (`body.styles.fonts`): what Outlook falls back to, for markup that must
   * name a font itself (e.g. VML). Text normally needs no `font-family`: the block's cell carries the email's full
   * stack (web font first), and setting this one on an element would replace the web font in every client.
   */
  readonly fontFamily: string;
}

export interface CustomPlainTextCtx {
  readonly width: number;
  /** One wrapped line. */
  line(text: string): string[];
  /** A heading in the configured style. */
  heading(text: string, level?: 1 | 2 | 3): string[];
  /** Inline "(url)" or a footnote marker, per the `links` option. */
  link(href: string): string;
  /** Sanitized rich HTML as wrapped paragraphs. */
  paragraphs(html: string): string[];
}

export interface CustomAuditCtx {
  /** Report a finding (shown as a `block-custom` issue; message is plain text). */
  report(severity: 'error' | 'warning' | 'info', message: LocalizedText): void;
  /** Audit language ("en", "ja"). */
  readonly locale: string;
  /**
   * Contrast ratio (unrounded) of a color (e.g. a custom text / link color, which the export keeps as it is in dark mode)
   * on the dark-mode background of the block's row (the row's dark background over the content's); null when the export
   * has no dark mode or dark mode does not change that background. Report below 4.5 (3 for large text) like the
   * built-in `dark-contrast-low` check; round only for the message. A required member: a mock ctx in a plugin's own
   * tests needs it too (e.g. `darkContrast: () => null`).
   * `on`: a background of the block's own that the color sits on, over the row's (null also when it hides the row's).
   */
  darkContrast(color: string, on?: string): number | null;
  /**
   * Contrast ratio (unrounded) of a color on the light (normal) background of the block's row (the row's background
   * over the content's); null for an unusable color. For marks without a backdrop of their own (e.g. white icons).
   * Optional, so a mock ctx in a plugin's tests may leave it out: call it as `ctx.lightContrast?.(color)`.
   * `on`: as for `darkContrast`.
   */
  lightContrast?(color: string, on?: string): number | null;
}

export interface CustomBlockDefinition<A extends Attrs = Attrs> {
  /** Namespaced: `vendor/name` (lowercase letters, digits, dashes), e.g. "acme/countdown". */
  type: string;
  title: LocalizedText;
  description?: LocalizedText;
  /** Extra search words for the inserter and `/` (any language). */
  keywords?: readonly string[];
  /** A built-in icon name ("image", "button", "sparkle", ...) or 24x24 SVG content using path / circle / rect / line / polyline / polygon / ellipse. */
  icon?: string;
  /** Version of the attrs shape (default 1). Blocks saved with an older `v` go through `migrate` before use. */
  version?: number;
  migrate?(attrs: Record<string, unknown>, fromVersion: number): Record<string, unknown>;
  attributes: { [K in keyof A]: AttributeSpec };
  /** Padding of a new block (default 10px 20px). */
  padding?: Partial<Padding>;
  panel?: readonly CustomPanelSection[];
  render(attrs: A, ctx: CustomRenderCtx): SafeHtml;
  plainText?(attrs: A, ctx: CustomPlainTextCtx): string | readonly string[];
  audit?(attrs: A, ctx: CustomAuditCtx): void;
  /**
   * Which inherited colors the output relies on (dark mode, issue #59): `text` when it shows text without its own color,
   * `link` when it has links without their own color. Default (omitted or failing): both, i.e. the dark-mode default
   * colors are emitted wherever the block sits on a dark background (always safe, a few bytes more).
   */
  inheritsColor?(attrs: A): { text?: boolean; link?: boolean };
  /**
   * Fill in other attributes from an edit in the panel (ROADMAP 3-3, stage 1), e.g. a video's thumbnail from its link.
   * Called after the person editing changes the top-level attribute `change.key` in the panel; `attrs` are the values
   * with that edit, `change.previous` the values before it. Return the attributes to set, or nothing.
   *
   * - The result goes into the same undo step as the edit, and is normalized like any edit.
   * - Only declared attributes are taken, never `change.key` itself (the field being typed in keeps what was typed).
   * - Called on each panel edit of a top-level field, so on every keystroke (`input`): keep it cheap and idempotent.
   *   Not called on load, pasting a block, undo / redo, list item edits or API changes (`loadDesign`), so a stored design
   *   never changes by itself.
   * - A value the normalizer reports an error for (an unsafe URL, a wrong type, an out-of-range number, too long, too many
   *   items) is dropped, never replaced by the attribute's default (a derive must not wipe a value the person entered);
   *   trimming, list item key order and filling a list to `min` are kept.
   * - A throwing `derive` is ignored (reported in the console); the edit itself is kept.
   */
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- returning nothing means "nothing to fill in"
  derive?(attrs: Readonly<A>, change: { key: keyof A & string; previous: Readonly<A> }): Partial<A> | undefined | void;
}

export interface DefineBlocksOptions {
  /**
   * Types whose `render` output is NOT sanitized (decided by the host, never by the plugin). Only for plugins you wrote
   * or audited: they can then emit any markup.
   */
  trustedBlocks?: readonly string[];
}

import { CUSTOM_TYPE_RE } from '../validate.js';
export { CUSTOM_TYPE_RE };

// ---- icons ------------------------------------------------------------------------------------------------------

const ICON_TAGS = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse']);
const ICON_ATTRS = new Set(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points', 'opacity', 'stroke-width', 'fill', 'stroke']);
const ICON_VALUE = /^[0-9a-zA-Z .,\-+#%]*$/;
const ICON_PAINT = /^(none|currentColor)$/;

/** Parse an SVG fragment into allow-listed shapes; `null` if anything else is in it (scripts, handlers, hrefs, styles...). */
export function parseIcon(svg: string): IconShape[] | null {
  if (typeof svg !== 'string' || svg.length > 4000) return null;
  const out: IconShape[] = [];
  const re = /<([a-z]+)((?:\s+[a-z][a-z0-9-]*\s*=\s*"[^"<>]*")*)\s*\/>|(\s+)/gy;
  let m: RegExpExecArray | null;
  let pos = 0;
  while (pos < svg.length) {
    re.lastIndex = pos;
    m = re.exec(svg);
    if (!m) return null;
    pos = re.lastIndex;
    if (m[3]) continue;
    if (!ICON_TAGS.has(m[1])) return null;
    const attrs: Record<string, string> = {};
    for (const a of m[2].matchAll(/([a-z][a-z0-9-]*)\s*=\s*"([^"]*)"/g)) {
      const [, k, v] = a;
      if (!ICON_ATTRS.has(k) || !ICON_VALUE.test(v)) return null;
      if ((k === 'fill' || k === 'stroke') && !ICON_PAINT.test(v)) return null;
      attrs[k] = v;
    }
    out.push({ tag: m[1], attrs });
  }
  return out.length && out.length <= 32 ? out : null;
}

// ---- attributes -------------------------------------------------------------------------------------------------

type AttrValue = Attrs[string];

const specDefault = (s: AttributeSpec): AttrValue => {
  switch (s.type) {
    case 'list': return normList(newCtx(), {}, 'x', s, '');
    case 'table': return normTable(newCtx(), {}, 'x', s, '');
    case 'number': return s.default ?? (s.min !== undefined && s.min > 0 ? s.min : 0);
    case 'boolean': return s.default ?? false;
    case 'enum': return s.default ?? s.options[0];
    default: return s.default ?? '';
  }
};

/** One list item: each declared value normalized (an item that is not an object counts as empty). */
function normItem(c: Ctx, o: unknown, s: ListAttributeSpec, path: string): ListItem {
  if (!isObj(o)) err(c, path, 'expected an object');
  const [src, kept] = keeper(c)(isObj(o) ? o : {});
  return kept(Object.fromEntries(Object.entries(s.item).map(([k, is]) => [k, normAttr(c, src, k, is, path) as string | number | boolean])));
}

function normList(c: Ctx, raw: Obj, key: string, s: ListAttributeSpec, path: string): ListItem[] {
  const { min, max } = listBounds(s);
  const v = raw[key];
  let src: readonly unknown[];
  if (v === undefined) src = Array.isArray(s.default) ? s.default : [];
  else if (Array.isArray(v)) src = v;
  else { err(c, `${path}.${key}`, 'expected an array; default used'); src = Array.isArray(s.default) ? s.default : []; }
  if (src.length > max) err(c, `${path}.${key}`, `more than ${max} items; cut`);
  const list = src.slice(0, max).map((o, i) => normItem(c, o, s, `${path}.${key}[${i}]`));
  while (list.length < min) list.push(normItem(newCtx(), {}, s, ''));
  return list;
}

/** Every row and cell stays, as many as there are: what the block does not show is still the person's text. */
function normTable(c: Ctx, raw: Obj, key: string, s: TableAttributeSpec, path: string): string[][] {
  const v = raw[key];
  const at = `${path}.${key}`;
  if (v !== undefined && !Array.isArray(v)) err(c, at, 'expected an array of rows; default used');
  const rows: readonly unknown[] = Array.isArray(v) ? v : s.default ?? [];
  const cell: ScalarAttributeSpec = { type: 'string', maxLength: s.maxLength };
  return rows.map((r, i) => {
    if (!Array.isArray(r)) { err(c, `${at}[${i}]`, 'expected an array of cells'); return []; }
    return Array.from(r, (_, j) => normAttr(c, r as unknown as Obj, String(j), cell, `${at}[${i}]`) as string);
  });
}

function normAttr(c: Ctx, raw: Obj, key: string, s: AttributeSpec, path: string): AttrValue {
  if (s.type === 'list') return normList(c, raw, key, s, path);
  if (s.type === 'table') return normTable(c, raw, key, s, path);
  const d = specDefault(s);
  switch (s.type) {
    case 'string': {
      const v = fStr(c, raw, key, path, d as string);
      const max = s.maxLength ?? 5000;
      // never inside a merge tag (#115): `…{{first_na` would be sent as it is
      if (v.length > max) { err(c, `${path}.${key}`, `longer than ${max} characters; cut`); return cutText(v, max, c.mergeDelims); }
      return v;
    }
    case 'number': return fNum(c, raw, key, path, [s.min ?? -1e9, s.max ?? 1e9], d as number, s.integer !== false);
    case 'boolean': {
      const v = raw[key];
      if (v === undefined) return d;
      if (typeof v === 'boolean') return v;
      err(c, `${path}.${key}`, 'expected a boolean');
      return d;
    }
    case 'color': return fColor(c, raw, key, path, d as string, !!s.allowEmpty);
    case 'url': {
      const v = fStr(c, raw, key, path, d as string);
      if (v === '' || safeUrl(v) || safeImgSrc(v)) return v.trim();
      err(c, `${path}.${key}`, 'unsafe URL scheme; default used');
      return d;
    }
    case 'enum': {
      const v = raw[key];
      if (v === undefined) return d;
      if (typeof v === 'string' && s.options.includes(v)) return v;
      err(c, `${path}.${key}`, `must be one of ${s.options.join(', ')}`);
      return d;
    }
  }
}

// ---- SafeHtml ---------------------------------------------------------------------------------------------------

/** Built per render call: owns the island table and the random token so attr values cannot forge islands. */
/** Random token part (crypto when available: not guessable from the outside; a same-realm plugin is trusted code anyway). */
const rnd = (): string => {
  const c = (globalThis as { crypto?: { getRandomValues?(a: Uint32Array): Uint32Array } }).crypto;
  const a = new Uint32Array(3);
  if (c?.getRandomValues) c.getRandomValues(a); else for (let i = 0; i < 3; i++) a[i] = Math.floor(Math.random() * 2 ** 32);
  return Array.from(a, (n) => n.toString(36)).join('');
};

/**
 * One render's markup builder. Helper output that the sanitizer would remove (VML / conditional comments / dark classes)
 * is kept aside as "islands": an island is a pair of tokens (open, close) in the markup, replaced by the stored strings
 * AFTER sanitizing. Only fixed helper markup is stored; the content between the two tokens (box / mso / notMso content)
 * stays in the main string, so it is sanitized like everything else and nested islands resolve in one pass. A pair the
 * sanitizer broke (one token dropped, or out of order) is removed entirely, so a comment opener can never be left open.
 */
class Builder {
  readonly islands: string[] = [];
  readonly token = `mcisl${rnd()}x`;
  readonly made = new WeakMap<object, string>();
  safe(s: string): SafeHtml { const o = Object.freeze({ __mcSafe: true as const }); this.made.set(o, s); return o; }
  str(v: unknown): string {
    if (v === null || v === undefined || v === false) return '';
    if (Array.isArray(v)) return v.map((x) => this.str(x)).join('');
    const made = typeof v === 'object' ? this.made.get(v) : undefined;
    if (made !== undefined) return made;
    return esc(v);
  }
  /** Conditional kind of each island (by its open index): only `mso` / `notMso` islands have one. */
  readonly kinds: (Cond | undefined)[] = [];
  /** Trusted helper markup `open` + `close` around (sanitized) `content`. */
  island(open: string, content?: SafeHtml, close = '', kind?: Cond): SafeHtml {
    const body = content ? this.str(content) : '';
    // the close token must land in text position: content that ends inside a tag / attribute would carry it into one
    if (endsInTag(body)) throw new TypeError('mailcraft: island content cannot end inside a tag or attribute');
    const i = this.islands.push(open, close) - 2;
    this.kinds[i] = kind;
    return this.safe(`${this.token}${i}_${body}${this.token}${i + 1}_`);
  }
  /**
   * Tags opened in `mso()` content must be closed in `mso()` content (the same or a later call, e.g. a ghost table split
   * over two calls), likewise for `notMso()`. Otherwise the sanitizer closes them after the conditional comment, where
   * the closing tags are live in every client and close the wrapper table.
   */
  checkConditionals(s: string): void {
    const re = new RegExp(`${this.token}(\\d+)_`, 'g');
    const open: (Cond | undefined)[] = [];
    const text: Record<Cond, string> = { mso: '', notMso: '' };
    let last = 0;
    const add = (seg: string) => { for (let k = open.length - 1; k >= 0; k--) { const c = open[k]; if (c) { text[c] += seg; return; } } };
    for (const m of s.matchAll(re)) {
      add(s.slice(last, m.index));
      last = m.index + m[0].length;
      if (+m[1] % 2 === 0) open.push(this.kinds[+m[1]]); else open.pop();
    }
    for (const k of ['mso', 'notMso'] as const) {
      if (!tagsBalanced(text[k])) throw new TypeError(`mailcraft: tags opened in ${k}() content must be closed in ${k}() content (see docs/PLUGINS.md)`);
    }
  }
  finish(s: string): string {
    const re = new RegExp(`${this.token}(\\d+)_`, 'g');
    const at = new Map<number, number>();
    for (const m of s.matchAll(re)) {
      // a token inside a tag / attribute value (the sanitizer moved it there) never becomes markup: its pair is dropped
      const i = m.index;
      if (s.lastIndexOf('<', i) > s.lastIndexOf('>', i)) continue;
      if (!at.has(+m[1])) at.set(+m[1], i);
    }
    const ok = (n: number) => { const o = n - (n % 2); const a = at.get(o); const z = at.get(o + 1); return a !== undefined && z !== undefined && a < z; };
    // only the first text-position occurrence of a token is replaced; copies are removed
    return s.replace(re, (_, n: string, off: number) => (ok(+n) && at.get(+n) === off ? this.islands[+n] ?? '' : ''));
  }
}

type Cond = 'mso' | 'notMso';
/** A complete tag (quoted attribute values may contain `<` / `>`). */
const TAG_RE = /<(\/?)([a-zA-Z][\w:-]*)(?:[^"'>]|"[^"]*"|'[^']*')*?(\/?)>/g;
/** `s` ends inside a tag or attribute value (an unterminated `<x ...`). */
const endsInTag = (s: string) => /<[a-zA-Z/!?]/.test(s.replace(TAG_RE, ''));
const VOIDS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
function tagsBalanced(h: string): boolean {
  const st: string[] = [];
  for (const m of h.matchAll(TAG_RE)) {
    const name = m[2].toLowerCase();
    // `<table/>` is an open tag in HTML (the sanitizer keeps it open and closes it later, outside the condition); only
    // void elements and namespaced (VML / Office) names really self-close
    if (VOIDS.has(name) || (m[3] && name.includes(':'))) continue;
    if (!m[1]) st.push(name);
    else if (st.pop() !== name) return false;
  }
  return st.length === 0;
}

const isInsideTag = (s: string) => s.lastIndexOf('<') > s.lastIndexOf('>');
/** Conditional-comment content must not open / close comments itself (it would escape the condition). */
const noComment = (bd: Builder, c: SafeHtml): SafeHtml => {
  if (/<!--|-->|<!\[endif\]/i.test(bd.str(c))) throw new TypeError('mailcraft: mso() / notMso() content cannot contain comments');
  return c;
};

function renderCtx(bd: Builder, x: ExportCtx | undefined, width: number): CustomRenderCtx {
  const box = (o: BoxOptions, content: SafeHtml) => {
    const bg = isSafeColor(o.backgroundColor) ? o.backgroundColor.trim() : '';
    const color = isSafeColor(o.color) ? o.color.trim() : '';
    const p = typeof o.padding === 'number' ? pad(o.padding, o.padding, o.padding, o.padding) : { ...pad(0, 0, 0, 0), ...(o.padding ?? {}) };
    // plugin code is plain JS at runtime: coerce whatever it passed
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion -- typed number, untyped at runtime
    for (const k of ['top', 'right', 'bottom', 'left'] as const) p[k] = Math.max(0, Math.min(200, Math.round(Number(p[k]) || 0)));
    const align = (ALIGNS as readonly unknown[]).includes(o.align) ? o.align : 'left';
    const radius = Math.max(0, Math.min(100, Math.round(Number(o.borderRadius) || 0)));
    const dk = o.dark && x ? x.dark.add({ backgroundColor: isSafeColor(o.dark.backgroundColor) ? o.dark.backgroundColor : undefined, color: isSafeColor(o.dark.color) ? o.dark.color : undefined }) : undefined;
    const style = `${bg ? `background-color:${esc(bg)};` : ''}${color ? `color:${esc(color)};` : ''}padding:${paddingCss(p)};${radius ? `border-radius:${radius}px;` : ''}text-align:${align};`;
    return bd.island(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td${classAttr(dk)} align="${align}"${bg ? ` bgcolor="${esc(bg)}"` : ''} style="${style}">`, content, '</td></tr></table>');
  };
  return {
    html: (strings, ...values) => {
      let s = strings[0];
      values.forEach((v, i) => {
        // SafeHtml (islands) only in text position: inside a tag it would break out of the attribute (arrays included)
        const out = bd.str(v);
        if (isInsideTag(s) && ((v && typeof v === 'object' && bd.made.has(v)) || out.includes(bd.token))) throw new TypeError('mailcraft: SafeHtml cannot be used inside a tag or attribute');
        s += out + strings[i + 1];
      });
      return bd.safe(s);
    },
    esc,
    url: (v, fallback = '#') => safeUrl(v) || fallback,
    imageSrc: (v) => safeImgSrc(v),
    color: (v, fallback) => (isSafeColor(v) ? v.trim() : fallback),
    button: (o) => {
      const raw: Obj = { text: o.text, href: o.href, backgroundColor: o.backgroundColor, color: o.color, borderRadius: o.borderRadius, fontSize: o.fontSize, innerPaddingX: o.paddingX, innerPaddingY: o.paddingY, align: o.align, dark: o.dark };
      const def = buttonBlock.create('b', {});
      const c = newCtx();
      const b = buttonBlock.normalize(fieldReaderOf(c, raw), { id: 'b', type: 'button', padding: def.padding }, def);
      return bd.island(buttonBlock.render(b, x, false));
    },
    image: (o) => {
      // canvas only: a src the export drops leaves a marker the editor turns into a visible reason (never an empty block)
      if (!x && typeof o.src === 'string' && o.src.trim() && !safeImgSrc(o.src)) return bd.island(`<div data-mc-img-bad="${esc(o.src.slice(0, 2000))}"></div>`);
      const def = imageBlock.create('i', {});
      const b = imageBlock.normalize(fieldReaderOf(newCtx(), { src: o.src, alt: o.alt, href: o.href ?? '', widthPercent: o.widthPercent, align: o.align }), { id: 'i', type: 'image', padding: def.padding }, def);
      return bd.island(imageBlock.render(b, x, false));
    },
    box,
    // only the comment markers are islands: the content is sanitized with the rest (unless the host trusts the type)
    mso: (content) => bd.island('<!--[if mso]>', noComment(bd, content), '<![endif]-->', 'mso'),
    notMso: (content) => bd.island('<!--[if !mso]><!-->', noComment(bd, content), '<!--<![endif]-->', 'notMso'),
    export: !!x,
    width,
    fontFamily: x?.fontFamily ?? '',
  };
}

const fieldReaderOf = (c: Ctx, o: Obj) => fieldReader(c, o, 'block');

// ---- compile ----------------------------------------------------------------------------------------------------

function fail(type: unknown, msg: string): never {
  throw new TypeError(`mailcraft defineBlocks: ${typeof type === 'string' ? `"${type.slice(0, 80)}": ` : ''}${msg}`);
}

function compile(def: CustomBlockDefinition, trusted: boolean): CompiledBlock {
  // the definition comes from plugin code (plain JS at runtime): these checks are not redundant whatever the types say
  /* eslint-disable @typescript-eslint/no-unnecessary-condition */
  if (!def || typeof def !== 'object') fail(undefined, 'a definition must be an object');
  const { type } = def;
  if (typeof type !== 'string' || !CUSTOM_TYPE_RE.test(type)) fail(type, 'type must be namespaced "vendor/name" (lowercase letters, digits, dashes)');
  if (typeof def.render !== 'function') fail(type, 'render(attrs, ctx) is required');
  if (def.derive !== undefined && typeof def.derive !== 'function') fail(type, 'derive must be a function');
  if (!def.title || (typeof def.title !== 'string' && typeof def.title !== 'object')) fail(type, 'title is required');
  if (!isObj(def.attributes)) fail(type, 'attributes must be an object');
  const checkSpec = (k: string, s: AttributeSpec, inList: boolean) => {
    if (!isObj(s) || !['string', 'number', 'boolean', 'color', 'url', 'enum', ...(inList ? [] : ['list', 'table'])].includes(s.type)) fail(type, `attribute "${k}": unknown type${inList ? ' (lists cannot be nested)' : ''}`);
    if (s.type === 'enum' && (!Array.isArray(s.options) || !s.options.length)) fail(type, `attribute "${k}": enum needs options`);
    const rows = (s as AttributeSpec).type === 'table' ? (s as unknown as TableAttributeSpec).default : undefined;
    if (rows !== undefined && !(Array.isArray(rows) && rows.every((r) => Array.isArray(r)))) fail(type, `attribute "${k}": default must be an array of rows`);
    if ((s as AttributeSpec).type === 'list') {
      const ls = s as unknown as ListAttributeSpec; // (narrowed by the checks above)
      if (!isObj(ls.item) || !Object.keys(ls.item).length) fail(type, `attribute "${k}": a list needs \`item\` with at least one value`);
      for (const [ik, is] of Object.entries(ls.item)) checkSpec(`${k}.${ik}`, is, true);
      if (ls.default !== undefined && !Array.isArray(ls.default)) fail(type, `attribute "${k}": default must be an array of items`);
    }
  };
  for (const [k, s] of Object.entries(def.attributes)) checkSpec(k, s, false);
  const v0 = def.version;
  const version = typeof v0 === 'number' && Number.isInteger(v0) && v0 > 0 ? v0 : 1;
  /* eslint-enable @typescript-eslint/no-unnecessary-condition */
  let iconShapes: IconShape[] | null = null;
  let iconName = 'sparkle';
  if (typeof def.icon === 'string') {
    if (/^[a-zA-Z]+$/.test(def.icon)) iconName = def.icon;
    else if (!(iconShapes = parseIcon(def.icon))) fail(type, 'icon: only path / circle / rect / line / polyline / polygon / ellipse with geometry attributes are allowed');
  }
  const specs = Object.entries<AttributeSpec>(def.attributes);
  const defaults = (): Attrs => Object.fromEntries(specs.map(([k, s]) => [k, specDefault(s)]));

  /**
   * Migrate (older `v`) and normalize. Never throws: a failing migrate keeps the stored attrs. With `c.keep` also what the
   * definition does not declare (a newer version of the plugin wrote it), except in attrs older than the definition:
   * there it is what a newer definition no longer has.
   */
  const attrsOf = (b: CustomBlock, c: Ctx = newCtx(), path = 'block'): Attrs => {
    let raw: Obj = isObj(b.attrs) ? b.attrs : {};
    const from = typeof b.v === 'number' ? b.v : 1;
    if (from < version && typeof def.migrate === 'function') {
      try { const m = def.migrate(structuredClone(raw), from); if (isObj(m)) raw = m; } catch { err(c, `${path}.attrs`, 'migrate failed; attrs used as stored'); }
    }
    const cx = from < version ? { ...c, keep: undefined } : c;
    const norm = (o: Obj): Attrs => {
      const [read, kept] = keeper(cx)(o);
      return kept(Object.fromEntries(specs.map(([k, s]) => [k, normAttr(cx, read, k, s, `${path}.attrs`)])));
    };
    // a migrate result with throwing getters (or similar) must not break the panel / render: the defaults then
    try { return norm(raw); } catch { err(c, `${path}.attrs`, 'invalid attrs; defaults used'); return norm({}); }
  };

  /** Attributes with an over-long string cut keeping merge tags in the custom delimiters whole (the preset ones always are). */
  const attrsWith = (b: CustomBlock, delims: Delims | undefined) => attrsOf(b, delims ? { ...newCtx(), mergeDelims: delims } : undefined);
  const html = (b: CustomBlock, x: ExportCtx | undefined, canvasWidth = 600, delims?: Delims): string => {
    const bd = new Builder();
    let out: string | undefined;
    try {
      const r: unknown = def.render(attrsWith(b, x?.delims ?? delims), renderCtx(bd, x, x?.width ?? canvasWidth));
      out = typeof r === 'object' && r ? bd.made.get(r) : undefined;
      if (out === undefined) throw new TypeError('render must return ctx.html`...` (or a ctx helper result)');
      bd.checkConditionals(out);
    } catch (e) {
      // eslint-disable-next-line no-console -- a plugin bug is reported to the developer; the block renders empty
      if (typeof console !== 'undefined') console.error(`mailcraft: render of "${type}" failed`, e);
      return '';
    }
    return bd.finish(trusted ? out : sanitizeHtml(out, 'html'));
  };

  return {
    type, version, trusted,
    title: def.title, description: def.description, keywords: [...(def.keywords ?? [])].filter((k) => typeof k === 'string'),
    icon: iconShapes ?? iconName,
    panel: def.panel ?? [],
    attributes: def.attributes,
    create: (id) => ({ id, type: type as CustomBlock['type'], padding: { ...pad(10, 20, 10, 20), ...(def.padding ?? {}) }, ...(version > 1 ? { v: version } : {}), attrs: defaults() }),
    attrs: attrsOf,
    html,
    plainText(b, env) {
      if (typeof def.plainText !== 'function') return [];
      try {
        const r = def.plainText(attrsWith(b, env.delims), {
          width: env.width, line: (t) => env.line(t), link: (u) => env.link(u),
          heading: (t, level = 2) => env.heading(t, level),
          paragraphs: (h) => env.paras(h, 'rich'),
        });
        const lines = typeof r === 'string' ? env.line(r) : Array.isArray(r) ? r.filter((l) => typeof l === 'string') : [];
        return lines.flatMap((l) => l.split(/\r?\n/));
      } catch { return []; }
    },
    inheritsColor(b) {
      if (typeof def.inheritsColor !== 'function') return { text: true, link: true };
      try {
        const r: unknown = def.inheritsColor(attrsOf(b));
        return isObj(r) ? { text: r.text === true, link: r.link === true } : { text: false, link: false };
      } catch { return { text: true, link: true }; }
    },
    derive(attrs, previous, key) {
      if (typeof def.derive !== 'function' || !Object.prototype.hasOwnProperty.call(def.attributes, key)) return null;
      // all of it in the try: a getter / Proxy on the result that throws must not lose the person's edit either
      try {
        const r: unknown = def.derive(structuredClone(attrs), { key, previous: structuredClone(previous) });
        if (!isObj(r)) return null;
        const out: Attrs = {};
        for (const k of Object.keys(def.attributes)) {
          if (k === key || !Object.prototype.hasOwnProperty.call(r, k)) continue;
          const v = r[k];
          if (v !== undefined) out[k] = v as Attrs[string];
        }
        // a copy: a getter / Proxy inside a returned value (a list) must not throw later, outside this try
        return Object.keys(out).length ? structuredClone(out) : null;
      } catch (e) {
        // eslint-disable-next-line no-console -- a plugin bug is reported to the developer; the edit itself is kept
        if (typeof console !== 'undefined') console.error(`mailcraft: derive of "${type}" failed`, e);
        return null;
      }
    },
    audit(b, locale, env) {
      if (typeof def.audit !== 'function') return [];
      const out: CustomAuditFinding[] = [];
      try {
        def.audit(attrsOf(b), {
          locale,
          darkContrast: (color, on) => (typeof color === 'string' && env?.darkContrast ? env.darkContrast(color, on) : null),
          lightContrast: (color, on) => (typeof color === 'string' && env?.lightContrast ? env.lightContrast(color, on) : null),
          report: (severity, message) => { if (['error', 'warning', 'info'].includes(severity)) out.push({ severity, message: pickText(message, locale).slice(0, 500) }); },
        });
      } catch { /* a failing audit hook never breaks the checks */ }
      return out;
    },
  };
}

/**
 * Compile plugin block definitions into a registry for `createEditor({ blocks })`, `renderHtml(d, { blocks })`,
 * `renderPlainText(d, { blocks })` and `auditDesign(d, { blocks })`. Throws a TypeError for an invalid definition or a
 * duplicate type (a developer error: better at startup than a silently missing block).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each definition has its own attrs type (a heterogeneous list); validated at runtime
export function defineBlocks(defs: readonly CustomBlockDefinition<any>[], opts: DefineBlocksOptions = {}): BlockRegistry {
  if (!Array.isArray(defs)) throw new TypeError('mailcraft defineBlocks: expected an array of block definitions');
  const trusted = new Set(Array.isArray(opts.trustedBlocks) ? opts.trustedBlocks : []);
  const map = new Map<string, CompiledBlock>();
  for (const d of defs as readonly CustomBlockDefinition[]) {
    const c = compile(d, false);
    if (map.has(c.type)) fail(c.type, 'defined twice');
    map.set(c.type, trusted.has(c.type) ? compile(d, true) : c);
  }
  return Object.freeze({
    get: (type: string) => map.get(type),
    types: () => [...map.keys()],
    __mcRegistry: true as const,
  });
}

/** Normalize a whole custom block (migrated + validated attrs, current `v`), e.g. before saving. Unknown types are returned as they are. */
export function normalizeCustomBlock(b: CustomBlock, reg: BlockRegistry | undefined, c: Ctx = newCtx(), path = 'block'): CustomBlock {
  const def = reg?.get(b.type);
  if (!def) return b;
  const { v: _v, ...rest } = b;
  return { ...rest, ...(def.version > 1 ? { v: def.version } : {}), attrs: def.attrs(b, c, path) };
}


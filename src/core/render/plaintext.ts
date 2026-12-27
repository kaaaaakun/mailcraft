/**
 * Design JSON → text/plain alternative for multipart emails (`multipart/alternative`).
 *
 * - Rows and columns are linearized (left column first, top to bottom).
 * - Headings are underlined (`===` for h1, `---` for h2/h3), upper-cased, or left plain.
 * - Rich text / Custom HTML is first sanitized (the same allow-list as the HTML export), then converted:
 *   paragraphs, `<br>`, lists (`- ` / `1. `), block quotes (`> `), table rows (cells joined with ` | `), `<hr>`, `<img alt>`.
 * - Links become `text (url)` or footnote references `text [1]` + a list at the end. Links whose text already is the
 *   URL, and `#` / empty / unsafe links, are not repeated.
 * - Buttons become `[Label] url`, images their `[alt]` (plus the link if any).
 * - Lines are wrapped at `width` display columns (CJK counts as 2) without breaking URLs or `{{merge_tags}}`.
 *   CJK text without spaces is broken between characters, never before closing punctuation (、。」 ...).
 * - `{{merge_tags}}` pass through unchanged.
 *
 * - Content hidden in the HTML version (`display:none`, `opacity:0`, `max-height:0`) and invisible preheader filler
 *   (`&zwnj;`, `&#847;`, soft hyphens, ...) are left out.
 *
 * DOM-free; runs in Node, workers and browsers. Never throws on hostile input (the design is normalized first).
 * Every step is linear in the input size (no per-link rescans, tracked line widths, Map lookups for footnotes), so a
 * huge or hostile design costs about as much as rendering its HTML; there is no separate size cap.
 */
import { conditionOf, conditionsById, type DisplayCondition } from '../conditions.js';
import { customDelims, type Delims } from './wrap.js';
import type { RenderOptions } from './shared.js';
import { getBlockDef } from '../blocks/registry.js';
import type { PlainTextEnv } from '../blocks/types.js';
import { tagSpans } from '../merge-tag-scan.js';
import { safeUrl } from '../safe.js';
import { decodeAttrEntities, sanitizeHtml } from '../sanitize-html.js';
import type { Block, CustomBlock, Design } from '../types.js';
import type { BlockRegistry } from '../blocks/custom-types.js';
import { normalizeDesign } from '../validate.js';

export interface PlainTextOptions {
  /** Wrap lines at this many display columns (CJK = 2). 0 disables wrapping. Default 78 (RFC 5322 recommendation). */
  width?: number;
  /** `'inline'` (default): `text (url)`. `'footnotes'`: `text [1]` and a numbered URL list at the end. */
  links?: 'inline' | 'footnotes';
  /** `'underline'` (default): `===` under h1, `---` under h2/h3. `'uppercase'`: upper-cased text. `'plain'`: text only. */
  headings?: 'underline' | 'uppercase' | 'plain';
  /** Put the preheader (hidden in the HTML version) at the top. Default false. */
  includePreheader?: boolean;
  /** Line separator. Default `'\n'` (use `'\r\n'` if your mail library does not convert). */
  newline?: '\n' | '\r\n';
  /** Custom blocks (`defineBlocks`); their `plainText` is used. Custom blocks without a definition are left out. */
  blocks?: BlockRegistry;
  /** The host's display conditions (`RenderOptions.displayConditions`): a conditioned row's text is put between its code. */
  displayConditions?: readonly DisplayCondition[];
  /**
   * The design's merge-tag syntax, as in `RenderOptions.mergeTagSyntax`: with custom delimiters (`{ open, close }`), such
   * tags stay whole too when a line is wrapped or a plugin attribute is cut to its `maxLength` (the preset syntaxes always are).
   */
  mergeTagSyntax?: RenderOptions['mergeTagSyntax'];
}

/** One logical paragraph: hard lines (from `<br>`), a prefix for the first line and one for the following lines. */
interface Para {
  text: string;
  first: string;
  rest: string;
  /** Pre-formatted (no wrapping, no whitespace collapsing). */
  pre?: boolean;
  /** Consecutive paragraphs with the same group (items of one list, rows of one table) are not separated by a blank line. */
  group?: number;
}

// ---- display width / wrapping ---------------------------------------------------------------------------------

const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;
/** Zero-width code points: combining marks, format characters (ZWJ, ZWSP, soft hyphen, bidi marks), variation selectors. */
const ZERO_WIDTH = /[\p{M}\p{Cf}\uFE00-\uFE0F]/gu;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
/** Width of one grapheme cluster (or one code point when Intl.Segmenter is unavailable). */
const charWidth = (g: string) => {
  const c = g.replace(ZERO_WIDTH, '');
  if (!c) return 0;
  return WIDE.test(c) || EMOJI.test(c) || (c.codePointAt(0) ?? 0) > 0xffff ? 2 : 1;
};
/** The last element, or undefined for an empty array. */
const last = <T>(a: readonly T[]): T | undefined => a[a.length - 1];
interface Segmenter { segment(s: string): Iterable<{ segment: string }> }
const segmenter: Segmenter | null = (() => {
  try {
    const S = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => Segmenter }).Segmenter;
    return S ? new S(undefined, { granularity: 'grapheme' }) : null;
  } catch {
    return null;
  }
})();
/**
 * Code points that can join a neighbor into one grapheme cluster (UAX #29): combining / spacing marks and variation
 * selectors (\p{M}), format characters incl. ZWJ (\p{Cf}), emoji and skin-tone modifiers, regional indicators, conjoining
 * Hangul jamo, Thai / Lao SARA AM, the Prepend / Extend letters outside \p{M} (Malayalam dot reph, halfwidth kana voiced
 * marks, the Brahmic scripts of U+11000-11FFF, Kirat Rai) and CR (CR LF). Without any of them every code point is its
 * own cluster, so the (slow) Intl.Segmenter is skipped: plain CJK / kana / precomposed Hangul / accented Latin text
 * (issue #33). Checked against Intl.Segmenter for every code point (tests/plaintext-perf.test.ts).
 */
// eslint-disable-next-line no-misleading-character-class -- a set of single code points (marks included on purpose), not a sequence
const CLUSTERING = /[\p{M}\p{Cf}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u1100-\u11ff\ua960-\ua97f\ud7b0-\ud7ff\u0e33\u0eb3\u0d4e\uff9e\uff9f\u{11000}-\u{11fff}\u{16d40}-\u{16d7f}\r]/u;
/** User-perceived characters: grapheme clusters via Intl.Segmenter, code points as a fallback (which only over-counts). */
function graphemes(s: string): string[] {
  // eslint-disable-next-line no-control-regex, @typescript-eslint/no-misused-spread -- an ASCII range check; code points are the documented fallback
  if (!segmenter || /^[\x00-\x7f]*$/.test(s) || !CLUSTERING.test(s)) return [...s];
  const out: string[] = [];
  for (const x of segmenter.segment(s)) out.push(x.segment);
  return out;
}
/** Display width in columns: CJK / emoji = 2; combining marks, variation selectors and zero-width characters = 0. */
export const displayWidth = (s: string) => {
  if (/^[\x20-\x7e]*$/.test(s)) return s.length;
  let w = 0;
  for (const g of graphemes(s)) w += charWidth(g);
  return w;
};
/** Characters that must not start a line (Japanese kinsoku shori + ASCII closing punctuation). */
const NO_LINE_START = /^[、。，．・：；？！ー〜」』）】〕〉》”’ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ)\]}!?,.:;%]/;
/** Tokens that must never be split (merge tags count as one plain character here, see `wrapLine`). */
const UNBREAKABLE = /^(?:[a-z][a-z0-9+.-]*:\S+|\S+@\S+)$/i;

/** `s` in pieces: every merge tag whole, the text between them as `split` cuts it. */
function* aroundTags(s: string, spans: readonly [number, number][], split: (text: string) => Iterable<string>): Generator<{ part: string; tag: boolean }> {
  let pos = 0;
  for (const [start, end] of spans) {
    for (const part of split(s.slice(pos, start))) yield { part, tag: false };
    yield { part: s.slice(start, end), tag: true };
    pos = end;
  }
  for (const part of split(s.slice(pos))) yield { part, tag: false };
}

/** The words of a line; a merge tag is never cut, also not at its spaces (`{{ name }}`): the sending service must find it. */
function words(line: string, delims?: Delims): string[] {
  const spans = tagSpans(line, delims);
  if (!spans.length) return line.split(' ').filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const { part, tag } of aroundTags(line, spans, (text) => [text])) {
    if (tag) { cur += part; continue; }
    const [first, ...rest] = part.split(' ');
    cur += first;
    for (const w of rest) { if (cur) out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out;
}

function splitWide(token: string, room: number, width: number, delims?: Delims): string[] {
  // Break a long CJK / mixed token into chunks that fit; the first chunk fills the remaining room.
  // Splits between grapheme clusters only (an emoji sequence or a base letter + combining mark stays together), and
  // never inside a merge tag.
  const out: string[] = [];
  let cur = '';
  let cw = 0;
  let limit = room;
  for (const { part: ch, tag } of aroundTags(token, tagSpans(token, delims), graphemes)) {
    const w = tag ? displayWidth(ch) : charWidth(ch);
    if (cw + w > limit && cur && (tag || !NO_LINE_START.test(ch))) {
      out.push(cur);
      cur = '';
      cw = 0;
      limit = width;
    }
    cur += ch;
    cw += w;
  }
  if (cur) out.push(cur);
  return out;
}

/** The word with every merge tag as one character: no spaces, so `UNBREAKABLE` stays linear and sees a URL with a tag in it as a URL. */
const plainWord = (tok: string, delims?: Delims) => [...aroundTags(tok, tagSpans(tok, delims), (text) => [text])].map((x) => (x.tag ? '_' : x.part)).join('');

/** Greedy word wrap of one hard line. Returns the wrapped lines (without prefixes). Linear in the line length. */
function wrapLine(line: string, width: number, firstRoom: number, restRoom: number, delims?: Delims): string[] {
  if (width <= 0) return [line];
  const lines: string[] = [];
  let cur = '';
  let cw = 0; // display width of `cur`, tracked so that wrapping stays linear
  let room = firstRoom;
  const push = () => {
    lines.push(cur);
    cur = '';
    cw = 0;
    room = restRoom;
  };
  for (const tok of words(line, delims)) {
    const tw = displayWidth(tok);
    const need = cur ? cw + 1 + tw : tw;
    if (need <= room) {
      cur = cur ? `${cur} ${tok}` : tok;
      cw = need;
      continue;
    }
    // eslint-disable-next-line no-control-regex -- an ASCII range check
    if (tw > room && /[^\x00-\x7f]/.test(tok) && !UNBREAKABLE.test(plainWord(tok, delims))) {
      // CJK-ish long token: fill the current line, then continue on new lines.
      const tag = tagSpans(tok, delims).at(0);
      if (cur && tag?.[0] === 0 && displayWidth(tok.slice(0, tag[1])) > room - cw - 1) push(); // starts with a tag that does not fit here
      const left = cur ? room - cw - 1 : room;
      const chunks = splitWide(tok, left > 1 ? left : restRoom, restRoom, delims);
      if (cur && left > 1) chunks[0] = `${cur} ${chunks[0]}`;
      else if (cur) push();
      for (let i = 0; i < chunks.length - 1; i++) {
        cur = chunks[i];
        push();
      }
      cur = chunks[chunks.length - 1];
      cw = displayWidth(cur);
      continue;
    }
    if (cur) push();
    cur = tok; // may overflow (URL, merge tag, very long word): never broken
    cw = tw;
  }
  if (cur || !lines.length) lines.push(cur);
  return lines;
}

function formatPara(p: Para, width: number, delims?: Delims): string[] {
  const out: string[] = [];
  const hard = p.text.replace(/\r\n?/g, '\n').split('\n');
  hard.forEach((h, hi) => {
    const firstPrefix = hi === 0 ? p.first : p.rest;
    const line = p.pre ? h : h.replace(/[ \t ]+/g, ' ').trim();
    const wrapped = p.pre ? [line] : wrapLine(line, width, Math.max(10, width - displayWidth(firstPrefix)), Math.max(10, width - displayWidth(p.rest)), delims);
    wrapped.forEach((l, i) => out.push(((hi === 0 && i === 0 ? firstPrefix : p.rest) + l)
      .trimEnd())); // = replace(/\s+$/, '') (same whitespace set), without its quadratic retries on long runs
  });
  return out;
}

// ---- HTML → paragraphs ------------------------------------------------------------------------------------------

const BLOCK_TAGS = new Set('p div h1 h2 h3 h4 h5 h6 ul ol li blockquote table thead tbody tfoot tr pre section article header footer figure figcaption dl dt dd address center caption'.split(' '));

interface LinkSink {
  ref(url: string): string;
}

const attr = (attrs: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(attrs);
  return m ? decodeAttrEntities(m[1]) : undefined;
};

/** Display form of a link target: `mailto:a@b` → `a@b`, `tel:+1` → `+1`. */
const showUrl = (href: string) => href.replace(/^(?:mailto|tel):/i, '');
const sameText = (text: string, href: string) => {
  const n = (s: string) => s.trim().replace(/^(?:mailto:|tel:|sms:|https?:\/\/)/i, '').replace(/\/$/, '').toLowerCase();
  return n(text) === n(href);
};

const VOID_TAGS = new Set(['br', 'img', 'hr', 'wbr']);
/** `s` without leading / trailing characters from `set` (index loops: linear on any run). */
export function stripChars(s: string, set: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && set.includes(s[a])) a++;
  while (b > a && set.includes(s[b - 1])) b--;
  return s.slice(a, b);
}
/**
 * Inline styles that hide content in the HTML version: `display:none`, `opacity:0`, `max-height:0` / `max-width:0`
 * (the usual preheader / "mobile only" tricks). `hidden`, `aria-hidden` and `mso-hide` never get here: the sanitizer
 * removes them before conversion.
 *
 * Evaluated per declaration (issue #63) without a regex that has two adjacent whitespace runs: the style is split on
 * `;`, each declaration on its first `:`, name and value are trimmed, a trailing `!important` is cut with `endsWith`,
 * and only then small regexes anchored at both ends (and free of `\s`) check the value. So no input can backtrack:
 * an unanchored `(?:^|;)\s*…` restarted at every position of a long whitespace run, and even an anchored
 * `:\s*0*…(?:\s*!important)?$` is quadratic on `opacity:` + spaces + `x`.
 */
const ZERO_OPACITY = /^0*(?:\.0*)?%?$/;
const ZERO_LENGTH = /^0+(?:\.0*)?(?:px|em|rem|%)?$/i;
/** Whether an inline style hides its element: `display:none`, `opacity:0`, `max-height:0` / `max-width:0`. */
export function isHiddenStyle(style: string): boolean {
  for (const decl of style.split(';')) {
    const c = decl.indexOf(':');
    if (c < 0) continue;
    const name = decl.slice(0, c).trim().toLowerCase();
    let v = decl.slice(c + 1).trim();
    if (v.toLowerCase().endsWith('!important')) v = v.slice(0, -10).trimEnd();
    if (name === 'display' ? v.toLowerCase() === 'none'
      : name === 'opacity' ? ZERO_OPACITY.test(v)
      : (name === 'max-height' || name === 'max-width') && ZERO_LENGTH.test(v)) return true;
  }
  return false;
}
/** Invisible filler (ZWNJ, ZWSP, word joiner, BOM, CGJ, soft hyphen), e.g. `&zwnj;&nbsp;` preheader padding. ZWJ is kept (emoji). */
// eslint-disable-next-line no-misleading-character-class -- single invisible code points (CGJ U+034F included on purpose)
const FILLER = /[​‌⁠﻿͏­]/g;

/**
 * Decodes character references in text content. Same as `decodeAttrEntities`, except the text-content rule for
 * legacy names without `;`: they are decoded even when followed by a letter or digit (`&ampx` → `&x`, `&copy2` → `©2`).
 */
function decodeText(s: string): string {
  return s.replace(/&(?:#[xX][0-9a-fA-F]+;?|#\d+;?|([a-zA-Z][a-zA-Z0-9]*)(;?))/g, (m, name: string | undefined, semi: string) => {
    if (!name || semi) return decodeAttrEntities(m);
    for (let k = Math.min(name.length, 8); k >= 2; k--) {
      const ref = `&${name.slice(0, k)}`;
      const d = decodeAttrEntities(ref); // at the end of the string the attribute rule does not apply
      if (d !== ref) return d + name.slice(k);
    }
    return m;
  });
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
/** `<ol type>` numbering: 1, a / A, i / I (falls back to digits outside the representable range). */
function listLabel(n: number, type: string): string {
  if ((type === 'a' || type === 'A') && n >= 1) {
    let s = '';
    for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(97 + ((x - 1) % 26)) + s;
    return type === 'A' ? s.toUpperCase() : s;
  }
  if ((type === 'i' || type === 'I') && n >= 1 && n < 4000) {
    let s = '';
    let x = n;
    for (const [v, r] of ROMAN) for (; x >= v; x -= v) s += r;
    return type === 'I' ? s.toUpperCase() : s;
  }
  return String(n);
}

/** Converts sanitized HTML (sanitizeHtml output) into paragraphs. */
function htmlToParas(html: string, links: LinkSink): Para[] {
  const paras: Para[] = [];
  /** Open lists. `pad` = spaces as wide as the current item's marker (indent of its continuation paragraphs). */
  const lists: { ordered: boolean; n: number; type: string; pad: string }[] = [];
  /** Open links: their text so far (capped, only for the "text is the URL" check) and the paragraph count at `<a>`. */
  const anchors: { href: string; text: string; paras: number }[] = [];
  let quote = 0;
  let pre = 0;
  let cur = '';
  let first: string | null = null; // list marker waiting for the item's first non-empty paragraph
  let row: string[] | null = null;
  let group = 0; // id of the current top-level list / table
  let hidden: { tag: string; depth: number } | null = null; // inside a display:none (etc.) element

  const quotePrefix = () => '> '.repeat(quote);
  const listIndent = () => '   '.repeat(Math.max(0, lists.length - 1));
  const flush = () => {
    // Index loops instead of `replace(/^\n+|\n+$/g)` / `replace(/[ \t]*\n[ \t]*/g, '\n')`: those retry from every
    // position of a long run without a match (quadratic on e.g. 40k spaces in a paragraph, PR #72 review).
    const text = pre ? stripChars(cur, '\n') : cur.split('\n').map((l) => stripChars(l, ' \t')).join('\n').trim();
    if (text.replace(/\n/g, '').trim()) {
      const base = quotePrefix() + listIndent();
      const pad = lists.length ? lists[lists.length - 1].pad : '';
      paras.push({ text, first: base + (first ?? pad), rest: base + pad, pre: pre > 0, group: row || lists.length ? group : undefined });
      first = null; // only once something was output: `<li><p>…` keeps its marker
    }
    cur = '';
  };
  const addText = (t: string) => {
    cur += t;
    const a = last(anchors);
    if (a && a.text.length < 2048) a.text += t;
  };

  for (const m of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g)) {
    const text = m[4] as string | undefined; // unmatched groups are undefined
    if (text !== undefined) {
      if (hidden) continue;
      const t = decodeText(text).replace(FILLER, '');
      addText(pre ? t : t.replace(/\s+/g, ' '));
      continue;
    }
    const close = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = (m[3] as string | undefined) ?? '';
    if (hidden) {
      if (tag === hidden.tag && !VOID_TAGS.has(tag)) {
        if (!close) hidden.depth++;
        else if (--hidden.depth < 0) hidden = null;
      }
      continue;
    }
    if (!close && isHiddenStyle(attr(attrs, 'style') ?? '')) {
      // hidden in the HTML version (preheader filler, desktop/mobile duplicates): skip the whole element
      if (!VOID_TAGS.has(tag)) hidden = { tag, depth: 0 };
      continue;
    }
    if (tag === 'br') {
      addText(row ? ' ' : '\n');
      continue;
    }
    if (tag === 'a') {
      if (!close) anchors.push({ href: safeUrl(attr(attrs, 'href') ?? ''), text: '', paras: paras.length });
      else {
        const a = anchors.pop();
        if (a?.href && a.href !== '#') {
          const text = a.text.trim();
          if (!sameText(text, a.href)) {
            const ref = links.ref(a.href);
            // A link around block content (`<a><p>A</p><p>B</p></a>`) whose text was already output:
            // put the reference after the last paragraph instead of on a line of its own.
            if (text && paras.length > a.paras && !/\S/.test(cur)) paras[paras.length - 1].text += ` ${ref}`;
            else cur += text ? ` ${ref}` : ref;
          }
        }
      }
      continue;
    }
    if (tag === 'img') {
      const alt = (attr(attrs, 'alt') ?? '').trim();
      if (alt) addText(`[${alt}]`);
      continue;
    }
    if (tag === 'hr') {
      flush();
      paras.push({ text: '-'.repeat(20), first: quotePrefix(), rest: quotePrefix(), pre: true });
      continue;
    }
    if (tag === 'td' || tag === 'th') {
      if (close && row) {
        row.push(cur.replace(/\s+/g, ' ').trim());
        cur = '';
      } else if (!close && !row) row = [];
      continue;
    }
    if (!BLOCK_TAGS.has(tag)) continue; // inline formatting (b, i, span, ...) only contributes text
    if (tag === 'table' && !close && !lists.length) group++;
    if (tag === 'tr') {
      if (close && row) {
        const cells = row.filter(Boolean);
        cur = cells.join(' | ');
        flush(); // still marked as a table row
        row = null;
      } else if (!close) {
        flush();
        row = [];
      }
      continue;
    }
    if (row) {
      // block markup inside a table cell (`<td><p>A</p><p>B</p></td>`): keep the cell on one line, words separated
      if (cur && !cur.endsWith(' ')) cur += ' ';
      continue;
    }
    flush();
    if (tag === 'ul' || tag === 'ol') {
      if (close) lists.pop();
      else {
        if (!lists.length) group++;
        const start = parseInt(attr(attrs, 'start') ?? '', 10);
        lists.push({ ordered: tag === 'ol', n: (Number.isFinite(start) ? start : 1) - 1, type: attr(attrs, 'type') ?? '1', pad: '' });
      }
    } else if (tag === 'li') {
      if (close) first = null; // an empty item outputs nothing
      else {
        const l = last(lists);
        first = l?.ordered ? `${listLabel(++l.n, l.type)}. ` : '- ';
        if (l) l.pad = ' '.repeat(first.length);
      }
    } else if (tag === 'blockquote') quote = Math.max(0, quote + (close ? -1 : 1));
    else if (tag === 'pre') pre = Math.max(0, pre + (close ? -1 : 1));
  }
  if (row) {
    cur = [...row, cur.replace(/\s+/g, ' ').trim()].filter(Boolean).join(' | ');
    row = null;
  }
  flush();
  return paras;
}

// ---- blocks ---------------------------------------------------------------------------------------------------------

function headingLines(text: string, level: number, style: PlainTextOptions['headings'], width: number, delims?: Delims): string[] {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return [];
  if (style === 'uppercase') {
    const upper = [...aroundTags(t, tagSpans(t, delims), (text) => [text.toUpperCase()])].map((x) => x.part).join('');
    return formatPara({ text: upper, first: '', rest: '' }, width, delims);
  }
  const lines = formatPara({ text: t, first: '', rest: '' }, width, delims);
  if (style === 'plain') return lines;
  let w = 0; // (no Math.max(...spread): a call spread overflows the stack at ~10^5 arguments)
  for (const l of lines) w = Math.max(w, displayWidth(l));
  return [...lines, (level === 1 ? '=' : '-').repeat(width > 0 ? Math.min(w, width) : w)];
}

function blockLines(b: Block, o: Required<Omit<PlainTextOptions, 'newline' | 'blocks' | 'displayConditions' | 'mergeTagSyntax'>>, links: LinkSink, reg?: BlockRegistry, delims?: Delims): string[] {
  const paras = (ps: Para[]) => {
    const out: string[] = [];
    ps.forEach((p, i) => {
      // separate paragraphs with a blank line, but keep list items / table rows together
      if (i > 0 && !(p.group !== undefined && p.group === ps[i - 1].group)) out.push('');
      for (const l of formatPara(p, o.width, delims)) out.push(l); // not push(...): RangeError past ~10^5 lines (PR #72 review)
    });
    return out;
  };
  const env: PlainTextEnv = {
    width: o.width,
    paras: (html, profile) => paras(htmlToParas(sanitizeHtml(html, profile), links)),
    heading: (text, level) => headingLines(text, level, o.headings, o.width, delims),
    line: (text) => formatPara({ text, first: '', rest: '' }, o.width, delims),
    link: (href) => links.ref(href),
    showUrl,
    ...(delims ? { delims } : {}),
  };
  return getBlockDef(b.type as string)?.plainText(b, env) ?? reg?.get(b.type)?.plainText(b as CustomBlock, env) ?? [];
}

/**
 * Plain-text version of the design, for the `text/plain` part of a multipart email.
 * Output ends with a single newline; blocks are separated by one blank line.
 */
export function renderPlainText(input: Design, opts: PlainTextOptions = {}): string {
  const d = normalizeDesign(input);
  const width = typeof opts.width === 'number' && Number.isFinite(opts.width) ? Math.max(0, Math.min(1000, Math.floor(opts.width))) : 78;
  const o = {
    width: width > 0 ? Math.max(20, width) : 0,
    links: opts.links === 'footnotes' ? 'footnotes' : 'inline',
    headings: opts.headings === 'uppercase' || opts.headings === 'plain' ? opts.headings : 'underline',
    includePreheader: !!opts.includePreheader,
  } as const;

  const notes: string[] = [];
  const noteIndex = new Map<string, number>();
  const links: LinkSink = {
    ref(url) {
      if (o.links === 'inline') return `(${showUrl(url)})`;
      let i = noteIndex.get(url);
      if (i === undefined) noteIndex.set(url, (i = notes.push(url) - 1));
      return `[${i + 1}]`;
    },
  };

  const chunks: string[][] = [];
  const delims = customDelims(opts.mergeTagSyntax);
  if (o.includePreheader && d.body.preheader.trim()) chunks.push(formatPara({ text: d.body.preheader.trim(), first: '', rest: '' }, o.width, delims));
  const conds = conditionsById(opts.displayConditions);
  // a conditioned row's links stay inline even with footnotes: the footnote list is outside every condition, so a
  // VIP-only URL there would reach every recipient (PR #130 review)
  const inline: LinkSink = { ref: (url) => `(${showUrl(url)})` };
  for (const row of d.rows) {
    const rowChunks: string[][] = [];
    const c = conditionOf(row, conds);
    for (const col of row.columns) for (const b of col.blocks) {
      const lines = blockLines(b, o, c ? inline : links, opts.blocks, delims);
      if (lines.some((l) => l.trim())) rowChunks.push(lines);
    }
    // a conditioned row: its code on a line of its own before / after the row's text (one chunk, so no blank line
    // inside the condition: a false condition leaves only the separators of the rows around it)
    if (c && rowChunks.length) chunks.push([c.before, ...rowChunks.flatMap((x, i) => (i ? ['', ...x] : x)), c.after]);
    else chunks.push(...rowChunks);
  }
  if (notes.length) {
    chunks.push(['-'.repeat(o.width > 0 ? Math.min(o.width, 40) : 40)]);
    chunks.push(notes.map((u, i) => `[${i + 1}] ${showUrl(u)}`));
  }

  const text = chunks
    .map((c) => c.join('\n'))
    .join('\n\n')
    .replace(/\r\n?/g, '\n') // no bare CR in the output (RFC 5322), whatever the newline option
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '');
  const nl = opts.newline === '\r\n' ? '\r\n' : '\n';
  return (text ? `${text}\n` : '').replace(/\n/g, nl);
}

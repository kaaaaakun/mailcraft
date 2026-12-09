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
 * DOM-free; runs in Node, workers and browsers. Never throws on hostile input (the design is normalized first).
 */
import { safeImgSrc, safeUrl } from '../safe.js';
import { decodeAttrEntities, sanitizeHtml } from '../sanitize-html.js';
import type { Block, Design } from '../types.js';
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
const charWidth = (ch: string) => (WIDE.test(ch) ? 2 : ch.codePointAt(0)! > 0xffff ? 2 : 1);
export const displayWidth = (s: string) => {
  let w = 0;
  for (const ch of s) w += charWidth(ch);
  return w;
};
/** Characters that must not start a line (Japanese kinsoku shori + ASCII closing punctuation). */
const NO_LINE_START = /^[、。，．・：；？！ー〜」』）】〕〉》”’ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ)\]}!?,.:;%]/;
/** Tokens that must never be split. */
const UNBREAKABLE = /^(?:[a-z][a-z0-9+.-]*:\S+|\{\{[^}]*\}\}|\S+@\S+)$/i;

function splitWide(token: string, room: number, width: number): string[] {
  // Break a long CJK / mixed token into chunks that fit; the first chunk fills the remaining room.
  const out: string[] = [];
  let cur = '';
  let cw = 0;
  let limit = room;
  for (const ch of token) {
    const w = charWidth(ch);
    if (cw + w > limit && cur && !NO_LINE_START.test(ch)) {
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

/** Greedy word wrap of one hard line. Returns the wrapped lines (without prefixes). */
function wrapLine(line: string, width: number, firstRoom: number, restRoom: number): string[] {
  if (width <= 0) return [line];
  const lines: string[] = [];
  let cur = '';
  let room = firstRoom;
  const push = () => {
    lines.push(cur);
    cur = '';
    room = restRoom;
  };
  for (const tok of line.split(' ').filter(Boolean)) {
    const tw = displayWidth(tok);
    const need = cur ? displayWidth(cur) + 1 + tw : tw;
    if (need <= room) {
      cur = cur ? `${cur} ${tok}` : tok;
      continue;
    }
    if (tw > room && !UNBREAKABLE.test(tok) && /[^\x00-\x7f]/.test(tok)) {
      // CJK-ish long token: fill the current line, then continue on new lines.
      const left = cur ? room - displayWidth(cur) - 1 : room;
      const chunks = splitWide(tok, left > 1 ? left : restRoom, restRoom);
      if (cur && left > 1) chunks[0] = `${cur} ${chunks[0]}`;
      else if (cur) push();
      for (let i = 0; i < chunks.length - 1; i++) {
        cur = chunks[i];
        push();
      }
      cur = chunks[chunks.length - 1];
      continue;
    }
    if (cur) push();
    cur = tok; // may overflow (URL, merge tag, very long word): never broken
  }
  if (cur || !lines.length) lines.push(cur);
  return lines;
}

function formatPara(p: Para, width: number): string[] {
  const out: string[] = [];
  const hard = p.text.split('\n');
  hard.forEach((h, hi) => {
    const firstPrefix = hi === 0 ? p.first : p.rest;
    const line = p.pre ? h : h.replace(/[ \t ]+/g, ' ').trim();
    const wrapped = p.pre ? [line] : wrapLine(line, width, Math.max(10, width - displayWidth(firstPrefix)), Math.max(10, width - displayWidth(p.rest)));
    wrapped.forEach((l, i) => out.push(((hi === 0 && i === 0 ? firstPrefix : p.rest) + l).replace(/\s+$/, '')));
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
  const n = (s: string) => s.trim().replace(/^(?:mailto:|tel:|https?:\/\/)/i, '').replace(/\/$/, '').toLowerCase();
  return n(text) === n(href);
};

/** Converts sanitized HTML (sanitizeHtml output) into paragraphs. */
function htmlToParas(html: string, links: LinkSink): Para[] {
  const paras: Para[] = [];
  const lists: { ordered: boolean; n: number }[] = [];
  const anchors: { href: string; start: number }[] = [];
  let quote = 0;
  let pre = 0;
  let cur = '';
  let first: string | null = null;
  let row: string[] | null = null;
  let group = 0; // id of the current top-level list / table

  const quotePrefix = () => '> '.repeat(quote);
  const listIndent = () => '   '.repeat(Math.max(0, lists.length - 1));
  const flush = () => {
    const text = pre ? cur.replace(/^\n+|\n+$/g, '') : cur.replace(/[ \t ]*\n[ \t ]*/g, '\n').trim();
    if (text.replace(/\n/g, '').trim()) {
      const restBase = quotePrefix() + listIndent() + (first !== null ? ' '.repeat(displayWidth(first)) : '');
      paras.push({ text, first: quotePrefix() + listIndent() + (first ?? ''), rest: restBase, pre: pre > 0, group: row || lists.length ? group : undefined });
    }
    cur = '';
    first = null;
  };

  for (const m of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g)) {
    if (m[4] !== undefined) {
      const t = decodeAttrEntities(m[4]);
      cur += pre ? t : t.replace(/\s+/g, ' ');
      continue;
    }
    const close = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = m[3] ?? '';
    if (tag === 'br') {
      cur += '\n';
      continue;
    }
    if (tag === 'a') {
      if (!close) anchors.push({ href: safeUrl(attr(attrs, 'href') ?? ''), start: cur.length });
      else {
        const a = anchors.pop();
        if (a) {
          const text = cur.slice(a.start).trim();
          if (a.href && a.href !== '#' && !sameText(text, a.href)) cur += text ? ` ${links.ref(a.href)}` : links.ref(a.href);
        }
      }
      continue;
    }
    if (tag === 'img') {
      const alt = (attr(attrs, 'alt') ?? '').trim();
      if (alt) cur += `[${alt}]`;
      continue;
    }
    if (tag === 'hr') {
      flush();
      paras.push({ text: '-'.repeat(20), first: quotePrefix(), rest: quotePrefix(), pre: true });
      continue;
    }
    if (tag === 'td' || tag === 'th') {
      if (close && row) {
        row.push(cur.trim());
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
    if (row) continue; // block markup inside a table cell: keep collecting the cell text
    flush();
    if (tag === 'ul' || tag === 'ol') {
      if (close) lists.pop();
      else {
        if (!lists.length) group++;
        lists.push({ ordered: tag === 'ol', n: 0 });
      }
    } else if (tag === 'li' && !close) {
      const l = lists[lists.length - 1];
      first = l?.ordered ? `${++l.n}. ` : '- ';
    } else if (tag === 'blockquote') quote = Math.max(0, quote + (close ? -1 : 1));
    else if (tag === 'pre') pre = Math.max(0, pre + (close ? -1 : 1));
  }
  if (row) {
    cur = [...row, cur.trim()].filter(Boolean).join(' | ');
    row = null;
  }
  flush();
  return paras;
}

// ---- blocks ---------------------------------------------------------------------------------------------------------

function headingLines(text: string, level: number, style: PlainTextOptions['headings'], width: number): string[] {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return [];
  if (style === 'uppercase') return formatPara({ text: t.toUpperCase(), first: '', rest: '' }, width);
  const lines = formatPara({ text: t, first: '', rest: '' }, width);
  if (style === 'plain') return lines;
  const w = Math.max(...lines.map(displayWidth));
  return [...lines, (level === 1 ? '=' : '-').repeat(width > 0 ? Math.min(w, width) : w)];
}

function blockLines(b: Block, o: Required<Omit<PlainTextOptions, 'newline'>>, links: LinkSink): string[] {
  const paras = (ps: Para[]) => {
    const out: string[] = [];
    ps.forEach((p, i) => {
      // separate paragraphs with a blank line, but keep list items / table rows together
      if (i > 0 && !(p.group !== undefined && p.group === ps[i - 1].group)) out.push('');
      out.push(...formatPara(p, o.width));
    });
    return out;
  };
  switch (b.type) {
    case 'heading':
      return headingLines(b.text, b.level, o.headings, o.width);
    case 'text':
      return paras(htmlToParas(sanitizeHtml(b.html, 'rich'), links));
    case 'html':
      return paras(htmlToParas(sanitizeHtml(b.html, 'html'), links));
    case 'button': {
      const label = b.text.replace(/\s+/g, ' ').trim();
      const href = safeUrl(b.href);
      const target = href && href !== '#' ? showUrl(href) : '';
      if (!label && !target) return [];
      return formatPara({ text: [label ? `[${label}]` : '', target].filter(Boolean).join(' '), first: '', rest: '' }, o.width);
    }
    case 'image': {
      if (!safeImgSrc(b.src)) return []; // the HTML export drops it too
      const alt = b.alt.replace(/\s+/g, ' ').trim();
      const href = safeUrl(b.href);
      const link = href && href !== '#' ? links.ref(href) : '';
      if (!alt && !link) return [];
      return formatPara({ text: [alt ? `[${alt}]` : '', link].filter(Boolean).join(' '), first: '', rest: '' }, o.width);
    }
    case 'divider':
      return ['-'.repeat(o.width > 0 ? Math.min(o.width, 40) : 40)];
    case 'spacer':
      return [];
  }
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
  const links: LinkSink = {
    ref(url) {
      if (o.links === 'inline') return `(${showUrl(url)})`;
      let i = notes.indexOf(url);
      if (i < 0) i = notes.push(url) - 1;
      return `[${i + 1}]`;
    },
  };

  const chunks: string[][] = [];
  if (o.includePreheader && d.body.preheader.trim()) chunks.push(formatPara({ text: d.body.preheader.trim(), first: '', rest: '' }, o.width));
  for (const row of d.rows) for (const col of row.columns) for (const b of col.blocks) {
    const lines = blockLines(b, o, links);
    if (lines.some((l) => l.trim())) chunks.push(lines);
  }
  if (notes.length) {
    chunks.push(['-'.repeat(o.width > 0 ? Math.min(o.width, 40) : 40)]);
    chunks.push(notes.map((u, i) => `[${i + 1}] ${showUrl(u)}`));
  }

  const text = chunks
    .map((c) => c.join('\n'))
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '');
  const nl = opts.newline === '\r\n' ? '\r\n' : '\n';
  return (text ? `${text}\n` : '').replace(/\n/g, nl);
}

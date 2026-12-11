/**
 * Long unbroken runs (URLs, compound words, ...) in an exported block (issue #70).
 *
 * An email column is a table cell: the cell grows to its *min-content* width, so one 200-character URL makes the
 * column (and on a phone the whole email) wider than the screen. `overflow-wrap:anywhere` on the cell would fix that,
 * but it also shrinks the min-content of *every* word in the block, so two-column rows stop sizing to their content and
 * short tokens such as amounts (`$12,345.67`) or merge tags start breaking mid-token (PR #74 review). So only the long
 * runs themselves are wrapped in `<span style="word-break:break-all;">`; everything else keeps the normal rules.
 *
 * - A run = at least {@link LONG_RUN} characters without whitespace, outside tags, comments (incl. `<!--[if mso]>`),
 *   `<style>` / `<script>` / `<title>`. CJK characters end a run (they already break between characters), so Japanese
 *   text is untouched. Runs split by inline tags (`foo<b>bar</b>`) are measured per text segment.
 * - Merge tags (`{{x}}`, `*|X|*`, `%%x%%`, also with spaces inside: `{{ name | default: "x" }}`) are atomic: never inside
 *   a span, so the ESP / the preview's samples still find them (issue: M9 of merge-tags-real).
 * - Attribute values (`href`, ...) are never changed. `&nbsp;` (like U+00A0) separates runs.
 * - Linear time on any input (PR #74 review: the first regex version was quadratic on unclosed tags / comments). Markup
 *   the scanner cannot close (an unterminated tag, quote, comment or raw-text element) ends the scan: the rest is left as
 *   it is, so a span can never land inside a tag, an attribute value or a comment.
 * - Not applied to trusted Custom HTML (`trustedHtml: true` emits it verbatim, see row.ts).
 */
export const LONG_RUN = 30;

// `+`, not `{30,}`: V8 keeps a backtrack entry per character for a `{n,}` loop and overflows the stack on a run of a few
// million characters (#96); the length is checked in the callback instead
const WORD_RE = /[^\s\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]+/g;
// bounded: a merge tag is short, and a bounded loop needs no per-character stack whatever the input
const TAG_RE = /\{\{\{\{[^{}]{0,500}\}\}\}\}|\{\{\{[^{}]{0,500}\}\}\}|\{\{[^{}]{0,500}\}\}|\{%[^{}]{0,500}%\}|\*\|[^|]{0,500}\|\*|%%[^%\s]{0,500}%%/g;
// non-global copy for `.test` (a /g regex keeps lastIndex between calls)
const TAG_TEST = new RegExp(TAG_RE.source);
/**
 * Whether `s` contains a merge tag: one of the preset syntaxes (`{{x}}`, `{{{x}}}`, `{% x %}`, `*|X|*`, `%%x%%`) or,
 * with `delims`, an opener followed by a close (indexOf only: no regex built from host input; same 500-char limit as
 * `wrapCustom`).
 */
export function hasMergeTagText(s: string, delims?: Delims): boolean {
  if (TAG_TEST.test(s)) return true;
  if (!delims) return false;
  let c = -2; // first close at or after the current opener's content, reused for the next openers (linear scan)
  for (let o = s.indexOf(delims.open); o >= 0; o = s.indexOf(delims.open, o + 1)) {
    const start = o + delims.open.length;
    if (c < start) c = s.indexOf(delims.close, start);
    if (c < 0) return false;
    if (c - start <= 500) return true;
  }
  return false;
}
const SPAN = (s: string) => (s ? `<span style="word-break:break-all;">${s}</span>` : '');
const NBSP_RE = /(&nbsp;|&#160;|&#x0*a0;)/i;

/**
 * End (exclusive) of the tag that starts at `lt`, honoring quoted attribute values, or -1 when it does not close before
 * the next "<" outside quotes (then it is not a tag the sanitizer wrote). A plain loop: no regex stack on huge tags (#96),
 * and a failed attempt costs only its own length.
 */
function tagEnd(html: string, lt: number): number {
  for (let j = lt + 1; j < html.length; j++) {
    const c = html.charCodeAt(j);
    if (c === 62) return j + 1; // >
    if (c === 60) return -1; // <
    if (c === 34 || c === 39) { // " '
      const q = html.indexOf(c === 34 ? '"' : "'", j + 1);
      if (q < 0) return -1;
      j = q;
    }
  }
  return -1;
}

function wrapRun(run: string): string {
  let out = '';
  let last = 0;
  for (const m of run.matchAll(TAG_RE)) {
    out += SPAN(run.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + SPAN(run.slice(last));
}

const wrapWord = (w: string) => (w.length >= LONG_RUN ? wrapRun(w) : w);
const wrapPlain = (text: string) => text.split(NBSP_RE).map((p, i) => (i % 2 ? p : p.replace(WORD_RE, wrapWord))).join('');
/** Any run of at least LONG_RUN characters (the fast path: most emails have none). */
const hasLongRun = (s: string) => { for (const m of s.matchAll(WORD_RE)) if (m[0].length >= LONG_RUN) return true; return false; };

/**
 * Merge tags are atomic: a span must never land inside one, or the ESP (and the preview's samples) no longer find it.
 * A tag without whitespace (`{{first_name}}`) is part of the run around it (wrapRun keeps it outside the spans); a tag
 * with whitespace (`{{ name | default: "there" }}`, Liquid / Handlebars style) ends the run like a space does and is
 * copied as it is. One pass over the text (each tag match stops at the next delimiter character).
 */
function wrapTags(text: string): string {
  let out = '';
  let chunk = '';
  let last = 0;
  for (const m of text.matchAll(TAG_RE)) {
    chunk += text.slice(last, m.index);
    last = m.index + m[0].length;
    if (/\s/.test(m[0])) { out += wrapPlain(chunk) + m[0]; chunk = ''; } else chunk += m[0];
  }
  return out + wrapPlain(chunk + text.slice(last));
}

/** Custom merge-tag delimiters (`RenderOptions.mergeTagSyntax` as an object). */
export interface Delims { open: string; close: string }

/** Valid custom delimiters (the editor's rules: 1-8 characters, nothing that is markup or whitespace), else undefined. */
export function customDelims(syntax: unknown): Delims | undefined {
  if (!syntax || typeof syntax !== 'object') return undefined;
  const { open, close } = syntax as Partial<Delims>;
  if (typeof open !== 'string' || typeof close !== 'string') return undefined;
  const o = open.slice(0, 8);
  const c = close.slice(0, 8);
  return o.trim() && c.trim() && !/[<>&"'\s]/.test(o + c) ? { open: o, close: c } : undefined;
}

/**
 * Tags in custom delimiters are atomic too (they end the run like a space and are copied as they are). Found with
 * indexOf (no regex built from host input); the close found for one opener is reused for the next ones, so the scan stays
 * linear even with many openers and no close.
 */
function wrapCustom(text: string, d: Delims | undefined): string {
  if (!d) return wrapTags(text);
  let out = '';
  let pos = 0;
  let from = 0;
  let close = -2; // first close at or after the current opener's content (-1 = none left)
  for (let o; (o = text.indexOf(d.open, from)) >= 0;) {
    const start = o + d.open.length;
    if (close !== -1 && close < start) close = text.indexOf(d.close, start);
    if (close < 0) break;
    if (close - start > 500) { from = o + 1; continue; }
    const end = close + d.close.length;
    out += wrapTags(text.slice(pos, o)) + text.slice(o, end);
    pos = from = end;
    close = -2;
  }
  return out + wrapTags(text.slice(pos));
}

/** `html` with every long unbroken run of text wrapped so it can break (see above). Fast path: returned as is when no run. */
export function breakLongRuns(html: string, delims?: Delims): string {
  const wrapText = (t: string) => wrapCustom(t, delims);
  if (!hasLongRun(html)) return html;
  let out = '';
  let text = ''; // pending text segment
  let lower = ''; // lower-cased copy, made once on the first raw-text element
  let i = 0;
  for (let lt; (lt = html.indexOf('<', i)) >= 0;) {
    text += html.slice(i, lt);
    let end: number;
    if (html.startsWith('<!--', lt)) {
      end = html.indexOf('-->', lt + 4);
      if (end >= 0) end += 3;
    } else {
      // a literal "<" in text (sanitized output escapes it)
      if (!/[a-zA-Z/!?]/.test(html[lt + 1] ?? '')) { text += '<'; i = lt + 1; continue; }
      end = tagEnd(html, lt);
      if (end > 0) {
        const raw = (/^<([a-zA-Z]+)/.exec(html.slice(lt, lt + 12))?.[1] ?? '').toLowerCase();
        if (/^(style|script|title|textarea)$/.test(raw)) {
          // its content is not text: skip to the closing tag (one search; none = cannot close)
          const close = (lower ||= html.toLowerCase()).indexOf(`</${raw}`, end);
          end = close < 0 ? -1 : html.indexOf('>', close) + 1 || -1;
        }
      }
    }
    out += wrapText(text);
    text = '';
    if (end < 0) return out + html.slice(lt); // cannot close it: leave the rest untouched
    out += html.slice(lt, end);
    i = end;
  }
  return out + wrapText(text + html.slice(i));
}

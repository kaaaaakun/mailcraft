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
 * - Merge tags (`{{x}}`, `*|X|*`, `%%x%%`) inside a run are left outside the spans, so they never break.
 * - Attribute values (`href`, ...) are never changed. `&nbsp;` (like U+00A0) separates runs.
 * - Linear time on any input (PR #74 review: the first regex version was quadratic on unclosed tags / comments). Markup
 *   the scanner cannot close (an unterminated tag, quote, comment or raw-text element) ends the scan: the rest is left as
 *   it is, so a span can never land inside a tag, an attribute value or a comment.
 * - Not applied to trusted Custom HTML (`trustedHtml: true` emits it verbatim, see row.ts).
 */
export const LONG_RUN = 30;

const RUN_RE = new RegExp(`[^\\s\\u2E80-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFF00-\\uFFEF]{${LONG_RUN},}`, 'g');
const TAG_RE = /\{\{[^{}]*\}\}|\*\|[^|]*\|\*|%%[^%\s]*%%/g;
const SPAN = (s: string) => (s ? `<span style="word-break:break-all;">${s}</span>` : '');
const NBSP_RE = /(&nbsp;|&#160;|&#x0*a0;)/i;
const RAW = ['style', 'script', 'title', 'textarea'];

function wrapRun(run: string): string {
  let out = '';
  let last = 0;
  for (const m of run.matchAll(TAG_RE)) {
    out += SPAN(run.slice(last, m.index)) + m[0];
    last = m.index! + m[0].length;
  }
  return out + SPAN(run.slice(last));
}

const wrapText = (text: string) => text.split(NBSP_RE).map((p, i) => (i % 2 ? p : p.replace(RUN_RE, wrapRun))).join('');

/** End (exclusive) of the tag starting at `lt` (`<x ...>`), honoring quoted attribute values; -1 when it never closes. */
function tagEnd(html: string, lt: number): number {
  let prev = '';
  for (let j = lt + 1; j < html.length; j++) {
    const ch = html[j];
    if (ch === '>') return j + 1;
    if ((ch === '"' || ch === "'") && prev === '=') {
      const q = html.indexOf(ch, j + 1);
      if (q < 0) return -1;
      j = q;
      prev = ch;
      continue;
    }
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') prev = ch;
  }
  return -1;
}

/** `html` with every long unbroken run of text wrapped so it can break (see above). Fast path: returned as is when no run. */
export function breakLongRuns(html: string): string {
  RUN_RE.lastIndex = 0;
  if (!RUN_RE.test(html)) return html;
  let lower = '';
  let out = '';
  let text = ''; // pending text segment
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { text += html.slice(i); i = n; break; }
    text += html.slice(i, lt);
    const c = html[lt + 1] ?? '';
    if (!/[a-zA-Z/!?]/.test(c)) { text += '<'; i = lt + 1; continue; } // a literal "<" in text
    let end: number;
    if (html.startsWith('<!--', lt)) {
      const close = html.indexOf('-->', lt + 4);
      end = close < 0 ? -1 : close + 3;
    } else {
      end = tagEnd(html, lt);
      const name = /^<([a-zA-Z]+)/.exec(html.slice(lt, lt + 12))?.[1]?.toLowerCase();
      if (end > 0 && name && RAW.includes(name)) {
        lower ||= html.toLowerCase();
        const close = lower.indexOf(`</${name}`, end);
        const gt = close < 0 ? -1 : html.indexOf('>', close);
        end = gt < 0 ? -1 : gt + 1;
      }
    }
    out += wrapText(text);
    text = '';
    if (end < 0) { out += html.slice(lt); i = n; break; } // cannot close it: leave the rest untouched
    out += html.slice(lt, end);
    i = end;
  }
  return out + wrapText(text);
}

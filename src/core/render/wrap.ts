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
 * - Attribute values (`href`, ...) are never changed.
 */
export const LONG_RUN = 30;

const RUN_RE = new RegExp(`[^\\s\\u2E80-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFF00-\\uFFEF]{${LONG_RUN},}`, 'g');
const TAG_RE = /\{\{[^{}]*\}\}|\*\|[^|]*\|\*|%%[^%\s]*%%/g;
// a tag (quoted attribute values may contain `>`), a comment, or a raw-text element with its content
const TOKEN_RE = /<!--[\s\S]*?-->|<(style|script|title|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>|<[a-zA-Z/!?](?:[^"'>]|"[^"]*"|'[^']*')*>/gi;
const SPAN = (s: string) => (s ? `<span style="word-break:break-all;">${s}</span>` : '');

function wrapRun(run: string): string {
  let out = '';
  let last = 0;
  for (const m of run.matchAll(TAG_RE)) {
    out += SPAN(run.slice(last, m.index)) + m[0];
    last = m.index! + m[0].length;
  }
  return out + SPAN(run.slice(last));
}

const wrapText = (text: string) => text.replace(RUN_RE, wrapRun);

/** `html` with every long unbroken run of text wrapped so it can break (see above). Fast path: returned as is when no run. */
export function breakLongRuns(html: string): string {
  const text = html.replace(TOKEN_RE, ' ');
  RUN_RE.lastIndex = 0;
  // no run, or markup this scanner does not understand (an unclosed quote / comment in trusted HTML): leave it as is, so
  // a span can never land inside an attribute value or comment
  if (!RUN_RE.test(text) || /<[a-zA-Z/!?]/.test(text)) return html;
  let out = '';
  let last = 0;
  for (const m of html.matchAll(TOKEN_RE)) {
    out += wrapText(html.slice(last, m.index)) + m[0];
    last = m.index! + m[0].length;
  }
  return out + wrapText(html.slice(last));
}

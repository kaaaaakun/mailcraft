/**
 * What counts as a merge tag in plain text: ONE definition, used by the long-run wrapping (render/wrap.ts, #94/#95) and by
 * the length cut of plugin attributes (text-cut.ts, #115), so they always agree.
 *
 * - Presets (`TAG_RE`): `{{x}}`, `{{{x}}}`, `{{{{x}}}}`, `{% x %}`, `*|X|*`, `%%x%%` (no whitespace inside, so
 *   "50%% off and 20%% more" is text). Bodies are bounded (500): a merge tag is short, and a bounded loop needs no
 *   per-character stack whatever the input (#96). `{{` with its `}}` thousands of characters later is text.
 * - Custom delimiters (`mergeTagSyntax: { open, close }`): found with indexOf (no regex from host input), body at most 500;
 *   the close found for one opener is reused for the next ones, so the scan stays linear.
 */

export const TAG_BODY_MAX = 500;

/** Preset merge tags, leftmost-longest (global: use with `matchAll`). */
export const TAG_RE = /\{\{\{\{[^{}]{0,500}\}\}\}\}|\{\{\{[^{}]{0,500}\}\}\}|\{\{[^{}]{0,500}\}\}|\{%[^{}]{0,500}%\}|\*\|[^|]{0,500}\|\*|%%[^%\s]{0,500}%%/g;

/** Custom merge-tag delimiters (`RenderOptions.mergeTagSyntax` as an object). */
export interface Delims { open: string; close: string }

/** `[start, end)` of each tag in custom delimiters, in order, not overlapping. */
export function* customTagSpans(text: string, d: Delims): Generator<[number, number]> {
  let from = 0;
  let close = -2; // first close at or after the current opener's content (-1 = none left)
  for (let o; (o = text.indexOf(d.open, from)) >= 0;) {
    const start = o + d.open.length;
    if (close !== -1 && close < start) close = text.indexOf(d.close, start);
    if (close < 0) return;
    if (close - start > TAG_BODY_MAX) { from = o + 1; continue; }
    const end = close + d.close.length;
    yield [o, end];
    from = end;
    close = -2;
  }
}

/**
 * Every merge tag in `text` as `[start, end)`, in order, not overlapping: tags in the custom delimiters first (as wrap.ts
 * treats them), preset tags in the text between them.
 */
export function tagSpans(text: string, d?: Delims): [number, number][] {
  const out: [number, number][] = [];
  const presets = (from: number, to: number) => {
    for (const m of text.slice(from, to).matchAll(TAG_RE)) out.push([from + m.index, from + m.index + m[0].length]);
  };
  let pos = 0;
  if (d) for (const [s, e] of customTagSpans(text, d)) { presets(pos, s); out.push([s, e]); pos = e; }
  presets(pos, text.length);
  return out;
}

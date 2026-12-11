import { tagSpans, type Delims } from './merge-tag-scan.js';

/**
 * Cut a text to a length limit without splitting a merge tag or a character (#115).
 *
 * A plugin attribute with `maxLength` is cut when it is longer (custom.ts, and the panel input as you type / paste). A
 * plain `slice` can end inside a merge tag (`…{{first_na`), and the ESP then sends that broken text to every recipient.
 * So when the limit falls inside a tag, the cut moves back to just before the tag: the tag is dropped whole.
 *
 *   "Hello {{first_name}}!"   max 12   slice → "Hello {{firs"   cutText → "Hello "
 *
 * Tags are what merge-tag-scan.ts says (the same scanner as the long-run wrapping, so the two never disagree: "50%% off
 * and 20%% more" is text, a `{{` whose `}}` is thousands of characters away is text). The custom delimiters of the
 * editor / export (`mergeTagSyntax: { open, close }`) come in `delims`.
 *
 * The cut never splits a user-perceived character either (an emoji with ZWJ / skin tone, a flag, `e` + combining
 * accent): `Intl.Segmenter` where available, else at least never a surrogate pair.
 */
export function cutText(value: string, max: number, delims?: Delims): string {
  if (value.length <= max) return value;
  let cut = Math.max(0, max);
  const spans = tagSpans(value, delims);
  const outOfTag = (c: number) => { for (const [s, e] of spans) { if (s >= c) break; if (c < e) return s; } return c; };
  cut = outOfTag(cut);
  const g = graphemeStart(value, cut);
  if (g !== cut) cut = outOfTag(g); // (a mark right after a tag's last brace: before the tag then)
  return value.slice(0, cut);
}

interface Segmenter { segment(s: string): Iterable<{ index: number }> }
let seg: Segmenter | null | undefined;

/** The start of the grapheme cluster `i` is in (`i` itself at a boundary). Looks at a short window only. */
function graphemeStart(s: string, i: number): number {
  if (i <= 0 || i >= s.length) return i;
  if (seg === undefined) {
    const I = (globalThis as { Intl?: { Segmenter?: new (l?: string, o?: { granularity: string }) => Segmenter } }).Intl;
    seg = I?.Segmenter ? new I.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  }
  if (seg) {
    const from = Math.max(0, i - 64); // a cluster longer than this is not a real one: cut inside it then
    let start = i;
    for (const { index } of seg.segment(s.slice(from, Math.min(s.length, i + 64)))) {
      const at = from + index;
      if (at > i) break;
      start = at;
    }
    return start;
  }
  const c = s.charCodeAt(i - 1);
  return c >= 0xd800 && c <= 0xdbff ? i - 1 : i;
}

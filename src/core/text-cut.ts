/**
 * Cut a text to a length limit without splitting a merge tag (#115).
 *
 * A plugin attribute with `maxLength` is cut when it is longer (custom.ts). A plain `slice` can end inside a merge tag
 * (`…{{first_na`), and the ESP then sends that broken text to every recipient. So when the limit falls inside a tag, the
 * cut moves back to just before the tag: the tag is dropped whole, never sent half.
 *
 *   "Hello {{first_name}}!"   max 12   slice → "Hello {{firs"   cutText → "Hello "
 *
 * Recognized: `{{x}}` (also `{{{x}}}` / `{{{{x}}}}`: the cut goes before the whole brace run), `{% x %}`, `*|X|*`,
 * `%%x%%` and the editor's custom delimiters (`mergeTagSyntax: { open, close }`, passed as `delims`). An opener with no
 * close anywhere is plain text (`{{` typed on its own), not a tag. A surrogate pair (emoji) is not split either.
 *
 * Linear time: each kind of opener keeps the close it found and reuses it for the next openers (as wrap.ts does).
 */
export interface TagDelims { open: string; close: string }

const PRESET: readonly TagDelims[] = [
  { open: '{{', close: '}}' },
  { open: '{%', close: '%}' },
  { open: '*|', close: '|*' },
  { open: '%%', close: '%%' },
];

/**
 * The cut moved back to the start of the first tag of this kind that crosses it, or `cut` itself. `{{` runs count their
 * braces: `{{{x}}}` ends after its third `}`.
 */
function backOff(value: string, cut: number, { open, close }: TagDelims): number {
  const braces = open === '{{';
  let from = 0;
  let closeAt = -2; // first close at or after the current opener's content (-1: none left)
  for (let o; (o = value.indexOf(open, from)) >= 0 && o < cut;) {
    let n = open.length;
    if (braces) while (value[o + n] === '{') n++;
    const start = o + n;
    if (closeAt !== -1 && closeAt < start) closeAt = value.indexOf(close, start);
    if (closeAt < 0) return cut; // no close after here: the remaining openers are plain text
    let end = closeAt + close.length;
    if (braces) for (let extra = n - 2; extra > 0 && value[end] === '}'; extra--) end++;
    if (end > cut) return o; // crosses the limit: cut before the whole tag
    from = end;
    closeAt = -2;
  }
  return cut;
}

/** `value` cut to at most `max` characters (UTF-16 units), never inside a merge tag or a surrogate pair. */
export function cutText(value: string, max: number, delims?: TagDelims): string {
  if (value.length <= max) return value;
  const kinds = delims && !PRESET.some((p) => p.open === delims.open && p.close === delims.close) ? [...PRESET, delims] : PRESET;
  let cut = Math.max(0, max);
  // repeated while it moves (a tag of one kind can cross the earlier cut made for another); bounded, each pass is linear
  for (let pass = 0, prev = -1; prev !== cut && pass < 8; pass++) {
    prev = cut;
    for (const k of kinds) cut = backOff(value, cut, k);
  }
  const c = value.charCodeAt(cut - 1);
  if (cut > 0 && c >= 0xd800 && c <= 0xdbff) cut--;
  return value.slice(0, cut);
}

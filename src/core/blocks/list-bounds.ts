// Bounds of a custom block's list and table attributes (custom.ts), in a module of its own so the JSON schema can use them without
// pulling in the plugin machinery.

/** The hard upper bound of a list attribute's `max`. */
const LIST_MAX = 200;

const wholeIn = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : d);

/** Bounds of a list attribute (`min` / `max` clamped to whole numbers in 0..LIST_MAX, min <= max; default max 50). */
export function listBounds(s: { min?: number; max?: number }): { min: number; max: number } {
  const whole = (v: unknown, d: number) => wholeIn(v, d, 0, LIST_MAX);
  const max = whole(s.max, 50);
  return { min: Math.min(whole(s.min, 0), max), max };
}

/** Most rows and columns of a table attribute that the panel lets a person make (1..200 rows, 1..12 columns; default 50 x 6). */
export function tableBounds(s: { maxRows?: number; maxColumns?: number }): { maxRows: number; maxColumns: number } {
  return { maxRows: wholeIn(s.maxRows, 50, 1, LIST_MAX), maxColumns: wholeIn(s.maxColumns, 6, 1, 12) };
}

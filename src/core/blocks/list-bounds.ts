// Bounds of a custom block's list attribute (custom.ts), in a module of its own so the JSON schema can use them without
// pulling in the plugin machinery.

/** The hard upper bound of a list attribute's `max`. */
export const LIST_MAX = 200;

/** Bounds of a list attribute (`min` / `max` clamped to whole numbers in 0..LIST_MAX, min <= max; default max 50). */
export function listBounds(s: { min?: number; max?: number }): { min: number; max: number } {
  const whole = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(LIST_MAX, Math.floor(v))) : d);
  const max = whole(s.max, 50);
  return { min: Math.min(whole(s.min, 0), max), max };
}

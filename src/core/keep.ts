/**
 * What a design holds that this version does not know (docs/requirements/non-functional.md NFR-1): a design saved by a
 * newer version, opened and saved here, keeps its new settings and new block types. They are plain data: never read,
 * rendered or shown, only copied (as JSON) into the normalized design. `renderHtml` does not use this file.
 *
 * "Not known" is what the normalizer never asked for, so a new field needs no entry here: reading it is enough.
 * An invalid value of a known field is still repaired, not kept.
 */
import type { Keeper } from './blocks/fields.js';

/**
 * May a newer version have added this block type ("table", "count-down2")? Anything else is a broken block and is skipped,
 * and so is a name every object has ("constructor"): tables are looked up by block type.
 */
export const isBlockName = (type: unknown): type is string => typeof type === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(type) && !(type in {});

/** Unknown data nested deeper is dropped (real settings are a few levels deep): `structuredClone` and recursion have a limit. */
const MAX_DEPTH = 100;
const deeper = (v: unknown, max: number): boolean => typeof v === 'object' && v !== null && (max === 0 || Object.values(v).some((x) => deeper(x, max - 1)));

/** A copy of a JSON value; `undefined` for what JSON cannot hold (functions, cycles) and what is nested too deep. */
export function jsonCopy(v: unknown): unknown {
  if (typeof v === 'string' || typeof v === 'boolean' || v === null) return v;
  try {
    const s = JSON.stringify(v) as string | undefined;
    const copy = s === undefined ? undefined : (JSON.parse(s) as unknown);
    return deeper(copy, MAX_DEPTH) ? undefined : copy;
  } catch { return undefined; }
}

export const keepUnknown: Keeper = (raw, never = []) => {
  const asked = new Set<PropertyKey>(never);
  return [
    new Proxy(raw, { get: (o, k) => { asked.add(k); return o[k as string]; } }),
    (out) => {
      for (const k of Object.keys(raw)) {
        if (asked.has(k) || k in out) continue; // (`in`: nor a name every object has, "__proto__" / "constructor")
        const v = jsonCopy(raw[k]);
        if (v !== undefined) (out as Record<string, unknown>)[k] = v;
      }
      return out;
    },
  ];
};

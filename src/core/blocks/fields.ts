/**
 * Field readers shared by the design normalizer (validate.ts) and the block definitions (blocks/*.ts).
 * Every reader coerces / clamps / allow-lists one field and records what it had to fix; none of them throws.
 */
import { uid } from '../ids.js';
import { clampNum, isSafeColor, pickEnum, toNumber } from '../safe.js';
import type { Lock } from '../lock.js';
import type { Delims } from '../merge-tag-scan.js';
import type { Padding } from '../types.js';
import type { ValidationError } from '../validate.js';

/** Numeric ranges, shared by the normalizer and the exported JSON Schema. */
export const LIMITS = {
  padding: [0, 200],
  fontSize: [6, 120],
  lineHeight: [0.8, 4],
  thickness: [1, 50],
  spacerHeight: [0, 600],
  widthPercent: [1, 100],
  borderRadius: [0, 100],
  innerPaddingY: [0, 100],
  innerPaddingX: [0, 200],
  ratio: [0.1, 100],
  contentWidth: [200, 1000],
  level: [1, 3],
  columns: [1, 12],
} as const;

export const ALIGNS = ['left', 'center', 'right'] as const;

const ID_RE = /^[A-Za-z0-9_:.-]{1,64}$/;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface Ctx {
  errors: ValidationError[];
  ids: Set<string>;
  /** Custom merge-tag delimiters (the editor's / export's `mergeTagSyntax`): a length cut keeps such tags whole too. */
  mergeDelims?: Delims;
  /** Reads `lock` (core/lock.ts) when set: normalizeDesign keeps locks, the export (normalizeForExport) drops them. */
  lock?: (raw: unknown, path: string) => Lock | undefined;
  /** Keeps what this version does not know (core/keep.ts) when set: normalizeDesign keeps it, the export drops it. */
  keep?: Keeper;
  /** Set with `keep`: the copy of a block whose type this version does not know, or undefined for a broken block. */
  unknownBlock?: (type: unknown, raw: Obj) => Obj | undefined;
}
/**
 * Read `raw` through the returned object; `[1](out)` then adds the settings nobody asked for (written by a newer
 * version) to the normalized `out`, except the ones named in `never`.
 */
export type Keeper = (raw: Obj, never?: readonly string[]) => [Obj, <T extends object>(out: T) => T];
const drop: Keeper = (raw) => [raw, (out) => out];
/** The context's `keep`, or one that keeps nothing. */
export const keeper = (c: Ctx): Keeper => c.keep ?? drop;
export const newCtx = (): Ctx => ({ errors: [], ids: new Set() });
export const err = (c: Ctx, path: string, message: string) => { c.errors.push({ path, message }); };

export function fId(c: Ctx, o: Obj, path: string, prefix: string): string {
  const v = o.id;
  if (typeof v === 'string' && ID_RE.test(v) && !c.ids.has(v)) { c.ids.add(v); return v; }
  if (v !== undefined) err(c, `${path}.id`, typeof v === 'string' && ID_RE.test(v) ? 'duplicate id; a new one was generated' : 'invalid id; a new one was generated');
  let id = uid(prefix);
  while (c.ids.has(id)) id = uid(prefix);
  c.ids.add(id);
  return id;
}

export function fNum(c: Ctx, o: Obj, key: string, path: string, range: readonly [number, number], def: number, int = true): number {
  const v = o[key];
  if (v === undefined) return def;
  const n = toNumber(v);
  if (n === undefined) { err(c, `${path}.${key}`, `expected a number, using ${def}`); return def; }
  if (typeof v !== 'number') err(c, `${path}.${key}`, 'expected a number, got a numeric string (coerced)');
  if (n < range[0] || n > range[1]) err(c, `${path}.${key}`, `out of range ${range[0]}..${range[1]}, clamped`);
  return clampNum(n, range[0], range[1], def, int);
}

export function fStr(c: Ctx, o: Obj, key: string, path: string, def: string): string {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  err(c, `${path}.${key}`, 'expected a string');
  return def;
}

export function fColor(c: Ctx, o: Obj, key: string, path: string, def: string, allowEmpty = false): string {
  const v = o[key];
  if (v === undefined) return def;
  if (allowEmpty && v === '') return '';
  if (isSafeColor(v)) return v.trim();
  err(c, `${path}.${key}`, `invalid color (use #rgb, #rrggbb, rgb(), rgba(), hsl(), hsla() or a basic color name), using ${def || '""'}`);
  return def;
}

export function fEnum<T extends string>(c: Ctx, o: Obj, key: string, path: string, allowed: readonly T[], def: T): T {
  const v = o[key];
  if (v === undefined) return def;
  const r = pickEnum(v, allowed, def);
  if (r !== v) err(c, `${path}.${key}`, `must be one of ${allowed.join(', ')}, using ${def}`);
  return r;
}

export function fPadding(c: Ctx, raw: unknown, path: string, def: Padding): Padding {
  if (raw === undefined) return { ...def };
  if (typeof raw === 'number') raw = { top: raw, right: raw, bottom: raw, left: raw };
  if (!isObj(raw)) { err(c, path, 'expected an object {top,right,bottom,left}'); return { ...def }; }
  const r = LIMITS.padding;
  const [o, kept] = keeper(c)(raw);
  return kept({
    top: fNum(c, o, 'top', path, r, def.top),
    right: fNum(c, o, 'right', path, r, def.right),
    bottom: fNum(c, o, 'bottom', path, r, def.bottom),
    left: fNum(c, o, 'left', path, r, def.left),
  });
}

/**
 * Optional dark-mode colors: only valid colors are kept; returns undefined when nothing valid is left
 * (so designs without dark colors normalize to exactly the same JSON as before).
 */
export function fDark<K extends string>(c: Ctx, o: Obj, path: string, keys: readonly K[]): { dark?: Partial<Record<K, string>> } {
  if (o.dark === undefined) return {};
  if (!isObj(o.dark)) { err(c, `${path}.dark`, 'expected an object; ignored'); return {}; }
  const [raw, kept] = keeper(c)(o.dark);
  const out: Partial<Record<K, string>> = {};
  for (const k of keys) {
    const v = raw[k];
    if (v === undefined || v === '') continue;
    if (isSafeColor(v)) out[k] = v.trim();
    else err(c, `${path}.dark.${k}`, 'invalid color; ignored');
  }
  kept(out);
  return Object.keys(out).length ? { dark: out } : {};
}

// eslint-disable-next-line no-control-regex -- matching control characters is the point (they are refused)
const CONTROL = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
/** Optional id-like string: control and bidi-override characters are refused (see `ASSET_ID_PATTERN`). */
export function fOptStr(c: Ctx, o: Obj, key: string, path: string, max: number): string | undefined {
  const v = o[key];
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v === 'string' && v.length <= max && !CONTROL.test(v)) return v;
  err(c, `${path}.${key}`, `invalid (max ${max} chars, no control characters); removed`);
  return undefined;
}

/** The readers bound to one raw block object: what a block definition's `normalize` receives. */
export interface FieldReader {
  /** Number in `range` (integer unless `int` is false); `def` when missing / invalid. */
  num(key: string, range: readonly [number, number], def: number, int?: boolean): number;
  str(key: string, def: string): string;
  color(key: string, def: string, allowEmpty?: boolean): string;
  enum<T extends string>(key: string, allowed: readonly T[], def: T): T;
  /**
   * Optional string of at most `max` characters without control characters: `undefined` when missing, empty or invalid
   * (invalid values are reported), so a design without the field normalizes to the same JSON.
   */
  optStr(key: string, max: number): string | undefined;
  /** Optional dark-mode colors: spread the result (`...f.dark(['color'])`), it is `{}` when nothing valid is set. */
  dark<K extends string>(keys: readonly K[]): { dark?: Partial<Record<K, string>> };
}

export function fieldReader(c: Ctx, o: Obj, path: string): FieldReader {
  return {
    num: (key, range, def, int = true) => fNum(c, o, key, path, range, def, int),
    str: (key, def) => fStr(c, o, key, path, def),
    color: (key, def, allowEmpty = false) => fColor(c, o, key, path, def, allowEmpty),
    enum: (key, allowed, def) => fEnum(c, o, key, path, allowed, def),
    dark: (keys) => fDark(c, o, path, keys),
    optStr: (key, max) => fOptStr(c, o, key, path, max),
  };
}

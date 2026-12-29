/**
 * Design validation / normalization. `normalizeDesign` never throws: it accepts partial or legacy input,
 * fills defaults, clamps ranges, allow-lists enums, validates colors / font stacks, de-duplicates ids and makes
 * `columns.length === ratios.length`. `validateDesign` does the same and additionally reports what it had to fix.
 */
import { ALIGNS, err, fColor, fDark, fId, fieldReader, fNum, fPadding, fStr, isObj, keeper, LIMITS, newCtx, type Ctx, type Obj } from './blocks/fields.js';
import { blockTypes, getBlockDef } from './blocks/registry.js';
import { createBlock, FONT_FAMILIES } from './defaults.js';
import { isBlockName, jsonCopy, keepUnknown } from './keep.js';
import { clampNum, isSafeFontFamily, toNumber } from './safe.js';
import { exportStyles, normalizeStyles } from './styles.js';
import type { Block, BlockType, Column, CustomBlock, Design, Padding, Row } from './types.js';
import { pad } from './ids.js';
import { normalizeRowCondition, type RowCondition } from './conditions.js';
import { normalizeLock, type Lock } from './lock.js';

/** `vendor/name` (lowercase letters, digits, dashes). Same rule as `defineBlocks`. */
export const CUSTOM_TYPE_RE = /^[a-z][a-z0-9-]{0,31}\/[a-z][a-z0-9-]{0,47}$/;

export interface ValidationError { path: string; message: string }
export interface ValidationResult { ok: boolean; errors: ValidationError[]; design?: Design }

export { LIMITS, ALIGNS, newCtx };
/** Built-in block types (see core/blocks/registry.ts). Fixed at load time: use `getBlockTypes(blocks)` to include custom blocks. */
export const BLOCK_TYPES = blockTypes();
/** Built-in block types followed by the custom ones of `blocks` (`defineBlocks`), in palette order. */
export const getBlockTypes = (blocks?: { types(): string[] }): string[] => [...blockTypes(), ...(blocks?.types() ?? [])];

const DEFAULT_FONT = FONT_FAMILIES['Sans-serif'];

/** BCP 47-ish language tag ("en", "ja", "pt-BR", "zh-Hant-TW"). */
export const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,4}$/;
export const DIRS = ['ltr', 'rtl', 'auto'] as const;

/**
 * Normalize one block. Returns null (and records an error) for invalid blocks, and for a type this version does not know
 * unless the context keeps it (`normalizeDesign`). Never throws.
 */
export function normalizeBlock(input: unknown, c: Ctx = newCtx(), path = 'block'): Block | null {
  if (!isObj(input)) { err(c, path, 'block must be an object; skipped'); return null; }
  const [raw, kept] = keeper(c)(input);
  const type = raw.type;
  const def = typeof type === 'string' ? getBlockDef(type) : undefined;
  if (!def && typeof type === 'string' && CUSTOM_TYPE_RE.test(type)) {
    // a plugin block: kept as it is (attrs are JSON-cleaned; the plugin's definition validates them when it renders),
    // so a design never loses blocks of a plugin that is not loaded here
    // a plain JSON copy (other top-level keys included, e.g. a newer plugin's), then the validated core fields
    let o: Record<string, unknown> = {};
    try { o = JSON.parse(JSON.stringify(input)) as Record<string, unknown>; } catch { /* cycles / BigInt: nothing kept but the core fields */ }
    const { v, attrs, ...rest } = o;
    return withLock<CustomBlock>(c, raw, path, { ...rest, id: fId(c, raw, path, 'blk'), type: type as CustomBlock['type'], padding: fPadding(c, raw.padding, `${path}.padding`, pad(10, 20, 10, 20)), ...(Number.isInteger(v) && (v as number) > 0 ? { v: v as number } : {}), attrs: (isObj(attrs) ? attrs : {}) as CustomBlock['attrs'] });
  }
  if (!def) {
    const keep = c.unknownBlock?.(type, input);
    err(c, `${path}.type`, `unknown block type ${JSON.stringify(typeof type === 'string' ? type.slice(0, 40) : type)}; ${keep ? 'kept, but not editable or exported here' : 'skipped'}`);
    // (typed as a plugin block: like one whose plugin is not loaded, it has no definition here)
    return keep ? withLock(c, raw, path, { ...keep, id: fId(c, raw, path, 'blk'), padding: fPadding(c, raw.padding, `${path}.padding`, pad(10, 20, 10, 20)) } as unknown as CustomBlock) : null;
  }
  const d = createBlock(def.type as BlockType);
  const id = fId(c, raw, path, 'blk');
  const padding = fPadding(c, raw.padding, `${path}.padding`, d.padding);
  return kept(withLock(c, raw, path, def.normalize(fieldReader(c, raw, path), { id, type: def.type, padding }, d)));
}

/** `item` with its `lock` when the design is read with locks (normalizeDesign) and the item has a valid one. */
function withLock<T extends { lock?: Lock }>(c: Ctx, raw: Obj, path: string, item: T): T {
  const lock = c.lock?.(raw.lock, path);
  if (lock) item.lock = lock;
  else delete item.lock; // (a plugin block keeps its other keys as they are: not an invalid / unread lock)
  return item;
}

function stackOnMobile(c: Ctx, raw: Obj, path: string): boolean {
  if (raw.stackOnMobile === undefined) return true;
  if (typeof raw.stackOnMobile === 'boolean') return raw.stackOnMobile;
  err(c, `${path}.stackOnMobile`, 'expected a boolean; using true');
  return true;
}

function normalizeRow(input: unknown, c: Ctx, path: string): Row | null {
  if (!isObj(input)) { err(c, path, 'row must be an object; skipped'); return null; }
  const [raw, kept] = keeper(c)(input);
  const id = fId(c, raw, path, 'row');
  const ratios: number[] = [];
  if (raw.ratios !== undefined && !Array.isArray(raw.ratios)) err(c, `${path}.ratios`, 'expected an array of numbers');
  if (Array.isArray(raw.ratios)) raw.ratios.slice(0, LIMITS.columns[1]).forEach((r, i) => {
    const n = toNumber(r);
    if (n === undefined) { err(c, `${path}.ratios[${i}]`, 'expected a number, using 1'); ratios.push(1); return; }
    if (n < LIMITS.ratio[0] || n > LIMITS.ratio[1]) err(c, `${path}.ratios[${i}]`, `out of range ${LIMITS.ratio[0]}..${LIMITS.ratio[1]}, clamped`);
    ratios.push(clampNum(n, LIMITS.ratio[0], LIMITS.ratio[1], 1, false));
  });
  const columns: Column[] = [];
  if (raw.columns !== undefined && !Array.isArray(raw.columns)) err(c, `${path}.columns`, 'expected an array');
  const rawCols = Array.isArray(raw.columns) ? raw.columns : [];
  rawCols.forEach((col, ci) => {
    const cp = `${path}.columns[${ci}]`;
    if (!isObj(col)) { err(c, cp, 'column must be an object; replaced by an empty column'); columns.push({ id: fId(c, {}, cp, 'col'), blocks: [] }); return; }
    const [rc, keptCol] = keeper(c)(col);
    const cid = fId(c, rc, cp, 'col');
    const blocks: Block[] = [];
    if (rc.blocks !== undefined && !Array.isArray(rc.blocks)) err(c, `${cp}.blocks`, 'expected an array');
    if (Array.isArray(rc.blocks)) rc.blocks.forEach((rb, bi) => { const b = normalizeBlock(rb, c, `${cp}.blocks[${bi}]`); if (b) blocks.push(b); });
    columns.push(keptCol({ id: cid, blocks }));
  });
  if (columns.length > LIMITS.columns[1]) {
    err(c, `${path}.columns`, `at most ${LIMITS.columns[1]} columns; extra columns were merged into the last one`);
    const extra = columns.splice(LIMITS.columns[1]);
    for (const e of extra) columns[columns.length - 1].blocks.push(...e.blocks);
  }
  const n = Math.max(columns.length, ratios.length, 1);
  if (columns.length !== ratios.length && raw.ratios !== undefined && raw.columns !== undefined) err(c, path, 'columns and ratios length differ; padded to match');
  while (columns.length < n) columns.push({ id: fId(c, {}, path, 'col'), blocks: [] });
  while (ratios.length < n) ratios.push(1);
  const pad0: Padding = { top: 0, right: 0, bottom: 0, left: 0 };
  // (a condition's code is the host's, never the design's: not kept either)
  const [rawCond, keptCond] = isObj(raw.condition) ? keeper(c)(raw.condition, ['before', 'after']) : [raw.condition, (x: RowCondition) => x];
  const condition = normalizeRowCondition(rawCond, (m) => err(c, `${path}.condition`, m));
  return kept(withLock<Row>(c, raw, path, {
    id,
    ratios,
    columns,
    backgroundColor: fColor(c, raw, 'backgroundColor', path, '', true),
    padding: fPadding(c, raw.padding, `${path}.padding`, pad0),
    stackOnMobile: stackOnMobile(c, raw, path),
    ...fDark(c, raw, path, ['backgroundColor']),
    ...(condition ? { condition: keptCond(condition) } : {}),
  }));
}

function fLang(c: Ctx, o: Obj): { lang?: string; dir?: (typeof DIRS)[number] } {
  const out: { lang?: string; dir?: (typeof DIRS)[number] } = {};
  // Same rule as the JSON Schema (`LANG_RE`); the normalizer additionally trims, but reports it.
  if (o.lang !== undefined) {
    const v = typeof o.lang === 'string' ? o.lang.trim() : '';
    if (LANG_RE.test(v)) {
      out.lang = v;
      if (v !== o.lang) err(c, 'body.lang', 'surrounding whitespace removed');
    } else err(c, 'body.lang', 'invalid language tag (BCP 47, e.g. "en", "ja", "pt-BR"); ignored');
  }
  if (o.dir !== undefined) {
    if ((DIRS as readonly unknown[]).includes(o.dir)) out.dir = o.dir as (typeof DIRS)[number];
    else err(c, 'body.dir', `must be one of ${DIRS.join(', ')}; ignored`);
  }
  return out;
}

/** How `body.styles` is read: in full (`normalizeStyles`), or only what the export uses (`exportStyles`, renderHtml). */
type StylesReader = (raw: unknown, c: Ctx) => ReturnType<typeof normalizeStyles>;

function normalizeBody(raw: unknown, c: Ctx, styles: StylesReader): Design['body'] {
  const [o, kept] = keeper(c)(isObj(raw) ? raw : {});
  if (raw !== undefined && !isObj(raw)) err(c, 'body', 'expected an object; defaults used');
  let fontFamily = DEFAULT_FONT;
  if (o.fontFamily !== undefined) {
    if (isSafeFontFamily(o.fontFamily)) fontFamily = o.fontFamily.trim();
    else err(c, 'body.fontFamily', 'invalid font stack (letters, digits, spaces, commas, quotes, dashes only); default used');
  }
  return kept({
    backgroundColor: fColor(c, o, 'backgroundColor', 'body', '#f3f4f6'),
    contentBackgroundColor: fColor(c, o, 'contentBackgroundColor', 'body', '#ffffff'),
    contentWidth: fNum(c, o, 'contentWidth', 'body', LIMITS.contentWidth, 600),
    fontFamily,
    preheader: fStr(c, o, 'preheader', 'body', ''),
    ...fDark(c, o, 'body', ['backgroundColor', 'contentBackgroundColor', 'color']),
    ...fLang(c, o),
    ...withStyles(styles(o.styles, c)),
  });
}

/** `{ styles }` only when there are valid styles (a design without them keeps exactly the same JSON). */
const withStyles = (styles: ReturnType<typeof normalizeStyles>) => (styles ? { styles } : {});

/** What only a stored design needs, not its export; passed by normalizeDesign / validateDesign only, so the export never loads it. */
type Extras = (c: Ctx) => void;
/** Reads `lock` (core/lock.ts) and keeps what this version does not know (core/keep.ts). */
const stored: Extras = (c) => {
  c.lock = (raw, path) => {
    const [o, kept] = isObj(raw) ? keepUnknown(raw) : [raw, (x: Lock) => x];
    const lock = kept(normalizeLock(o, (m) => err(c, `${path}.lock`, m)) ?? {});
    return Object.keys(lock).length ? lock : undefined;
  };
  c.keep = keepUnknown;
  knownOnly(c);
};
/** Only what this version knows, for the checks (core/audit.ts): a kept setting has no effect, so there is nothing to report. */
const knownOnly: Extras = (c) => {
  c.unknownBlock = (type, raw) => {
    const copy = isBlockName(type) ? jsonCopy(raw) : undefined;
    return isObj(copy) ? copy : undefined;
  };
};

function run(input: unknown, styles: StylesReader, extras?: Extras): { design: Design; errors: ValidationError[] } {
  const c = newCtx();
  extras?.(c);
  if (!isObj(input)) {
    err(c, '', 'design must be an object');
    return { design: { version: 1, body: normalizeBody(undefined, c, styles), rows: [] }, errors: c.errors };
  }
  const [o, kept] = keeper(c)(input);
  if (o.version !== undefined && o.version !== 1) err(c, 'version', 'unsupported version; treated as 1');
  const body = normalizeBody(o.body, c, styles);
  const rows: Row[] = [];
  if (!Array.isArray(o.rows)) err(c, 'rows', 'required array; treated as empty');
  else o.rows.forEach((r, i) => { const row = normalizeRow(r, c, `rows[${i}]`); if (row) rows.push(row); });
  return { design: kept({ version: 1, body, rows }), errors: c.errors };
}

/**
 * Tolerant: always returns a valid Design, never throws. Cost: one O(size) walk that allocates a fresh copy. Settings and
 * block types of a newer version are kept as they are (never rendered), so opening and saving a design does not lose them.
 */
export function normalizeDesign(input: unknown): Design {
  return normalizeWith(input, normalizeStyles, stored);
}

/** `normalizeDesign` without the settings this version does not know (its unknown blocks are listed, to report them). */
export function normalizeKnown(input: unknown): Design {
  return normalizeWith(input, normalizeStyles, knownOnly);
}

/** `normalizeDesign` for the export: `body.styles` keeps only what renderHtml uses (core/styles.ts `exportStyles`). */
export function normalizeForExport(input: unknown): Design {
  return normalizeWith(input, exportStyles);
}

function normalizeWith(input: unknown, styles: StylesReader, extras?: Extras): Design {
  try { return run(input, styles, extras).design; } catch { return { version: 1, body: normalizeBody(undefined, newCtx(), styles), rows: [] }; }
}

/** Like `normalizeDesign` but also reports every problem found. `ok` is true when nothing had to be fixed. */
export function validateDesign(input: unknown): ValidationResult {
  try {
    const { design, errors } = run(input, normalizeStyles, stored);
    return { ok: errors.length === 0, errors, design };
  } catch (e) {
    return { ok: false, errors: [{ path: '', message: `unexpected error: ${String((e as { message?: unknown } | null | undefined)?.message ?? e)}` }], design: normalizeDesign(undefined) };
  }
}

/**
 * Content locking (ROADMAP 4-6): a template author locks rows / blocks so the people who fill the template in can only
 * change what is meant to change (Gutenberg `lock` / `templateLock: 'contentOnly'`, Unlayer's Locked / Deletable /
 * Draggable).
 *
 *   row.lock   = { move: true, remove: true, edit: 'content' }   the row stays where it is, its layout / colors / blocks are
 *                                                                fixed, and only the blocks' content (text, image, link) changes
 *   block.lock = { remove: true, edit: 'none' }                   the block cannot be deleted or changed at all
 *
 * - `move`: the item keeps its place: same parent (a block: same column) and the same position among the items that
 *   were there before (new items may be inserted around it; nothing may be moved across it).
 * - `remove`: the item stays in the design (a cut counts as a removal).
 * - `edit: 'content'`: only the content fields change (`CONTENT_KEYS`; a plugin block's `attrs`). On a row it also fixes
 *   the row's columns and the blocks in them (none added, removed or moved) and makes every block in it content-only.
 *   `edit: 'none'`: nothing about the item changes (a row: nothing in it either).
 * - The lock itself cannot be changed or removed, and new items (paste, patterns, saved sections) never bring locks in.
 *
 * NOT a security boundary. A lock is part of the design JSON: anyone who has the JSON can edit it, and the editor only
 * guides people (`locking: 'enforce'`, the default). A host that must keep locked content from being changed checks it
 * where the design is saved: `lockViolations(storedDesign, submittedDesign)` (render-free, no DOM) is empty when the
 * submitted design keeps every lock of the stored one.
 *
 * Render-free and not imported by the renderer: the export ignores `lock` (a locked design exports byte-identically).
 */
import type { Block, Design, Row } from './types.js';
import type { ChangeGuard } from './store.js';
import { normalizeDesign } from './validate.js';

export interface Lock {
  /** The item keeps its place. */
  move?: true;
  /** The item cannot be deleted. */
  remove?: true;
  /** `'content'`: only its content changes; `'none'`: it does not change at all. */
  edit?: 'content' | 'none';
}

/**
 * Who uses the editor: `'enforce'` (default) — locks are kept, and a change that breaks one is refused and explained;
 * `'author'` — the template author: locks are shown and can be set / cleared, nothing is refused. Only the host's
 * `locking` option selects `'author'`; a design never does.
 */
export type LockMode = 'enforce' | 'author';

export type LockRule = 'move' | 'remove' | 'edit' | 'lock';
/** One broken lock: which rule, on which row / block (its id). */
export interface LockViolation {
  rule: LockRule;
  target: 'row' | 'block';
  id: string;
}

/** `lock` as read from JSON (validate.ts): the known flags only, or nothing. The caller keeps the others (a newer version's) as they are. */
export function normalizeLock(raw: unknown, onError: (message: string) => void): Lock | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) { onError('expected an object; removed'); return undefined; }
  const { move, remove, edit } = raw as Record<string, unknown>;
  const lock: Lock = {};
  if (move === true) lock.move = true;
  else if (move !== undefined && move !== false) onError('move: expected true; ignored');
  if (remove === true) lock.remove = true;
  else if (remove !== undefined && remove !== false) onError('remove: expected true; ignored');
  if (edit === 'content' || edit === 'none') lock.edit = edit;
  else if (edit !== undefined) onError("edit: expected 'content' or 'none'; ignored");
  const unknown = Object.keys(raw).filter((k) => !['move', 'remove', 'edit'].includes(k));
  if (unknown.length) onError(`unknown keys have no effect: ${unknown.slice(0, 5).join(', ')}`);
  return Object.keys(lock).length ? lock : undefined;
}

/** The fields of each built-in block that `edit: 'content'` leaves editable (a plugin block: `attrs`). */
export const CONTENT_KEYS: Record<string, readonly string[]> = {
  text: ['html'],
  heading: ['text'],
  image: ['src', 'alt', 'href', 'assetId'],
  button: ['text', 'href'],
  html: ['html'],
  divider: [],
  spacer: [],
};
const contentKeysOf = (type: string): readonly string[] => CONTENT_KEYS[type] ?? (type.includes('/') ? ['attrs'] : []);

/** JSON with sorted keys (two designs built by different code paths may order keys differently). */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return v === undefined ? 'null' : JSON.stringify(v);
}
const without = (o: object, keys: readonly string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/** The strongest edit lock of a block, its row's included (a content-only row makes its blocks content-only). */
export function effectiveEdit(block: Pick<Block, 'lock'>, row?: Pick<Row, 'lock'>): Lock['edit'] {
  const r = row?.lock?.edit;
  const b = block.lock?.edit;
  return r === 'none' || b === 'none' ? 'none' : r === 'content' || b === 'content' ? 'content' : undefined;
}

interface BlockAt { block: Block; row: Row; column: string; index: number; /** the ids of its column, in order (shared) */ siblings: readonly string[] }
function blocksById(d: Design): Map<string, BlockAt> {
  const m = new Map<string, BlockAt>();
  for (const row of d.rows) for (const col of row.columns) {
    const siblings = col.blocks.map((x) => x.id);
    col.blocks.forEach((block, index) => m.set(block.id, { block, row, column: col.id, index, siblings }));
  }
  return m;
}

/**
 * The position of each kept id among the kept ids, before (`orderA`) and after (`orderB`): an item keeps its place when
 * both are equal. One pass over each list (PR #137 review: O(n), not a scan per locked item).
 */
function ranks(orderA: readonly string[], orderB: readonly string[], kept: (id: string) => boolean): [Map<string, number>, Map<string, number>] {
  const index = (order: readonly string[]) => {
    const m = new Map<string, number>();
    for (const id of order) if (kept(id)) m.set(id, m.size);
    return m;
  };
  return [index(orderA), index(orderB)];
}

/**
 * Every lock of `before` that `after` breaks (empty when `after` keeps them all). For both the editor (it refuses such a
 * change) and hosts (server-side: `lockViolations(stored, submitted)`). Both designs are normalized first, so any JSON
 * may be passed; a new item carrying a lock is a violation too (only an author may add one).
 */
export function lockViolations(before: unknown, after: unknown): LockViolation[] {
  return violations(normalizeDesign(before), normalizeDesign(after));
}

/** `lockViolations` for two already-normalized designs (the editor's store). */
export function violations(a: Design, b: Design, opts: { newLocks?: boolean } = {}): LockViolation[] {
  const out: LockViolation[] = [];
  const add = (rule: LockRule, target: LockViolation['target'], id: string) => out.push({ rule, target, id });
  const rowsB = new Map(b.rows.map((r) => [r.id, r]));
  const rowsA = new Map(a.rows.map((r) => [r.id, r]));
  const blocksA = blocksById(a);
  const blocksB = blocksById(b);
  const [rowRankA, rowRankB] = ranks(a.rows.map((r) => r.id), b.rows.map((r) => r.id), (id) => rowsA.has(id) && rowsB.has(id));
  // block ranks per column of `a`, built once for each column that holds a move-locked block
  const colsB = new Map(b.rows.flatMap((r) => r.columns.map((c) => [c.id, c.blocks.map((x) => x.id)] as const)));
  const colRanks = new Map<string, [Map<string, number>, Map<string, number>]>();
  const blockRanks = (col: string, idsA: readonly string[]) => {
    let r = colRanks.get(col);
    if (!r) colRanks.set(col, r = ranks(idsA, colsB.get(col) ?? [], (x) => blocksA.get(x)?.column === col && blocksB.get(x)?.column === col));
    return r;
  };

  for (const ra of a.rows) {
    const lock = ra.lock;
    const rb = rowsB.get(ra.id);
    if (!rb) { if (lock?.remove) add('remove', 'row', ra.id); continue; }
    if (stable(ra.lock) !== stable(rb.lock)) add('lock', 'row', ra.id);
    if (!lock) continue;
    if (lock.move && rowRankA.get(ra.id) !== rowRankB.get(ra.id)) add('move', 'row', ra.id);
    if (lock.edit === 'none' && stable(ra) !== stable(rb)) add('edit', 'row', ra.id);
    else if (lock.edit === 'content') {
      const shape = (r: Row) => stable({ ...without(r, ['columns', 'lock']), columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.map((x) => x.id) })) });
      if (shape(ra) !== shape(rb)) add('edit', 'row', ra.id);
    }
  }
  for (const [id, at] of blocksA) {
    const lock = at.block.lock;
    const rowEdit = at.row.lock?.edit;
    const bt = blocksB.get(id);
    if (!bt) { if (lock?.remove) add('remove', 'block', id); continue; }
    if (stable(lock) !== stable(bt.block.lock)) add('lock', 'block', id);
    if (lock?.move) {
      if (bt.column !== at.column) add('move', 'block', id);
      else {
        const [ra, rb] = blockRanks(at.column, at.siblings);
        if (ra.get(id) !== rb.get(id)) add('move', 'block', id);
      }
    }
    if (rowEdit === 'none') continue; // (the whole row is compared above)
    const edit = effectiveEdit(at.block, at.row);
    if (edit === 'none' ? stable(at.block) !== stable(bt.block)
      : edit === 'content' && stable(without(at.block, contentKeysOf(at.block.type))) !== stable(without(bt.block, contentKeysOf(bt.block.type)))) add('edit', 'block', id);
  }
  // only an author (or the host: `newLocks`, a gallery template) adds locks: a new row / block must not carry one
  if (!opts.newLocks) for (const rb of b.rows) if (!rowsA.has(rb.id) && rb.lock) add('lock', 'row', rb.id);
  if (!opts.newLocks) for (const [id, at] of blocksB) if (!blocksA.has(id) && at.block.lock) add('lock', 'block', id);
  return out;
}

/** Remove the locks of rows / blocks that `before` did not have (pasted, inserted from a pattern / saved section). */
export function dropNewLocks(before: Design, after: Design): void {
  const rows = new Set(before.rows.map((r) => r.id));
  const blocks = blocksById(before);
  for (const r of after.rows) {
    if (!rows.has(r.id)) delete r.lock;
    for (const c of r.columns) for (const x of c.blocks) if (!blocks.has(x.id)) delete x.lock;
  }
}

/** Remove every lock of `d` (content that arrived in a design that had none). */
export function dropAllLocks(d: Design): void {
  for (const r of d.rows) stripLocks(r);
}

/** Remove every lock (a row / block copied to the clipboard or saved as a section, when the editor is not an author's). */
export function stripLocks<T extends Row | Block>(item: T): T {
  delete item.lock;
  if ('columns' in item) for (const c of item.columns) for (const x of c.blocks) delete x.lock;
  return item;
}

/** True when some row or block of `d` is locked. */
export const hasLocks = (d: Design): boolean => d.rows.some((r) => !!r.lock || r.columns.some((c) => c.blocks.some((x) => !!x.lock)));

/**
 * The editor's guard in `'enforce'` mode (EditorStore.guard): new content loses its locks (unless `trusted`, a gallery
 * template), and a change that breaks a lock is refused with its `LockViolation`s.
 */
export function lockGuard(): ChangeGuard {
  return {
    watch: hasLocks,
    check(before, after, opts) {
      if (!before) { if (!opts.trusted && hasLocks(after)) dropAllLocks(after); return []; }
      if (!opts.trusted) dropNewLocks(before, after);
      return violations(before, after, { newLocks: !!opts.trusted });
    },
  };
}

/**
 * What the editor UI may offer on a row / block: its own lock, what its row's `edit` lock implies for a block, and its
 * neighbours' `move` locks (a move up / down swaps it with the neighbour, which then moves too). Mirrors `violations`,
 * so the UI does not offer what the guard would refuse (PR #143 review M1).
 */
export interface ItemLock {
  /** Locked in place (no drag). */
  move: boolean;
  /** Move up / down: the id of the item whose lock forbids it (this item, or the neighbour in that direction), else null. */
  up: string | null;
  down: string | null;
  /** Cannot be deleted (or cut). */
  remove: boolean;
  /** No new copy next to it (a duplicate / insert would change a content-locked row). */
  duplicate: boolean;
  /** `'content'` / `'none'` as in `Lock.edit` (a block: the stronger of its own and its row's). */
  edit: Lock['edit'];
  /** The item has a lock of its own (shown as a badge). */
  own: boolean;
}
const NO_LOCK: ItemLock = { move: false, up: null, down: null, remove: false, duplicate: false, edit: undefined, own: false };

/** `ItemLock` of every row and block of `d`, in one pass (the canvas and the list view render from it). */
export function lockIndex(d: Design): Map<string, ItemLock> {
  const out = new Map<string, ItemLock>();
  /** Up / down for item `i` of `items`: itself when locked in place, else a neighbour that is. */
  const dir = (items: readonly { id: string; lock?: Lock }[], i: number, self: boolean, k: -1 | 1): string | null =>
    self ? items[i].id : items[i + k]?.lock?.move ? items[i + k].id : null;
  d.rows.forEach((row, ri) => {
    const rowEdit = row.lock?.edit;
    const holdsRemoveLocked = row.columns.some((c) => c.blocks.some((b) => b.lock?.remove));
    const rowMove = !!row.lock?.move;
    out.set(row.id, { move: rowMove, up: dir(d.rows, ri, rowMove, -1), down: dir(d.rows, ri, rowMove, 1), remove: !!row.lock?.remove || holdsRemoveLocked, duplicate: false, edit: rowEdit, own: !!row.lock });
    const fixed = !!rowEdit; // a content-only / frozen row: its blocks are not added, removed or moved
    for (const c of row.columns) c.blocks.forEach((b, bi) => {
      const move = !!b.lock?.move || fixed;
      out.set(b.id, { move, up: dir(c.blocks, bi, move, -1), down: dir(c.blocks, bi, move, 1), remove: !!b.lock?.remove || fixed, duplicate: fixed, edit: effectiveEdit(b, row), own: !!b.lock });
    });
  });
  return out;
}

/** `ItemLock` of one row / block (one pass over `d`; for many items use `lockIndex`). */
export const itemLock = (d: Design, kind: 'row' | 'block', id: string): ItemLock => {
  const l = lockIndex(d).get(id);
  return l && (kind === 'row') === d.rows.some((r) => r.id === id) ? l : NO_LOCK;
};

/** True when blocks may be added to (or dropped into) the columns of row `rowId`. */
export const rowTakesBlocks = (d: Design, rowId: string): boolean => !d.rows.find((r) => r.id === rowId)?.lock?.edit;
/** True when blocks may be inserted next to block `blockId` (its row has no `edit` lock). */
export const blockTakesSiblings = (d: Design, blockId: string): boolean =>
  !d.rows.find((r) => r.columns.some((c) => c.blocks.some((b) => b.id === blockId)))?.lock?.edit;

import { describe, expect, it } from 'vitest';
import { expectLinear } from './helpers/perf';
import { createBlock } from '../src/core/defaults';
import { dropNewLocks, lockGuard, lockViolations, normalizeLock, violations } from '../src/core/lock';
import { cloneWithNewIds, duplicateBlock, duplicateRow, insertBlock, insertRow, moveBlock, moveRow, removeBlock, removeRow, setRowLayout, shiftBlock, shiftRow } from '../src/core/ops';
import { renderHtml } from '../src/core/render';
import { designJsonSchema } from '../src/core/schema';
import { EditorStore } from '../src/core/store';
import type { Block, Design, Row } from '../src/core/types';
import { normalizeDesign, validateDesign } from '../src/core/validate';

const pad = { top: 0, right: 0, bottom: 0, left: 0 };
const text = (id: string, html: string, lock?: Block['lock']): Block => ({ ...createBlock('text'), id, html, ...(lock ? { lock } : {}) } as Block);
const row = (id: string, cols: Block[][], lock?: Row['lock']): Row => ({ id, ratios: cols.map(() => 1), columns: cols.map((blocks, i) => ({ id: `${id}c${i}`, blocks })), backgroundColor: '', padding: pad, stackOnMobile: true, ...(lock ? { lock } : {}) });

/**
 *   header  (row lock: move + remove + edit content)   [ logo-text ]
 *   body    (no lock)                                   [ a (block: move) , b , c (block: remove + edit none) ] [ d ]
 *   footer  (row lock: edit none)                       [ legal ]
 */
function design(): Design {
  return normalizeDesign({
    version: 1,
    body: {},
    rows: [
      row('header', [[text('logo', '<p>ACME</p>')]], { move: true, remove: true, edit: 'content' }),
      row('body', [[text('a', '<p>A</p>', { move: true }), text('b', '<p>B</p>'), text('c', '<p>C</p>', { remove: true, edit: 'none' })], [text('d', '<p>D</p>')]]),
      row('footer', [[text('legal', '<p>Legal</p>')]], { edit: 'none' }),
    ],
  });
}

const guarded = () => {
  const s = new EditorStore(design());
  s.guard = lockGuard();
  const refused: unknown[][] = [];
  s.subscribeRefused((r) => refused.push([...r]));
  return { s, refused };
};
const blk = (d: Design, id: string) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.id === id) as Block & { html: string; color: string };

describe('content locking (ROADMAP 4-6)', () => {
  // guard x action matrix: [name, mutation, refused rule or null (allowed)]
  const matrix: [string, (d: Design) => void, string | null][] = [
    // rows
    ['remove a remove-locked row', (d) => removeRow(d, 'header'), 'remove'],
    ['remove an unlocked row that holds a remove-locked block', (d) => removeRow(d, 'body'), 'remove'],
    ['remove an edit-locked row (no remove lock)', (d) => removeRow(d, 'footer'), null],
    ['shift a move-locked row', (d) => shiftRow(d, 'header', 1), 'move'],
    ['move an unlocked row across a move-locked one', (d) => moveRow(d, 'body', 0), 'move'],
    ['move an unlocked row without crossing (body below footer)', (d) => moveRow(d, 'body', 2), null],
    ['insert a new row above a move-locked row', (d) => insertRow(d, 0, row('new', [[text('n1', '<p>n</p>')]])), null],
    ['duplicate a locked row (the copy has no lock)', (d) => { duplicateRow(d, 'header'); }, null],
    ['change the layout of a content-locked row', (d) => setRowLayout(d.rows[0], [1, 1]), 'edit'],
    ['change the background of a content-locked row', (d) => { d.rows[0].backgroundColor = '#ff0000'; }, 'edit'],
    ['change the background of an unlocked row', (d) => { d.rows[1].backgroundColor = '#ff0000'; }, null],
    ['change anything in a frozen row', (d) => { blk(d, 'legal').html = '<p>x</p>'; }, 'edit'],
    // blocks in a content-locked row
    ['edit the text of a block in a content-locked row', (d) => { blk(d, 'logo').html = '<p>Hello</p>'; }, null],
    ['edit the color of a block in a content-locked row', (d) => { blk(d, 'logo').color = '#ff0000'; }, 'edit'],
    ['add a block to a content-locked row', (d) => { insertBlock(d, 'headerc0', 1, text('z', '<p>z</p>')); }, 'edit'],
    ['remove a block from a content-locked row', (d) => { removeBlock(d, 'logo'); }, 'edit'],
    ['move a block out of a content-locked row', (d) => { moveBlock(d, 'logo', 'bodyc1', 0); }, 'edit'],
    // blocks
    ['shift a move-locked block', (d) => shiftBlock(d, 'a', 1), 'move'],
    ['move a move-locked block to another column', (d) => { moveBlock(d, 'a', 'bodyc1', 0); }, 'move'],
    ['move an unlocked block across a move-locked one', (d) => { moveBlock(d, 'b', 'bodyc0', 0); }, 'move'],
    ['move an unlocked block to another column', (d) => { moveBlock(d, 'b', 'bodyc1', 1); }, null],
    ['insert a block before a move-locked block', (d) => { insertBlock(d, 'bodyc0', 0, text('z', '<p>z</p>')); }, null],
    ['remove a remove-locked block', (d) => { removeBlock(d, 'c'); }, 'remove'],
    ['remove a move-locked block (no remove lock)', (d) => { removeBlock(d, 'a'); }, null],
    ['edit a frozen block', (d) => { blk(d, 'c').html = '<p>x</p>'; }, 'edit'],
    ['move a frozen (not move-locked) block to another column', (d) => { moveBlock(d, 'c', 'bodyc1', 0); }, null],
    ['duplicate a frozen block (the copy has no lock)', (d) => { duplicateBlock(d, 'c'); }, null],
    // the locks themselves
    ['clear a row lock', (d) => { delete d.rows[0].lock; }, 'lock'],
    ['weaken a block lock', (d) => { blk(d, 'c').lock = { remove: true }; }, 'lock'],
    ['add a lock to an existing block', (d) => { blk(d, 'b').lock = { move: true }; }, 'lock'],
  ];
  for (const [name, mutate, rule] of matrix) {
    it(`${rule ? 'refuses' : 'allows'}: ${name}`, () => {
      const { s, refused } = guarded();
      const before = JSON.stringify(s.design);
      const ok = s.change(mutate);
      expect(ok).toBe(!rule);
      if (rule) {
        expect(JSON.stringify(s.design)).toBe(before); // put back
        expect(s.canUndo).toBe(false); // no undo step
        expect((refused[0] as { rule: string }[]).map((v) => v.rule)).toContain(rule);
      } else {
        expect(refused).toEqual([]);
        expect(lockViolations(JSON.parse(before), s.design)).toEqual([]); // the same check hosts run
      }
    });
  }

  it('new content never brings locks in (paste / pattern / section), unless trusted (a host template)', () => {
    const { s } = guarded();
    const pasted = cloneWithNewIds(row('x', [[text('x1', '<p>x</p>', { remove: true })]], { move: true }));
    expect(s.change((d) => insertRow(d, 3, pasted))).toBe(true);
    const r = s.design.rows[3];
    expect(r.lock).toBeUndefined();
    expect(r.columns[0].blocks[0].lock).toBeUndefined();
    const tpl = cloneWithNewIds(row('t', [[text('t1', '<p>t</p>', { edit: 'none' })]], { remove: true }));
    expect(s.change((d) => insertRow(d, 0, tpl), { trusted: true })).toBe(true);
    expect(s.design.rows[0].lock).toEqual({ remove: true });
    // a design with no locks at all: locks of new content are dropped too (the cheap path)
    const free = new EditorStore(normalizeDesign({ version: 1, body: {}, rows: [] }));
    free.guard = lockGuard();
    free.change((d) => insertRow(d, 0, cloneWithNewIds(row('y', [[text('y1', '', { remove: true })]], { remove: true }))));
    expect(JSON.stringify(free.design)).not.toContain('"lock"');
    // ...but a trusted template there keeps them
    free.change((d) => insertRow(d, 0, cloneWithNewIds(row('z', [[]], { remove: true }))), { trusted: true });
    expect(free.design.rows[0].lock).toEqual({ remove: true });
  });

  it('coalesced typing is checked on every keystroke', () => {
    const { s } = guarded();
    expect(s.change((d) => { blk(d, 'logo').html = '<p>A</p>'; }, { coalesceKey: 'k' })).toBe(true);
    expect(s.change((d) => { blk(d, 'logo').color = '#000001'; }, { coalesceKey: 'k' })).toBe(false);
    expect(s.change((d) => { blk(d, 'logo').html = '<p>AB</p>'; }, { coalesceKey: 'k' })).toBe(true);
    expect(blk(s.design, 'logo').html).toBe('<p>AB</p>');
    expect(s.getHistory().entries.length).toBe(1);
  });

  it("undo / redo / goTo are never refused (an author's own lock change can be undone in any mode)", () => {
    const s = new EditorStore(design()); // author: no guard
    s.change((d) => { delete d.rows[0].lock; });
    s.change((d) => { removeRow(d, 'header'); });
    s.guard = lockGuard(); // e.g. the same history seen by an enforcing editor
    s.undo();
    expect(s.design.rows[0].id).toBe('header');
    s.undo();
    expect(s.design.rows[0].lock).toEqual({ move: true, remove: true, edit: 'content' });
    s.goTo(2);
    expect(s.design.rows.some((r) => r.id === 'header')).toBe(false);
  });

  it('lockViolations: any JSON (normalized first), empty when every lock is kept; strict about new locks', () => {
    const a = design();
    expect(lockViolations(a, structuredClone(a))).toEqual([]);
    expect(lockViolations(a, JSON.parse(JSON.stringify(a)))).toEqual([]);
    // key order does not matter
    const reordered = JSON.parse(JSON.stringify(a), (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v));
    expect(lockViolations(a, reordered)).toEqual([]);
    // garbage / hostile input never throws, and loses the locked rows
    for (const junk of [null, 42, 'x', { rows: 'no' }, { rows: [null, { columns: [{ blocks: [{ type: 'nope' }] }] }] }]) {
      expect(() => lockViolations(a, junk)).not.toThrow();
      expect(lockViolations(a, junk).some((v) => v.rule === 'remove' && v.id === 'header')).toBe(true);
    }
    // a submitted design that strips every lock
    const stripped = JSON.parse(JSON.stringify(a).replace(/,?"lock":\{[^}]*\}/g, ''));
    expect(lockViolations(a, stripped).filter((v) => v.rule === 'lock').map((v) => v.id).sort()).toEqual(['a', 'c', 'footer', 'header']);
    // a new item with a lock (only an author adds them); `newLocks` allows it
    const added = structuredClone(a);
    added.rows.push(row('n', [[]], { remove: true }));
    expect(violations(a, added)).toEqual([{ rule: 'lock', target: 'row', id: 'n' }]);
    expect(violations(a, added, { newLocks: true })).toEqual([]);
  });

  it('dropNewLocks keeps the locks of existing items', () => {
    const a = design();
    const b = structuredClone(a);
    b.rows.push(row('n', [[text('n1', '', { remove: true })]], { move: true }));
    dropNewLocks(a, b);
    expect(b.rows[3].lock).toBeUndefined();
    expect(b.rows[3].columns[0].blocks[0].lock).toBeUndefined();
    expect(b.rows[0].lock).toEqual(a.rows[0].lock);
  });

  it('validate: known flags kept, an invalid one dropped, one of a newer version kept as it is; the schema describes the same', () => {
    expect(normalizeLock({ move: true, remove: false, edit: 'content' }, () => {})).toEqual({ move: true, edit: 'content' });
    expect(normalizeLock({}, () => {})).toBeUndefined();
    const errors: string[] = [];
    expect(normalizeLock({ move: 'yes', edit: 'all', x: 1 }, (m) => errors.push(m))).toBeUndefined();
    expect(errors).toHaveLength(3);
    const r = validateDesign({ version: 1, body: {}, rows: [{ id: 'r', lock: [1], columns: [{ blocks: [{ type: 'text', id: 't', lock: { remove: true, edit: 'nope' } }, { type: 'acme/x', id: 'p', attrs: {}, lock: { move: true, y: 2 } }] }] }] });
    expect(r.errors.map((e) => e.path).sort()).toEqual(['rows[0].columns[0].blocks[0].lock', 'rows[0].columns[0].blocks[1].lock', 'rows[0].lock']);
    expect(r.design?.rows[0].lock).toBeUndefined();
    expect(r.design?.rows[0].columns[0].blocks[0].lock).toEqual({ remove: true });
    expect(r.design?.rows[0].columns[0].blocks[1].lock).toEqual({ move: true, y: 2 }); // plugin blocks too; `y` is not known here: kept (NFR-1), without effect
    const s = designJsonSchema.$defs as unknown as Record<string, { properties: Record<string, unknown> }>;
    expect(s.row.properties.lock).toMatchObject({ additionalProperties: false });
    expect(JSON.stringify(designJsonSchema)).toContain('"edit":{"enum":["content","none"]}');
  });

  it('the export ignores locks: byte-identical HTML', () => {
    const locked = design();
    const plain = JSON.parse(JSON.stringify(locked).replace(/,?"lock":\{[^}]*\}/g, '')) as Design;
    expect(JSON.stringify(plain)).not.toContain('"lock"');
    expect(renderHtml(locked)).toBe(renderHtml(plain));
  });

  describe('the check is linear (PR #137 review M1: it runs on every keystroke and on host saves)', () => {
    const allMoveRows = (n: number): Design => normalizeDesign({ version: 1, body: {}, rows: Array.from({ length: n }, (_, i) => row(`r${i}`, [[text(`t${i}`, '<p>x</p>')]], { move: true })) });
    const oneColumn = (n: number): Design => normalizeDesign({ version: 1, body: {}, rows: [row('r', [Array.from({ length: n }, (_, i) => text(`b${i}`, '<p>x</p>', { move: true }))])] });
    const pair = (d: Design) => [d, structuredClone(d)] as const;
    it('2000 rows locked in place', () => { expectLinear((n) => pair(allMoveRows(n)), ([a, b]) => { violations(a, b); }, 2000); });
    it('4000 blocks locked in place in one column', () => { expectLinear((n) => pair(oneColumn(n)), ([a, b]) => { violations(a, b); }, 4000); });
    it('lockViolations (normalizes both) on 2000 locked rows', () => { expectLinear((n) => pair(allMoveRows(n)), ([a, b]) => { lockViolations(a, b); }, 2000); });
    it('…and still finds a move among them', () => {
      const a = oneColumn(2000);
      const b = structuredClone(a);
      const [x] = b.rows[0].columns[0].blocks.splice(1000, 1);
      b.rows[0].columns[0].blocks.splice(10, 0, x);
      expect(violations(a, b).filter((v) => v.rule === 'move').length).toBeGreaterThan(0);
    });
  });
});

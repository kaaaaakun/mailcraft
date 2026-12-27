/**
 * The contract of a block: what every block (built-in or `mailcraft/blocks`) must do, whatever it looks like. Keys are the
 * requirement ids of docs/requirements/blocks.md ("確かめ方: 契約").
 *
 * A block is checked from the outside, the way an email goes through mailcraft: created, saved and opened again, exported
 * as HTML and as plain text. So a clause never needs to know how a block is built.
 */
import { expect } from 'vitest';
import type { Block } from '../../src/core/types';
import { assertSafe } from '../helpers/assertSafe';
import { HOSTILE, JUNK } from '../helpers/hostile';
import { htmlProblems } from '../helpers/htmlCheck';
import type { Clause } from './sections-adapter';

export interface BlockSubject {
  /** The block as the editor adds it. */
  create(): Block;
  /** The block filled in so that a reader sees `text` (for an image: its alt text). Left out by blocks without text. */
  withText?(text: string): Block;
  /** The block after its design was saved and opened again. */
  reopen(b: Block): Block;
  /** The exported email with these blocks in it: HTML and plain text. */
  html(...blocks: Block[]): string;
  text(b: Block): string;
}

/** Every value in a block, as a path; `type` stays, or it would be another block. */
export function fieldPaths(o: unknown, at: string[] = []): string[][] {
  if (typeof o !== 'object' || o === null) return [at];
  return Object.entries(o).flatMap(([k, v]) => (at.length === 0 && k === 'type' ? [] : fieldPaths(v, [...at, k])));
}
export function setPath(b: Block, path: readonly string[], value: unknown): Block {
  const copy = structuredClone(b);
  let o = copy as unknown as Record<string, unknown>;
  for (const k of path.slice(0, -1)) o = o[k] as Record<string, unknown>;
  o[path.at(-1)!] = value;
  return copy;
}
const filled = (s: BlockSubject) => s.withText?.('見本') ?? s.create();
/** What a reader sees with images on or off: the texts and the alt texts. */
const visible = (html: string) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [doc.body.textContent, ...[...doc.images].map((i) => i.alt)].join('\n');
};

export const blockContract: Record<string, Clause<BlockSubject>> = {
  'BLK-1': {
    async check(s) {
      const b = s.create();
      expect(s.reopen(structuredClone(b))).toEqual(b);
    },
  },
  'BLK-2': {
    async check(s) {
      const b = filled(s);
      const broken = [
        ...fieldPaths(b).flatMap((path) => [...JUNK, undefined].map((v) => setPath(b, path, v))),
        ...Object.keys(b).filter((k) => k !== 'type').flatMap((k) => JUNK.map((v) => setPath(b, [k], v))), // a whole part: padding, attrs
        { type: b.type } as Block,
      ].map((x) => JSON.stringify(x)); // what saved data can hold: NaN is null there, undefined is a missing value
      for (const saved of new Set(broken)) {
        const bad = () => JSON.parse(saved) as Block;
        const check = () => {
          const fixed = s.reopen(bad());
          expect(fixed.type).toBe(b.type);
          expect(s.reopen(structuredClone(fixed))).toEqual(fixed); // repaired: nothing left to repair
          expect([s.html(bad()), s.text(bad())]).toEqual([s.html(fixed), s.text(fixed)]); // and the reader gets the repaired block
        };
        expect(check, saved).not.toThrow();
      }
    },
  },
  'BLK-3': {
    async check(s) {
      const b = filled(s);
      for (const path of fieldPaths(b)) assertSafe(s.html(...HOSTILE.map((v) => setPath(b, path, v))), path.join('.'));
      for (const v of HOSTILE) assertSafe(s.html(fieldPaths(b).reduce((x, path) => setPath(x, path, v), b)), `every field: ${v}`);
    },
  },
  'BLK-4': {
    needs: 'withText',
    async check(s) {
      const b = s.withText!('秋の新作 Autumn 2027');
      expect(visible(s.html(b))).toContain('秋の新作 Autumn 2027');
      expect(s.text(b)).toContain('秋の新作 Autumn 2027');
    },
  },
  'BLK-5': {
    needs: 'withText',
    async check(s) {
      for (const tag of ['{{name}}', '{{{name}}}', '{% name %}', '*|NAME|*', '%%name%%']) {
        const b = s.withText!(`${tag}様`);
        expect(s.html(b)).toContain(tag);
        expect(s.text(b)).toContain(tag);
      }
    },
  },
  'BLK-6': {
    async check(s) {
      for (const b of [s.create(), filled(s), ...(s.withText ? [s.withText('とても長い文 '.repeat(5)), s.withText('{{name}}')] : [])]) {
        expect(htmlProblems(s.html(b))).toEqual([]);
      }
    },
  },
};

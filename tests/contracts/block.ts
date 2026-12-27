/**
 * The contract of a block: what every block (built-in or `mailcraft/blocks`) must do, whatever it looks like. Keys are the
 * requirement ids of docs/requirements/blocks.md ("確かめ方: 契約").
 *
 * A block is checked from the outside, the way an email goes through mailcraft: created, saved and opened again, exported
 * as HTML and as plain text. So a clause never needs to know how a block is built.
 */
import { expect, vi } from 'vitest';
import type { Block } from '../../src/core/types';
import { assertSafe } from '../helpers/assertSafe';
import { HOSTILE, JUNK } from '../helpers/hostile';
import { htmlProblems, outlookView } from '../helpers/htmlCheck';
import type { Clause } from './sections-adapter';

export interface BlockSubject {
  /** The block as the editor adds it. */
  create(): Block;
  /** The block with every value set, optional ones too. */
  full(): Block;
  /**
   * The block with a text of `next()` in every place a reader sees one (alt texts included), each place its own text; more
   * than one block when the places do not show together. Left out by blocks without text.
   */
  withText?(next: () => string): Block[];
  /** The block after its design was saved and opened again. */
  reopen(b: Block): Block;
  /** The exported email with these blocks in it: HTML and plain text. */
  html(...blocks: Block[]): string;
  /** `width`: the column where lines wrap (default: 78, as in an email). */
  text(b: Block, width?: number): string;
}

/** Every value in a block, as a path; `type` stays, or it would be another block. `parts`: also what holds other values (padding, a list, an item). */
function fieldPaths(o: unknown, parts = false, at: string[] = []): string[][] {
  if (typeof o !== 'object' || o === null) return [at];
  const inside = Object.entries(o).flatMap(([k, v]) => (at.length === 0 && k === 'type' ? [] : fieldPaths(v, parts, [...at, k])));
  return parts && at.length ? [at, ...inside] : inside;
}
export function setPath(b: Block, path: readonly string[], value: unknown): Block {
  const copy = structuredClone(b);
  let o = copy as unknown as Record<string, unknown>;
  for (const k of path.slice(0, -1)) o = o[k] as Record<string, unknown>;
  o[path.at(-1)!] = value;
  return copy;
}
/** The two emails in one export: what Outlook for Windows shows, and what every other client shows. */
const views = (html: string): Record<string, Document> => {
  const parse = (h: string) => new DOMParser().parseFromString(h, 'text/html');
  return { 'most clients': parse(html), Outlook: parse(outlookView(html)) };
};
/** What a reader sees with images on or off: the texts and the alt texts. */
const visible = (doc: Document) => [doc.body.textContent, ...[...doc.images].map((i) => i.alt)].join('\n');

/** `text(1)`, `text(2)`, ... in every place of the block; `check` gets each filled block and the texts in it. */
function eachText(s: BlockSubject, text: (n: number) => string, check: (b: Block, texts: string[]) => void): void {
  let n = 0;
  const all = s.withText!(() => text(++n));
  for (const b of all) check(b, Array.from({ length: n }, (_, i) => text(i + 1)).filter((t) => JSON.stringify(b).includes(JSON.stringify(t).slice(1, -1))));
}
/** Script, event handlers and script links in either view (`assertSafe` does not look into the Outlook-only part). */
function expectSafe(html: string, label: string): void {
  assertSafe(html, label);
  const bad = [...views(html).Outlook.querySelectorAll('*')].flatMap((el) => [
    ...(/^(script|iframe|object|embed)$/i.test(el.tagName) ? [el.tagName] : []),
    ...[...el.attributes].filter((a) => /^on/i.test(a.name) || a.name !== 'alt' && /(java|vb)script:|data:text|expression\(/i.test(a.value.replace(/[^!-~]/g, ''))).map((a) => `${a.name}=${a.value}`),
  ]);
  expect(bad, `Outlook: ${label}`).toEqual([]);
}
/** Sizes and styles no email client can use, in either view: a value that went through unrepaired. */
const unusable = (html: string) => [...html.matchAll(/ (?:style|width|height|size)="([^"]*)"/g)].map((m) => m[0])
  .filter((a) => /NaN|undefined|null|true|false|Infinity|\[object|\de[+-]?\d|\d{5}|[: "]-\d/.test(a.replace(/#[0-9a-f]+/gi, '')));

export const blockContract: Record<string, Clause<BlockSubject>> = {
  'BLK-1': {
    async check(s) {
      const b = s.create();
      expect(s.reopen(structuredClone(b))).toEqual(b);
    },
  },
  'BLK-2': {
    async check(s) {
      const b = s.full();
      const broken = [
        ...fieldPaths(b, true).flatMap((path) => [...JUNK, undefined].map((v) => setPath(b, path, v))),
        { type: b.type } as Block,
      ].map((x) => JSON.stringify(x)); // what saved data can hold: NaN is null there, undefined is a missing value
      for (const saved of new Set(broken)) {
        const bad = () => JSON.parse(saved) as Block;
        const check = () => {
          const fixed = s.reopen(bad());
          expect(fixed.type).toBe(b.type);
          expect(s.reopen(structuredClone(fixed))).toEqual(fixed); // repaired: nothing left to repair
          const html = s.html(bad());
          expect([html, s.text(bad())]).toEqual([s.html(fixed), s.text(fixed)]); // and the reader gets the repaired block
          expect(unusable(html)).toEqual([]);
        };
        // a plugin block that throws is left out of the email and logged: that is an error too, not a repair
        const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
          expect(check, saved).not.toThrow();
          expect(log.mock.calls, saved).toEqual([]);
        } finally { log.mockRestore(); }
      }
    },
  },
  'BLK-3': {
    async check(s) {
      const b = s.full();
      for (const path of fieldPaths(b)) expectSafe(s.html(...HOSTILE.map((v) => setPath(b, path, v))), path.join('.'));
      expectSafe(s.html(...HOSTILE.map((v) => fieldPaths(b).reduce((x, path) => setPath(x, path, v), b))), 'every field at once');
    },
  },
  'BLK-4': {
    needs: 'withText',
    async check(s) {
      eachText(s, (n) => `秋の新作 No.${n}!`, (b, texts) => {
        expect(texts).not.toEqual([]);
        for (const [view, doc] of Object.entries(views(s.html(b)))) for (const t of texts) expect(visible(doc), view).toContain(t);
        for (const t of texts) expect(s.text(b)).toContain(t);
      });
    },
  },
  'BLK-5': {
    needs: 'withText',
    async check(s) {
      for (const [open, close] of [['{{', '}}'], ['{{ ', ' }}'], ['{{{', '}}}'], ['{% ', ' %}'], ['*|', '|*'], ['%%', '%%']]) {
        eachText(s, (n) => `${open}name${n}${close}`, (b, tags) => {
          const html = s.html(b);
          for (const t of tags) {
            for (const [view, doc] of Object.entries(views(html))) expect(visible(doc), view).toContain(t);
            expect(html).toContain(t); // in the source too: the sending service fills in the tags there
            expect(s.text(b)).toContain(t);
          }
        });
      }
      // wherever the tag falls in a line: lines are 40 columns here, and a Japanese character takes two
      for (let i = 0; i <= 20; i++) for (const b of s.withText!(() => `${'あ'.repeat(i)}{{ name }}様`)) {
        expect(s.text(b, 40), `after ${i} characters`).toContain('{{ name }}');
      }
    },
  },
  'BLK-6': {
    async check(s) {
      const samples = [s.create(), s.full(), ...['とても長い文 '.repeat(5), 'x'.repeat(200), '{{name}}', ''].flatMap((t) => s.withText?.(() => t) ?? [])];
      for (const b of samples) expect(htmlProblems(s.html(b))).toEqual([]);
    },
  },
};

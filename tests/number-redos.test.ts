// @vitest-environment node
/**
 * PR #72 review: toNumber's `\d+\.?\d*` was quadratic on `000…0x` and runs on every numeric design field
 * (validateDesign / loadDesign / paste / renderHtml / renderPlainText; 16k digits: ~3.9 s). Now `\d+(?:\.\d*)?`
 * (same language, unambiguous) plus a 64-character cap. Also the paste normalization in text-edit.ts.
 */
import { describe, expect, it } from 'vitest';
import { renderHtml } from '../src/core/render/document';
import { renderPlainText } from '../src/core/render/plaintext';
import { MAX_NUMBER_STRING, toNumber } from '../src/core/safe';
import { createDesign, createRow } from '../src/core/defaults';
import { validateDesign } from '../src/core/validate';
import { oneLine } from '../src/editor/text-edit';

const OLD_NUMBER = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)\s*$/;
const NEW_NUMBER = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s*$/;

describe('toNumber is linear and accepts the same strings', () => {
  it('every string of length <= 7 over "0", "1", ".", "+", "-", " ", "x": old and new regex agree', () => {
    const al = ['0', '1', '.', '+', '-', ' ', 'x'];
    let checked = 0;
    const diffs: string[] = [];
    const walk = (s: string) => {
      checked++;
      if (OLD_NUMBER.test(s) !== NEW_NUMBER.test(s)) diffs.push(s);
      if (s.length < 7) for (const c of al) walk(s + c);
    };
    walk('');
    expect(checked).toBe(960_800); // 1 + 7 + … + 7^7
    expect(diffs).toEqual([]);
  });
  it('toNumber = old behaviour within the cap; longer strings are not numbers', () => {
    for (const s of ['1', ' 2.5 ', '-.5', '+3.', '1e3', '', '.', '1.2.3', '0x10', `${'9'.repeat(MAX_NUMBER_STRING)}`]) {
      expect(toNumber(s)).toBe(OLD_NUMBER.test(s) ? Number(s) : undefined);
    }
    expect(toNumber('1'.repeat(MAX_NUMBER_STRING + 1))).toBeUndefined();
  });
  it('a 64k-digit numeric field goes through validateDesign / renderHtml / renderPlainText quickly', () => {
    const d = createDesign() as unknown as Record<string, unknown>;
    const r = createRow() as unknown as Record<string, unknown>;
    const bad = `${'0'.repeat(64_000)}x`;
    r.ratios = [bad];
    (d.rows as unknown[]) = [r];
    Object.assign(d.body as Record<string, unknown>, { contentWidth: bad, fontSize: bad });
    const t = performance.now();
    validateDesign(d);
    renderHtml(d as never);
    renderPlainText(d as never);
    const ms = performance.now() - t;
    expect(ms, `${ms.toFixed(1)} ms (was ~46 s for validateDesign)`).toBeLessThan(2000);
    expect(toNumber(bad)).toBeUndefined();
  });
});

describe('heading paste normalization (text-edit.ts)', () => {
  const oldNorm = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ');
  const newNorm = (s: string) => s.replace(/\s+/g, oneLine); // as in onPastePlain
  it('same output on random whitespace-heavy strings', () => {
    const parts = [' ', '\t', '\n', '\r', '\r\n', ' ', ' ', 'a', 'b c'];
    let seed = 5;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let i = 0; i < 100_000; i++) {
      let s = '';
      for (let j = 0, n = rnd(14); j < n; j++) s += parts[rnd(parts.length)];
      expect(newNorm(s), JSON.stringify(s)).toBe(oldNorm(s));
    }
  });
  it('linear on a long run of spaces', () => {
    const s = `a${' '.repeat(200_000)}b`;
    const t = performance.now();
    expect(newNorm(s)).toBe(s);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

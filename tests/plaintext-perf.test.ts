// @vitest-environment node
/**
 * Issue #33: plain-text performance.
 * - The Intl.Segmenter fast path (`CLUSTERING` in render/plaintext.ts) must not change any width or wrap: every assigned
 *   code point outside the set has to be its own grapheme cluster next to its neighbors, per this runtime's Segmenter.
 * - `HIDDEN_STYLE` (opacity) still hides the same values, without the backtracking-prone `0*\.?0*`.
 * The before/after timings are in the PR (micro-benchmark, JSON Lines); here only behavior is checked.
 */
import { describe, expect, it } from 'vitest';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { displayWidth, renderPlainText } from '../src/core/render/plaintext';
import type { Block, Design } from '../src/core/types';

import src from '../src/core/render/plaintext.ts?raw';
const CLUSTERING = new RegExp(/const CLUSTERING = \/(.*)\/u;/.exec(src)![1], 'u');
const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<unknown> } }).Segmenter;

describe('grapheme fast path (issue #33)', () => {
  it.skipIf(!Seg)('every assigned code point outside CLUSTERING is its own cluster (vs Intl.Segmenter)', () => {
    const seg = new Seg!(undefined, { granularity: 'grapheme' });
    const count = (s: string) => { let n = 0; for (const _ of seg.segment(s)) n++; return n; };
    const cps: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const c = String.fromCodePoint(cp);
      if (!/\p{Cn}|\p{Co}/u.test(c) && !CLUSTERING.test(c)) cps.push(c);
    }
    expect(cps.length).toBeGreaterThan(100_000);
    for (const nb of ['a', '가', '漢']) {
      // nb c nb c ... nb: 2n+1 clusters when nothing joins. On a mismatch, find the culprits (cheap, only then).
      const s = nb + cps.map((c) => c + nb).join('');
      if (count(s) !== 2 * cps.length + 1) {
        const bad = cps.filter((c) => count(nb + c + nb) !== 3).map((c) => c.codePointAt(0)!.toString(16));
        expect(bad, `neighbor ${nb}`).toEqual([]);
      }
    }
  }, 120_000);

  it('widths are unchanged for text that takes the fast path and for text that needs the Segmenter', () => {
    const cases: [string, number][] = [
      ['日本語のテキスト', 16], ['한국어 텍스트', 13], ['Café déjà vu', 12], ['ｶﾞｷﾞ', 2], ['👍🏽', 2], ['🇯🇵', 2], ['é', 1],
      ['👨‍👩‍👧', 2], ['각ᆨ', 2], ['가', 2], ['กำ', 1], ['é\r\nb', 3], ['❤️', 2], ['​', 0],
    ];
    for (const [s, w] of cases) expect(displayWidth(s), JSON.stringify(s)).toBe(w);
  });
});

describe('HIDDEN_STYLE opacity (issue #33)', () => {
  const html = (style: string) => {
    const d: Design = createDesign();
    const r = createRow();
    r.columns[0].blocks.push({ ...(createBlock('text') as Extract<Block, { type: 'text' }>), html: `<p>shown <span style="${style}">X-HIDDEN</span></p>` });
    d.rows = [r];
    return renderPlainText(d);
  };
  for (const v of ['0', '00', '0.0', '.0', '0.', '000.000', '0%', '0 !important']) {
    it(`opacity:${v} is hidden`, () => expect(html(`opacity:${v}`)).not.toContain('X-HIDDEN'));
  }
  for (const v of ['0.5', '1', '.01', '0.001', '10%']) {
    it(`opacity:${v} is visible`, () => expect(html(`opacity:${v}`)).toContain('X-HIDDEN'));
  }
  it('no backtracking blow-up on a long run of zeros (regex alone, above the sanitizer cap)', () => {
    const re = new RegExp(/const HIDDEN_STYLE = \/(.*)\/i;/.exec(src)![1], 'i');
    const s = `opacity:${'0'.repeat(100_000)}1`;
    const t = performance.now();
    expect(re.test(s)).toBe(false);
    expect(performance.now() - t).toBeLessThan(200); // was ~72 s (quadratic)
  });
});

// @vitest-environment node
/**
 * Issue #33: plain-text performance.
 * - The Intl.Segmenter fast path (`CLUSTERING` in render/plaintext.ts) must not change any width or wrap: every assigned
 *   code point outside the set has to be its own grapheme cluster next to its neighbors, per this runtime's Segmenter.
 * - `HIDDEN_STYLE` (opacity) still hides the same values, without the backtracking-prone `0*\.?0*`.
 * - Issue #63: the hidden-style check runs per declaration (`isHiddenStyle`), so whitespace runs cannot backtrack.
 * The before/after timings are in the PR (micro-benchmark, JSON Lines); here only behavior is checked.
 */
import { describe, expect, it } from 'vitest';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { displayWidth, isHiddenStyle, renderPlainText } from '../src/core/render/plaintext';
import { sanitizeHtml } from '../src/core/sanitize-html';
import { renderPlainText as oldPlainText } from './fixtures/pre72/plaintext';
import { sanitizeHtml as oldSanitize } from './fixtures/pre72/sanitize-html';
import type { Block, Design } from '../src/core/types';

import src from '../src/core/render/plaintext.ts?raw';

/**
 * Timing checks that do not flake on a busy CI machine (PR #72 reviews): best of 3 runs, a generous absolute cap, and
 * the growth from n/4 to n must look linear (x4) rather than quadratic (x16): ratio < 10. Times under 10 ms count as
 * 10 ms, so scheduling / GC noise on small timings cannot fail the ratio (callers pick n so that real work is visible;
 * a quadratic case at these sizes takes seconds and fails the cap).
 */
function best(f: () => void): number {
  let min = Infinity;
  for (let i = 0; i < 3; i++) { const t = performance.now(); f(); min = Math.min(min, performance.now() - t); }
  return min;
}
function expectLinear(name: string, make: (n: number) => () => void, n: number, capMs = 2000) {
  make(16)(); // warm up
  const small = best(make(n / 4));
  const big = best(make(n));
  const ratio = Math.max(big, 10) / Math.max(small, 10);
  const msg = `${name}: n/4 ${small.toFixed(1)} ms, n ${big.toFixed(1)} ms, ratio ${ratio.toFixed(1)}`;
  expect(big, msg).toBeLessThan(capMs);
  expect(ratio, msg).toBeLessThan(10);
}
const CLUSTERING = new RegExp(/const CLUSTERING = \/(.*)\/u;/.exec(src)![1], 'u');
const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<unknown> } }).Segmenter;

describe('grapheme fast path (issue #33)', () => {
  // Depends on the Unicode version of this runtime's ICU (issue #63): \p{Cn} and the Segmenter both follow it. If this
  // starts failing after a Node / ICU upgrade, the new Unicode version assigned code points that join clusters; add the
  // reported code points (ranges) to CLUSTERING in render/plaintext.ts.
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
  it('no backtracking blow-up on a long run of zeros (check alone, above the sanitizer cap)', () => {
    expect(isHiddenStyle(`opacity:${'0'.repeat(100_000)}1`)).toBe(false);
    expectLinear('zeros', (n) => () => isHiddenStyle(`opacity:${'0'.repeat(n)}1`), 100_000); // was ~72 s (quadratic)
  });
});

describe('HIDDEN_STYLE per declaration (issue #63)', () => {
  // The first was ~3.5–7.7 s at 30k with the unanchored `(?:^|;)\s*…` regex (it restarted at every position of the run).
  const slow: [string, (sp: string) => string, boolean][] = [
    ['opacity: + spaces (empty value: hidden, as before)', (sp) => `opacity:${sp}`, true],
    ['opacity: + spaces + x (quadratic even for an anchored :\\s*…\\s*!important regex)', (sp) => `opacity:${sp}x`, false],
    ['opacity: + spaces + !important + spaces + x', (sp) => `opacity:${sp}!important${sp}x`, false],
    ['spaces only', (sp) => sp, false],
    ['spaces + x', (sp) => `${sp}x`, false],
    ['opacity:0 + spaces + !importan', (sp) => `opacity:0${sp}!importan`, false],
    ['display + spaces + :none', (sp) => `display${sp}:none`, true],
    ['";" + spaces, 10 times', (sp) => `;${sp};`.repeat(10), false],
    ['max-height:0 + spaces + px1', (sp) => `max-height:0${sp}px1`, false],
  ];
  for (const [name, make, hidden] of slow) {
    it(`${name}: ${hidden ? 'hidden' : 'visible'}, linear`, () => {
      expect(isHiddenStyle(make(' '.repeat(30_000)))).toBe(hidden);
      expectLinear(name, (n) => { const s = make(' '.repeat(n)); return () => isHiddenStyle(s); }, 40_000);
    });
  }
  const cases: [string, boolean][] = [
    ['display:none', true], ['DISPLAY : NONE', true], ['color:red; display:none !important;', true], [' display:none ', true],
    ['display:none!important', true], ['max-height:0', true], ['max-width: 0px', true], ['max-height:0.0em', true],
    ['mso-hide:all;max-height:0;overflow:hidden', true], ['opacity:0;', true], [';;opacity:0%', true],
    ['display:nonex', false], ['xdisplay:none', false], ['display:none important', false], ['max-height:10px', false],
    ['max-height:0 1px', false], ['opacity:0.5', false], ['', false], ['color:red', false], ['display:block', false],
  ];
  for (const [s, h] of cases) it(`${JSON.stringify(s)} → ${h}`, () => expect(isHiddenStyle(s)).toBe(h));
});

describe('long whitespace runs stay linear (PR #72 review)', () => {
  const text = (html: string) => {
    const d: Design = createDesign();
    const r = createRow();
    r.columns[0].blocks.push({ ...(createBlock('html') as Extract<Block, { type: 'html' }>), html });
    d.rows = [r];
    return d;
  };
  const N = 40_000;
  const runs: [string, (n: number) => string][] = [['spaces', (n) => ' '.repeat(n)], ['tabs', (n) => '\t'.repeat(n)], ['newlines', (n) => '\n'.repeat(n)], ['mixed', (n) => ' \t\n'.repeat(n / 4)]];
  for (const [name, run] of runs) {
    for (const tag of ['pre', 'p']) {
      it(`<${tag}> with ${N} ${name} between words: linear`, () => {
        const html = (n: number) => { const r = run(n); return `<${tag}>a${r}b${r}</${tag}><${tag}>${r}c</${tag}>`; };
        const out = renderPlainText(text(html(N)));
        expect(out).toContain('a');
        expect(out).toContain('c');
        expectLinear(`<${tag}> ${name}`, (n) => { const d = text(html(n)); return () => renderPlainText(d); }, 4 * N);
      });
    }
  }
  it(`a style value with ${N} spaces before the end (sanitizer): linear`, () => {
    expect(renderPlainText(text(`<p style="color:red${' '.repeat(N)}x">styled</p>`))).toContain('styled');
    expectLinear('style value', (n) => { const d = text(`<p style="color:red${' '.repeat(n)}x">styled</p>`); return () => renderPlainText(d); }, 4 * N);
  });
  // PR #158 review: words can hold the spaces of a merge tag, which made the "never split" check quadratic
  for (const [name, line] of [
    ['@ before a tag', (n) => `${'@'.repeat(n)}{{ a }}`], ['addresses before a tag', (n) => `${'a@'.repeat(n / 2)}{{ お }}`],
    ['tags in Japanese text', (n) => 'あ{{ a }}い'.repeat(n / 8)], ['tags that never close', (n) => 'あ{{ a '.repeat(n / 6)],
  ] as [string, (n: number) => string][]) {
    it(`wrapping a line with ${name}: linear`, () => {
      expectLinear(name, (n) => { const d = text(`<p>${line(n)}</p>`); return () => renderPlainText(d); }, 4 * N);
    });
  }
  it('a paragraph of more than 150k lines (no call-spread RangeError; the pre-#72 code threw)', () => {
    const d = text(`<pre>${'x\n'.repeat(160_000)}</pre>`);
    expect(() => oldPlainText(d)).toThrow(RangeError);
    expect(renderPlainText(d).split('\n').length).toBeGreaterThan(150_000);
  });
});

describe('whitespace helpers are drop-in replacements (PR #72 review)', () => {
  // trimEnd() / trim() strip exactly the code points \s matches (both: WhiteSpace + LineTerminator). Checked for every
  // code point of this runtime, like the CLUSTERING test (a Unicode upgrade that adds a space character keeps them equal).
  it('trimEnd() === replace(/\\s+$/) and trim() === replace(/^\\s+|\\s+$/g) for every code point', () => {
    const bad: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const c = String.fromCodePoint(cp);
      const s = `x${c}${c}`;
      const t = `${c}x${c}`;
      if (s.trimEnd() !== s.replace(/\s+$/, '') || t.trim() !== t.replace(/^\s+|\s+$/g, '')) bad.push(cp.toString(16));
    }
    expect(bad).toEqual([]);
  });

  it('renderPlainText and the sanitizer match the pre-#72 code on random HTML (differential fuzz, real old modules)', () => {
    // tests/fixtures/pre72: plaintext.ts / sanitize-html.ts as of fedcc89, unchanged
    const parts = [' ', '\t', '\n', '\r', '\u00a0', '\u2028', '\ufeff', 'a', 'b ', 'word', '<p>', '</p>', '<pre>', '</pre>', '<br>', '<li>', '<ul>', '</ul>',
      '<span style="display:none">', '<span style="opacity:0 !important">', '<span style="color:red   !important  ">', '<div style="max-height:0; overflow:hidden">', '</span>', '</div>',
      '<b>', '</b>', '<a href="https://e.com/x">', '</a>', '<h2>', '</h2>', '&nbsp;', '&zwnj;', '  ', '\n\n'];
    let seed = 11;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const diffs: string[] = [];
    for (let i = 0; i < 4000; i++) {
      let html = '';
      for (let j = 0, n = 1 + rnd(25); j < n; j++) html += parts[rnd(parts.length)];
      for (const profile of ['rich', 'html'] as const) if (oldSanitize(html, profile) !== sanitizeHtml(html, profile)) diffs.push(`sanitize ${profile}: ${JSON.stringify(html)}`);
      const d = createDesign();
      const r = createRow();
      r.columns[0].blocks.push({ ...(createBlock('html') as Extract<Block, { type: 'html' }>), html });
      d.rows = [r];
      for (const width of [0, 20, 78]) if (oldPlainText(d, { width }) !== renderPlainText(d, { width })) diffs.push(`plaintext w${width}: ${JSON.stringify(html)}`);
    }
    expect(diffs.slice(0, 5)).toEqual([]);
  });
});

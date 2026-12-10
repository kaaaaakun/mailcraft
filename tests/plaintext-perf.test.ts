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
import { displayWidth, isHiddenStyle, renderPlainText, stripChars } from '../src/core/render/plaintext';
import type { Block, Design } from '../src/core/types';

import src from '../src/core/render/plaintext.ts?raw';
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
    const s = `opacity:${'0'.repeat(100_000)}1`;
    const t = performance.now();
    expect(isHiddenStyle(s)).toBe(false);
    expect(performance.now() - t).toBeLessThan(200); // was ~72 s (quadratic)
  });
});

describe('HIDDEN_STYLE per declaration (issue #63)', () => {
  const sp = ' '.repeat(30_000);
  // The first was ~3.5–7.7 s with the unanchored `(?:^|;)\s*…` regex (it restarted at every position of the run).
  const slow: [string, string, boolean][] = [
    ['opacity: + 30k spaces (empty value: hidden, as before)', `opacity:${sp}`, true],
    ['opacity: + 30k spaces + x (quadratic even for an anchored :\\s*…\\s*!important regex)', `opacity:${sp}x`, false],
    ['opacity: + 30k spaces + !important + x', `opacity:${sp}!important${sp}x`, false],
    ['30k spaces only', sp, false],
    ['30k spaces + x', `${sp}x`, false],
    ['opacity:0 + 30k spaces + !importan', `opacity:0${sp}!importan`, false],
    ['display + 30k spaces + :none', `display${sp}:none`, true],
    ['30k ";" + spaces', `;${sp};`.repeat(10), false],
    ['max-height:0 + spaces + px1', `max-height:0${sp}px1`, false],
  ];
  for (const [name, s, hidden] of slow) {
    it(`${name}: ${hidden ? 'hidden' : 'visible'} in < 50 ms`, () => {
      isHiddenStyle('opacity:0'); // warm up the regex
      const t = performance.now();
      expect(isHiddenStyle(s)).toBe(hidden);
      const ms = performance.now() - t;
      expect(ms, `${name}: ${ms.toFixed(2)} ms`).toBeLessThan(50);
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
  const runs: [string, string][] = [['spaces', ' '.repeat(N)], ['tabs', '\t'.repeat(N)], ['newlines', '\n'.repeat(N)], ['mixed', ' \t\n'.repeat(N / 3)]];
  for (const [name, run] of runs) {
    for (const tag of ['pre', 'p']) {
      it(`<${tag}> with ${N} ${name} between words: < 50 ms`, () => {
        const d = text(`<${tag}>a${run}b${run}</${tag}><${tag}>${run}c</${tag}>`);
        renderPlainText(text('<p>warm up</p>'));
        const t = performance.now();
        const out = renderPlainText(d);
        const ms = performance.now() - t;
        expect(out).toContain('a');
        expect(out).toContain('c');
        expect(ms, `<${tag}> ${name}: ${ms.toFixed(1)} ms`).toBeLessThan(50);
      });
    }
  }
  it(`a style value with ${N} spaces before the end (sanitizer): < 50 ms`, () => {
    const d = text(`<p style="color:red${' '.repeat(N)}x">styled</p>`);
    const t = performance.now();
    expect(renderPlainText(d)).toContain('styled');
    const ms = performance.now() - t;
    expect(ms, `${ms.toFixed(1)} ms`).toBeLessThan(50);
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

  it('flush / sanitizer rewrites match the old regexes on random inputs (differential fuzz)', () => {
    const parts = [' ', '\t', '\n', '\r', ' ', ' ', '﻿', '\f', '\v', 'a', 'b', '!important', '!IMPORTANT', 'x;', '  '];
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const oldPara = (s: string) => s.replace(/[ \t ]*\n[ \t ]*/g, '\n').trim();
    const newPara = (s: string) => s.split('\n').map((l) => stripChars(l, ' \t')).join('\n').trim();
    const oldImp = (s: string) => s.replace(/\s*!important\s*$/i, '').trim();
    const newImp = (s: string) => { let v = s.trimEnd(); if (v.slice(-10).toLowerCase() === '!important') v = v.slice(0, -10); return v.trim(); };
    let diffs = 0;
    for (let i = 0; i < 200_000; i++) {
      let s = '';
      for (let j = 0, n = 1 + rnd(10); j < n; j++) s += parts[rnd(parts.length)];
      if (oldPara(s) !== newPara(s)) diffs++;
      if (s.replace(/^\n+|\n+$/g, '') !== stripChars(s, '\n')) diffs++;
      if (s.replace(/\s+$/, '') !== s.trimEnd()) diffs++;
      if (oldImp(s) !== newImp(s)) diffs++;
    }
    expect(diffs).toBe(0);
  });
});

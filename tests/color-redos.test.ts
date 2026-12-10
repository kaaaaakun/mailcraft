// @vitest-environment node
/**
 * PR #72 review: color parsing is reachable from hosts / frames (parseColor, normalizeColor, checkContrast, theme
 * options, setTheme / setAppearance). `rgb(` + spaces + `x` was cubic with the old FN_RE (4,000 spaces: 27–58 s).
 * Now: one bounded-length check, a regex without overlapping `\s*`, and pieces split on [\s,]+.
 * The results are compared with the real pre-#72 module (tests/fixtures/pre72/color.ts) on random input.
 */
import { describe, expect, it } from 'vitest';
import { MAX_COLOR_INPUT, MAX_COLOR_LENGTH, parseColor, parseColorAlpha } from '../src/core/color';
import { checkContrast, normalizeColor } from '../src/editor/color';
import { mergeThemeInput, deriveTheme } from '../src/editor/theme';
import * as old from './fixtures/pre72/color';

const time = (f: () => void) => { let min = Infinity; for (let i = 0; i < 3; i++) { const t = performance.now(); f(); min = Math.min(min, performance.now() - t); } return min; };

describe('color parsing cannot be made to hang', () => {
  const hostile = (n: number) => [`rgb(${' '.repeat(n)}x`, `rgb(${' '.repeat(n)}1,2,3)`, `hsla(${' ,'.repeat(n / 2)})`, `rgb(1${' '.repeat(n)}2 3 /${' '.repeat(n)})`, `rgb(${'0'.repeat(n)}x`, `rgb(1 2 ${'1'.repeat(n)}.)`, ` ${' '.repeat(n)}#fff`];
  it('hostile inputs (4,000 and 100,000 characters) return quickly through every public entry point', () => {
    for (const n of [4000, 100_000]) {
      for (const s of hostile(n)) {
        const ms = time(() => {
          parseColor(s); parseColorAlpha(s); normalizeColor(s); checkContrast(s, '#fff');
          deriveTheme(mergeThemeInput({}, { accent: s, brand: { primary: s, secondary: s, normal: s } }));
        });
        expect(ms, `${n}: ${JSON.stringify(s.slice(0, 12))}… ${ms.toFixed(1)} ms`).toBeLessThan(500);
      }
    }
  });
  it(`inputs longer than ${MAX_COLOR_LENGTH} characters are not colors; valid ones with spaces still parse`, () => {
    expect(parseColor(`rgb(1,2,3)${' '.repeat(MAX_COLOR_LENGTH)}`)).toEqual({ r: 1, g: 2, b: 3 }); // padding is trimmed first
    expect(parseColor(`rgb(1,2,${'0'.repeat(MAX_COLOR_LENGTH)}3)`)).toBeNull();
    expect(parseColor(`${' '.repeat(MAX_COLOR_INPUT)}#fff`)).toBeNull();
    expect(parseColor('  rgb( 10 , 20 , 30 )  ')).toEqual({ r: 10, g: 20, b: 30 });
    expect(parseColorAlpha('hsl(120deg 50% 50% / 25%)')).toMatchObject({ a: 0.25 });
    expect(normalizeColor('RGBA(255, 0, 0, .5)')).toBe('#ff0000');
  });
  it('same results as the pre-#72 parser on random input (differential fuzz)', () => {
    const parts = ['rgb', 'rgba', 'hsl', 'hsla', '(', ')', ' ', '  ', '\t', ',', '/', '1', '25', '.5', '-3', '255', '%', 'deg', 'turn', 'rad', 'x', '#', 'f', '0a', 'red', 'transparent', 'e5'];
    let seed = 3;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const diffs: string[] = [];
    for (let i = 0; i < 300_000; i++) {
      let s = '';
      for (let j = 0, n = 1 + rnd(12); j < n; j++) s += parts[rnd(parts.length)];
      if (rnd(3) === 0) s = `${parts[rnd(4)]}(${s})`;
      if (JSON.stringify(old.parseColorAlpha(s)) !== JSON.stringify(parseColorAlpha(s)) || JSON.stringify(old.parseColor(s)) !== JSON.stringify(parseColor(s))) diffs.push(s);
    }
    expect(diffs.slice(0, 10)).toEqual([]);
  });
});

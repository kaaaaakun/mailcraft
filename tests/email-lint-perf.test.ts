/**
 * scripts/email-lint.mjs stays linear on pathological input (issue #113, PR #117 review). Before the fix several of these
 * took over a minute at 1 MB (a regex window per "<", a lower-cased copy per <style>, a forward scan per <table> / VML
 * button, quadratic merge-tag and `url(` patterns).
 *
 * The check is the scaling, not a fixed budget (a loaded runner slows everything; PR #117 review m2): each input is linted
 * at 512 KB and at 1 MB (best of 2) and doubling the input must not take more than 3× the time (+250 ms for noise on tiny
 * timings). A linear pass doubles; a quadratic one quadruples, and at 1 MB it takes seconds to minutes.
 */
import { describe, expect, it } from 'vitest';
import { lintEmail, MAX_FINDINGS_PER_RULE } from '../scripts/email-lint.mjs';

const MB = 1 << 20;
const fill = (unit: string, size = MB) => unit.repeat(Math.floor(size / unit.length));
const ROW = '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:8px;background-color:#fff" bgcolor="#fff"><a href="https://x.test/a">link</a><img src="https://x.test/a.png" alt="" width="10" style="display:block"></td></tr></table>';
const REALISTIC = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>t</title></head><body>${fill(ROW)}</body></html>`;

/** Each input at a given size (bytes, about). */
const INPUTS: Record<string, (n: number) => string> = {
  'plain text': (n) => `<!DOCTYPE html><html><body>${'a'.repeat(n)}</body></html>`,
  '"<a" without ">"': (n) => fill('<a', n),
  'unclosed attribute quotes': (n) => fill('<a href="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', n),
  'many <style> blocks': (n) => fill('<style></style>', n),
  'unclosed <table>s': (n) => fill('<table>', n),
  'deeply nested tables': (n) => '<table>'.repeat(n / 15) + '</table>'.repeat(n / 15),
  'unclosed VML buttons': (n) => fill('<v:roundrect href="x">', n),
  'one style attribute with many backgrounds': (n) => `<td style="${fill('background: ', n)}">`,
  'unclosed url( in a background': (n) => `<td style="background:${fill('url(', n)}">`,
  'merge-tag openings without a close': (n) => `<a href="${fill('{{', n)}">x</a>`,
  'nested conditional comments': (n) => fill('<!--[if mso]>', n),
  'unclosed comments': (n) => fill('<!--', n),
  'many comments, none ended by "--!>"': (n) => fill('<!--x-->', n),
  'many comments ended by "--!>"': (n) => fill('<!--x--!>', n) + '-->',
  'bogus declarations': (n) => fill('<!x', n),
  'end tags without open tags': (n) => '<div>'.repeat(n / 10) + '</span>'.repeat(n / 14),
  'character references': (n) => `<a href="${fill('&#106;', n)}">x</a>`,
  'one numeric reference with a million zeros': (n) => `<a href="&#x${'0'.repeat(n)}6a;avascript:x">x</a>`,
  'CSS escapes and comment openers': (n) => `<p style="${fill('\\65 /*', n)}">x</p>`,
  'srcset with many candidates': (n) => `<img alt="" width="1" src="a.png" srcset="${fill('a.png 1x,', n)}">`,
  'SVG animate with many values': (n) => `<animate attributeName="href" values="${fill('https://x;', n)}">`,
};

const timed = (html: string) => { const t = performance.now(); const r = lintEmail(html); return { r, ms: performance.now() - t }; };
const best = (html: string) => { const a = timed(html); const b = timed(html); return a.ms < b.ms ? a : b; };

describe('email-lint on pathological input', () => {
  it('a realistic 1 MB email has only the clip finding', () => {
    const { r } = timed(REALISTIC);
    expect(r.findings.map((x) => x.rule)).toEqual(['gmail-clip']); // 1 MB is over Gmail's clip size, nothing else
  });

  it.each(Object.entries(INPUTS))('%s: linear time (2× input, < 3× time)', (_name, make) => {
    const half = best(make(MB / 2));
    const full = best(make(MB));
    expect(full.r.bytes).toBeGreaterThan(MB * 0.9);
    expect(full.ms, `512 KB ${Math.round(half.ms)} ms, 1 MB ${Math.round(full.ms)} ms`).toBeLessThan(half.ms * 3 + 250);
  }, 60_000); // four runs of up to 1 MB on a loaded runner: more than vitest's 5 s default

  it('a flood of one problem is listed once per rule up to the cap, then summed up', () => {
    const { r } = timed(fill('<table>'));
    const roles = r.findings.filter((x) => x.rule === 'table-role');
    expect(roles.length).toBe(MAX_FINDINGS_PER_RULE + 1);
    expect(roles.at(-1)?.message).toMatch(/^… and \d+ more table-role warnings/);
  });
});

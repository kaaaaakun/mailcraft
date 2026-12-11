/**
 * scripts/email-lint.mjs stays linear on pathological input (issue #113). Each input is about 1 MB; before the fix
 * several took over a minute (a regex window per "<", a lower-cased copy per <style>, a forward scan per <table> /
 * VML button, a quadratic merge-tag pattern). A linear pass takes well under a second here, a quadratic one tens of
 * seconds. The budget is 2 s, or 6× the time this machine takes for a realistic 1 MB email when that is longer (a
 * loaded CI runner): either way a quadratic regression is far over it.
 */
import { describe, expect, it } from 'vitest';
import { lintEmail, MAX_FINDINGS_PER_RULE } from '../scripts/email-lint.mjs';

const MB = 1 << 20;
const fill = (unit: string) => unit.repeat(Math.floor(MB / unit.length));
const BUDGET_MS = 2000;
const ROW = '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:8px;background-color:#fff" bgcolor="#fff"><a href="https://x.test/a">link</a><img src="https://x.test/a.png" alt="" width="10" style="display:block"></td></tr></table>';
const REALISTIC = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>t</title></head><body>${fill(ROW)}</body></html>`;

const INPUTS: Record<string, string> = {
  'plain text': `<!DOCTYPE html><html><body>${'a'.repeat(MB)}</body></html>`,
  '"<a" without ">"': fill('<a'),
  'unclosed attribute quotes': fill('<a href="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'),
  'many <style> blocks': fill('<style></style>'),
  'unclosed <table>s': fill('<table>'),
  'deeply nested tables': '<table>'.repeat(MB / 15) + '</table>'.repeat(MB / 15),
  'unclosed VML buttons': fill('<v:roundrect href="x">'),
  'one style attribute with many backgrounds': `<td style="${fill('background: ')}">`,
  'merge-tag openings without a close': `<a href="${fill('{{')}">x</a>`,
  'nested conditional comments': fill('<!--[if mso]>'),
  'unclosed comments': fill('<!--'),
  'bogus declarations': fill('<!x'),
  'end tags without open tags': '<div>'.repeat(MB / 10) + '</span>'.repeat(MB / 14),
  'character references': `<a href="${fill('&#106;')}">x</a>`,
};

const timed = (html: string) => { const t = performance.now(); const r = lintEmail(html); return { r, ms: performance.now() - t }; };

describe('email-lint on pathological ~1 MB input', () => {
  let budget = BUDGET_MS;
  it('a realistic 1 MB email (sets the budget on a slow machine)', () => {
    timed(REALISTIC); // warm-up (JIT)
    const { r, ms } = timed(REALISTIC);
    expect(r.findings.map((x) => x.rule)).toEqual(['gmail-clip']); // 1 MB is over Gmail's clip size, nothing else
    budget = Math.max(BUDGET_MS, ms * 6);
  });

  it.each(Object.entries(INPUTS))('%s: linear time', (_name, html) => {
    const { r, ms } = timed(html);
    expect(r.bytes).toBeGreaterThan(MB * 0.9);
    expect(ms, `${Math.round(ms)} ms (budget ${Math.round(budget)} ms)`).toBeLessThan(budget);
  });

  it('a flood of one problem is listed once per rule up to the cap, then summed up', () => {
    const { r } = timed(fill('<table>'));
    const roles = r.findings.filter((x) => x.rule === 'table-role');
    expect(roles.length).toBe(MAX_FINDINGS_PER_RULE + 1);
    expect(roles.at(-1)?.message).toMatch(/^… and \d+ more table-role warnings/);
  });
});

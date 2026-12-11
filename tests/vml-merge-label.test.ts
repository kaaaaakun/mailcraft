/**
 * Outlook buttons whose label is a merge tag (render-matrix finding `vml-merge-label`): a VML shape has a fixed width,
 * estimated from the tag text, so a longer value would be clipped. Such buttons get a table button in Outlook instead.
 */
import { describe, expect, it } from 'vitest';
import { renderHtml } from '../src/core/render';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import type { Block, Design } from '../src/core/types';
import { lintEmail } from '../scripts/email-lint.mjs';
import { htmlProblems } from './helpers/htmlCheck';

type Button = Extract<Block, { type: 'button' }>;
const withButton = (o: Partial<Button>): Design => {
  const d = createDesign();
  d.body.dark = { backgroundColor: '#000000' };
  const r = createRow([1]);
  r.columns[0].blocks.push({ ...(createBlock('button') as Button), href: 'https://example.com/go', ...o });
  d.rows = [r];
  return d;
};
/** What Outlook (Word) sees: the content of `<!--[if mso]>` blocks. */
const msoParts = (html: string) => [...html.matchAll(/<!--\[if mso\]>([\s\S]*?)<!\[endif\]-->/g)].map((m) => m[1]).join('');

describe('Outlook button with a merge-tag label', () => {
  it('a plain label keeps the VML button (fixed width from the label)', () => {
    const html = renderHtml(withButton({ text: 'Buy now' }));
    expect(msoParts(html)).toContain('<v:roundrect');
  });

  it.each(['{{cta_label}}', 'Hi {{ first_name | default: "there" }}', '*|CTA|*', 'Shop %%brand%%', '{{{ pm:label }}}'])('%s: a table button that grows with the text in Outlook', (text) => {
    const d = withButton({ text, backgroundColor: '#1d4ed8', color: '#ffffff', innerPaddingY: 12, innerPaddingX: 24, align: 'right' });
    const html = renderHtml(d);
    const mso = msoParts(html);
    expect(mso).not.toContain('v:roundrect');
    expect(mso).toMatch(/<table role="presentation" align="right"[^>]*><tr><td align="center" bgcolor="#1d4ed8" style="padding:12px 24px;"><a href="https:\/\/example\.com\/go" target="_blank" class="mc-font" style="[^"]*color:#ffffff;[^"]*">/);
    expect(mso).toContain('>' + text.replace(/"/g, '&quot;') + '</a>');
    // other clients: the same HTML button as before (with its dark class)
    expect(html).toMatch(/<!--\[if !mso\]><!--><table role="presentation" align="right"[\s\S]*?border-radius[\s\S]*?<!--<!\[endif\]-->/);
    expect(htmlProblems(html)).toEqual([]);
    const lint = lintEmail(html);
    expect(lint.findings.filter((f) => f.rule === 'vml-merge-label' || f.rule === 'vml-button' || f.rule === 'tag-balance')).toEqual([]);
  });

  it('one link per client: the Outlook table button and the HTML button', () => {
    const html = renderHtml(withButton({ text: '{{cta_label}}' }));
    expect(html.match(/<a [^>]*href="https:\/\/example\.com\/go"/g)).toHaveLength(2); // Outlook table + HTML button
  });

  it('custom mergeTagSyntax: a label in the custom delimiters gets the table button too (#120 review M1)', () => {
    const d = withButton({ text: 'Go [[cta]]' });
    const custom = renderHtml(d, { mergeTagSyntax: { open: '[[', close: ']]' } });
    expect(msoParts(custom)).not.toContain('v:roundrect');
    expect(msoParts(custom)).toContain('>Go [[cta]]</a>');
    expect(lintEmail(custom).findings.filter((f) => f.rule === 'vml-merge-label')).toEqual([]);
    // without the option, `[[cta]]` is plain text: VML as before
    expect(msoParts(renderHtml(d))).toContain('<v:roundrect');
    // an opener without a close, or a close only before it, is not a tag
    for (const text of ['[[cta', 'cta]] [[x']) expect(msoParts(renderHtml(withButton({ text }), { mergeTagSyntax: { open: '[[', close: ']]' } }))).toContain('<v:roundrect');
  });

  it('custom delimiters: the scan stays linear (many openers, one far close)', () => {
    const text = '[['.repeat(100_000) + 'x'.repeat(600) + ']]';
    const t0 = Date.now();
    const html = renderHtml(withButton({ text }), { mergeTagSyntax: { open: '[[', close: ']]' } });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(msoParts(html)).toContain('<v:roundrect'); // the only close is more than 500 characters after every opener: not a tag
  });

  it.each([
    ['rgb(29, 78, 216)', ' bgcolor="#1d4ed8"'],
    ['hsl(220 80% 50%)', ' bgcolor="#195de6"'],
    ['#1d4ed8cc', ' bgcolor="#1d4ed8"'],
    ['#abc', ' bgcolor="#aabbcc"'],
    ['transparent', ''],
    ['rgba(0, 0, 0, 0)', ''],
  ])('Outlook cell fill %s → Word-readable bgcolor (#120 review M2)', (bg, attr) => {
    const mso = msoParts(renderHtml(withButton({ text: '{{cta}}', backgroundColor: bg })));
    expect(mso).toContain(`<td align="center"${attr} style="padding:`);
  });
});

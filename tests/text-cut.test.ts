import { describe, expect, it } from 'vitest';
import { cutText } from '../src/core/text-cut';
import { createSampleDesign, defineBlocks, renderHtml, type Design } from '../src';
import { productCard } from '../examples/plugins/acme-product-card';

// #115: an attribute cut to its maxLength must never end inside a merge tag (`…{{first_na` would be sent as it is)
describe('cutText', () => {
  it('short values and cuts outside tags are a plain slice', () => {
    expect(cutText('abc', 5)).toBe('abc');
    expect(cutText('abcdef', 3)).toBe('abc');
    expect(cutText('{{a}} and more text', 8)).toBe('{{a}} an');
    expect(cutText('x', 0)).toBe('');
  });
  it.each([
    ['Hello {{first_name}}!', 12, 'Hello '],
    ['Hello {{ name | default: "you" }}', 20, 'Hello '],
    ['Hello {{{raw}}} x', 12, 'Hello '], // not "Hello {" (the whole brace run goes)
    ['Hello {{{raw}}} x', 14, 'Hello '], // the third } belongs to the tag
    ['Hello {{{{raw}}}} x', 16, 'Hello '],
    ['Hi {% if vip %} yes', 10, 'Hi '],
    ['Hi *|FNAME|* there', 8, 'Hi '],
    ['Hi %%first%% there', 9, 'Hi '],
  ])('%s cut at %i → %s', (v, max, want) => {
    expect(cutText(v, max)).toBe(want);
  });
  it('a tag that ends exactly at the limit is kept', () => {
    expect(cutText('Hi {{a}}!!', 8)).toBe('Hi {{a}}');
    expect(cutText('Hi {{{a}}}!', 10)).toBe('Hi {{{a}}}');
  });
  it('an opener with no close is plain text (cut as usual)', () => {
    expect(cutText('50% {{ off today', 8)).toBe('50% {{ o');
    expect(cutText('a %% b', 4)).toBe('a %%');
  });
  it('earlier whole tags stay; only the crossing one goes', () => {
    expect(cutText('{{a}} {{b}} {{long_tag}}', 15)).toBe('{{a}} {{b}} ');
  });
  it('custom delimiters (mergeTagSyntax) are kept whole when given', () => {
    const v = 'Hello [[ first_name ]] and more';
    expect(cutText(v, 12)).toBe('Hello [[ fir'); // unknown syntax: plain cut
    expect(cutText(v, 12, { open: '[[', close: ']]' })).toBe('Hello ');
    expect(cutText('Hi $$name$$ x', 6, { open: '$$', close: '$$' })).toBe('Hi ');
  });
  it('a cut that crosses into a tag of another kind moves again', () => {
    // the %% cut lands inside the {{…}} tag, which then goes too
    expect(cutText('a {{x %%y%% z}} b', 9)).toBe('a ');
  });
  it('never splits a surrogate pair', () => {
    expect(cutText('ab😀cd', 3)).toBe('ab');
    expect(cutText('ab😀cd', 4)).toBe('ab😀');
  });
  it('linear on floods of openers (no close / far close)', () => {
    for (const v of ['{{'.repeat(200_000), `${'{{'.repeat(100_000)}${'x'.repeat(200_000)}}}`, '%%x'.repeat(130_000), '*|'.repeat(200_000)]) {
      const t = performance.now();
      cutText(v, v.length - 10, { open: '[[', close: ']]' });
      expect(performance.now() - t).toBeLessThan(1500);
    }
  });
});

describe('plugin attribute maxLength in the export', () => {
  const blocks = defineBlocks([productCard]);
  const withName = (name: string): Design => {
    const d = createSampleDesign('en');
    d.rows = [{ ...d.rows[0], columns: [{ id: 'c', blocks: [{ id: 'p', type: 'acme/product-card', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { name } } as never] }], ratios: [1] }];
    return d;
  };
  it('a merge tag crossing maxLength (120) is dropped whole, not sent half (#115 repro)', () => {
    const html = renderHtml(withName(`${'x'.repeat(110)}{{first_name}}`), { blocks });
    expect(html).toContain('x'.repeat(110));
    expect(html).not.toContain('{{first_na');
  });
  it('with custom delimiters from mergeTagSyntax', () => {
    const d = withName(`${'x'.repeat(110)}[[first_name]]`);
    expect(renderHtml(d, { blocks })).toContain('[[first_na'); // without the syntax: an ordinary cut
    expect(renderHtml(d, { blocks, mergeTagSyntax: { open: '[[', close: ']]' } })).not.toContain('[[first');
  });
});

import { describe, expect, it } from 'vitest';
import { breakLongRuns, LONG_RUN } from '../src/core/render/wrap';
import { renderHtml } from '../src/core/render';

const S = '<span style="word-break:break-all;">';
const URL_ = 'https://example.com/a/very/long/path/' + 'x'.repeat(60);

describe('breakLongRuns (issue #70, PR #74 review)', () => {
  it('leaves normal text, amounts and short merge tags untouched (same string)', () => {
    for (const s of ['<p>Hello world</p>', '<td>$12,345.67</td><td>¥1,234,567</td>', '<p>{{order_subtotal}} {{company_name}}</p>', '<p>' + 'a'.repeat(LONG_RUN - 1) + '</p>']) {
      expect(breakLongRuns(s)).toBe(s);
    }
  });
  it('wraps a long run of text, never the attribute', () => {
    const out = breakLongRuns(`<p>See <a href="${URL_}">${URL_}</a>.</p>`);
    expect(out).toBe(`<p>See <a href="${URL_}">${S}${URL_}</span></a>.</p>`);
  });
  it('quoted attribute values containing ">" are still attributes', () => {
    const s = `<a title="a > b ${'z'.repeat(40)}" href="#">x</a>`;
    expect(breakLongRuns(s)).toBe(s);
  });
  it('keeps merge tags inside a long run outside the spans (they never split)', () => {
    const out = breakLongRuns(`<p>https://example.com/track/{{subscriber_id}}?u={{email_address_long}}&amp;x=1</p>`);
    expect(out).toBe(`<p>${S}https://example.com/track/</span>{{subscriber_id}}${S}?u=</span>{{email_address_long}}${S}&amp;x=1</span></p>`);
    const tagOnly = '<p>{{customer.shipping_address.line_one_long}}</p>';
    expect(breakLongRuns(tagOnly)).toBe(tagOnly);
    expect(breakLongRuns('<p>*|SOME_VERY_LONG_MAILCHIMP_MERGE_FIELD|*</p>')).toBe('<p>*|SOME_VERY_LONG_MAILCHIMP_MERGE_FIELD|*</p>');
  });
  it('does not touch Japanese text (CJK already breaks), comments / MSO conditionals, style or script', () => {
    const ja = '<p>' + 'これは日本語の長い文章です。'.repeat(5) + '</p>';
    expect(breakLongRuns(ja)).toBe(ja);
    const raw = `<!--[if mso]><v:roundrect href="${URL_}">${URL_}</v:roundrect><![endif]--><style>.${'a'.repeat(40)}{}</style><script>var ${'b'.repeat(40)};</script>`;
    expect(breakLongRuns(raw)).toBe(raw);
  });
  it('markup it cannot close (unclosed quote / tag / comment / raw-text element) is left as it is from there on', () => {
    for (const s of [`<a title="x ${'y'.repeat(40)}>z</a>`, `<!-- ${'c'.repeat(40)}`, `<style>${'s'.repeat(40)}`, `<a ${'b'.repeat(40)}`]) expect(breakLongRuns(s)).toBe(s);
    const w = 'w'.repeat(40);
    expect(breakLongRuns(`<p>${w}</p><a href='x ${w}`)).toBe(`<p>${S}${w}</span></p><a href='x ${w}`);
  });
  it('&nbsp; separates runs like U+00A0 (PR #74 review nit)', () => {
    const words = Array.from({ length: 8 }, () => 'word').join('&nbsp;');
    expect(breakLongRuns(`<p>${words}</p>`)).toBe(`<p>${words}</p>`);
    expect(breakLongRuns(`<p>${words.replaceAll('&nbsp;', '\u00a0')}</p>`)).toBe(`<p>${words.replaceAll('&nbsp;', '\u00a0')}</p>`);
  });
  it('linear time on malformed markup (PR #74 review: the regex version was quadratic)', () => {
    const time = (s: string) => { const t0 = performance.now(); breakLongRuns(s); return performance.now() - t0; };
    for (const unit of ['<a', '<!--', '<style>', '<style></style>' + 'w'.repeat(31) + ' ', '<a<a<!--x-->', '<a title="', '<p>' + 'x'.repeat(31) + ' ', '{{' + 'y'.repeat(31), '*|' + 'z'.repeat(31)]) {
      const small = unit.repeat(Math.ceil(10_000 / unit.length));
      const big = unit.repeat(Math.ceil(160_000 / unit.length));
      time(small); // warm up
      const ts = Math.max(time(small), 0.5);
      const tb = time(big);
      expect(tb, `${unit}: ${tb.toFixed(1)} ms for 160 KB`).toBeLessThan(Math.max(200, ts * 16 * 4)); // 16x input -> at most ~4x the linear growth
    }
    // the reviewer's case: 100 KB of "<a" in well under 50 ms
    const t = time('<a'.repeat(50_000));
    expect(t).toBeLessThan(50);
  });
  it('renderHtml: trusted Custom HTML is emitted verbatim (no spans), sanitized HTML is wrapped', () => {
    const raw = `<div>${URL_}</div>`;
    const d = { rows: [{ id: 'r', ratios: [1], columns: [{ id: 'c', blocks: [{ id: 'h', type: 'html', html: raw }] }] }] } as never;
    expect(renderHtml(d, { trustedHtml: true })).toContain(raw);
    expect(renderHtml(d)).toContain(`${S}${URL_}</span>`);
    const t0 = performance.now();
    renderHtml({ rows: [{ id: 'r', ratios: [1], columns: [{ id: 'c', blocks: [{ id: 'h', type: 'html', html: '<a'.repeat(40_000) }] }] }] } as never, { trustedHtml: true });
    expect(performance.now() - t0).toBeLessThan(1000);
  });
  it('a Latin word between CJK characters is still a run on its own', () => {
    const w = 'Donaudampfschifffahrtsgesellschaft';
    expect(breakLongRuns(`<p>日本語${w}日本語</p>`)).toBe(`<p>日本語${S}${w}</span>日本語</p>`);
  });
  it('renderHtml: cells use overflow-wrap:break-word (no min-content change) and only long runs get spans', () => {
    const html = renderHtml({ rows: [{ id: 'r', ratios: [2, 1], columns: [
      { id: 'a', blocks: [{ id: 't', type: 'text', html: `<p>Item</p><p>${URL_}</p>` }] },
      { id: 'b', blocks: [{ id: 'u', type: 'text', html: '<p>$12,345.67 {{order_total}}</p>' }] },
    ] }] } as never);
    expect(html).not.toMatch(/overflow-wrap:anywhere|word-break:break-word/);
    expect(html).toContain('overflow-wrap:break-word;');
    expect(html.split('word-break:break-all').length - 1).toBe(1);
    expect(html).toContain('$12,345.67 {{order_total}}');
  });
});

import { describe, expect, it } from 'vitest';
import { breakLongRuns, customDelims, LONG_RUN } from '../src/core/render/wrap';
import { renderHtml } from '../src/core/render';
import { renderPlainText } from '../src/core/render/plaintext';
import { applyMergeTagSamples, resolveMergeTags } from '../src/core/merge-tags';
import { expectLinear } from './helpers/perf';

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

// merge-tags-real M9 on main 71149c3: a span landed inside a tag with spaces, so the preview's samples (and the ESP) no
// longer found it. Merge tags are atomic now, in every position the exporter writes them.
describe('merge tags are never split', () => {
  const long = 'customer_preferred_display_name_for_greetings';
  const TAGS = [
    `{{${long}}}`, `*|${long.toUpperCase()}|*`, `%%${long}%%`,
    `{{ ${long} | default: "there" }}`, `{% if ${long} %}`, `*|IF:${long.toUpperCase()}|*`,
    '{{x"><img src=x onerror=window.__pwned=2>}}',
    `{{{ ${long} }}}`, `{{{${long}}}}`, // Handlebars triple-stash (PR #95 review)
    `{{{{raw ${long}}}}}`, `{{{{/raw ${long}}}}}`, // Handlebars raw blocks
  ];
  const design = (tag: string) => {
    const e = tag.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    return {
      rows: [{ id: 'r', ratios: [1, 1], columns: [
        { id: 'c1', blocks: [
          { id: 't', type: 'text', html: `<p>Hi ${e}, glued:${e}${'g'.repeat(40)} and <a href="https://x.test/?u=${encodeURIComponent(tag)}">${e}</a></p>` },
          { id: 'h', type: 'heading', text: `Hello ${tag}${'h'.repeat(35)}`, level: 2 },
        ] },
        { id: 'c2', blocks: [{ id: 'b', type: 'button', text: `${tag} now`, href: 'https://x.test/' }] },
      ] }],
    } as never;
  };
  for (const tag of TAGS) {
    it(`export, preview and plain text keep ${tag.slice(0, 40)} whole`, () => {
      const html = renderHtml(design(tag));
      const esc = tag.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      // every occurrence in text position is whole (text block x3 incl. link text, heading, button)
      const whole = html.split(esc).length - 1;
      expect(whole, html).toBeGreaterThanOrEqual(4);
      // no span starts or ends inside a tag
      for (const m of html.matchAll(/<span style="word-break:break-all;">([^<]*)<\/span>/g)) {
        expect(esc.includes(m[1]) && m[1] !== esc, `span inside the tag: ${m[1]}`).toBe(false);
      }
      // the long glued run next to the tag is still wrapped, outside the tag
      expect(html).toContain(`${esc}<span style="word-break:break-all;">${'g'.repeat(40)}`);
      // preview: the sample replaces every occurrence
      const tags = resolveMergeTags([{ name: 'T', value: tag, sample: 'SAMPLE<script>' }]);
      const pv = applyMergeTagSamples(html, tags);
      expect(pv).not.toContain(esc);
      expect(pv).toContain('SAMPLE&lt;script&gt;');
      // plain text: untouched by wrapping
      expect(renderPlainText(design(tag))).toContain(tag);
    });
  }
  it('still linear with many unclosed tag openers / tags with spaces', () => {
    const time = (s: string) => { const t0 = performance.now(); breakLongRuns(s); return performance.now() - t0; };
    for (const unit of ['{{ a', '{% a', '*|a ', '%%a', '{{ x }}' + 'y'.repeat(31) + ' ']) {
      const small = '<p>' + unit.repeat(Math.ceil(10_000 / unit.length)) + '</p>';
      const big = '<p>' + unit.repeat(Math.ceil(160_000 / unit.length)) + '</p>';
      time(small);
      const ts = Math.max(time(small), 0.5);
      const tb = time(big);
      expect(tb, `${unit}: ${tb.toFixed(1)} ms for 160 KB`).toBeLessThan(Math.max(200, ts * 16 * 4));
    }
  });
});

// #96: `{30,}` in the run regex overflowed V8's regex stack on a run of ~6M characters (RangeError from renderHtml)
describe('huge input: no stack overflow, linear time (#96)', () => {
  const N = 8_000_000;
  const cases: [string, (n: number) => string][] = [
    ['one unbroken run', (n) => `<p>${'a'.repeat(n)}</p>`],
    ['a run of merge tags', (n) => `<p>${'{{x}}'.repeat(n / 5)}</p>`],
    // the merge-tag path (wrapTags / wrapRun) with little allocation: a tag every 35 characters, inside one long run
    ['merge tags spread through a run', (n) => `<p>${('{{x}}' + 'a'.repeat(30)).repeat(Math.round(n / 35))}</p>`],
    ['an unclosed merge tag', (n) => `<p>{{${'a'.repeat(n)}</p>`],
    ['one huge tag', (n) => `<p><a title="${'t'.repeat(n)}">x</a>${'a'.repeat(40)}</p>`],
    ['a tag that never closes', (n) => `<p>${'a'.repeat(40)}<a ${'b'.repeat(n)}`],
  ];
  for (const [name, make] of cases) {
    // scaling, not wall-clock time (#124): growth exponent from n/4 to n (tests/helpers/perf.ts). The merge-tag run is
    // Merge tags make many string pieces (ropes) that stay alive until the end, and V8's GC then costs a little more than
    // linear: the two merge-tag cases measure 1.1-1.4 although the code is linear (PR #126: up to 1.40 with every core
    // busy). They get 5 runs and a bound of 1.5; a quadratic term on the merge-tag path measures 1.67-2.0 there. The
    // all-tag run is measured up to 2M (~2 s at 8M); the spread one (a tag every 35 characters) up to 8M.
    it(`${name}: 8M characters`, () => {
      expect(breakLongRuns(make(N)).length).toBeGreaterThanOrEqual(N); // no RangeError, nothing lost
      if (name === 'a run of merge tags') expectLinear(make, (s) => breakLongRuns(s), N / 4, { runs: 5, maxExponent: 1.5 });
      else if (name === 'merge tags spread through a run') expectLinear(make, (s) => breakLongRuns(s), N, { runs: 5, maxExponent: 1.5 });
      else expectLinear(make, (s) => breakLongRuns(s), N);
    }, 60_000);
  }
  it('renderHtml does not throw on an 8M-character word', () => {
    const d = { rows: [{ id: 'r', ratios: [1], columns: [{ id: 'c', blocks: [{ id: 't', type: 'text', html: `<p>${'w'.repeat(N)}</p>` }] }] }] } as never;
    expect(() => renderHtml(d)).not.toThrow();
  }, 60_000);
});

// PR #95 review: custom delimiters (mergeTagSyntax: { open, close }) are kept whole too, given the syntax
describe('custom merge-tag delimiters', () => {
  const long = 'customer_preferred_display_name_for_greetings';
  const html = (tag: string) => `<p>Hi ${tag}, glued:${tag}${'g'.repeat(40)}</p>`;
  for (const [open, close] of [['[[', ']]'], ['<%', '%>'], ['$', '$'], ['#{', '}'], ['@@', '@@']]) {
    it(`${open} ... ${close}`, () => {
      const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const d = { open, close };
      if (/[<>&"'\s]/.test(open + close)) { expect(customDelims(d)).toBeUndefined(); return; }
      for (const tag of [`${open}${long}${close}`, `${open} ${long} | upcase ${close}`]) {
        const out = breakLongRuns(html(esc(tag)), customDelims(d));
        expect(out.split(esc(tag)).length - 1, out).toBe(2);
        expect(out).toContain(`${esc(tag)}<span style="word-break:break-all;">${'g'.repeat(40)}`);
        // through renderHtml + the preview's samples
        const design = { rows: [{ id: 'r', ratios: [1], columns: [{ id: 'c', blocks: [{ id: 't', type: 'text', html: html(esc(tag)) }] }] }] } as never;
        const exported = renderHtml(design, { mergeTagSyntax: d });
        expect(exported.split(esc(tag)).length - 1).toBe(2);
        const pv = applyMergeTagSamples(exported, resolveMergeTags([{ name: 'T', value: tag, sample: 'SAMPLE' }], d));
        expect(pv.split('SAMPLE').length - 1).toBe(2);
      }
    });
  }
  it('without the syntax the long custom tag would be wrapped (why the option exists)', () => {
    const tag = `[[${long}]]`;
    expect(breakLongRuns(html(tag))).toContain(`<span style="word-break:break-all;">[[${long}]]`);
  });
  it('linear with many openers and no close / a far close', () => {
    const time = (s: string) => { const t0 = performance.now(); breakLongRuns(s, { open: '[[', close: ']]' }); return performance.now() - t0; };
    for (const unit of ['[[a', '[[' + 'x'.repeat(31) + ' ']) {
      const mk = (n: number) => '<p>' + unit.repeat(Math.ceil(n / unit.length)) + ']]</p>';
      time(mk(10_000));
      const ts = Math.max(time(mk(10_000)), 0.5);
      const tb = time(mk(160_000));
      expect(tb, `${unit}: ${tb.toFixed(1)} ms`).toBeLessThan(Math.max(200, ts * 16 * 4));
    }
  });
});

describe('editor / SDK pass their merge-tag syntax to the exporter', () => {
  it('createEditor({ mergeTagSyntax: { open, close } }).exportHtml keeps the long tag whole; setMergeTags updates it', async () => {
    const { createEditor } = await import('../src');
    const tag = '[[customer_preferred_display_name_for_greetings]]';
    const design = { rows: [{ id: 'r', ratios: [1], columns: [{ id: 'c', blocks: [{ id: 't', type: 'text', html: `<p>${tag}</p>` }] }] }] } as never;
    const el = document.createElement('div');
    document.body.append(el);
    const ed = createEditor(el, { design, mergeTags: [{ name: 'N', value: tag }], mergeTagSyntax: { open: '[[', close: ']]' } });
    expect(ed.exportHtml()).toContain(`<p>${tag}</p>`);
    ed.setMergeTags([], 'curly');
    expect(ed.exportHtml()).not.toContain(`<p>${tag}</p>`);
    ed.destroy();
    el.remove();
  });
});

/**
 * Plain-text export (`renderPlainText`, roadmap 2-3).
 * Golden outputs live in `tests/golden/__plaintext__/<name>.txt` (review `git diff tests/golden/__plaintext__` after `-u`).
 * The fixture list is explicit (not a glob) so a fixture added later for the HTML goldens does not need a .txt at once.
 */
import { describe, expect, it } from 'vitest';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { createSampleDesign } from '../src/templates/sample';
import { displayWidth, renderPlainText, type PlainTextOptions } from '../src/core/render/plaintext';
import type { Block, BlockType, Design } from '../src/core/types';
import { HOSTILE } from './helpers/hostile';

const fixtures = import.meta.glob<Design>('./golden/fixtures/*.json', { eager: true, import: 'default' });
const fx = (name: string) => structuredClone(fixtures[`./golden/fixtures/${name}.json`]);

const withBlocks = (...blocks: Block[]): Design => {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push(...blocks);
  d.rows.push(r);
  return d;
};
const text = (html: string) => ({ ...(createBlock('text') as Extract<Block, { type: 'text' }>), html });
const heading = (t: string) => ({ ...(createBlock('heading') as Extract<Block, { type: 'heading' }>), text: t });
const html = (h: string) => ({ ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: h });

/** Review cases of PR #25: one golden per conversion rule. */
const edge: Record<string, string> = {
  'li-block-children': '<ul><li><p>para in li</p><p>second para of the same item</p></li><li><div>div item</div></li><li><h3>heading item</h3></li></ul><ol><li><p>one</p><ul><li><p>nested</p><p>nested 2</p></li></ul><p>back in one</p></li><li>two</li></ol>',
  'hidden-content': '<div style="display:none;max-height:0;overflow:hidden">Preheader SECRET&zwnj;&nbsp;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div><p>Visible&shy; text</p><div style="display:none"><div>nested hidden</div>still hidden</div><span style="opacity:0">invisible</span><p style="max-height:0px">collapsed</p><p>after</p>',
  'table-cell-paragraphs': '<table><tr><td><p>B1</p><p>B2</p></td><td>c<br>d</td><td><div>e</div><div>f</div></td></tr><tr><td>x</td><td>y</td></tr></table>',
  'ol-start-type': '<ol start="5"><li>five</li><li>six</li></ol><ol type="a"><li>a</li><li>b</li></ol><ol type="I" start="4"><li>four</li></ol><ol start="0"><li>zero</li></ol>',
  'link-around-blocks': '<a href="https://example.com/card"><p>Hello</p><p>World</p></a><p><a href="https://example.com/x">inline</a> after</p><a href="https://example.com/img"><img src="https://example.com/logo.png" alt="Logo"></a>',
  'entities-text-rules': '<p>a &ampx b &copy2 c &amp;lt; d &lt; e &#x1F600; f &nbsp;g &unknown; h &amp</p>',
  'grapheme-width': '<p>👨‍👩‍👧‍👦 family 🇯🇵 flag e\u0301 combining \u200bzwsp 絵文字と日本語を混ぜた長い行が正しい幅で折り返されることを確認します。</p>',
};
const cases: { name: string; design: Design; opts?: PlainTextOptions }[] = [
  { name: 'sample-en', design: createSampleDesign('en') },
  { name: 'sample-ja', design: createSampleDesign('ja') },
  { name: 'sample-en-footnotes-uppercase', design: createSampleDesign('en'), opts: { links: 'footnotes', headings: 'uppercase', includePreheader: true } },
  { name: 'sample-ja-width40', design: createSampleDesign('ja'), opts: { width: 40, includePreheader: true } },
  ...['blocks', 'buttons', 'images', 'multi-column', 'malformed'].map((name) => ({ name, design: fx(name) })),
  { name: 'blocks-footnotes', design: fx('blocks'), opts: { links: 'footnotes' } },
  ...Object.entries(edge).map(([name, h]) => ({ name, design: withBlocks(html(h)), opts: { width: 40 } })),
  { name: 'link-around-blocks-footnotes', design: withBlocks(html(edge['link-around-blocks'])), opts: { links: 'footnotes' } },
];


describe('plain-text golden output', () => {
  for (const c of cases) {
    it(c.name, async () => {
      const out = renderPlainText(c.design, c.opts);
      expect(out.endsWith('\n')).toBe(true);
      expect(out).not.toMatch(/\n\n\n/);
      expect(out).not.toMatch(/[ \t]+\n/);
      await expect(out).toMatchFileSnapshot(`./golden/__plaintext__/${c.name}.txt`);
    });
  }
});

describe('renderPlainText', () => {
  it('wraps at the width (display columns) without breaking URLs or merge tags', () => {
    const url = 'https://example.com/a/very/long/path/that/does/not/fit/on/one/line/at/all?with=query&and=more';
    const out = renderPlainText(withBlocks(text(`<p>${'word '.repeat(40)}<a href="${url}">link</a> and {{first_name_that_is_long}} end</p>`)), { width: 40 });
    for (const line of out.split('\n')) if (!line.includes('https://')) expect(displayWidth(line), line).toBeLessThanOrEqual(40);
    expect(out).toContain(`(${url})`);
    expect(out).toContain('{{first_name_that_is_long}}');
  });

  // a tag cut by a line break is not found by the sending service, so the reader would see "{{ first_" and "name }}"
  it('never breaks a line inside a merge tag: tags with spaces, tags inside Japanese text, custom delimiters', () => {
    const tags = ['{{name}}', '{{ first_name }}', '{{ name | default: "お客様" }}', '{% if vip %}', '*|FIRST NAME|*', '%%name%%', '{{{ body }}}'];
    const custom = '[[ first name ]]';
    // (the source of a text block is HTML: `<`, `>` and `"` as a rich text editor stores them)
    const esc = (t: string) => t.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const out = (block: Block, opts?: PlainTextOptions) => renderPlainText(withBlocks(block), { width: 40, ...opts });
    for (const pad of Array.from({ length: 42 }, (_, i) => i)) {
      for (const tag of tags) for (const s of [`${'あ'.repeat(pad)}${tag}様、こんにちは`, `${'x '.repeat(pad)}${tag} さま`]) {
        for (const o of [out(text(`<p>${esc(s)}</p>`)), out(heading(s)), out(heading(s), { headings: 'uppercase' })]) expect(o, s).toContain(tag);
      }
      const s = `${'あ'.repeat(pad)}${custom}様`;
      const design = withBlocks(heading(s), text(`<p>${s}</p>`), { ...createBlock('button'), text: s } as Block);
      design.body.preheader = s;
      const all = renderPlainText(design, { width: 40, includePreheader: true, mergeTagSyntax: { open: '[[', close: ']]' } });
      expect(all.split(custom).length - 1, all).toBe(4); // preheader, heading, text, button
    }
    // a tag that does not fit at the end of a line starts the next one: no line gets longer than the width
    for (let n = 1; n < 40; n++) for (const l of out(text(`<p>${'x'.repeat(n)} {{ first_name }}様、いつもありがとうございます。またのご来店をお待ちしています。</p>`)).split('\n')) {
      expect(displayWidth(l), l).toBeLessThanOrEqual(42); // (a closing "。" may stand past the end)
    }
    const url = 'https://shop.example/item?name={{ name | default: "お客様" }}&campaign=winter';
    expect(out(text(`<p>${'word '.repeat(5)}${url} end</p>`))).toContain(url);
    const lines = out(text(`<p>${'あ'.repeat(30)}{{name}}${'い'.repeat(30)}</p>`)).trimEnd().split('\n');
    expect(lines).toEqual(['あ'.repeat(20), `${'あ'.repeat(10)}{{name}}${'い'.repeat(6)}`, 'い'.repeat(20), 'い'.repeat(4)]); // the text around it still fills the lines
  });

  it('width 0 disables wrapping; CRLF newline option', () => {
    const d = withBlocks(text(`<p>${'word '.repeat(40)}</p>`));
    expect(renderPlainText(d, { width: 0 }).split('\n').length).toBe(2);
    const crlf = renderPlainText(createSampleDesign(), { newline: '\r\n' });
    expect(crlf).toContain('\r\n');
    expect(crlf.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('links: inline "text (url)", footnotes "text [n]" with a numbered list, no repeats for url-as-text, # and unsafe links', () => {
    const d = withBlocks(text('<p><a href="https://a.test/">A</a>, <a href="https://a.test/">again</a>, <a href="https://b.test">https://b.test</a>, <a href="#">top</a>, <a href="javascript:alert(1)">bad</a>, <a href="mailto:x@y.z">mail</a></p>'));
    expect(renderPlainText(d, { width: 0 })).toContain('A (https://a.test/), again (https://a.test/), https://b.test, top, bad, mail (x@y.z)');
    const fn = renderPlainText(d, { links: 'footnotes', width: 0 });
    expect(fn).toContain('A [1], again [1], https://b.test, top, bad, mail [2]');
    expect(fn).toMatch(/\[1\] https:\/\/a\.test\/\n\[2\] x@y\.z\n$/);
    expect(fn).not.toContain('javascript');
  });

  it('sms: links keep their scheme in the URL shown; a link whose text is the number is not repeated', () => {
    const d = withBlocks(text('<p><a href="sms:+1555?&amp;body=Hi">Text us</a> or <a href="sms:+1555">+1555</a></p>'));
    expect(renderPlainText(d, { width: 0 })).toContain('Text us (sms:+1555?&body=Hi) or +1555');
  });

  it('buttons "[Label] url", images "[alt]" (+ link), headings styles', () => {
    const btn = { ...(createBlock('button') as Extract<Block, { type: 'button' }>), text: 'Buy now', href: '{{cta_url}}' };
    const img = { ...(createBlock('image') as Extract<Block, { type: 'image' }>), src: 'https://x.test/a.png', alt: 'Red shoes', href: 'https://shop.test/shoes' };
    const h = { ...(createBlock('heading') as Extract<Block, { type: 'heading' }>), text: 'Hello', level: 2 as const };
    const d = withBlocks(h, btn, img);
    expect(renderPlainText(d)).toBe('Hello\n-----\n\n[Buy now] {{cta_url}}\n\n[Red shoes] (https://shop.test/shoes)\n');
    expect(renderPlainText(d, { headings: 'uppercase' })).toMatch(/^HELLO\n\n/);
    expect(renderPlainText(d, { headings: 'plain' })).toMatch(/^Hello\n\n/);
  });

  it('lists, nested lists, quotes, tables, <br>, entities', () => {
    const d = withBlocks(
      text('<ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul><ol><li>first</li><li>second</li></ol><blockquote>quoted<br>line</blockquote><p>a &amp; b &lt;c&gt; &middot; caf&eacute;</p>'),
      { ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: '<table><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></table>' },
    );
    expect(renderPlainText(d)).toBe('- one\n- two\n   - nested\n\n1. first\n2. second\n\n> quoted\n> line\n\na & b <c> · café\n\nA1 | B1\nA2 | B2\n');
  });

  it('Japanese: breaks between characters, never before closing punctuation or small kana', () => {
    const out = renderPlainText(withBlocks(text('<p>' + 'あいうえおかきくけこ、さしすせそっ。'.repeat(6) + '</p>')), { width: 30 });
    for (const line of out.trim().split('\n')) {
      expect(displayWidth(line)).toBeLessThanOrEqual(32); // may overflow by one char to keep punctuation attached
      expect(line).not.toMatch(/^[、。っ]/);
    }
  });

  it('preheader only on request; empty design gives an empty string', () => {
    const d = createSampleDesign();
    expect(renderPlainText(d)).not.toContain(d.body.preheader);
    expect(renderPlainText(d, { includePreheader: true }).startsWith(d.body.preheader)).toBe(true);
    expect(renderPlainText(createDesign())).toBe('');
  });

  it('never throws; script / style content of rich text and html blocks is dropped (text/plain is never rendered as HTML)', () => {
    for (const v of HOSTILE) {
      const blocks: Block[] = ['text', 'heading', 'button', 'image', 'html', 'divider', 'spacer'].map((t) => {
        const b: any = createBlock(t as BlockType);
        for (const k of Object.keys(b)) if (k !== 'id' && k !== 'type' && k !== 'padding') b[k] = v;
        return b;
      });
      expect(() => renderPlainText(withBlocks(...blocks), { links: 'footnotes' })).not.toThrow();
    }
    const out = renderPlainText(withBlocks(text('<p>ok<script>alert(1)</script><style>p{}</style><a href="javascript:alert(2)">x</a></p>')));
    expect(out).toBe('okx\n');
    for (const junk of [null, undefined, 1, 'x', [], { rows: 'x' }, { rows: [null, { columns: [{ blocks: [null, 1] }] }] }]) expect(() => renderPlainText(junk as any)).not.toThrow();
  });

  it('review #25: list markers survive block children, hidden content is skipped, cells, CR, ol start', () => {
    const t = (h: string, o?: PlainTextOptions) => renderPlainText(withBlocks(html(h)), o);
    expect(t('<ul><li><p>para in li</p><p>second</p></li><li>b</li></ul>')).toBe('- para in li\n  second\n- b\n');
    expect(t('<div style="display:none">SECRET&zwnj;&nbsp;&zwnj;</div><p>Visible</p>')).toBe('Visible\n');
    expect(t('<p>Hi&zwnj;&nbsp;&zwnj;&nbsp;&#847;</p>')).toBe('Hi\n');
    expect(t('<table><tr><td><p>B1</p><p>B2</p></td></tr></table>')).toBe('B1 B2\n');
    expect(t('<pre>a\r\nb\rc</pre>', { newline: '\r\n' })).toBe('a\r\nb\r\nc\r\n');
    expect(t('<ol start="5"><li>x</li></ol>')).toBe('5. x\n');
    expect(t('<a href="https://x.com"><p>Hello</p><p>World</p></a>')).toBe('Hello\n\nWorld (https://x.com)\n');
    expect(t('a &ampx b &copy2')).toBe('a &x b ©2\n');
    const pre = createDesign();
    pre.body.preheader = 'pre\rheader';
    expect(renderPlainText(pre, { includePreheader: true, newline: '\r\n' })).toBe('pre\r\nheader\r\n');
  });

  it('grapheme-aware width', () => {
    expect(displayWidth('👨‍👩‍👧‍👦')).toBe(2);
    expect(displayWidth('🇯🇵')).toBe(2);
    expect(displayWidth('e\u0301')).toBe(1);
    expect(displayWidth('a\u200bb')).toBe(2);
    expect(displayWidth('日本')).toBe(4);
  });

  it('stays linear on many links (input-size safeguard)', () => {
    const many = Array.from({ length: 20000 }, (_, i) => `<a href="https://e.com/${i % 5000}">l${i}</a>`).join(' ');
    for (const links of ['inline', 'footnotes'] as const) {
      const t0 = Date.now();
      const out = renderPlainText(withBlocks(html(`<p>${many}</p>`)), { links });
      expect(Date.now() - t0, links).toBeLessThan(5000);
      if (links === 'footnotes') expect(out).toContain('[5000] https://e.com/4999');
    }
  });
});

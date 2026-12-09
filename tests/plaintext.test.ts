/**
 * Plain-text export (`renderPlainText`, roadmap 2-3).
 * Golden outputs live in `tests/golden/__plaintext__/<name>.txt` (review `git diff tests/golden/__plaintext__` after `-u`).
 * The fixture list is explicit (not a glob) so a fixture added later for the HTML goldens does not need a .txt at once.
 */
import { describe, expect, it } from 'vitest';
import { createBlock, createDesign, createRow, createSampleDesign } from '../src/core/defaults';
import { displayWidth, renderPlainText, type PlainTextOptions } from '../src/core/render/plaintext';
import type { Block, Design } from '../src/core/types';
import { HOSTILE } from './helpers/hostile';

const fixtures = import.meta.glob<Design>('./golden/fixtures/*.json', { eager: true, import: 'default' });
const fx = (name: string) => structuredClone(fixtures[`./golden/fixtures/${name}.json`]);

const cases: { name: string; design: Design; opts?: PlainTextOptions }[] = [
  { name: 'sample-en', design: createSampleDesign('en') },
  { name: 'sample-ja', design: createSampleDesign('ja') },
  { name: 'sample-en-footnotes-uppercase', design: createSampleDesign('en'), opts: { links: 'footnotes', headings: 'uppercase', includePreheader: true } },
  { name: 'sample-ja-width40', design: createSampleDesign('ja'), opts: { width: 40, includePreheader: true } },
  ...['blocks', 'buttons', 'images', 'multi-column', 'malformed'].map((name) => ({ name, design: fx(name) })),
  { name: 'blocks-footnotes', design: fx('blocks'), opts: { links: 'footnotes' } },
];

const withBlocks = (...blocks: Block[]): Design => {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push(...blocks);
  d.rows.push(r);
  return d;
};
const text = (html: string) => ({ ...(createBlock('text') as Extract<Block, { type: 'text' }>), html });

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
        const b: any = createBlock(t as Block['type']);
        for (const k of Object.keys(b)) if (k !== 'id' && k !== 'type' && k !== 'padding') b[k] = v;
        return b;
      });
      expect(() => renderPlainText(withBlocks(...blocks), { links: 'footnotes' })).not.toThrow();
    }
    const out = renderPlainText(withBlocks(text('<p>ok<script>alert(1)</script><style>p{}</style><a href="javascript:alert(2)">x</a></p>')));
    expect(out).toBe('okx\n');
    for (const junk of [null, undefined, 1, 'x', [], { rows: 'x' }, { rows: [null, { columns: [{ blocks: [null, 1] }] }] }]) expect(() => renderPlainText(junk as any)).not.toThrow();
  });
});

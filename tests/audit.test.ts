/**
 * Pre-send checklist (`auditDesign`, roadmap 2-4).
 * Golden summaries (severity / code / path per issue) live in `tests/golden/__audit__/<name>.txt`.
 */
import { describe, expect, it } from 'vitest';
import { AUDIT_CODES, auditDesign, countAuditIssues, type AuditIssue, type AuditOptions } from '../src/core/audit';
import { AUDIT_MESSAGES } from '../src/core/audit-messages';
import { contrastRatio, parseCssColor } from '../src/core/contrast';
import { createBlock, createDesign, createRow, createSampleDesign } from '../src/core/defaults';
import type { Block, Design } from '../src/core/types';
import { HOSTILE } from './helpers/hostile';

const fixtures = import.meta.glob<Design>('./golden/fixtures/*.json', { eager: true, import: 'default' });
const fx = (name: string) => structuredClone(fixtures[`./golden/fixtures/${name}.json`]);

/** A design that passes every check (used as a baseline: each test breaks one thing). */
function clean(): Design {
  const d = createDesign();
  d.body.preheader = 'Our autumn picks';
  const r = createRow([1]);
  const h = { ...(createBlock('heading') as Extract<Block, { type: 'heading' }>), text: 'Autumn picks' };
  const t = { ...(createBlock('text') as Extract<Block, { type: 'text' }>), html: '<p>Hello, here are our favourite things this season. <a href="https://example.com/unsubscribe">Unsubscribe</a></p>' };
  const b = { ...(createBlock('button') as Extract<Block, { type: 'button' }>), text: 'Shop the collection', href: 'https://example.com/shop' };
  r.columns[0].blocks.push(h, t, b);
  d.rows.push(r);
  return d;
}
const codes = (d: Design, o?: AuditOptions) => auditDesign(d, o).map((i) => i.code);
const block = <T extends Block['type']>(d: Design, i: number) => d.rows[0].columns[0].blocks[i] as Extract<Block, { type: T }>;
const push = (d: Design, b: Block) => {
  d.rows[0].columns[0].blocks.push(b);
  return `rows[0].columns[0].blocks[${d.rows[0].columns[0].blocks.length - 1}]`;
};
const img = (o: Partial<Extract<Block, { type: 'image' }>>) => ({ ...(createBlock('image') as Extract<Block, { type: 'image' }>), src: 'https://example.com/a.png', alt: 'A', ...o });

describe('auditDesign: golden summaries', () => {
  const cases: [string, Design, AuditOptions?][] = [
    ['sample-en', createSampleDesign('en'), { subject: 'The autumn collection is here' }],
    ['sample-ja', createSampleDesign('ja'), { locale: 'ja' }],
    ...['blocks', 'buttons', 'images', 'multi-column', 'malformed', 'dark-mode', 'dark-partial'].map((n) => [n, fx(n)] as [string, Design]),
  ];
  for (const [name, d, o] of cases) {
    it(name, async () => {
      const lines = auditDesign(d, o).map((i) => `${i.severity.padEnd(7)} ${i.code.padEnd(22)} ${i.path || '(email)'}  ${i.message}`);
      await expect(lines.join('\n') + '\n').toMatchFileSnapshot(`./golden/__audit__/${name}.txt`);
    });
  }
});

describe('auditDesign: checks', () => {
  it('a clean design has no issues', () => {
    expect(auditDesign(clean())).toEqual([]);
  });

  it('issue shape: path + ids for selecting the element, params, localized message', () => {
    const d = clean();
    block<'button'>(d, 2).href = '#';
    const [i] = auditDesign(d);
    expect(i).toMatchObject({ severity: 'error', code: 'button-link-missing', path: 'rows[0].columns[0].blocks[2]', rowId: d.rows[0].id, columnId: d.rows[0].columns[0].id, blockId: block(d, 2).id });
    expect(i.message).toBe(AUDIT_MESSAGES.en['button-link-missing']);
    expect(auditDesign(d, { locale: 'ja-JP' })[0].message).toBe(AUDIT_MESSAGES.ja['button-link-missing']);
    expect(auditDesign(d, { messages: { 'button-link-missing': 'Add a link ({href})' } })[0].message).toBe('Add a link (#)');
  });

  it('empty design, subject, preheader', () => {
    expect(codes(createDesign())).toEqual(['empty-design', 'preheader-missing']);
    expect(codes(clean(), { subject: '  ' })).toEqual(['subject-missing']);
    expect(codes(clean(), { renderOptions: { title: '' } })).toEqual(['subject-missing']);
    expect(codes(clean(), { subject: 'x'.repeat(61) })).toEqual(['subject-long']);
    const d = clean();
    d.body.preheader = 'p'.repeat(141);
    expect(codes(d)).toEqual(['preheader-long']);
    expect(codes(d, { renderOptions: { preheader: 'short' } })).toEqual([]);
  });

  it('size: near / over the Gmail clipping limit', () => {
    const d = clean();
    const h = { ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: `<p style="color:#111111">${'a'.repeat(85 * 1024)}</p>` };
    push(d, h);
    expect(codes(d)).toContain('size-near-clip');
    h.html = `<p style="color:#111111">${'a'.repeat(110 * 1024)}</p>`;
    const issue = auditDesign(d).find((i) => i.code === 'size-gmail-clip')!;
    expect(issue.severity).toBe('error');
    expect(Number(issue.params.kb)).toBeGreaterThan(102);
  });

  it('unsubscribe: href / text / merge tags in several syntaxes; missing → warning; can be disabled', () => {
    const d = clean();
    block<'text'>(d, 1).html = '<p>Hello there, a long enough paragraph of text for the email body.</p>';
    expect(codes(d)).toEqual(['unsubscribe-missing']);
    expect(codes(d, { disable: { 'unsubscribe-missing': true } })).toEqual([]);
    for (const a of ['<a href="{{unsubscribe_url}}">x</a>', '<a href="https://e.com/u">配信停止</a>', '<a href="https://e.com/opt-out">x</a>', '<a href="https://e.com/p">Manage preferences</a>']) {
      block<'text'>(d, 1).html = `<p>Hello there, a long enough paragraph. ${a}</p>`;
      expect(codes(d), a).not.toContain('unsubscribe-missing');
    }
  });

  it('all-images email', () => {
    const d = createDesign();
    d.body.preheader = 'x';
    const r = createRow([1]);
    r.columns[0].blocks.push(img({ alt: 'Sale', href: 'https://e.com/unsubscribe' }));
    d.rows.push(r);
    expect(codes(d)).toEqual(['all-images']);
  });

  it('images: missing src, alt (linked = error), data URL / size, http', () => {
    const d = clean();
    const p1 = push(d, img({ src: 'javascript:alert(1)' }));
    push(d, img({ alt: '' }));
    push(d, img({ alt: '', href: 'https://e.com' }));
    push(d, img({ src: 'data:image/png;base64,' + 'A'.repeat(140 * 1024) }));
    push(d, img({ src: 'http://e.com/a.png' }));
    const got = auditDesign(d).filter((i) => i.code.startsWith('image-')).map((i) => [i.code, i.severity]);
    expect(got).toEqual([
      ['image-src-missing', 'error'],
      ['image-alt-missing', 'warning'],
      ['image-link-alt-missing', 'error'],
      ['image-data-url', 'warning'],
      ['image-too-large', 'warning'],
      ['image-insecure', 'warning'],
    ]);
    expect(auditDesign(d).find((i) => i.code === 'image-src-missing')!.path).toBe(p1);
    expect(codes(d)).toContain('size-gmail-clip'); // a 140KB embedded image alone exceeds Gmail's limit
  });

  it('links: empty / # / unsafe, http, generic text; button link', () => {
    const d = clean();
    block<'text'>(d, 1).html = '<p>Text long enough to count as a real paragraph here. <a href="#">top</a> <a href="javascript:x()">bad</a> <a href="http://e.com/a">plain http</a> <a href="https://e.com">click here</a> <a href="https://e.com/unsubscribe">Unsubscribe</a></p>';
    expect(codes(d)).toEqual(['link-empty', 'link-empty', 'link-insecure', 'link-text-generic']);
    block<'button'>(d, 2).href = 'http://e.com';
    expect(codes(d)).toContain('link-insecure');
    block<'button'>(d, 2).href = '';
    expect(codes(d)).toContain('button-link-missing');
  });

  it('placeholder texts left over (core defaults and every built-in locale)', () => {
    const d = clean();
    push(d, createBlock('text'));
    push(d, createBlock('heading'));
    push(d, createBlock('button'));
    push(d, createBlock('html'));
    push(d, { ...(createBlock('heading') as Extract<Block, { type: 'heading' }>), text: '見出しを入力' });
    push(d, { ...(createBlock('text') as Extract<Block, { type: 'text' }>), html: '<p>Write something great here...</p>' });
    expect(codes(d).filter((c) => c === 'default-text')).toHaveLength(6);
    push(d, { ...(createBlock('heading') as Extract<Block, { type: 'heading' }>), text: '' });
    expect(codes(d)).toContain('text-empty');
  });

  it('contrast (WCAG): text / heading / button, row and content backgrounds, alpha, large-text threshold', () => {
    const d = clean();
    block<'text'>(d, 1).color = '#999999'; // 2.85:1 on white
    expect(auditDesign(d).map((i) => [i.code, i.severity, i.params.ratio])).toEqual([['contrast-low', 'warning', 2.84]]);
    block<'text'>(d, 1).color = '#eeeeee'; // < 2 → error
    expect(auditDesign(d)[0].severity).toBe('error');
    block<'text'>(d, 1).color = '#333333';
    d.rows[0].backgroundColor = '#222222'; // row background now dark: heading #111 and text #333 fail
    expect(codes(d).filter((c) => c === 'contrast-low').length).toBeGreaterThanOrEqual(2);
    d.rows[0].backgroundColor = '';
    block<'heading'>(d, 0).color = '#949494'; // 3.03:1: OK for a large bold heading (28px)
    expect(codes(d)).toEqual([]);
    block<'button'>(d, 2).backgroundColor = 'rgba(0,0,0,0)'; // transparent button: white on white
    expect(codes(d)).toEqual(['contrast-low']);
  });

  it('tiny fonts', () => {
    const d = clean();
    block<'text'>(d, 1).fontSize = 13;
    expect(auditDesign(d).map((i) => [i.code, i.severity])).toEqual([['font-small', 'info']]);
    block<'text'>(d, 1).fontSize = 10;
    expect(auditDesign(d).map((i) => [i.code, i.severity])).toEqual([['font-small', 'warning']]);
  });

  it('dark mode: ignored colors, low contrast on the dark background, uncolored Custom HTML', () => {
    const d = clean();
    block<'button'>(d, 2).dark = { backgroundColor: '#1d4ed8' };
    expect(codes(d)).toEqual(['dark-ignored']); // auto + no body dark background → "light"
    expect(codes(d, { renderOptions: { colorScheme: 'light dark' } })).toEqual([]);
    d.body.dark = { contentBackgroundColor: '#111111' };
    // heading #111111 / text #333333 on #111111 in dark mode
    expect(codes(d).filter((c) => c === 'dark-contrast-low')).toHaveLength(2);
    block<'heading'>(d, 0).dark = { color: '#ffffff' };
    block<'text'>(d, 1).dark = { color: '#dddddd' };
    expect(codes(d)).toEqual([]);
    push(d, { ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: '<p>No color here</p>' });
    expect(codes(d)).toEqual(['dark-html-uncolored']);
    expect(codes(d, { renderOptions: { colorScheme: 'light' } })).toEqual(['dark-ignored']);
  });

  it('countAuditIssues', () => {
    const list = auditDesign(fx('malformed'));
    const c = countAuditIssues(list);
    expect(c.error + c.warning + c.info).toBe(list.length);
  });

  it('messages exist for every code in every language, and every placeholder is filled', () => {
    for (const lang of ['en', 'ja'] as const) for (const code of AUDIT_CODES) expect(AUDIT_MESSAGES[lang][code], `${lang}.${code}`).toBeTruthy();
    const all: AuditIssue[] = [];
    for (const n of ['blocks', 'buttons', 'images', 'multi-column', 'malformed', 'dark-mode', 'dark-partial']) for (const lang of ['en', 'ja']) all.push(...auditDesign(fx(n), { locale: lang }));
    for (const i of all) expect(i.message, i.code).not.toMatch(/\{\w+\}/);
  });

  it('never throws on hostile / partial input', () => {
    for (const v of HOSTILE) {
      const d: any = clean();
      for (const b of d.rows[0].columns[0].blocks) for (const k of Object.keys(b)) if (k !== 'id' && k !== 'type') b[k] = v;
      d.body.preheader = v;
      expect(() => auditDesign(d, { subject: v, locale: v })).not.toThrow();
    }
    for (const junk of [null, undefined, 1, 'x', [], { rows: 'x' }, { rows: [null, { columns: [{ blocks: [null, 1] }] }] }]) expect(() => auditDesign(junk as any)).not.toThrow();
  });
});

describe('contrast helpers', () => {
  it('parses every color form the validator accepts and computes WCAG ratios', () => {
    expect(contrastRatio(parseCssColor('#000')!, parseCssColor('white')!)).toBeCloseTo(21, 5);
    expect(parseCssColor('rgb(255 0 0 / 50%)')).toEqual({ r: 255, g: 0, b: 0, a: 0.5 });
    expect(parseCssColor('hsl(0.5turn, 50%, 50%)')!.g).toBeCloseTo(191.25, 1);
    expect(parseCssColor('#11223380')!.a).toBeCloseTo(0.5, 2);
    expect(parseCssColor('transparent')!.a).toBe(0);
    expect(parseCssColor('var(--x)')).toBeNull();
  });
});

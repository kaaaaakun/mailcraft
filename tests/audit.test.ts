/**
 * Pre-send checklist (`auditDesign`, roadmap 2-4).
 * Golden summaries (severity / code / path per issue) live in `tests/golden/__audit__/<name>.txt`.
 */
import { describe, expect, it } from 'vitest';
import { AUDIT_CODES, auditDesign, countAuditIssues, type AuditIssue, type AuditOptions } from '../src/core/audit';
import { AUDIT_MESSAGES } from '../src/core/audit-messages';
import { contrastRatio, parseColor, parseColorAlpha } from '../src/core/color';
import * as editorColor from '../src/editor/color';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { createSampleDesign } from '../src/templates/sample';
import type { Block, Design } from '../src/core/types';
import { HOSTILE } from './helpers/hostile';
import { renderHtml } from '../src/core/render';
import { GMAIL_CLIP_BYTES, renderHtmlWithReport } from '../src/core/render/report';
import { AUDIT_LIMITS } from '../src/core/audit';
import { defineBlocks } from '../src';
import { menuBlock, socialBlock } from '../src/blocks';
import { productCard } from '../examples/plugins/acme-product-card';
import type { BlockRegistry } from '../src/core/blocks/custom-types';

const fixtures = import.meta.glob<Design>('./golden/fixtures/*.json', { eager: true, import: 'default' });
const fx = (name: string) => structuredClone(fixtures[`./golden/fixtures/${name}.json`]);

/** A design that passes every check (used as a baseline: each test breaks one thing). */
function clean(): Design {
  const d = createDesign();
  d.body.preheader = 'Our autumn picks';
  const r = createRow([1]);
  const h = { ...(createBlock('heading') as Extract<Block, { type: 'heading' }>), text: 'Autumn picks' };
  const t = { ...(createBlock('text') as Extract<Block, { type: 'text' }>), html: '<p>Hello, here are our favourite things this season. <a href="https://shop.test/unsubscribe">Unsubscribe</a></p>' };
  const b = { ...(createBlock('button') as Extract<Block, { type: 'button' }>), text: 'Shop the collection', href: 'https://shop.test/shop' };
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
const text = (h: string) => ({ ...(createBlock('text') as Extract<Block, { type: 'text' }>), html: h });
const img = (o: Partial<Extract<Block, { type: 'image' }>>) => ({ ...(createBlock('image') as Extract<Block, { type: 'image' }>), src: 'https://shop.test/a.png', alt: 'A', ...o });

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

  it('unsubscribe: "preferences" / "subscription" in an href count only as a preference-center path (issue #32)', () => {
    const d = clean();
    const yes = [
      'https://e.com/preferences', 'https://e.com/email-preferences?u=1', 'https://e.com/u/preference-center', 'https://e.com/x?page=preferences',
      'https://e.com/manage-subscription', 'https://e.com/manage_subscriptions/1', 'https://e.com/subscription-settings', 'https://e.com/account/subscription/preferences',
      'https://e.com/notification_preferences', 'https://e.com/subscription-center', 'https://x.com/subscription/settings',
    ];
    const no = [
      'https://shop.com/subscription-box', 'https://shop.com/subscriptions', 'https://shop.com/products/subscription', 'https://e.com/user-preferences-quiz',
      'https://e.com/preferencesale', 'https://e.com/subscriptionist/preferences-of-cats',
    ];
    for (const href of [...yes, ...no]) {
      block<'text'>(d, 1).html = `<p>Hello there, a long enough paragraph. <a href="${href}">Shop now</a></p>`;
      expect(codes(d).includes('unsubscribe-missing'), href).toBe(no.includes(href));
    }
  });

  it('Custom HTML: unclosed <script> / <svg> / <style> stay linear (PR #54 review: was quadratic)', () => {
    const d = clean();
    for (const unit of ['<script>', '<svg><a href=x>', '<style>aaaaaaaaaa<a href="u">']) {
      const html = unit.repeat(Math.ceil(400_000 / unit.length));
      push(d, { ...(createBlock('html') as Extract<Block, { type: 'html' }>), html });
      auditDesign(d); // warm-up (sanitizer, regex compilation)
      const t = performance.now();
      auditDesign(d);
      const ms = performance.now() - t;
      expect(ms, `${unit} x ${html.length / unit.length}: ${ms.toFixed(0)} ms`).toBeLessThan(200);
      d.rows[0].columns[0].blocks.pop();
    }
  });

  it('Custom HTML: "<a" inside <script> / comments does not break the raw ↔ sanitized href pairing (issue #32)', () => {
    const d = clean();
    for (const pre of [`<script>var s='<a href="x">';</script>`, '<!-- <a href="old"> -->', '<!--[if mso]><a href="https://e.com/vml">x</a><![endif]-->', '<svg><a href="#q"></a></svg>']) {
      block<'text'>(d, 1).html = '<p>Long enough paragraph of real text here.</p>';
      push(d, { ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: `${pre}<p>Bye. <a href="[unsubscribe]">Unsubscribe</a></p>` });
      const issue = auditDesign(d).find((i) => i.code === 'link-unsupported');
      expect(issue?.params.href, pre).toBe('[unsubscribe]');
      d.rows[0].columns[0].blocks.pop();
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
      ['image-alt-missing', 'info'],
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
    expect(auditDesign(d)[1].params.href).toBe('javascript:x()'); // the original href is shown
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
    // heading #111111 / text #333333 on #111111 in dark mode: the export derives #ffffff for both (autoDarkText, #107)
    expect(codes(d).filter((c) => c === 'dark-contrast-low')).toEqual([]);
    const out = renderHtml(d);
    for (const re of [/<h\d class="mc-font (mc-dk\d+)"/, /<div class="mc-font (mc-dk\d+)"/]) expect(out).toContain(`.${re.exec(out)?.[1] ?? '?'}{color:#ffffff !important;}`);
    // ... derived from body.dark.color: a too-dark one is still reported (the audit judges what is exported)
    d.body.dark.color = '#222222';
    expect(auditDesign(d).filter((i) => i.code === 'dark-contrast-low').map((i) => i.params.fg)).toEqual(['#222222', '#333333']); // a derived color worse than the own one is not used
    delete d.body.dark.color;
    block<'heading'>(d, 0).dark = { color: '#ffffff' };
    block<'text'>(d, 1).dark = { color: '#dddddd' };
    expect(codes(d)).toEqual([]);
    push(d, { ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: '<p>No color here</p>' });
    // Issue #23: the dark content area switches the inherited text color to #ffffff → readable, no warning.
    expect(codes(d)).toEqual([]);
    // ... unless the dark text color is set too dark,
    d.body.dark.color = '#333333';
    expect(auditDesign(d).filter((i) => i.code === 'dark-html-uncolored').map((i) => i.params)).toEqual([{ fg: '#333333', bg: '#111111', ratio: 1.49 }]);
    delete d.body.dark.color;
    // A light row in dark content gets dark-on-light defaults back (renderHtml adds a row class): no warning either.
    d.rows[0].dark = { backgroundColor: '#f5f5f5' };
    expect(codes(d).filter((c) => c === 'dark-html-uncolored')).toEqual([]);
    delete d.rows[0].dark;
    expect(codes(d, { renderOptions: { colorScheme: 'light' } })).toEqual(['dark-ignored']);
    // Dark page only (content stays white) and a dark row on it: light defaults inside the row, fine.
    d.body.dark = { backgroundColor: '#000000' };
    d.rows[0].dark = { backgroundColor: '#222222' };
    expect(codes(d).filter((c) => c === 'dark-html-uncolored')).toEqual([]);
    // body.dark.color applies to every dark area, so a too-dark one is reported for the dark row.
    d.body.dark.color = '#444444';
    expect(auditDesign(d).find((i) => i.code === 'dark-html-uncolored')?.params).toEqual({ fg: '#444444', bg: '#222222', ratio: 1.63 });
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
    for (const i of all) expect(i.message, i.code).not.toMatch(/(?<!\{)\{\w+\}(?!\})/);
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

describe('auditDesign: review fixes (#29)', () => {
  it('core has no i18n dependency; known placeholders (old + new, en / ja) and custom ones', () => {
    const d = clean();
    const extra = text('<p>x</p>');
    push(d, extra);
    for (const t of ['Write something great here...', 'ここに文章を入力してください…', 'Lorem ipsum dolor sit amet']) {
      extra.html = `<p>${t}</p>`;
      expect(codes(d), t).toEqual(['default-text']);
    }
    extra.html = '<p>Our sample copy goes here</p>';
    expect(codes(d)).toEqual([]);
    expect(codes(d, { placeholders: ['Our sample copy goes here'] })).toEqual(['default-text']);
    block<'heading'>(d, 0).text = '見出しを入力';
    expect(codes(d)).toEqual(['default-text']);
  });

  it('"詳しく見る" is a placeholder only while the button link is unset', () => {
    const d = clean();
    block<'button'>(d, 2).text = '詳しく見る';
    expect(codes(d)).toEqual([]);
    block<'button'>(d, 2).href = 'https://example.com';
    expect(codes(d)).toEqual(['default-text', 'link-placeholder']);
  });

  it('placeholder link https://example.com is flagged regardless of the label', () => {
    const d = clean();
    block<'button'>(d, 2).href = 'https://example.com';
    expect(auditDesign(d).map((i) => [i.code, i.params.href])).toEqual([['link-placeholder', 'https://example.com']]);
    block<'button'>(d, 2).href = 'https://www.example.org/x';
    expect(codes(d)).toEqual(['link-placeholder']);
    block<'button'>(d, 2).href = 'https://notexample.com';
    expect(codes(d)).toEqual([]);
  });

  it('unsupported merge-tag hrefs: own code, the original href in the message', () => {
    const d = clean();
    block<'text'>(d, 1).html = '<p>Long enough paragraph of real text here. <a href="[unsubscribe]">Unsubscribe</a></p>';
    const [i] = auditDesign(d);
    expect(i.code).toBe('link-unsupported');
    expect(i.params.href).toBe('[unsubscribe]');
    expect(i.message).toContain('[unsubscribe]');
    block<'button'>(d, 2).href = '{% unsubscribe_url %}';
    expect(auditDesign(d).map((x) => [x.code, x.params.href])).toContainEqual(['link-unsupported', '{% unsubscribe_url %}']);
    expect(codes(d)).not.toContain('button-link-missing');
  });

  it('Mailchimp / percent merge-tag hrefs are kept (whole tag, or tag + path), {{x}}javascript: is not', () => {
    const d = clean();
    block<'text'>(d, 1).html = '<p>Long enough paragraph of real text here. <a href="*|UNSUB|*">Unsubscribe</a></p>';
    expect(codes(d)).toEqual([]);
    block<'button'>(d, 2).href = '%%=RedirectTo(@url)=%%';
    expect(codes(d)).toEqual([]);
    block<'button'>(d, 2).href = '{{x}}javascript:alert(1)';
    expect(auditDesign(d).map((x) => [x.code, x.params.href])).toContainEqual(['link-unsupported', '{{x}}javascript:alert(1)']); // dropped on export
  });

  it('more unsubscribe wordings', () => {
    const d = clean();
    for (const t of ['メール配信を停止する', '配信を停止', '購読を解除', '配信設定の変更', 'Email preferences', 'Update your preferences', 'Manage subscription']) {
      block<'text'>(d, 1).html = `<p>Long enough paragraph of real text here. <a href="https://shop.test/p">${t}</a></p>`;
      expect(codes(d), t).not.toContain('unsubscribe-missing');
    }
  });

  it('decorative images (alt="") are info, linked ones error', () => {
    const d = clean();
    push(d, img({ alt: '' }));
    push(d, img({ alt: '', href: 'https://shop.test' }));
    expect(auditDesign(d).map((i) => [i.code, i.severity])).toEqual([['image-alt-missing', 'info'], ['image-link-alt-missing', 'error']]);
  });

  it('messages and params are plain text: user content is verbatim (render with textContent), long params are cut', () => {
    const d = clean();
    block<'text'>(d, 1).html = '<p>Long enough paragraph of real text here. <a href="#">&lt;img src=x onerror=alert(1)&gt;</a> <a href="https://shop.test/unsubscribe">Unsubscribe</a></p>';
    const [i] = auditDesign(d);
    expect(i.message).toContain('<img src=x onerror=alert(1)>');
    const el = document.createElement('div');
    el.textContent = i.message; // the supported way to show it
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toBe(i.message);
    push(d, img({ src: 'javascript:' + 'x'.repeat(5000) }));
    const big = auditDesign(d).find((x) => x.code === 'image-src-missing')!;
    expect(String(big.params.src).length).toBeLessThanOrEqual(200);
  });

  it('templates only read own params (no prototype lookups); buttons at weight 600 use the 24px large-text rule', () => {
    const d = clean();
    block<'button'>(d, 2).href = '';
    expect(auditDesign(d, { messages: { 'button-link-missing': '{constructor} {toString} {href}' } })[0].message).toBe('{constructor} {toString} —');
    const e = clean();
    block<'button'>(e, 2).backgroundColor = '#949494'; // 3.03:1 with white: fails for a 20px weight-600 label
    block<'button'>(e, 2).fontSize = 20;
    expect(codes(e)).toEqual(['contrast-low']);
    block<'button'>(e, 2).fontSize = 24;
    expect(codes(e)).toEqual([]);
  });
});

describe('contrast helpers', () => {
  it('parses every color form the validator accepts and computes WCAG ratios', () => {
    expect(contrastRatio(parseColor('#000')!, parseColor('white')!)).toBeCloseTo(21, 5);
    expect(parseColorAlpha('rgb(255 0 0 / 50%)')).toEqual({ r: 255, g: 0, b: 0, a: 0.5 });
    expect(parseColorAlpha('hsl(0.5turn, 50%, 50%)')).toEqual({ r: 64, g: 191, b: 191, a: 1 });
    expect(parseColorAlpha('#11223380')!.a).toBeCloseTo(0.5, 2);
    expect(parseColorAlpha('transparent')!.a).toBe(0);
    expect(parseColor('transparent')).toBeNull(); // the editor theme must not read it as black
    expect(parseColorAlpha('var(--x)')).toBeNull();
  });
  it('is the same implementation the editor uses (one parser, one WCAG formula)', () => {
    expect(editorColor.contrastRatio).toBe(contrastRatio);
    expect(editorColor.parseColor).toBe(parseColor);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });
});

describe('auditDesign: accessibility checks (alt text, heading order, generic link text, tap targets, dark Custom HTML backgrounds)', () => {
  const heading = (level: 1 | 2 | 3, text = 'Section') => ({ ...(createBlock('heading') as Extract<Block, { type: 'heading' }>), level, text });
  it('image-alt-filename: file names, camera names, generic words and the image\'s own file name', () => {
    for (const alt of ['IMG_1234.JPG', 'hero.png', 'DSC01234', 'Screenshot 2024-01-02', 'image', '画像', ' Photo ', 'banner-autumn', 'banner-autumn.png']) {
      const d = clean();
      const path = push(d, img({ src: 'https://shop.test/img/banner-autumn.png?v=2', alt }));
      expect(auditDesign(d).filter((i) => i.code === 'image-alt-filename').map((i) => [i.path, i.severity, i.params.alt]), alt).toEqual([[path, 'warning', alt.trim()]]);
    }
    for (const alt of ['Autumn sale: 20% off coats', '秋のセール', 'Logo of Shop', 'imagery of the coast', 'A']) {
      const d = clean();
      push(d, img({ alt }));
      expect(codes(d), alt).toEqual([]);
    }
    const d = clean();
    push(d, img({ src: 'data:image/png;base64,AAAA', alt: 'Our new store' }));
    expect(codes(d)).not.toContain('image-alt-filename');
  });

  it('heading-skip: a level may go up by one at a time; down by any amount; empty headings are ignored', () => {
    const d = clean();
    block<'heading'>(d, 0).level = 1;
    const p3 = push(d, heading(3));
    expect(auditDesign(d).filter((i) => i.code === 'heading-skip').map((i) => [i.path, i.severity, i.params])).toEqual([[p3, 'info', { from: 1, to: 3, next: 2 }]]);
    block<'heading'>(d, 3).level = 2;
    push(d, heading(3));
    push(d, heading(1)); // going back up a level is fine
    push(d, heading(2));
    expect(codes(d)).toEqual([]);
    block<'heading'>(d, 0).level = 1;
    push(d, heading(3, ''));
    expect(codes(d).filter((c) => c === 'heading-skip')).toEqual([]);
    // across rows, in reading order; the first heading may be any level
    const e = clean();
    block<'heading'>(e, 0).level = 1;
    const r = createRow([1]);
    r.columns[0].blocks.push(heading(3));
    e.rows.push(r);
    expect(auditDesign(e).filter((i) => i.code === 'heading-skip').map((i) => [i.path, i.params])).toEqual([['rows[1].columns[0].blocks[0]', { from: 1, to: 3, next: 2 }]]);
  });

  it('link-text-generic: Japanese phrases and trailing punctuation / arrows', () => {
    for (const t of ['こちら。', '詳しくは', '詳細', 'もっと見る', '続きを読む →', 'Read more »', '> こちらをご覧ください', 'クリック']) {
      const d = clean();
      push(d, text(`<p>Our autumn range is in. <a href="https://shop.test/a">${t}</a></p>`));
      expect(codes(d), t).toEqual(['link-text-generic']);
    }
    for (const t of ['秋の新作を見る', '詳しい使い方', 'こちらの商品', 'Read more about coats']) {
      const d = clean();
      push(d, text(`<p>Our autumn range is in. <a href="https://shop.test/a">${t}</a></p>`));
      expect(codes(d), t).toEqual([]);
    }
    const d = clean();
    block<'button'>(d, 2).text = '詳しくはこちら ›';
    expect(codes(d)).toEqual(['link-text-generic']);
  });

  it('tap-target-small: the exported button height (label line + padding); the default button passes', () => {
    const d = clean();
    expect(codes(d)).toEqual([]); // 16px × 1.2 + 2 × 12 = 43px
    block<'button'>(d, 2).innerPaddingY = 6; // 19 + 12 = 31
    expect(auditDesign(d).filter((i) => i.code === 'tap-target-small').map((i) => [i.severity, i.params])).toEqual([['info', { height: 31, min: 44 }]]);
    block<'button'>(d, 2).innerPaddingY = 11; // 19 + 22 = 41
    expect(codes(d)).toEqual([]);
    block<'button'>(d, 2).innerPaddingY = 10; // 39
    expect(codes(d)).toEqual(['tap-target-small']);
    block<'button'>(d, 2).text = '';
    expect(codes(d)).not.toContain('tap-target-small'); // an empty button is reported as text-empty only
  });

  it('dark-html-own-bg: uncolored text in Custom HTML that paints its own light background', () => {
    const d = clean();
    d.body.dark = { contentBackgroundColor: '#111111' };
    const html = (h: string) => ({ ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: h });
    const path = push(d, html('<table><tr><td bgcolor="#ffffff" style="padding:12px">Light card</td></tr></table>'));
    // the text turns #ffffff in dark mode (fine on #111111) but the card stays white
    expect(auditDesign(d).filter((i) => i.code.startsWith('dark-html')).map((i) => [i.code, i.path, i.params])).toEqual([['dark-html-own-bg', path, { fg: '#ffffff', bg: '#ffffff', ratio: 1 }]]);
    block<'html'>(d, 3).html = '<div style="background-color: #fef3c7; padding: 8px">Note</div>';
    expect(auditDesign(d).find((i) => i.code === 'dark-html-own-bg')?.params.bg).toBe('#fef3c7');
    block<'html'>(d, 3).html = '<div style="background: #f5f5f5; padding: 8px">Note</div>';
    expect(codes(d)).toEqual(['dark-html-own-bg']);
    block<'html'>(d, 3).html = '<div style="background: url(x.png) no-repeat #f5f5f5">Note</div>'; // the sanitizer drops it: not exported
    expect(codes(d)).toEqual([]);
    for (const ok of [
      '<div style="background:#1f2937">Dark card</div>', // dark background: readable with the white text
      '<div style="background:#ffffff;color:#111111">Own color</div>', // colored text is the author's choice
      '<div style="background:transparent">Clear</div>',
      '<div bgcolor="#fff"></div>', // no text
    ]) {
      block<'html'>(d, 3).html = ok;
      expect(codes(d), ok).toEqual([]);
    }
    block<'html'>(d, 3).html = '<div style="background:#ffffff">Light card</div>';
    expect(codes(d, { renderOptions: { colorScheme: 'light' } })).not.toContain('dark-html-own-bg'); // no dark mode
  });

  it('PR #145 review: no false positives on descriptive alts, decorative fills; more trailing marks stripped', () => {
    // m2: camera / screenshot names only as the whole alt; a plain word equal to the file name is a fair alt
    for (const [alt, src] of [['Img 2 of our store', 'https://shop.test/IMG_2.jpg'], ['DSC 2023 trip', 'https://shop.test/a.jpg'], ['PXL 7 phone', 'https://shop.test/a.jpg'],
      ['Screenshot of the dashboard', 'https://shop.test/a.png'], ['Map', 'https://shop.test/map.png'], ['Sale', 'https://shop.test/img/sale.jpg']]) {
      const d = clean();
      push(d, img({ alt, src }));
      expect(codes(d), alt).toEqual([]);
    }
    for (const [alt, src] of [['IMG_1234', 'https://shop.test/a.jpg'], ['PXL_20231012_123456789', 'https://shop.test/a.jpg'], ['DSC-0012 (2)', 'https://shop.test/a.jpg'],
      ['Screenshot 2024-01-02 at 10.11.12', 'https://shop.test/a.png'], ['Screenshot', 'https://shop.test/a.png'], ['hero_2x', 'https://shop.test/hero_2x.webp'], ['photo1', 'https://shop.test/photo1.jpg']]) {
      const d = clean();
      push(d, img({ alt, src }));
      expect(codes(d), alt).toEqual(['image-alt-filename']);
    }
    // m3: an ellipsis and ▶ with either variation selector
    for (const t of ['続きを読む…', '詳細 ▶︎', '詳細 ▶️', '詳細 ▶', 'Read more…']) {
      const d = clean();
      push(d, text(`<p>Our autumn range is in. <a href="https://shop.test/a">${t}</a></p>`));
      expect(codes(d), t).toEqual(['link-text-generic']);
    }
    // m1: painted elements without text, or divider-high, are not text backgrounds
    const d = clean();
    d.body.dark = { contentBackgroundColor: '#111111' };
    const html = (h: string) => ({ ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: h });
    push(d, html('<p>Intro</p>'));
    for (const ok of [
      '<p>Intro</p><table width="100%"><tr><td bgcolor="#f0f0f0" height="1"></td></tr></table>', // empty divider
      '<p>Intro</p><table width="100%"><tr><td bgcolor="#f0f0f0">&nbsp;<br></td></tr></table>', // whitespace only
      '<p>Intro</p><div style="background:#f0f0f0;height:2px;font-size:1px;line-height:2px">x</div>', // ≤ 4px high
      '<p>Intro</p><table><tr><td bgcolor="#eeeeee" height="4">.</td></tr></table>',
      '<p>Set background: white in your CSS</p>', // "background:" in text, not in a style attribute
      '<p data-style="background:#ffffff">Intro</p>',
    ]) {
      block<'html'>(d, 3).html = ok;
      expect(codes(d), ok).toEqual([]);
    }
    for (const bad of [
      '<table><tr><td bgcolor="#f0f0f0" height="40"><span>Card text</span></td></tr></table>',
      '<div style="height:5px;background:#ffffff">Text</div>',
      '<div style="background:#ffffff"><div></div>Text after a child</div>',
      '<table><tr><td bgcolor=#ffffff>Unquoted</td></tr></table>',
    ]) {
      block<'html'>(d, 3).html = bad;
      expect(codes(d), bad).toEqual(['dark-html-own-bg']);
    }
  });

  it('PR #147 review: px / unitless divider heights only, zero-width characters, macOS screenshot names', () => {
    const d = clean();
    d.body.dark = { contentBackgroundColor: '#111111' };
    const html = (h: string) => ({ ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: h });
    push(d, html('<p>Intro</p>'));
    for (const bad of [
      '<table><tr><td bgcolor="#ffffff" height="1%">Card text</td></tr></table>', // m1: a percentage is not a divider height
      '<div style="background:#ffffff;height:1em">Card text</div>',
      '<div style="background:#ffffff;height:2vh">Card text</div>',
      '<table><tr><td bgcolor="#ffffff" height="100%">Card text</td></tr></table>',
    ]) {
      block<'html'>(d, 3).html = bad;
      expect(codes(d), bad).toEqual(['dark-html-own-bg']);
    }
    for (const ok of [
      '<table><tr><td bgcolor="#f0f0f0" height="2">x</td></tr></table>', // unitless
      '<table><tr><td bgcolor="#f0f0f0" style="height:3px">x</td></tr></table>', // (a height="3px" attribute is dropped by the sanitizer: digits / % only)
      '<div style="background:#f0f0f0;height:4px !important">x</div>',
      '<div style="background:#f0f0f0;height:0">x</div>',
      '<p>Intro</p><table><tr><td bgcolor="#f0f0f0">\u200B</td></tr></table>', // n1: zero-width characters only
      '<p>Intro</p><div style="background:#ffffff">&#8203;\uFEFF\u2060\u200D</div>',
    ]) {
      block<'html'>(d, 3).html = ok;
      expect(codes(d), ok).toEqual([]);
    }
    // n2: macOS names, older "Screen Shot … PM" and newer 24-hour / narrow-space forms
    for (const alt of ['Screen Shot 2024-01-02 at 3.04.05 PM', 'Screen Shot 2019-05-06 at 10.11.12 am', 'Screenshot 2024-01-02 at 3.04.05\u202FPM', 'Screenshot 2024-01-02 at 15.04.05', 'Screen Shot 2024-01-02 at 3.04.05 PM (2)']) {
      const e = clean();
      push(e, img({ alt, src: 'https://shop.test/a.png' }));
      expect(codes(e), alt).toEqual(['image-alt-filename']);
    }
    for (const alt of ['Screen Shot of the team at the PM meeting', 'Screenshot at 3 PM of our dashboard', 'Screenshot 2024 sales report']) {
      const e = clean();
      push(e, img({ alt, src: 'https://shop.test/a.png' }));
      expect(codes(e), alt).toEqual([]);
    }
  });
});

describe('auditDesign: the Gmail clip estimate counts loaded plugin blocks (issue #135)', () => {
  const pad = { top: 10, right: 20, bottom: 10, left: 20 };
  const plugin = (type: string, attrs: Record<string, unknown>, i: number) => ({ id: `p${i}`, type, padding: pad, attrs }) as unknown as Block;
  const cases: [string, BlockRegistry, Block[]][] = [
    ['mailcraft/social', defineBlocks([socialBlock]), [0, 1, 2].map((i) => plugin('mailcraft/social', {}, i))],
    ['mailcraft/menu', defineBlocks([menuBlock]), [0, 1, 2].map((i) => plugin('mailcraft/menu', {}, i))],
    ['acme/product-card', defineBlocks([productCard]), [0, 1].map((i) => plugin('acme/product-card', { name: 'Mug', price: '$12', image: 'https://img.test/m.png', href: 'https://shop.test/mug' }, i))],
  ];
  const sizeCodes = (d: Design, o: AuditOptions = {}) => codes(d, o).filter((c) => c.startsWith('size-'));
  const bytesOf = (d: Design, blocks?: BlockRegistry) => renderHtmlWithReport(d, blocks ? { blocks } : {}).bytes;
  /** A design whose export is just under `limit` without the plugins' output and just over it with them. */
  function nearLimit(extra: Block[], blocks: BlockRegistry, limit: number) {
    const d = clean();
    const filler = { ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: '' };
    push(d, filler);
    for (const b of extra) push(d, b);
    const pluginBytes = bytesOf(d, blocks) - bytesOf(d);
    const target = limit - Math.floor(pluginBytes / 2); // the size without plugins
    let n = target - bytesOf(d);
    for (let i = 0; i < 4; i++) { // short lines: wrapping long runs adds bytes, so converge on the target
      filler.html = `<p style="color:#111111">${'lorem ipsum '.repeat(Math.max(0, Math.floor(n / 12)))}${'a'.repeat(Math.max(0, n % 12))}</p>`;
      n -= bytesOf(d) - target;
    }
    return { d, pluginBytes };
  }

  for (const [name, blocks, extra] of cases) {
    it(`${name}: plugin bytes tip the estimate over nearClipBytes and over Gmail's limit`, () => {
      for (const [limit, code, below] of [[AUDIT_LIMITS.nearClipBytes, 'size-near-clip', []], [GMAIL_CLIP_BYTES, 'size-gmail-clip', ['size-near-clip']]] as const) {
        const { d, pluginBytes } = nearLimit(extra, blocks, limit);
        expect(pluginBytes, name).toBeGreaterThan(200);
        expect(bytesOf(d)).toBeLessThanOrEqual(limit);
        expect(bytesOf(d, blocks)).toBeGreaterThan(limit);
        // without the registry the plugin blocks are not exported, so they do not count (and are reported as unknown)
        expect(sizeCodes(d)).toEqual(below);
        // with it they are, like the export: over the limit
        expect(sizeCodes(d, { blocks })).toEqual([code]);
        // a registry given as renderOptions.blocks (what the host exports with) counts the same way
        expect(sizeCodes(d, { renderOptions: { blocks } })).toEqual([code]);
        const issue = auditDesign(d, { blocks }).find((i) => i.code === code)!;
        expect(issue.params.bytes).toBe(bytesOf(d, blocks));
      }
    });
  }

  it('well under the limit with plugins: no size issue; the estimate is the exported size, unloaded plugin types included', () => {
    const [, blocks, extra] = cases[0];
    const d = clean();
    for (const b of extra) push(d, b);
    expect(sizeCodes(d, { blocks })).toEqual([]);
    const { d: near } = nearLimit(extra, blocks, GMAIL_CLIP_BYTES);
    const before = bytesOf(near, blocks);
    push(near, plugin('acme/not-loaded', { body: 'x'.repeat(5000) }, 9));
    // an unloaded plugin's content is left out of the export (only its empty cell stays), and so of the estimate
    const exported = new TextEncoder().encode(renderHtml(near, { blocks })).length;
    expect(exported - before).toBeLessThan(300);
    expect(auditDesign(near, { blocks }).find((i) => i.code === 'size-gmail-clip')?.params.bytes).toBe(exported);
  });
});


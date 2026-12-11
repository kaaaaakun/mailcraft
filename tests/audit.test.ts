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
/**
 * The render matrix (tests/render-matrix.test.ts, examples/render-matrix.html): every starter template and pattern,
 * plus designs that use every block type, column layout and option the exporter has, each rendered in the variants
 * email clients care about. Pure data + renderHtml: no DOM.
 */
import { renderHtml, type RenderOptions } from '../../src/core/render';
import { createDesign, createRow } from '../../src/core/defaults';
import { defineBlocks } from '../../src/core/blocks/custom';
import { starterTemplates, createFromTemplate as fromTemplate, starterPatterns, type StarterTemplateOptions } from '../../src/templates';
import { productCard } from '../../examples/plugins/acme-product-card';
import { createSocialBlock, socialBlock } from '../../src/blocks/social';
import { videoBlock } from '../../src/blocks/video';
import type { Block, Design, Padding, Row } from '../../src/core/types';

function tpl(templateId: string, options?: StarterTemplateOptions): Design {
  const d = fromTemplate(templateId, options);
  if (!d) throw new Error(`no template ${templateId}`);
  return d;
}
const pad = (t = 0, r = t, b = t, l = r): Padding => ({ top: t, right: r, bottom: b, left: l });
let n = 0;
const id = (p: string) => `${p}${++n}`;

const PHOTO = 'https://cdn.example.com/photos/landscape-1200x600.jpg';
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function row(ratios: number[], cols: Block[][], extra: Partial<Row> = {}): Row {
  const r = createRow(ratios);
  r.padding = pad(16, 24);
  r.columns.forEach((c, i) => { c.blocks = cols[i] ?? []; });
  return { ...r, ...extra };
}
const text = (html: string, extra: Record<string, unknown> = {}): Block => ({ id: id('t'), type: 'text', html, color: '#1f2937', fontSize: 16, lineHeight: 1.5, align: 'left', padding: pad(8, 0), ...extra } as Block);
const heading = (t: string, level: 1 | 2 | 3): Block => ({ id: id('h'), type: 'heading', text: t, level, color: '#111827', fontSize: [0, 28, 22, 18][level], align: 'left', padding: pad(8, 0) } as Block);
const image = (src: string, extra: Record<string, unknown> = {}): Block => ({ id: id('i'), type: 'image', src, alt: 'A landscape', href: '', widthPercent: 100, align: 'center', padding: pad(0), ...extra } as Block);
const button = (label: string, href: string, extra: Record<string, unknown> = {}): Block => ({ id: id('b'), type: 'button', text: label, href, backgroundColor: '#1d4ed8', color: '#ffffff', borderRadius: 8, fontSize: 16, innerPaddingY: 12, innerPaddingX: 24, align: 'center', padding: pad(12, 0), ...extra } as Block);
const divider = (): Block => ({ id: id('d'), type: 'divider', color: '#e5e7eb', thickness: 1, padding: pad(12, 0) } as Block);
const spacer = (h: number): Block => ({ id: id('s'), type: 'spacer', height: h, padding: pad(0) } as Block);
const html = (markup: string): Block => ({ id: id('x'), type: 'html', html: markup, padding: pad(8, 0) } as Block);

/** Every built-in block, every column layout, links of every allowed kind, dark colors. */
export function allBlocksDesign(): Design {
  const d = createDesign();
  d.body.preheader = 'Every block type in one email.';
  d.body.dark = { backgroundColor: '#0b0d12', contentBackgroundColor: '#161a22', color: '#e5e7eb' };
  d.rows = [
    row([1], [[heading('Heading 1', 1), heading('Heading 2', 2), heading('Heading 3', 3),
      text('<p>Text with a <a href="https://example.com/a">link</a>, <a href="mailto:hi@example.com">mail</a>, <a href="tel:+81312345678">phone</a>, <a href="sms:+81312345678">SMS</a>, <a href="#top">anchor</a> and a <a href="{{unsubscribe_url}}">merge-tag link</a>.</p><ul><li>One</li><li>Two</li></ul><ol><li>First</li></ol><p><strong>Bold</strong>, <em>italic</em>, <u>underline</u>, <s>strike</s>, line<br>break.</p>'),
      image(PHOTO), image(PHOTO, { href: 'https://example.com/photo', widthPercent: 50, align: 'right' }), image(TINY_PNG, { alt: '', widthPercent: 10 }),
      button('Primary action', 'https://example.com/buy'), button('Mail us', 'mailto:hi@example.com', { align: 'left', borderRadius: 0 }), button('{{cta_label}}', '{{cta_url}}', { align: 'right', borderRadius: 24, dark: { backgroundColor: '#3b82f6', color: '#0b0d12' } }),
      divider(), spacer(24),
      html('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#fef3c7" style="padding:8px;background:#fef3c7;">Custom HTML block</td></tr></table>')]]),
    row([1, 1], [[image(PHOTO), text('<p>Left column</p>')], [image(PHOTO), button('Right', 'https://example.com/r')]], { backgroundColor: '#f9fafb', dark: { backgroundColor: '#1f2430' } }),
    row([1, 2], [[text('<p>1/3</p>')], [text('<p>2/3</p>')]]),
    row([2, 1], [[text('<p>2/3</p>')], [text('<p>1/3</p>')]], { stackOnMobile: false }),
    row([1, 1, 1], [[image(PHOTO, { href: 'https://example.com/1' })], [image(PHOTO)], [image(PHOTO)]]),
    row([1, 1, 1, 1], [[text('<p>A</p>')], [text('<p>B</p>')], [button('C', 'https://example.com/c')], [divider()]]),
    row([1], [[]]), // an empty row
  ];
  return d;
}

/** Japanese, right-to-left and a long newsletter: the size budget (Gmail clipping) under realistic content. */
export function rtlDesign(): Design {
  const d = allBlocksDesign();
  d.body.dir = 'rtl';
  d.body.lang = 'ar';
  return d;
}

export function longDesign(): Design {
  const d = tpl('newsletter');
  const base = d.rows.slice(1, -1);
  for (let i = 0; i < 4; i++) d.rows.splice(-1, 0, ...structuredClone(base));
  return d;
}

export function customBlockDesign(): Design {
  const d = createDesign();
  d.rows = [row([1], [[{ id: id('c'), type: 'acme/product-card', v: 2, padding: pad(8, 0), attrs: { image: PHOTO, name: 'Merino crew sweater', price: '$89.00', buttonText: 'Buy now', href: '{{shop_url}}' } } as Block]]),
    row([1, 1], [[{ id: id('c'), type: 'acme/product-card', v: 2, padding: pad(8, 0), attrs: { image: PHOTO, layout: 'side', showBadge: true } } as Block], [text('<p>Next to a plugin block.</p>')]])];
  return d;
}

/** The social block (ROADMAP 3-5): every service, a custom label, a merge-tag link, in a full and a half column. */
export function socialDesign(): Design {
  const d = createDesign();
  const links = [
    { service: 'x', url: 'https://x.com/example', label: '' }, { service: 'facebook', url: 'https://facebook.com/example', label: '' },
    { service: 'instagram', url: 'https://instagram.com/example', label: '' }, { service: 'linkedin', url: 'https://linkedin.com/company/example', label: '' },
    { service: 'youtube', url: 'https://youtube.com/@example', label: '' }, { service: 'tiktok', url: 'https://tiktok.com/@example', label: '' },
    { service: 'line', url: 'https://line.me/R/ti/p/@example', label: 'LINE 公式' }, { service: 'pinterest', url: 'https://pinterest.com/example', label: '' },
    { service: 'threads', url: 'https://threads.net/@example', label: '' }, { service: 'email', url: 'mailto:hello@example.com', label: '' },
    { service: 'website', url: '{{site_url}}', label: '' },
  ];
  d.rows = [row([1], [[{ id: id('s'), type: 'mailcraft/social', padding: pad(8, 0), attrs: { links } } as Block]]),
    row([1, 1], [[{ id: id('s'), type: 'mailcraft/social', padding: pad(8, 0), attrs: { links: links.slice(0, 4), align: 'left', shape: 'rounded', color: 'black', size: 24 } } as Block], [text('<p>Next to the social block.</p>')]])];
  return d;
}

/** The video block (ROADMAP 3-5): the three play prompts, full width and in a half column. */
export function videoDesign(): Design {
  const d = createDesign();
  const v = (attrs: Record<string, unknown>): Block => ({ id: id('v'), type: 'mailcraft/video', padding: pad(8, 0), attrs } as Block);
  const base = { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', thumbnail: PHOTO, alt: 'Autumn collection film', title: 'Behind the seams', duration: '3:12' };
  d.rows = [row([1], [[v(base)]]),
    row([1, 1], [[v({ ...base, play: 'caption', align: 'left' })], [v({ ...base, play: 'none', width: 80, title: '' })]])];
  return d;
}

/** Merge tags in every URL / label field, in the forms ESPs use (Liquid filters, Mailchimp, percent). */
export function mergeTagDesign(): Design {
  const d = createDesign();
  d.rows = [row([1], [[
    heading('Hi {{ first_name | default: "there" }}', 1),
    text('<p>Hello *|FNAME|*, see <a href="{{ account_url | default: \'https://example.com\' }}">your account</a>, <a href="*|ARCHIVE|*">archive</a>, <a href="%%view_url%%">view</a>, <a href="https://example.com/?u={{user_id}}&amp;s=1">tracked</a>.</p>'),
    image('{{hero_image_url}}', { href: '{{ hero_url }}' }),
    button('Shop {{ brand }}', '{{ shop_url | append: "?utm=x" }}'),
    button('*|CTA|*', '*|CTA_URL|*'),
  ]])];
  return d;
}

/** Author input that must not reach the output as-is (the renderer sanitizes it; trustedHtml is off). */
export function hostileDesign(): Design {
  const d = createDesign();
  d.rows = [row([1], [[
    text('<p style="position:absolute;display:flex;top:0">Styled</p><p><a href="javascript:alert(1)">js</a> <a href=" JaVaScRiPt:alert(1)">js2</a> <a href="vbscript:x">vb</a> <a href="data:text/html,x">data</a> <a href="//evil.example/">proto-relative</a></p><img src="data:image/svg+xml,&lt;svg/&gt;" alt="svg"><script>alert(1)</script>'),
    image('javascript:alert(1)'), image('data:image/svg+xml;base64,PHN2Zz4=', { href: 'javascript:alert(1)' }),
    button('Click', 'javascript:alert(1)'), button('Mail', 'vbscript:x'),
    html('<div style="display:grid;position:fixed"><a href="javascript:alert(1)">x</a><img src="x" onerror="alert(1)"><!--[if mso]><table><![endif]--></div><style>@import url(https://evil.example/x.css);</style>'),
  ]])];
  return d;
}

export interface MatrixCase {
  /** Stable id, e.g. "template/welcome/ja/light". */
  id: string;
  design: () => Design;
  options: RenderOptions;
}

const BLOCKS = defineBlocks([productCard]);
const SOCIAL = defineBlocks([socialBlock]);
const SOCIAL_ICONS = defineBlocks([createSocialBlock({ iconBaseUrl: 'https://cdn.example.com/social' })]);
const VIDEO = defineBlocks([videoBlock]);

export function matrixCases(): MatrixCase[] {
  const out: MatrixCase[] = [];
  for (const t of starterTemplates) {
    for (const locale of ['en', 'ja'] as const) {
      out.push({ id: `template/${t.id}/${locale}`, design: () => tpl(t.id, { locale }), options: { title: t.name[locale] } });
    }
    out.push({ id: `template/${t.id}/en/light-only`, design: () => tpl(t.id), options: { title: t.name.en, colorScheme: 'light only' } });
    out.push({ id: `template/${t.id}/en/minify`, design: () => tpl(t.id), options: { title: t.name.en, minify: true } });
  }
  for (const p of starterPatterns) {
    for (const locale of ['en', 'ja'] as const) {
      out.push({ id: `pattern/${p.id}/${locale}`, design: () => { const d = createDesign(); d.rows = p.create({ locale }); return d; }, options: { title: p.name[locale] } });
    }
  }
  out.push({ id: 'fixture/all-blocks', design: allBlocksDesign, options: { title: 'All blocks' } });
  out.push({ id: 'fixture/all-blocks/minify', design: allBlocksDesign, options: { title: 'All blocks', minify: true } });
  out.push({ id: 'fixture/all-blocks/light-only', design: allBlocksDesign, options: { title: 'All blocks', colorScheme: 'light only' } });
  out.push({ id: 'fixture/rtl', design: rtlDesign, options: { title: 'RTL' } });
  out.push({ id: 'fixture/long-newsletter', design: longDesign, options: { title: 'Long newsletter' } });
  out.push({ id: 'fixture/merge-tags', design: mergeTagDesign, options: { title: 'Merge tags' } });
  out.push({ id: 'fixture/hostile', design: hostileDesign, options: { title: 'Hostile input' } });
  out.push({ id: 'fixture/custom-block', design: customBlockDesign, options: { title: 'Custom block', blocks: BLOCKS } });
  out.push({ id: 'fixture/social', design: socialDesign, options: { title: 'Social links', blocks: SOCIAL } });
  out.push({ id: 'fixture/social/icons', design: socialDesign, options: { title: 'Social links (icons)', blocks: SOCIAL_ICONS } });
  out.push({ id: 'fixture/video', design: videoDesign, options: { title: 'Video', blocks: VIDEO } });
  return out;
}

export const renderCase = (c: MatrixCase): string => renderHtml(c.design(), c.options);

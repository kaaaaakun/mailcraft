import { describe, expect, it } from 'vitest';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { createSampleDesign } from '../src/templates/sample';
import { GMAIL_CLIP_BYTES, renderHtml, renderHtmlWithReport } from '../src/core/render';
import { utf8Bytes } from '../src/core/render/report';
import { designJsonSchema } from '../src/core/schema';
import { normalizeDesign, validateDesign } from '../src/core/validate';
import type { Block, Design } from '../src/core/types';
import { assertSafe } from './helpers/assertSafe';
import { HOSTILE } from './helpers/hostile';
import { htmlProblems } from './helpers/htmlCheck';

/** The sample design without its dark-mode colors (the sample template ships with them). */
const sampleNoDark = (): Design => JSON.parse(JSON.stringify(createSampleDesign(), (k, v) => (k === 'dark' ? undefined : v)));

const withBlock = (b: Block): Design => {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push(b);
  d.rows.push(r);
  return d;
};

describe('dark mode (2-5)', () => {
  it('without dark colors: color-scheme "light", no dark rules, no dark classes', () => {
    const html = renderHtml(sampleNoDark());
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html).toContain('<meta name="supported-color-schemes" content="light">');
    expect(html).not.toContain('prefers-color-scheme');
    expect(html).not.toContain('mc-dk');
  });

  it('with dark colors: "light dark", @media + Outlook.com [data-ogsc]/[data-ogsb] overrides on generated classes', () => {
    const d = sampleNoDark();
    d.body.dark = { backgroundColor: '#000000', contentBackgroundColor: '#111111' };
    d.rows[1].dark = { backgroundColor: '#0f1a33' };
    const h = d.rows[2].columns[0].blocks[0] as Extract<Block, { type: 'text' }>;
    h.dark = { color: '#eeeeee' };
    const html = renderHtml(d);
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain(':root{color-scheme:light dark;supported-color-schemes:light dark;}');
    expect(html).toContain('@media (prefers-color-scheme:dark){');
    expect(html).toContain('.mc-dk0{background-color:#000000 !important;}');
    expect(html).toContain('[data-ogsb] .mc-dk0{background-color:#000000 !important;}');
    // (class numbers moved: a block with a light-mode color and no dark one now gets a derived dark color, autoDarkText)
    expect(html).toContain('[data-ogsc] .mc-dk4{color:#eeeeee !important;}');
    expect(html).toContain('<body class="mc-dk0"');
    expect(html).toContain('class="mc-container mc-dk1"');
    expect(html).toContain('<div class="mc-font mc-dk4" style="font-size:17px;');
    expect(htmlProblems(html)).toEqual([]);
  });

  it('button / divider dark colors', () => {
    const b = createBlock('button') as Extract<Block, { type: 'button' }>;
    b.dark = { backgroundColor: '#8ab4ff', color: '#000000' };
    const html = renderHtml(withBlock(b), { colorScheme: 'light dark' });
    expect(html).toContain('<td class="mc-dk0" align="center" bgcolor=');
    expect(html).toContain('<a class="mc-dk1" href=');
    const dv = createBlock('divider') as Extract<Block, { type: 'divider' }>;
    dv.dark = { color: '#333333' };
    expect(renderHtml(withBlock(dv), { colorScheme: 'light dark' })).toContain('.mc-dk0{border-color:#333333 !important;}');
  });

  it('auto: block-level dark colors alone do not declare dark support (uncolored text would turn white on white)', () => {
    const b = createBlock('button') as Extract<Block, { type: 'button' }>;
    b.dark = { backgroundColor: '#8ab4ff' };
    const html = renderHtml(withBlock(b));
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html).not.toContain('prefers-color-scheme');
    expect(html).not.toContain('mc-dk');
    expect(html).not.toContain('mc-wrap');
  });

  it('declaring "light dark" pins the light default text and link colors on the wrapper', () => {
    const d = createDesign();
    d.body.dark = { contentBackgroundColor: '#111111' };
    for (const html of [renderHtml(d), renderHtml(createDesign(), { colorScheme: 'light dark' })]) {
      expect(html).toContain('<meta name="color-scheme" content="light dark">');
      expect(html).toMatch(/<div role="article"[^>]* class="mc-wrap(?: mc-dk\d+)?" style="color:#000000;">/);
      expect(html).toContain('.mc-wrap a{color:#0000ee;}');
    }
  });

  // Issue #23: with a dark content area in dark mode, uncolored text (Custom HTML) must not stay #000000.
  const wrapDark = (html: string) => {
    const cls = /<div role="article"[^>]* class="mc-wrap (mc-dk\d+)" style="color:#000000;">/.exec(html)?.[1];
    return cls ? /\.(mc-dk\d+)\{color:([^ ;]+) !important;\}/g.exec(html.slice(html.indexOf(`.${cls}{`)))?.[2] ?? null : null;
  };
  const withHtml = (d: Design) => {
    const r = createRow();
    r.columns[0].blocks.push({ ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: '<p>x <a href="https://e.com">y</a></p>' });
    d.rows = [r];
    return d;
  };
  it('dark content area: the wrapper text / link defaults switch to light colors in dark mode (issue #23)', () => {
    const d = withHtml(createDesign());
    d.body.dark = { contentBackgroundColor: '#111111' };
    let html = renderHtml(d);
    expect(wrapDark(html)).toBe('#ffffff');
    expect(html).toMatch(/\[data-ogsc\] \.mc-dk\d+\{color:#ffffff !important;\}/);
    expect(html).toContain('@media (prefers-color-scheme:dark){.mc-wrap a{color:#8ab4f8;}}');
    expect(html).toContain('[data-ogsc] .mc-wrap a{color:#8ab4f8;}');
    // body.dark.color overrides the default
    d.body.dark.color = '#e5e5e5';
    expect(wrapDark(renderHtml(d))).toBe('#e5e5e5');
    // dark page showing through a transparent content background
    const t = withHtml(createDesign());
    t.body.contentBackgroundColor = 'transparent';
    t.body.dark = { backgroundColor: '#000000' };
    expect(wrapDark(renderHtml(t))).toBe('#ffffff');
  });

  it('light content area in dark mode (dark page only, or forced "light dark"): wrapper stays #000000', () => {
    const d = createDesign();
    d.body.dark = { backgroundColor: '#000000' }; // white content card on a dark page
    for (const html of [renderHtml(d), renderHtml(createDesign(), { colorScheme: 'light dark' })]) {
      expect(html).toMatch(/<div role="article"[^>]* class="mc-wrap" style="color:#000000;">/);
      expect(html).not.toContain('#8ab4f8');
    }
    // "light only" with a dark content background: no override at all
    const l = createDesign();
    l.body.dark = { contentBackgroundColor: '#111111', color: '#eeeeee' };
    expect(renderHtml(l, { colorScheme: 'light only' })).not.toMatch(/mc-wrap|#ffffff !important|#eeeeee|#8ab4f8/);
  });

  it('"light" / "light only" suppress every dark override, even with body dark colors', () => {
    const d = createSampleDesign();
    d.body.dark = { backgroundColor: '#000000', contentBackgroundColor: '#111111' };
    d.rows[1].dark = { backgroundColor: '#0f1a33' };
    for (const colorScheme of ['light', 'light only'] as const) {
      const html = renderHtml(d, { colorScheme });
      expect(html).toContain(`<meta name="color-scheme" content="${colorScheme}">`);
      expect(html).not.toContain('prefers-color-scheme');
      expect(html).not.toContain('data-ogs');
      expect(html).not.toContain('mc-dk');
    }
  });

  it('normalizer keeps valid dark colors, drops invalid ones, and leaves designs without them unchanged', () => {
    const d = sampleNoDark();
    expect(JSON.stringify(normalizeDesign(d))).not.toContain('"dark"');
    expect(JSON.stringify(normalizeDesign(createSampleDesign()))).toContain('"dark"'); // the sample's own dark colors are kept
    const t = createBlock('text') as Extract<Block, { type: 'text' }>;
    (t as any).dark = { color: 'red;}</style><script>', backgroundColor: '#fff' };
    const r = validateDesign(withBlock(t));
    expect(r.errors.map((e) => e.path)).toContain('rows[0].columns[0].blocks[0].dark.color');
    // (a text block has no dark background here: kept as a setting of a newer version, NFR-1, and never rendered)
    expect((r.design!.rows[0].columns[0].blocks[0] as any).dark).toEqual({ backgroundColor: '#fff' });
    (t as any).dark = { color: '#abc' };
    expect((normalizeDesign(withBlock(t)).rows[0].columns[0].blocks[0] as any).dark).toEqual({ color: '#abc' });
  });

  it('hostile dark values never reach the output', () => {
    for (const v of HOSTILE) {
      const t = createBlock('heading') as any;
      t.dark = { color: v };
      const d: any = withBlock(t);
      d.body.dark = { backgroundColor: v, contentBackgroundColor: v };
      d.rows[0].dark = v;
      const html = renderHtml(d);
      assertSafe(html, `dark=${JSON.stringify(v)}`);
      expect(htmlProblems(html)).toEqual([]);
    }
  });

  it('schema documents the dark fields', () => {
    expect(JSON.stringify(designJsonSchema)).toContain('"dark"');
  });
});

describe('export options (2-6)', () => {
  it('lang: option > design.body.lang > "en"; invalid values fall back', () => {
    const d = createDesign();
    expect(renderHtml(d)).toContain('<html lang="en" dir="ltr"');
    d.body.lang = 'ja';
    expect(renderHtml(d)).toContain('<html lang="ja" dir="ltr"');
    expect(renderHtml(d, { lang: 'pt-BR' })).toContain('<html lang="pt-BR"');
    expect(renderHtml(d, { lang: '"><script>' })).toContain('<html lang="ja"');
    expect(renderHtml(d, { lang: 'pt-BR' })).toContain('<div role="article" aria-roledescription="email" lang="pt-BR" dir="ltr">');
  });

  it('design lang / dir are validated by the normalizer', () => {
    const r = validateDesign({ rows: [], body: { lang: 'en"x', dir: 'sideways' } });
    expect(r.errors.map((e) => e.path)).toEqual(['body.lang', 'body.dir']);
    // same acceptance rule as the JSON Schema: '' is invalid, padded values are trimmed but reported
    expect(validateDesign({ rows: [], body: { lang: '' } }).errors.map((e) => e.path)).toEqual(['body.lang']);
    const padded = validateDesign({ rows: [], body: { lang: ' ja ' } });
    expect(padded.errors.map((e) => e.message)).toEqual(['surrounding whitespace removed']);
    expect(padded.design!.body.lang).toBe('ja');
    expect(r.design!.body.lang).toBeUndefined();
    expect(normalizeDesign({ rows: [], body: { lang: 'ar', dir: 'rtl' } }).body).toMatchObject({ lang: 'ar', dir: 'rtl' });
  });

  it('dir: rtl on <html> and the wrapper', () => {
    const html = renderHtml(createDesign(), { dir: 'rtl', lang: 'ar' });
    expect(html).toContain('<html lang="ar" dir="rtl"');
    expect(html).toContain('lang="ar" dir="rtl">');
    expect(renderHtml(createDesign(), { dir: 'evil' as any })).toContain('dir="ltr"');
  });

  it('title goes to <title> and the wrapper aria-label, escaped', () => {
    const html = renderHtml(createDesign(), { title: 'A "b" <c>' });
    expect(html).toContain('<title>A &quot;b&quot; &lt;c&gt;</title>');
    expect(html).toContain('aria-label="A &quot;b&quot; &lt;c&gt;"');
  });

  it('preheader option overrides the design preheader (escaped)', () => {
    const d = createSampleDesign();
    const html = renderHtml(d, { preheader: 'Hi <b>' });
    expect(html).toContain('mso-hide:all;">Hi &lt;b&gt;&zwnj;');
    expect(html).not.toContain(d.body.preheader);
    expect(renderHtml(d, { preheader: '' })).not.toContain('mso-hide:all;">');
  });

  it('colorScheme option', () => {
    expect(renderHtml(createDesign(), { colorScheme: 'light only' })).toContain('<meta name="color-scheme" content="light only">');
    expect(renderHtml(createDesign(), { colorScheme: 'light dark' })).toContain('<meta name="color-scheme" content="light dark">');
    expect(renderHtml(createDesign(), { colorScheme: 'x}' as any })).toContain('<meta name="color-scheme" content="light">');
  });

  it('minify removes only the renderer\'s own newlines and keeps user content', () => {
    const d = createSampleDesign();
    const t = createBlock('html') as Extract<Block, { type: 'html' }>;
    t.html = '<pre>line1\nline2</pre>';
    d.rows[0].columns[0].blocks.push(t);
    const min = renderHtml(d, { minify: true });
    const full = renderHtml(d);
    expect(min.length).toBeLessThan(full.length);
    expect(min).toContain('<pre>line1\nline2</pre>');
    expect(min.split('\n').length).toBe(2);
    expect(htmlProblems(min)).toEqual([]);
    expect(min.replace(/\s+/g, '')).toBe(full.replace(/\s+/g, ''));
  });

  it('headHtml is appended to <head> verbatim (trusted option)', () => {
    const html = renderHtml(createDesign(), { headHtml: '<link rel="stylesheet" href="https://f.test/a.css">' });
    expect(html).toMatch(/<link rel="stylesheet" href="https:\/\/f\.test\/a\.css">\n<\/head>/);
  });

  it('renderHtmlWithReport: size + Gmail clipping warning', () => {
    const ok = renderHtmlWithReport(createSampleDesign());
    expect(ok.bytes).toBe(utf8Bytes(ok.html));
    expect(ok.bytes).toBe(new TextEncoder().encode(ok.html).length);
    expect(ok.warnings).toEqual([]);
    const d = createDesign();
    const t = createBlock('html') as Extract<Block, { type: 'html' }>;
    t.html = `<p>${'あ'.repeat(40000)}</p>`;
    d.rows.push(createRow([1]));
    d.rows[0].columns[0].blocks.push(t);
    const big = renderHtmlWithReport(d);
    expect(big.bytes).toBeGreaterThan(GMAIL_CLIP_BYTES);
    expect(big.warnings.map((w) => w.code)).toEqual(['gmail-clip']);
  });

  it('utf8Bytes counts surrogate pairs as 4 bytes', () => {
    expect(utf8Bytes('aéあ\u{1f600}')).toBe(1 + 2 + 3 + 4);
  });
});

/**
 * Issue #23 / PR #54 review: dark-mode defaults for text and links WITHOUT their own color (Custom HTML).
 *
 * `darkView` resolves the exported HTML the way a client in dark mode does, for the markup renderHtml generates:
 * the rules inside `@media (prefers-color-scheme:dark)` apply, `!important` class colors beat inline ones, the nearest
 * ancestor with a color wins (inheritance), and among `.x a` link rules of equal specificity the last matching one in
 * source order wins. The real-browser equivalent (Chromium) is in the PR description; this keeps it in CI.
 */
import { describe, expect, it } from 'vitest';
import { contrastRatio, parseColorAlpha } from '../src/core/color';
import { autoDarkText } from '../src/core/render/dark';
import { htmlProblems } from './helpers/htmlCheck';
import { createBlock, createDesign, createRow } from '../src/core/defaults';
import { renderHtml } from '../src/core/render';
import { auditDesign } from '../src/core/audit';
import type { Block, BlockType, Design } from '../src/core/types';

interface View { text: string; link: string; bg: string }
function darkView(html: string, marker: string, dark = true): View {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  const media = dark ? (/@media \(prefers-color-scheme:dark\)\{([\s\S]*?\})\s*\}/.exec(css.replace(/@media \(prefers-color-scheme:dark\)\{\.mc-wrap a\{[^}]*\}\}/, ''))?.[1] ?? '') : '';
  // class -> !important color / background (dark media only)
  const clsColor = new Map<string, string>();
  const clsBg = new Map<string, string>();
  for (const m of media.matchAll(/\.(mc-dk\d+)\{([^}]*)\}/g)) {
    const c = /(?:^|;)color:([^ ;]+) !important/.exec(m[2]);
    const b = /background-color:([^ ;]+) !important/.exec(m[2]);
    if (c) clsColor.set(m[1], c[1]);
    if (b) clsBg.set(m[1], b[1]);
  }
  // link rules in source order: [class, color] (the [data-ogsc] twins are Outlook.com's, not prefers-color-scheme)
  const linkRules: [string, string][] = [];
  const linkCss = dark ? css : css.replace(/@media \(prefers-color-scheme:dark\)\{[\s\S]*?\}\s*\}/g, '');
  for (const m of linkCss.matchAll(/(?<!\] )\.(mc-wrap|mc-dk\d+) a\{color:([^;]+);\}/g)) linkRules.push([m[1], m[2]]);
  // marker: text of a <p> (its first <a> is the link), or `img:<alt>` (alt text; inside an image link it takes the link color)
  const img = marker.startsWith('img:') ? doc.querySelector(`img[alt="${marker.slice(4)}"]`) : null;
  const p = img ?? [...doc.querySelectorAll('p')].find((x) => x.textContent?.includes(marker))!;
  const a = img ? img.closest('a') : p.querySelector('a');
  const chain = (el: Element | null) => { const out: Element[] = []; for (; el; el = el.parentElement) out.push(el); return out; };
  const inline = (el: Element, prop: string) => new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i').exec(el.getAttribute('style') ?? '')?.[1].trim();
  let text = '#000000';
  for (const el of chain(p)) {
    const c = [...el.classList].map((k) => clsColor.get(k)).find(Boolean) ?? inline(el, 'color');
    if (c) { text = c; break; }
  }
  let bg = '#ffffff';
  for (const el of chain(p)) {
    const c = [...el.classList].map((k) => clsBg.get(k)).find(Boolean) ?? inline(el, 'background-color') ?? (el.getAttribute('bgcolor') || undefined);
    if (c && !/^transparent$/i.test(c)) { bg = c; break; }
  }
  let link = '#0000ee';
  if (a) {
    const anc = chain(a);
    for (const [cls, color] of linkRules) if (anc.some((el) => el.classList.contains(cls))) link = color;
    link = inline(a, 'color') ?? link;
  }
  if (img && a) text = link; // alt text inside a link
  return { text, link, bg };
}

const MARK = 'Uncolored custom html';
function design(body: Partial<Design['body']>, row: Partial<Design['rows'][number]> = {}): Design {
  const d = createDesign();
  d.body = { ...d.body, ...body };
  const r = { ...createRow(), ...row };
  r.columns[0].blocks.push({ ...(createBlock('html') as Extract<Block, { type: 'html' }>), html: `<p>${MARK} <a href="https://e.com/x">link</a></p>` });
  d.rows = [r];
  return d;
}
const ratios = (v: View) => ({ text: +contrastRatio(v.text, v.bg).toFixed(2), link: +contrastRatio(v.link, v.bg).toFixed(2) });
const uncolored = (d: Design) => auditDesign(d).filter((i) => i.code === 'dark-html-uncolored');

describe('dark-mode defaults for uncolored Custom HTML (issue #23)', () => {
  // Readable on main and must stay readable (PR #54 review, major 1): decided by the painted luminance, not by presence.
  const keepLight: [string, Design][] = [
    ['dark.contentBackgroundColor set to a light #f5f5f5', design({ dark: { contentBackgroundColor: '#f5f5f5' } })],
    ['transparent content over a light dark-page #eeeeee', design({ contentBackgroundColor: 'transparent', dark: { backgroundColor: '#eeeeee' } })],
    ['white row (no row dark) inside dark content #111111', design({ dark: { contentBackgroundColor: '#111111' } }, { backgroundColor: '#ffffff' })],
    ['row dark.backgroundColor #eeeeee inside dark content #111111', design({ dark: { contentBackgroundColor: '#111111' } }, { dark: { backgroundColor: '#eeeeee' } })],
  ];
  for (const [name, d] of keepLight) {
    it(`light area stays dark-on-light: ${name}`, () => {
      const v = darkView(renderHtml(d), MARK);
      expect(v.text).toBe('#000000');
      expect(v.link).toBe('#0000ee');
      const r = ratios(v);
      expect(r.text, JSON.stringify(v)).toBeGreaterThanOrEqual(4.5);
      expect(r.link, JSON.stringify(v)).toBeGreaterThanOrEqual(4.5);
      expect(uncolored(d)).toEqual([]);
    });
  }

  const goDark: [string, Design, string][] = [
    ['dark content #111111', design({ dark: { contentBackgroundColor: '#111111' } }), '#ffffff'],
    ['body.dark.color #dddddd on dark content', design({ dark: { contentBackgroundColor: '#111111', color: '#dddddd' } }), '#dddddd'],
    ['transparent content over a dark page #000000', design({ contentBackgroundColor: 'transparent', dark: { backgroundColor: '#000000' } }), '#ffffff'],
    ['dark row #222222 on a white card (page-only dark)', design({ dark: { backgroundColor: '#000000' } }, { dark: { backgroundColor: '#222222' } }), '#ffffff'],
    ['dark row in light content with body.dark.color', design({ dark: { backgroundColor: '#000000', color: '#eeeeee' } }, { dark: { backgroundColor: '#1a1a1a' } }), '#eeeeee'],
  ];
  for (const [name, d, text] of goDark) {
    it(`dark area gets light defaults: ${name}`, () => {
      const v = darkView(renderHtml(d), MARK);
      expect(v.text).toBe(text);
      expect(v.link).toBe('#8ab4f8');
      const r = ratios(v);
      expect(r.text, JSON.stringify(v)).toBeGreaterThanOrEqual(4.5);
      expect(r.link, JSON.stringify(v)).toBeGreaterThanOrEqual(4.5);
      expect(uncolored(d)).toEqual([]);
    });
  }

  it('light mode is untouched by all of the above', () => {
    for (const [, d] of [...keepLight, ...goDark]) {
      const v = darkView(renderHtml(d), MARK, false);
      expect([v.text, v.link]).toEqual(['#000000', '#0000ee']);
    }
  });

  it('a too-dark body.dark.color is still reported, with the measured contrast', () => {
    const d = design({ dark: { contentBackgroundColor: '#111111', color: '#333333' } });
    expect(darkView(renderHtml(d), MARK).text).toBe('#333333');
    expect(uncolored(d).map((i) => i.params)).toEqual([{ fg: '#333333', bg: '#111111', ratio: 1.49 }]);
  });
});

describe('dark-mode defaults only where something inherits them (issue #59)', () => {
  const block = <T extends BlockType>(type: T, o: Partial<Extract<Block, { type: T }>> = {}) => ({ ...(createBlock(type) as Extract<Block, { type: T }>), ...o });
  const rowOf = (blocks: Block[], dark?: string, bg = '') => ({ ...createRow(), backgroundColor: bg, ...(dark ? { dark: { backgroundColor: dark } } : {}), columns: [{ ...createRow().columns[0], blocks }] });
  // prefers-color-scheme rules only (the [data-ogsc] twins mirror them)
  const colorRules = (html: string) => html.match(/(?<!\] )(?:\.mc-dk\d+\{color:[^}]*\}|\.mc-dk\d+ a\{[^}]*\}|\.mc-wrap a\{color:#8ab4f8;\})/g) ?? [];

  it('a dark row of colored blocks (text / heading / button, links with a color) gets no text / link defaults', () => {
    const d = createDesign();
    // the review's example: forced "light dark", no body.dark, a red hero row
    d.rows = [rowOf([block('heading'), block('text', { html: '<p>Sale <a href="https://e.com" style="color:#fff">now</a></p>' }), block('button')], undefined, '#be123c')];
    const html = renderHtml(d, { colorScheme: 'light dark' });
    expect(colorRules(html)).toEqual([]);
    // the same with dark content and a light row
    const e = createDesign();
    e.body.dark = { contentBackgroundColor: '#111111' };
    e.rows = [rowOf([block('heading'), block('text')], '#eeeeee')];
    expect(colorRules(renderHtml(e))).toEqual([]);
  });

  it('a link without a color in rich text: link defaults only; Custom HTML: text + link', () => {
    const d = createDesign();
    d.rows = [rowOf([block('text', { html: '<p>See <a href="https://e.com">this</a></p>' })], undefined, '#be123c')];
    let rules = colorRules(renderHtml(d, { colorScheme: 'light dark' }));
    expect(rules).toEqual(['.mc-dk0 a{color:#8ab4f8;}']);
    d.rows = [rowOf([block('html', { html: '<p>Hi</p>' })], undefined, '#be123c')];
    rules = colorRules(renderHtml(d, { colorScheme: 'light dark' }));
    expect(rules).toEqual(['.mc-dk0{color:#ffffff !important;}', '.mc-dk0 a{color:#8ab4f8;}']);
    expect(darkView(renderHtml(d, { colorScheme: 'light dark' }), 'Hi').text).toBe('#ffffff');
  });

  it('wrapper: no defaults without Custom HTML or uncolored links anywhere (output as before #54)', () => {
    const d = createDesign();
    d.body.dark = { contentBackgroundColor: '#111111' };
    d.rows = [rowOf([block('text', { html: '<p><a href="https://e.com" style="color:inherit">x</a></p>' })])];
    const html = renderHtml(d);
    // the block's own (light-mode) color gets a readable dark one (autoDarkText, #107); the wrapper gets no defaults
    expect(colorRules(html)).toEqual(['.mc-dk1{color:#ffffff !important;}']);
    expect(html).toMatch(/class="mc-wrap" style="color:#000000;"/);
  });
});

describe('image alt text and sanitized link colors (PR #60 review)', () => {
  const imageDesign = (body: Partial<Design['body']>, row: Partial<Design['rows'][number]> = {}, href = '') => {
    const d = createDesign();
    d.body = { ...d.body, ...body };
    const r = { ...createRow(), ...row };
    r.columns[0].blocks.push({ ...(createBlock('image') as Extract<Block, { type: 'image' }>), src: 'https://cdn.example.org/a.png', alt: 'ALT TEXT', href });
    d.rows = [r];
    return d;
  };
  const cases: [string, Design, string][] = [
    ['alt on dark content #111111', imageDesign({ dark: { contentBackgroundColor: '#111111' } }), '#ffffff'],
    ['alt on a dark row #222222 in a white card', imageDesign({ dark: { backgroundColor: '#000000' } }, { dark: { backgroundColor: '#222222' } }), '#ffffff'],
    ['linked image alt on dark content', imageDesign({ dark: { contentBackgroundColor: '#111111' } }, {}, 'https://e.com/p'), '#8ab4f8'],
    ['alt on a light row in dark content', imageDesign({ dark: { contentBackgroundColor: '#111111' } }, { dark: { backgroundColor: '#eeeeee' } }), '#000000'],
  ];
  for (const [name, d, color] of cases) {
    it(`image alt text (images blocked) stays readable: ${name}`, () => {
      const v = darkView(renderHtml(d), 'img:ALT TEXT');
      expect(v.text).toBe(color);
      expect(contrastRatio(v.text, v.bg), JSON.stringify(v)).toBeGreaterThanOrEqual(4.5);
      expect(darkView(renderHtml(d), 'img:ALT TEXT', false).text).toBe(d.rows[0].columns[0].blocks[0].type === 'image' && (d.rows[0].columns[0].blocks[0] as { href: string }).href ? '#0000ee' : '#000000');
    });
  }
  it('an image without alt adds nothing', () => {
    const d = imageDesign({ dark: { contentBackgroundColor: '#111111' } });
    (d.rows[0].columns[0].blocks[0] as { alt: string }).alt = '';
    expect(renderHtml(d)).not.toMatch(/mc-dk\d+\{color:|8ab4f8/);
  });
  for (const style of ['color:var(--brand)', 'color:currentColor', 'color: VAR(--x) ']) {
    it(`a link whose color the sanitizer drops (${style}) gets the dark link default`, () => {
      const d = createDesign();
      d.body.dark = { contentBackgroundColor: '#111111' };
      const r = createRow();
      r.columns[0].blocks.push({ ...(createBlock('text') as Extract<Block, { type: 'text' }>), html: `<p>${MARK} <a href="https://e.com" style="${style}">x</a></p>` });
      d.rows = [r];
      const v = darkView(renderHtml(d), MARK);
      expect(v.link).toBe('#8ab4f8');
      expect(contrastRatio(v.link, v.bg)).toBeGreaterThanOrEqual(4.5);
    });
  }
  it('every registered block declares inheritsColor (a new block type cannot be missed)', async () => {
    const { blockDefs } = await import('../src/core/blocks/registry');
    for (const def of blockDefs()) expect(typeof def.inheritsColor, def.type).toBe('function');
  });
});


describe('derived dark text colors for blocks with a light-mode color only (autoDarkText, #107)', () => {
  const block = <T extends BlockType>(type: T, o: Partial<Extract<Block, { type: T }>> = {}) => ({ ...(createBlock(type) as Extract<Block, { type: T }>), ...o });
  const rowOf = (blocks: Block[]) => ({ ...createRow(), columns: [{ ...createRow().columns[0], blocks }] });
  const bd = (light: string, dark: string) => [parseColorAlpha(light)!, parseColorAlpha(dark)!] as const;
  it('only where dark mode darkens the background and the light color fails AA there; never worse than before', () => {
    const body = { ...createDesign().body };
    const [l, dk] = bd('#ffffff', '#161a22');
    expect(autoDarkText(body, '#1f2937', l, dk, false)).toBe('#ffffff');
    expect(autoDarkText({ ...body, dark: { color: '#e5e7eb' } }, '#1f2937', l, dk, false)).toBe('#e5e7eb');
    expect(autoDarkText(body, '#1f2937', l, l, false)).toBeUndefined(); // dark mode changes nothing here
    expect(autoDarkText(body, '#9ca3af', l, dk, false)).toBeUndefined(); // already readable on the dark background
    expect(autoDarkText(body, '#6b7280', l, dk, true)).toBeUndefined(); // 3.5:1 is enough for large text
    expect(autoDarkText(body, '#6b7280', l, dk, false)).toBe('#ffffff');
    const [, card] = bd('#ffffff', '#f5f5f5'); // a light card in dark mode: dark text stays
    expect(autoDarkText(body, '#1f2937', l, card, false)).toBeUndefined();
    expect(autoDarkText({ ...body, dark: { color: '#151515' } }, '#333333', l, bd('#fff', '#111111')[1], false)).toBeUndefined(); // derived is worse
  });
  it('in the export: a class with the derived color; none with colorScheme "light"; an own dark color wins', () => {
    const d = createDesign();
    d.body.dark = { contentBackgroundColor: '#161a22' };
    d.rows = [rowOf([block('heading', { text: 'Hi', color: '#111827' }), block('text', { html: '<p>Body</p>', color: '#374151' })])];
    const headingDark = (h: string) => { const c = /<h1 class="mc-font (mc-dk\d+)"/.exec(h)?.[1]; return c ? /\.(?:\S+)\{color:(#\w+) !important;\}/.exec(h.slice(h.indexOf(`.${c}{`)))?.[1] : undefined; };
    let html = renderHtml(d);
    expect(headingDark(html)).toBe('#ffffff');
    expect(darkView(html, 'Body').text).toBe('#ffffff');
    expect(renderHtml(d, { colorScheme: 'light' })).not.toContain('mc-dk');
    (d.rows[0].columns[0].blocks[0] as Extract<Block, { type: 'heading' }>).dark = { color: '#fde68a' };
    html = renderHtml(d);
    expect(headingDark(html)).toBe('#fde68a');
    expect(darkView(html, 'Body').text).toBe('#ffffff');
    expect(htmlProblems(html)).toEqual([]);
  });
});

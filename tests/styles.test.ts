import { afterEach, describe, expect, it } from 'vitest';
import { auditDesign, createBlock, createDesign, createEditor, createRow, renderHtml, validateDesign, type Block, type Design, type EditorInstance } from '../src';
import { EditorStore } from '../src/core/store';
import { applyStyles, webFontLinks, webFontUrl, withoutWebFonts } from '../src/core/styles';
import type { DesignStyles } from '../src/core/types';
import { renderPanel } from '../src/editor/panel';
import { createI18n } from '../src/i18n';

const withStyles = (styles: unknown, more: (d: Design) => void = () => {}): Design => {
  const d = createDesign();
  if (styles !== undefined) d.body.styles = styles as DesignStyles; // (raw input: validation is under test)
  const row = createRow([1]);
  row.columns[0].blocks.push(createBlock('text'), createBlock('heading'), createBlock('button'), { ...createBlock('html'), html: '<p>Plain custom HTML</p>' } as Block);
  d.rows.push(row);
  more(d);
  return d;
};
const stylesOfNormalized = (raw: unknown) => validateDesign(withStyles(raw)).design!.body.styles;

describe('global styles: normalize', () => {
  it('keeps valid values, drops invalid ones with an error, and leaves designs without styles unchanged', () => {
    const d = createDesign();
    expect(validateDesign(d).design!.body).not.toHaveProperty('styles');
    const raw = {
      palette: [{ name: '  Navy  blue ', color: '#1e3a5f' }, { name: 'bad', color: 'red;}body{x' }, { color: 'rgb(1,2,3)' }],
      text: { color: '#333', fontSize: '18', lineHeight: 9 },
      heading: { color: 'expression(alert(1))' },
      button: { backgroundColor: '#ff6b5a', color: '#fff', borderRadius: 20 },
      fonts: [{ family: 'Inter', url: 'https://fonts.googleapis.com/css2?family=Inter&display=swap' }, { family: 'Evil;}', url: 'https://fonts.googleapis.com/x' }, { family: 'X', url: 'http://fonts.googleapis.com/x' }, { family: 'Y', url: 'javascript:alert(1)' }],
    };
    const r = validateDesign(withStyles(raw));
    const s = r.design!.body.styles;
    expect(s).toEqual({
      palette: [{ name: 'Navy blue', color: '#1e3a5f' }, { name: '', color: 'rgb(1,2,3)' }],
      text: { color: '#333', fontSize: 18, lineHeight: 4 },
      button: { backgroundColor: '#ff6b5a', color: '#fff', borderRadius: 20 },
      fonts: [{ family: 'Inter', url: 'https://fonts.googleapis.com/css2?family=Inter&display=swap' }],
    });
    expect(r.errors.map((e) => e.path)).toEqual(expect.arrayContaining(['body.styles.palette[1]', 'body.styles.text.lineHeight', 'body.styles.heading.color', 'body.styles.fonts[1]', 'body.styles.fonts[2]', 'body.styles.fonts[3]']));
    expect(stylesOfNormalized('nope')).toBeUndefined();
    expect(stylesOfNormalized({ palette: [], text: {} })).toBeUndefined();
  });
});

describe('global styles: web fonts (only https <link> from allowed hosts)', () => {
  it('webFontUrl: https + allowed host only; no credentials / port / quotes', () => {
    expect(webFontUrl('https://fonts.googleapis.com/css2?family=Inter')).toBe('https://fonts.googleapis.com/css2?family=Inter');
    for (const u of ['http://fonts.googleapis.com/css', 'https://evil.test/css', 'https://fonts.googleapis.com.evil.test/css', 'https://u:p@fonts.googleapis.com/css', 'https://fonts.googleapis.com:444/css', 'https://fonts.googleapis.com/x"><script>', 'javascript:alert(1)', '//fonts.googleapis.com/css', 'https://fonts.googleapis.com/a b'])
      expect(webFontUrl(u), u).toBe('');
    expect(webFontUrl('https://fonts.bunny.net/css?family=inter', ['fonts.bunny.net'])).toBe('https://fonts.bunny.net/css?family=inter');
  });

  it('renderHtml: the <link> is hidden from Outlook, the Outlook font stacks drop the web font; fontHosts limits it; no styles = same bytes', () => {
    const plain = withStyles(undefined);
    expect(renderHtml(withStyles({}))).toBe(renderHtml(plain));
    const d = withStyles({ fonts: [{ family: 'Inter', url: 'https://fonts.googleapis.com/css2?family=Inter&display=swap' }] }, (x) => { x.body.fontFamily = "'Inter', Arial, sans-serif"; });
    const html = renderHtml(d);
    expect(html).toContain('<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Inter&amp;display=swap" rel="stylesheet" type="text/css"><!--<![endif]-->');
    expect(html).not.toMatch(/@import|url\(/);
    const mso = html.match(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g)!.join('');
    expect(mso).toMatch(/\{font-family:Arial, sans-serif !important;\}/);
    expect(mso).not.toContain('Inter');
    expect(html).toContain("font-family:&#39;Inter&#39;, Arial, sans-serif") ;
    expect(renderHtml(d, { fontHosts: [] })).not.toContain('<link');
    expect(renderHtml(d, { fontHosts: ['fonts.bunny.net'] })).not.toContain('<link');
  });

  it('withoutWebFonts / webFontLinks helpers', () => {
    const s: DesignStyles = { fonts: [{ family: 'Inter', url: 'https://fonts.googleapis.com/css2?family=Inter' }] };
    expect(withoutWebFonts("'Inter', Helvetica, sans-serif", s)).toBe('Helvetica, sans-serif');
    expect(withoutWebFonts('Inter', s)).toBe('Arial, sans-serif');
    expect(webFontLinks(undefined)).toBe('');
  });
});

describe('global styles: defaults', () => {
  it('applyStyles sets only the keys the styles give, per block type', () => {
    const s: DesignStyles = { text: { color: '#222222', fontSize: 17 }, heading: { color: '#1e3a5f' }, button: { backgroundColor: '#ff6b5a', borderRadius: 20 } };
    const t = applyStyles(createBlock('text'), s) as Extract<Block, { type: 'text' }>;
    expect([t.color, t.fontSize, t.lineHeight]).toEqual(['#222222', 17, 1.6]);
    expect((applyStyles(createBlock('heading'), s) as Extract<Block, { type: 'heading' }>).color).toBe('#1e3a5f');
    const b = applyStyles(createBlock('button'), s) as Extract<Block, { type: 'button' }>;
    expect([b.backgroundColor, b.color, b.borderRadius]).toEqual(['#ff6b5a', '#ffffff', 20]);
    const img = createBlock('image');
    expect(applyStyles(structuredClone(img), s)).toEqual(img);
  });

  it('exportStyles (renderHtml) keeps exactly the web fonts normalizeStyles keeps', async () => {
    const { exportStyles } = await import('../src/core/styles');
    const raw = { fonts: [{ family: 'Inter', url: ' https://fonts.googleapis.com/css2?family=Inter ' }, { family: 'Bad;}', url: 'https://fonts.googleapis.com/x' }, { family: 'X', url: 'http://fonts.googleapis.com/x' }, { family: 'Y', url: 'https://u:p@fonts.googleapis.com/x' }, 'nope', { family: 'Z', url: 'https://fonts.googleapis.com/z' }, { family: 'W', url: 'https://fonts.googleapis.com/w' }], text: { color: '#333' } };
    expect(exportStyles(raw)?.fonts).toEqual(stylesOfNormalized(raw)?.fonts);
    expect(exportStyles({ text: { color: '#333' } })).toBeUndefined();
  });
  it('defaults are applied when blocks are inserted, not at render time: the export depends only on the web fonts', () => {
    // (bundle budget: renderHtml reads only body.styles.fonts, see exportStyles; the block defaults live in the blocks)
    const plain = renderHtml(withStyles(undefined));
    expect(renderHtml(withStyles({ text: { color: '#333333', fontSize: 18 }, heading: { color: '#1e3a5f' }, palette: [{ name: 'A', color: '#ff0000' }] }))).toBe(plain);
    const d = withStyles({ text: { color: '#bbbbbb' } }, (x) => { x.body.dark = { backgroundColor: '#111111' }; });
    expect(auditDesign(d).some((i) => i.code === 'dark-html-uncolored')).toBe(false);
  });
});

describe('global styles: editor', () => {
  let ed: EditorInstance | undefined;
  let host: HTMLElement | undefined;
  afterEach(() => { ed?.destroy(); host?.remove(); ed = undefined; });
  const STYLES = { palette: [{ name: 'Navy', color: '#1e3a5f' }, { name: 'Coral', color: '#ff6b5a' }], button: { backgroundColor: '#ff6b5a', borderRadius: 20 }, heading: { color: '#1e3a5f' } };

  it('new blocks get the style defaults', () => {
    host = document.createElement('div');
    document.body.append(host);
    const d = createDesign();
    d.body.styles = STYLES;
    ed = createEditor(host, { design: d, locale: 'en' });
    host.querySelector<HTMLElement>('[data-block-type="button"]')!.click();
    host.querySelector<HTMLElement>('[data-block-type="heading"]')!.click();
    const blocks = ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
    expect(blocks.find((b) => b.type === 'button')).toMatchObject({ backgroundColor: '#ff6b5a', borderRadius: 20 });
    expect(blocks.find((b) => b.type === 'heading')).toMatchObject({ color: '#1e3a5f' });
  });

  it('panel: palette swatches in color fields; the Styles section edits body.styles; "Apply to existing blocks" is one undo step', () => {
    const i18n = createI18n('en');
    const d = withStyles(undefined);
    const store = new EditorStore(d);
    const ctx = { store, i18n, upload: async () => ({ ok: false, error: 'uploadFailed', message: 'x' }) as never, collapsed: new Set<string>(), announce: (m: string) => { said.push(m); } };
    const said: string[] = [];
    let el = renderPanel(ctx, 'body');
    expect(el.querySelector('.mc-swatch')).toBeNull(); // no palette yet
    el.querySelector<HTMLButtonElement>('[data-palette-add]')!.click();
    expect(store.design.body.styles?.palette).toEqual([{ name: '', color: '#2f6fed' }]);
    el = renderPanel(ctx, 'body');
    expect(el.querySelectorAll('.mc-pal-row')).toHaveLength(1);
    expect(el.querySelectorAll('.mc-swatch').length).toBeGreaterThan(0);
    // remove -> styles gone entirely (design JSON as before)
    el.querySelector<HTMLButtonElement>('.mc-pal-row button')!.click();
    expect(store.design.body).not.toHaveProperty('styles');
    // a setting of a newer version stays when the styles are edited (NFR-1)
    store.design.body.styles = { palette: [{ name: '', color: '#2f6fed' }], futureFlag: true, futureGroup: { x: 0 }, a: [], b: {}, c: null } as never;
    renderPanel(ctx, 'body').querySelector<HTMLButtonElement>('.mc-pal-row button')!.click();
    expect(store.design.body.styles).toEqual({ futureFlag: true, futureGroup: { x: 0 }, a: [], b: {}, c: null });
    store.design.body.styles = { fonts: [{ family: 'Inter', url: 'https://fonts.googleapis.com/css2?family=Inter', weight: 700 }] } as never;
    const family = renderPanel(ctx, 'body').querySelector<HTMLInputElement>('[data-field="styles.font.family"]')!;
    family.value = 'Inter Tight';
    family.dispatchEvent(new Event('change'));
    expect(store.design.body.styles).toEqual({ fonts: [{ family: 'Inter Tight', url: 'https://fonts.googleapis.com/css2?family=Inter', weight: 700 }] });
    // swatch in a block's color field
    store.design.body.styles = structuredClone(STYLES);
    const btn = store.design.rows[0].columns[0].blocks.find((b) => b.type === 'button')!;
    store.select({ kind: 'block', id: btn.id });
    el = renderPanel(ctx, 'props');
    const coral = el.querySelector<HTMLButtonElement>('.mc-swatch[data-color="#ff6b5a"]')!;
    expect(coral.getAttribute('aria-label')).toBe('Coral');
    coral.click();
    expect(store.design.rows[0].columns[0].blocks.find((b) => b.id === btn.id)).toMatchObject({ backgroundColor: '#ff6b5a' });
    // apply to existing blocks: heading color + button radius, one undo step
    el = renderPanel(ctx, 'body');
    const steps = store.getHistory().entries.length;
    el.querySelector<HTMLButtonElement>('[data-styles-apply]')!.click();
    const blocks = store.design.rows[0].columns[0].blocks;
    expect(blocks.find((b) => b.type === 'heading')).toMatchObject({ color: '#1e3a5f' });
    expect(blocks.find((b) => b.type === 'button')).toMatchObject({ borderRadius: 20 });
    expect(store.getHistory().entries.length).toBe(steps + 1);
    expect(said.at(-1)).toMatch(/Styles applied to \d+ blocks/);
    store.undo();
    expect(store.design.rows[0].columns[0].blocks.find((b) => b.type === 'heading')).toMatchObject({ color: '#111111' });
  });

  it('panel: an unusable web font is explained and not saved', () => {
    const i18n = createI18n('en');
    const store = new EditorStore(withStyles(undefined));
    const el = renderPanel({ store, i18n, upload: async () => ({ ok: false }) as never, collapsed: new Set() }, 'body');
    const fam = el.querySelector<HTMLInputElement>('[data-field="styles.font.family"]')!;
    const url = el.querySelector<HTMLInputElement>('[data-field="styles.font.url"]')!;
    fam.value = 'Inter';
    url.value = 'https://evil.test/inter.css';
    url.dispatchEvent(new Event('change'));
    expect(store.design.body).not.toHaveProperty('styles');
    expect(el.querySelector('.mc-font-msg')!.textContent).toContain('Not loaded');
    url.value = 'https://fonts.googleapis.com/css2?family=Inter';
    url.dispatchEvent(new Event('change'));
    expect(store.design.body.styles?.fonts).toEqual([{ family: 'Inter', url: 'https://fonts.googleapis.com/css2?family=Inter' }]);
  });

  it('panel: EditorOptions.fontHosts lets a self-hosted / Adobe font through (#93 review m1)', () => {
    const store = new EditorStore(withStyles(undefined));
    const el = renderPanel({ store, i18n: createI18n('en'), upload: async () => ({ ok: false }) as never, collapsed: new Set(), fontHosts: ['use.typekit.net'] }, 'body');
    const fam = el.querySelector<HTMLInputElement>('[data-field="styles.font.family"]')!;
    const url = el.querySelector<HTMLInputElement>('[data-field="styles.font.url"]')!;
    fam.value = 'Proxima Nova';
    url.value = 'https://use.typekit.net/abc1234.css';
    url.dispatchEvent(new Event('change'));
    expect(store.design.body.styles?.fonts).toEqual([{ family: 'Proxima Nova', url: 'https://use.typekit.net/abc1234.css' }]);
    expect(el.querySelector('.mc-font-msg')!.textContent).toBe('');
  });

  it('editor: fontHosts reaches export and preview (#93 review m1)', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const d = withStyles({ fonts: [{ family: 'Proxima Nova', url: 'https://use.typekit.net/abc1234.css' }] });
    const off = createEditor(host, { design: d });
    expect(off.exportHtml()).not.toContain('use.typekit.net');
    off.destroy();
    const on = createEditor(host, { design: d, fontHosts: ['use.typekit.net'] });
    expect(on.exportHtml()).toContain('href="https://use.typekit.net/abc1234.css"');
    on.destroy();
    host.remove();
  });

  it('panel: unset defaults read "Default" (no 15 / 6 shown as if set), one empty label per color (#93 review n2 / n3)', () => {
    const store = new EditorStore(withStyles(undefined));
    const el = renderPanel({ store, i18n: createI18n('en'), upload: async () => ({ ok: false }) as never, collapsed: new Set() }, 'body');
    const sec = el.querySelector('[data-section="styles"]') ?? el;
    const nums = [...sec.querySelectorAll<HTMLInputElement>('.mc-num input[type=number]')].slice(-2);
    expect(nums.map((n) => [n.value, n.placeholder])).toEqual([['', 'Default'], ['', 'Default']]);
    const colors = [...sec.querySelectorAll('.mc-color')].slice(-4);
    for (const c of colors) expect([...c.querySelectorAll('.mc-hex, button:not([hidden])')].map((x) => x.textContent)).toEqual(['Default']);
    nums[0].value = '17';
    nums[0].dispatchEvent(new Event('change'));
    expect(store.design.body.styles?.text).toEqual({ fontSize: 17 });
    nums[0].value = '';
    nums[0].dispatchEvent(new Event('change'));
    expect(store.design.body).not.toHaveProperty('styles');
  });

  it('font names: url( / expression( / @import tokens are refused, names merely containing them are fine (#93 review n1); URLs are ASCII only (m2)', async () => {
    const { isSafeFontName } = await import('../src/core/styles');
    for (const ok of ['Curlz MT', 'Important', 'Urlaub Sans', 'Expressway', 'Imprima']) expect(isSafeFontName(ok), ok).toBe(true);
    for (const bad of ['url (x', 'expression (1', 'javascript :x']) expect(isSafeFontName(bad), bad).toBe(false);
    expect(webFontUrl('https://fonts.googleapis.com/css2?family=Noto+Sans+JP')).not.toBe('');
    for (const u of ['https://fonts.googleapis.com/css2?family=Inter\u202e', 'https://fonts.googleapis.com/css2?family=Ｉnter', 'https://fonts.googleapis.com/css2?family=Inter&x=é']) expect(webFontUrl(u), u).toBe('');
  });
});

describe('global styles: restyleDesign', () => {
  it('applies defaults but keeps colors that would fail contrast (white heading on a dark row, unreadable button)', async () => {
    const { restyleDesign } = await import('../src/core/restyle');
    const d = createDesign();
    d.body.styles = { heading: { color: '#1e3a5f' }, button: { backgroundColor: '#ffff00', color: '#ffffff' }, text: { fontSize: 17 } };
    const dark = createRow([1]);
    dark.backgroundColor = '#111827';
    dark.columns[0].blocks.push({ ...createBlock('heading'), color: '#ffffff' } as Block, createBlock('button'));
    const light = createRow([1]);
    light.columns[0].blocks.push(createBlock('heading'), createBlock('text'));
    d.rows.push(dark, light);
    expect(restyleDesign(d)).toEqual({ changed: 2, kept: 2 });
    expect(d.rows[0].columns[0].blocks).toMatchObject([{ color: '#ffffff' }, { backgroundColor: '#2f6fed', color: '#ffffff' }]);
    expect(d.rows[1].columns[0].blocks).toMatchObject([{ color: '#1e3a5f' }, { fontSize: 17 }]);
  });
});

describe('global styles: "Apply to existing blocks" never makes a starter template harder to read (#93 review M1)', () => {
  const PRESETS = [
    { button: { backgroundColor: '#facc15', color: '#111111' } },
    { button: { backgroundColor: '#ffffff', color: '#000000' } },
    { text: { color: '#333333', fontSize: 17 }, heading: { color: '#1e3a5f' }, button: { backgroundColor: '#1e3a5f', color: '#ffffff', borderRadius: 20 } },
    { text: { color: '#9ca3af' }, heading: { color: '#e5e7eb' }, button: { backgroundColor: '#111827', color: '#f9fafb' } },
  ];
  const contrast = (d: Design) => auditDesign(d).filter((i) => i.code === 'contrast-low' || i.code === 'dark-contrast-low').map((i) => `${i.code} ${i.blockId}`).sort();
  it('no new contrast-low / dark-contrast-low on any template, light or dark', async () => {
    const { starterTemplates } = await import('../src/templates');
    const { restyleDesign } = await import('../src/core/restyle');
    for (const tpl of starterTemplates) for (const locale of ['en', 'ja']) for (const styles of PRESETS) {
      const d = tpl.create({ locale });
      const before = contrast(d);
      d.body.styles = structuredClone(styles);
      const res = restyleDesign(d);
      expect(contrast(d).filter((x) => !before.includes(x)), `${tpl.id} ${locale} ${JSON.stringify(styles)}`).toEqual([]);
      expect(res.changed + res.kept).toBeGreaterThan(0);
    }
  });
  it('the sample email: navy headings drop their stale dark color (the renderer derives one, autoDarkText); nothing reads worse', async () => {
    const { restyleDesign } = await import('../src/core/restyle');
    const { createSampleDesign } = await import('../src');
    const d = createSampleDesign('en');
    d.body.styles = { heading: { color: '#1e3a5f' } };
    const heads = () => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).filter((b) => b.type === 'heading');
    const before = heads().map((h) => [h.color, 'dark' in h ? h.dark : undefined]);
    restyleDesign(d);
    heads().forEach((h, i) => {
      if (before[i][0] === '#ffffff') expect(h.color).toBe('#ffffff'); // on the dark hero
      else expect([h.color, 'dark' in h ? h.dark : undefined]).toEqual(['#1e3a5f', undefined]);
    });
    expect(auditDesign(d).filter((i) => i.code.includes('contrast'))).toEqual([]);
  });
  it('drops a stale dark override of a color it changes (the dark pair then follows the new colors)', async () => {
    const { restyleDesign } = await import('../src/core/restyle');
    const d = createDesign();
    d.body.styles = { button: { backgroundColor: '#1e3a5f', color: '#ffffff' } };
    const row = createRow([1]);
    row.columns[0].blocks.push({ ...createBlock('button'), color: '#000000', dark: { backgroundColor: '#fbbf24', color: '#111111' } } as Block);
    d.rows.push(row);
    restyleDesign(d);
    expect(d.rows[0].columns[0].blocks[0]).toMatchObject({ backgroundColor: '#1e3a5f', color: '#ffffff' });
    expect('dark' in d.rows[0].columns[0].blocks[0] && d.rows[0].columns[0].blocks[0].dark).toBeFalsy();
  });
});

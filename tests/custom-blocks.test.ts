import { describe, expect, it, vi } from 'vitest';
import { auditDesign, createDesign, createRow, defineBlocks, normalizeCustomBlock, normalizeDesign, renderHtml, renderPlainText, validateDesign, type CustomBlock, type CustomBlockDefinition, type Design } from '../src';
import { productCard } from '../examples/plugins/acme-product-card';
import { parseIcon } from '../src/core/blocks/custom';
import { renderBlockContent } from '../src/core/render';
import { contrastRatio } from '../src/core/color';

const blocks = defineBlocks([productCard]);
function withBlock(b: Partial<CustomBlock> & { type: string }): Design {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push({ id: 'blk_1', padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs: {}, ...b });
  d.rows.push(r);
  return d;
}

describe('custom blocks: core', () => {
  it('renders with the registry: escaped values, built-in button (VML on export), islands restored after sanitizing', () => {
    const d = withBlock({ type: 'acme/product-card', v: 2, attrs: { name: 'Mug <script>alert(1)</script>', price: '$12', image: 'https://img.test/m.png', href: 'https://shop.test/mug' } });
    const html = renderHtml(d, { blocks });
    expect(html).toContain('Mug &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('<v:roundrect'); // ctx.button on export: Outlook VML survived sanitizing (island)
    expect(html).toContain('<!--[if mso]>');
    expect(html).toContain('href="https://shop.test/mug"');
    expect(html).toContain('src="https://img.test/m.png"');
    expect(html).not.toMatch(/mcisl/);
  });

  it('unknown plugin blocks survive normalize / validate round-trips and are left out of the export', () => {
    const raw = withBlock({ type: 'other/thing', v: 3, attrs: { a: 1, nested: { b: [1, 'x'] } } });
    const n = normalizeDesign(JSON.parse(JSON.stringify(raw)));
    expect(n.rows[0].columns[0].blocks[0]).toEqual(raw.rows[0].columns[0].blocks[0]);
    expect(validateDesign(raw).ok).toBe(true);
    expect(normalizeDesign(normalizeDesign(raw))).toEqual(n);
    const html = renderHtml(raw, { blocks });
    expect(html).not.toContain('other/thing');
    const issues = auditDesign(raw, { blocks });
    expect(issues.find((i) => i.code === 'block-unknown')?.params.type).toBe('other/thing');
  });

  it('non-namespaced unknown types are kept as they are (a newer version made them, NFR-1); a type that is no name is dropped', () => {
    expect(normalizeDesign(withBlock({ type: 'video' as never })).rows[0].columns[0].blocks).toMatchObject([{ type: 'video' }]);
    for (const type of ['', 'no type', 'a/b/c', '<b>', 'constructor', 'toString', 'x'.repeat(49), 7, null]) {
      expect(normalizeDesign(withBlock({ type: type as never })).rows[0].columns[0].blocks, String(type)).toHaveLength(0);
    }
  });

  it('unknown data nested too deep to copy is dropped, the design still opens', () => {
    const deep = (n: number) => { let v: unknown = 1; for (let i = 0; i < n; i++) v = [v]; return v; };
    const b = (n: number) => normalizeDesign(withBlock({ type: 'spacer', future: deep(n) } as never)).rows[0].columns[0].blocks[0] as unknown as Record<string, unknown>;
    expect(b(100).future).toEqual(deep(100));
    for (const n of [101, 5000]) expect(b(n)).not.toHaveProperty('future');
    expect(normalizeDesign(withBlock({ type: 'video', future: deep(5000) } as never)).rows[0].columns[0].blocks).toHaveLength(0);
  });

  it('attrs are normalized from the declaration; migrate runs for older versions', () => {
    const def = blocks.get('acme/product-card')!;
    const a = def.attrs({ id: 'x', type: 'acme/product-card', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { priceCents: 1250, accent: 'url(javascript:x)', layout: 'zigzag', href: 'javascript:alert(1)', showBadge: 'yes' } });
    expect(a.price).toBe('$12.50');
    expect(a.accent).toBe('#1d4ed8');
    expect(a.layout).toBe('stacked');
    expect(a.href).toBe('{{shop_url}}');
    expect(a.showBadge).toBe(false);
  });

  it('plain text and audit hooks', () => {
    const d = withBlock({ type: 'acme/product-card', v: 2, attrs: { name: 'Mug', price: '', href: 'https://shop.test' } });
    const txt = renderPlainText(d, { blocks });
    expect(txt).toContain('Mug:');
    expect(txt).toContain('[Buy now] (https://shop.test)');
    const issues = auditDesign(d, { blocks, locale: 'ja' }).filter((i) => i.code === 'block-custom');
    expect(issues.map((i) => [i.severity, i.message])).toEqual([['warning', '商品カード: 商品写真がまだありません。'], ['error', '商品カード: 価格が空です。']]);
    expect(issues[0].blockId).toBe('blk_1');
  });

  it('render must return ctx.html; plain strings and throwing renders produce nothing', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = defineBlocks([
      { type: 'x/str', title: 'S', attributes: {}, render: () => '<b>raw</b>' as never },
      { type: 'x/throw', title: 'T', attributes: {}, render: () => { throw new Error('boom'); } },
    ]);
    expect(renderHtml(withBlock({ type: 'x/str' }), { blocks: bad })).not.toContain('<b>raw</b>');
    expect(renderHtml(withBlock({ type: 'x/throw' }), { blocks: bad })).toContain('<!DOCTYPE html>');
    err.mockRestore();
  });

  it('output is sanitized unless the host trusts the type; SafeHtml cannot go inside attributes', () => {
    const def: CustomBlockDefinition = { type: 'x/evil', title: 'E', attributes: {}, render: (_a, c) => c.html`<div onclick="steal()" style="color:red">hi<img src="javascript:x"></div><style>p{}</style>` };
    const out = renderHtml(withBlock({ type: 'x/evil' }), { blocks: defineBlocks([def]) });
    expect(out).toContain('hi');
    expect(out).not.toContain('onclick');
    expect(out).not.toContain('javascript:');
    const trusted = renderHtml(withBlock({ type: 'x/evil' }), { blocks: defineBlocks([def], { trustedBlocks: ['x/evil'] }) });
    expect(trusted).toContain('onclick="steal()"');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const inAttr: CustomBlockDefinition = { type: 'x/attr', title: 'A', attributes: {}, render: (_a, c) => c.html`<div title="${c.button({ text: 'a', href: '#' })}">x</div>` };
    expect(renderHtml(withBlock({ type: 'x/attr' }), { blocks: defineBlocks([inAttr]) })).not.toContain('roundrect');
    err.mockRestore();
  });

  it('forged island tokens in attrs do nothing', () => {
    const def: CustomBlockDefinition<{ t: string }> = { type: 'x/tok', title: 'T', attributes: { t: { type: 'string' } }, render: (a, c) => c.html`<p>${a.t}</p>${c.button({ text: 'b', href: '#' })}` };
    const out = renderHtml(withBlock({ type: 'x/tok', attrs: { t: 'mcisl0_ x' } }), { blocks: defineBlocks([def]) });
    expect(out).toContain('mcisl0_ x');
  });

  it('defineBlocks rejects bad definitions', () => {
    const ok = { title: 'x', attributes: {}, render: (_a: unknown, c: { html: (s: TemplateStringsArray) => unknown }) => c.html`` } as never;
    expect(() => defineBlocks([{ ...(ok as object), type: 'nonamespace' } as never])).toThrow(/namespaced/);
    expect(() => defineBlocks([{ ...(ok as object), type: 'a/b' } as never, { ...(ok as object), type: 'a/b' } as never])).toThrow(/twice/);
    expect(() => defineBlocks([{ ...(ok as object), type: 'a/c', icon: '<path d="M0 0" onload="x()"/>' } as never])).toThrow(/icon/);
    expect(() => defineBlocks([{ ...(ok as object), type: 'a/d', attributes: { x: { type: 'date' } } } as never])).toThrow(/unknown type/);
  });

  it('parseIcon allow-list', () => {
    expect(parseIcon('<path d="M4 12h16"/><circle cx="12" cy="12" r="3"/>')).toHaveLength(2);
    for (const bad of ['<script/>', '<path d="x" style="a"/>', '<image href="http://x"/>', '<path d="M0 0"></path>', '<path d="M0 0" fill="url(#a)"/>', 'text']) expect(parseIcon(bad), bad).toBeNull();
  });

  it('registries are independent (no global registration)', () => {
    const other = defineBlocks([]);
    const d = withBlock({ type: 'acme/product-card', attrs: { name: 'Mug' } });
    expect(renderHtml(d, { blocks })).toContain('Mug');
    expect(renderHtml(d, { blocks: other })).not.toContain('Mug');
    expect(renderHtml(d)).not.toContain('Mug');
  });
});

describe('custom blocks: inheritsColor (dark-mode defaults, issue #59 / PR #60)', () => {
  it('defaults to text + link, follows the plugin, and survives a throwing hook', () => {
    const base = { title: 'X', attributes: { t: { type: 'string' as const, default: '' } }, render: (_a: unknown, c: { html: (s: TemplateStringsArray) => never }) => c.html`<p>x</p>` };
    const reg = defineBlocks([
      { ...base, type: 'acme/a' },
      { ...base, type: 'acme/b', inheritsColor: (a: { t: string }) => ({ text: a.t !== '' }) },
      { ...base, type: 'acme/c', inheritsColor: () => { throw new Error('x'); } },
    ] as never);
    const blk = (type: string, t = '') => ({ id: 'b1', type, padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { t } }) as never;
    expect(reg.get('acme/a')!.inheritsColor(blk('acme/a'))).toEqual({ text: true, link: true });
    expect(reg.get('acme/b')!.inheritsColor(blk('acme/b'))).toEqual({ text: false, link: false });
    expect(reg.get('acme/b')!.inheritsColor(blk('acme/b', 'hi'))).toEqual({ text: true, link: false });
    expect(reg.get('acme/c')!.inheritsColor(blk('acme/c'))).toEqual({ text: true, link: true });
  });
});

describe('custom blocks: dark-mode defaults follow inheritsColor (issue #59)', () => {
  const mk = (inh?: () => { text?: boolean; link?: boolean }) => defineBlocks([{
    type: 'acme/note', title: 'Note', attributes: { t: { type: 'string', default: 'hi' } },
    render: (a: { t: string }, c: { html: (s: TemplateStringsArray, ...v: unknown[]) => never }) => c.html`<p>${a.t}</p>`,
    ...(inh ? { inheritsColor: inh } : {}),
  }] as never);
  const d = (): Design => ({
    ...createDesign(),
    body: { ...createDesign().body, backgroundColor: '#ffffff', contentBackgroundColor: '#ffffff', dark: { backgroundColor: '#111111', contentBackgroundColor: '#111111' } },
    rows: [{ ...createRow([1]), columns: [{ id: 'c1', blocks: [{ id: 'n1', type: 'acme/note', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: {} } as never] }] }],
  });
  it('default (text + link) emits the dark text default; {} emits none', () => {
    const color = (html: string) => /\.mc-dk\d+\{color:/.test(html);
    expect(color(renderHtml(d(), { blocks: mk() }))).toBe(true);
    expect(color(renderHtml(d(), { blocks: mk(() => ({})) }))).toBe(false);
  });
});

// PR #62 review (blocker 1 / major 1): the reviewer's payloads, export (renderHtml) and canvas (renderBlockContent -> DOM).
describe('custom blocks: island content is sanitized (review attacks)', () => {
  type C = Parameters<CustomBlockDefinition['render']>[1];
  const reg = (render: (a: Record<string, string>, c: C) => unknown, trusted = false) => defineBlocks([{
    type: 'evil/x', title: 'X', attributes: { alt: { type: 'string', default: '' }, t: { type: 'string', default: 'T' } }, render: render as never,
  }], trusted ? { trustedBlocks: ['evil/x'] } : {});
  const design = (attrs: Record<string, unknown> = {}) => withBlock({ type: 'evil/x', attrs } as never);
  const canvas = (blocks: ReturnType<typeof reg>, attrs: Record<string, unknown> = {}) => {
    const blk = design(attrs).rows[0].columns[0].blocks[0];
    const el = document.createElement('div');
    el.innerHTML = renderBlockContent(blk, { blocks });
    return el;
  };
  const evil = (html: string) => /onerror|onmouseover|<script/i.test(html);
  const cases: [string, (a: Record<string, string>, c: C) => unknown, Record<string, unknown>?][] = [
    ['A1 notMso raw img onerror + script', (_a, c) => c.notMso(c.html`<img src=x onerror=alert(1)><script>alert(2)</script><p>ok</p>`)],
    ['A1b mso raw', (_a, c) => c.mso(c.html`<img src=x onerror=alert(1)>`)],
    ['A3 data-driven unquoted attr in notMso', (a, c) => c.notMso(c.html`<img src="https://a.example/i.png" alt=${a.alt}>`), { alt: 'x onmouseover=alert(1)' }],
    ['A6c open comment in notMso (rejected)', (_a, c) => c.html`<p>before</p>${c.notMso(c.html`<p>x</p><!--`)}`],
  ];
  for (const [name, render, attrs] of cases) {
    it(`${name}: no script in the export or on the canvas`, () => {
      const blocks = reg(render);
      const html = renderHtml(design(attrs), { blocks });
      expect(evil(html), html.slice(-600)).toBe(false);
      const el = canvas(blocks, attrs);
      expect(el.querySelector('[onerror], [onmouseover], script')).toBeNull();
    });
  }
  it('A2 mso() content cannot open or close comments (escape from the condition)', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const payload of ['--><img src=x onerror=alert(1)><!--', '<![endif]--><b>x</b>']) {
      const blocks = reg((_a, c) => c.mso(c.html([payload] as unknown as TemplateStringsArray)));
      const html = renderHtml(design(), { blocks });
      expect(html).not.toContain('onerror');
      expect(html.match(/<!--\[if mso\]>/g)?.length ?? 0).toBe(html.match(/<!\[endif\]-->/g)?.length ?? 0);
    }
    err.mockRestore();
  });
  it('A4 arrays cannot smuggle SafeHtml / islands into a tag', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const blocks = reg((_a, c) => c.html`<a title="${[c.mso(c.html`<img src=x onerror=alert(1)>`)]}">x</a>`);
    expect(renderHtml(design(), { blocks })).not.toContain('onerror');
    expect(err).toHaveBeenCalled(); // render threw: the block is empty
    err.mockRestore();
  });
  it('A5 nested islands resolve: mso(button), notMso(box(...)), no tokens left', () => {
    const blocks = reg((_a, c) => c.html`${c.mso(c.button({ text: 'Outlook', href: 'https://a.example' }))}${c.notMso(c.box({ backgroundColor: '#eeeeee', padding: 8 }, c.html`<p>Others</p>`))}`);
    const html = renderHtml(design(), { blocks });
    expect(html).not.toMatch(/mcisl[a-z0-9]+x\d+_/);
    expect(html).toMatch(/<!--\[if mso\]>[\s\S]*v:roundrect[\s\S]*<!\[endif\]-->/);
    expect(html).toMatch(/<!--\[if !mso\]><!-->[\s\S]*bgcolor="#eeeeee"[\s\S]*<p>Others<\/p>[\s\S]*<!--<!\[endif\]-->/);
    const el = canvas(blocks);
    expect(el.innerHTML).not.toMatch(/mcisl[a-z0-9]+x\d+_/);
  });
  it('a pair broken by the sanitizer is dropped whole (no comment left open)', () => {
    // the content swallows the closing token (<textarea> is removed with its content)
    const blocks = reg((_a, c) => c.html`<p>a</p>${c.mso(c.html`<textarea>`)}<p>after</p>`);
    const html = renderHtml(design(), { blocks });
    expect(html).not.toContain('<!--[if mso]><![endif]');
    expect((html.match(/<!--\[if mso\]>/g) ?? []).length).toBe((html.match(/<!\[endif\]-->/g) ?? []).length);
  });
  // re-review minor 1: tags opened in a single mso() / notMso() leaked their sanitizer-added closing tags outside the condition
  it('unbalanced tags in mso() / notMso() content are rejected (the block renders empty, later blocks stay in the column)', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const trusted of [false, true]) {
      for (const r of [
        (_a: Record<string, string>, c: C) => c.mso(c.html`<table><tr><td>`),
        (_a: Record<string, string>, c: C) => c.html`<p>x</p>${c.notMso(c.html`<div><p>open`)}`,
        (_a: Record<string, string>, c: C) => c.mso(c.html`</td></tr></table>`),
      ]) {
        err.mockClear();
        const html = renderHtml(design(), { blocks: reg(r, trusted) });
        expect(err).toHaveBeenCalled();
        const conds = (h: string) => (h.match(/<!--\[if !?mso\]>/g) ?? []).length;
        expect(conds(html)).toBe(conds(renderHtml(withBlock({ type: 'evil/none', attrs: {} } as never), { blocks: reg(r, trusted) })));
        expect(html).not.toContain('open');
      }
    }
    err.mockRestore();
  });
  // re-review m1': `<table/>` is an open tag in HTML (the sanitizer keeps it open and closes it later), so it must count
  it('self-closing non-void tags count as open (<table/>, <div/>); voids and namespaced VML self-close', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const depth = (h: string) => { const d = new DOMParser().parseFromString(h, 'text/html'); let n = 0; for (const el of d.body.querySelectorAll('*')) { let k = 0; for (let p: Element | null = el; p; p = p.parentElement) k++; n = Math.max(n, k); } return n; };
    const base = depth(renderHtml(withBlock({ type: 'evil/none', attrs: {} } as never)));
    for (const trusted of [false, true]) {
      for (const r of [
        (_a: Record<string, string>, c: C) => c.mso(c.html`<table/>`),
        (_a: Record<string, string>, c: C) => c.html`${c.notMso(c.html`<div/><p>open</p>`)}`,
      ]) {
        err.mockClear();
        const html = renderHtml(design(), { blocks: reg(r, trusted) });
        expect(err).toHaveBeenCalled();
        expect(html).not.toContain('<table/>');
        expect(html).not.toContain('open');
        expect(depth(html)).toBe(base);
      }
    }
    err.mockClear();
    const ok = renderHtml(design(), { blocks: reg((_a, c) => c.html`${c.mso(c.html`<v:rect fillcolor="#fff"/><br/><img src="https://x.test/a.png" alt=""/>`)}<p>fine</p>`, true) });
    expect(err).not.toHaveBeenCalled();
    expect(ok).toContain('<p>fine</p>');
    err.mockRestore();
  });
  it('a ghost table split over two mso() calls (open ... close) is fine', () => {
    const blocks = reg((_a, c) => c.html`${c.mso(c.html`<table role="presentation"><tr><td width="300">`)}<p>col</p>${c.mso(c.html`</td></tr></table>`)}`);
    const html = renderHtml(design(), { blocks });
    expect(html).toMatch(/<!--\[if mso\]><table role="presentation"><tr><td width="300"><!\[endif\]--><p>col<\/p><!--\[if mso\]><\/td><\/tr><\/table><!\[endif\]-->/);
  });
  // re-review minor 2: island content ending inside a tag / attribute carried the closing island into the attribute
  it('island content that ends inside a tag or attribute is rejected; tokens moved into a tag are dropped', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const r of [
      (_a: Record<string, string>, c: C) => c.html`${c.mso(c.html`<a title="`)}x`,
      (_a: Record<string, string>, c: C) => c.html`${c.box({}, c.html`<img alt="`)}x`,
      (_a: Record<string, string>, c: C) => c.html`${c.notMso(c.html`<a title=">`)}x`,
    ]) {
      err.mockClear();
      const html = renderHtml(design(), { blocks: reg(r) });
      expect(err).toHaveBeenCalled();
      expect(html).not.toMatch(/title="[^"]*(endif|<table)/);
    }
    err.mockRestore();
  });
  it('trusted types keep their mso markup unsanitized (host decision)', () => {
    const blocks = reg((_a, c) => c.mso(c.html`<table><tr><td style="mso-line-height-rule:exactly">x</td></tr></table>`), true);
    expect(renderHtml(design(), { blocks })).toContain('mso-line-height-rule:exactly');
  });
});

describe('custom blocks: unknown top-level keys of plugin blocks are kept (JSON)', () => {
  it('normalize keeps extra keys and attrs, validates id / padding / v', () => {
    const d = normalizeDesign({ rows: [{ ratios: [1], columns: [{ blocks: [{ id: 'k1', type: 'other/thing', v: 'x', extra: { a: [1, 'b'] }, attrs: { n: 1 } }] }] }] });
    const b = d.rows[0].columns[0].blocks[0] as unknown as Record<string, unknown>;
    expect(b).toMatchObject({ id: 'k1', type: 'other/thing', extra: { a: [1, 'b'] }, attrs: { n: 1 } });
    expect('v' in b).toBe(false);
  });
});

describe('custom blocks: audit ignores preserved top-level keys (re-review nit)', () => {
  it('a plugin block with a top-level `dark` key does not trigger the whole-design dark-mode check', () => {
    const d = withBlock({ type: 'acme/product-card', attrs: { name: 'Hat' }, dark: { color: '#ffffff' } } as never);
    const codes = auditDesign(d, { blocks: defineBlocks([productCard]) }).map((i) => i.code);
    expect(codes).not.toContain('dark-ignored');
  });
});

// CustomAuditCtx.darkContrast (PR #121 / re-review nits): the row's dark background, unrounded
describe('custom blocks: audit ctx.darkContrast', () => {
  const seen: (number | null)[] = [];
  const probe: CustomBlockDefinition<{ c: string }> = {
    type: 'test/dark-probe', title: 'Probe', attributes: { c: { type: 'string', default: '#737373' } },
    render: (_a, ctx) => ctx.html`<p>x</p>`,
    audit: (a, ctx) => { seen.push(ctx.darkContrast(a.c)); },
  };
  const reg = defineBlocks([probe]);
  const design = (body: Partial<Design['body']>, rowDark?: string) => {
    const d = createDesign();
    Object.assign(d.body, body);
    const r = createRow([1]);
    if (rowDark) r.dark = { backgroundColor: rowDark };
    r.columns[0].blocks.push({ id: 'p1', type: 'test/dark-probe', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: {} });
    d.rows.push(r);
    return d;
  };
  it('is the exact ratio on the row\'s dark background, null without dark mode', () => {
    seen.length = 0;
    auditDesign(design({ dark: { backgroundColor: '#000000', contentBackgroundColor: '#000000' } }), { blocks: reg });
    expect(seen[0]).toBe(contrastRatio('#737373', '#000000')); // not rounded to 2 decimals
    expect(String(seen[0]).split('.')[1]?.length ?? 0).toBeGreaterThan(2);
    seen.length = 0;
    auditDesign(design({ dark: { backgroundColor: '#000000', contentBackgroundColor: '#000000' } }, '#333333'), { blocks: reg });
    expect(seen[0]).toBe(contrastRatio('#737373', '#333333')); // the row's own dark background
    seen.length = 0;
    auditDesign(design({}), { blocks: reg });
    expect(seen[0]).toBeNull();
  });
});

describe('custom blocks: ESP merge-tag URLs (#123)', () => {
  // A footer-like plugin block: a `url` attribute linked through ctx.url, as menus / footers do (#121).
  const footer: CustomBlockDefinition = {
    type: 'acme/footer-link', title: 'Footer link',
    attributes: { href: { type: 'url', default: '' } },
    render: (a, c) => c.html`<p><a href="${c.url(a.href)}">Link</a></p>`,
  };
  const reg = defineBlocks([footer]);
  const block = (href: string) => withBlock({ type: 'acme/footer-link', attrs: { href } }).rows[0].columns[0].blocks[0] as CustomBlock;
  /** The href of the exported link, as a browser reads it (entities decoded). */
  const exportedHref = (href: string) => {
    const html = renderHtml(normalizeDesign(withBlock({ type: 'acme/footer-link', attrs: { href } })), { blocks: reg });
    const a = new DOMParser().parseFromString(html, 'text/html').querySelector('a');
    return a?.getAttribute('href');
  };
  /** What the block's `url` attribute normalizes to (the registry's attrs(), as stored by the editor and used by render). */
  const stored = (href: string) => normalizeCustomBlock(block(href), reg).attrs.href;

  it.each(['*|ARCHIVE|*', '*|UNSUB|*', '%%view_email_url%%', '%%=RedirectTo(@u)=%%', 'https://a.test/?e=*|EMAIL|*', '{{unsubscribe_url}}'])('%s: kept by the url attribute, ctx.url and the export href', (href) => {
    const urls: string[] = [];
    const probe = defineBlocks([{ ...footer, type: 'acme/probe', render: (a, c) => { urls.push(c.url(a.href)); return c.html`<p>x</p>`; } }]);
    renderHtml(normalizeDesign(withBlock({ type: 'acme/probe', attrs: { href } })), { blocks: probe });
    expect(urls).toEqual([href]);
    expect(stored(href)).toBe(href);
    expect(exportedHref(href)).toBe(href);
  });

  it.each([
    '*|X|*javascript:alert(1)', '*|X|*JAVASCRIPT:alert(1)', '*|X|*JaVaScRiPt:alert(1)', '%%x%%javascript:alert(1)', '{{x}}javascript:alert(1)',
    '*|X|* javascript:alert(1)', '*|X|*\tjavascript:alert(1)', '*|X|*\njavascript:alert(1)', '*|X|*\u0000javascript:alert(1)', '*|X|*java\tscript:alert(1)',
    '%%=RedirectTo("javascript:alert(1)")=%%', '*|X|*vbscript:msgbox(1)', '*|X|*data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==', '*|X|*data:text/html,x',
    '*|X|*%6aavascript:alert(1)', '*|X|*//evil.test/', 'javascript:alert(1)', ' javascript:alert(1)', '&#106;avascript:alert(1)', '//evil.test/',
  ])('%j: rejected (the attribute falls back to its default, ctx.url to "#")', (href) => {
    expect(stored(href)).toBe('');
    expect(exportedHref(href)).toBe('#');
  });

  // A character reference after a tag is not decoded by safeUrl: "&", "#" and ";" cannot be part of a scheme name, so the
  // value is a relative URL; the export escapes the "&", so a browser (or the ESP after replacing the tag) reads the
  // literal text ("…javascript&#58;…"), never a javascript: scheme.
  it.each(['*|X|*javascript&#58;alert(1)', '%%x%%&#x6a;avascript:alert(1)'])('%j: kept as literal text (the "&" is escaped on export)', (href) => {
    expect(exportedHref(href)).toBe(href);
    expect(renderHtml(normalizeDesign(withBlock({ type: 'acme/footer-link', attrs: { href } })), { blocks: reg })).toContain(href.replace('&', '&amp;'));
  });
});

describe('custom blocks: derive (ROADMAP 3-3, stage 1)', () => {
  const base = {
    title: 'X',
    attributes: { a: { type: 'string' as const, default: '' }, b: { type: 'string' as const, default: '' }, n: { type: 'number' as const, default: 0 } },
    render: (_a: unknown, c: { html: (s: TemplateStringsArray) => never }) => c.html`<p>x</p>`,
  };
  it('defineBlocks rejects a derive that is not a function', () => {
    expect(() => defineBlocks([{ ...base, type: 'acme/bad', derive: 'x' } as never])).toThrow(/derive must be a function/);
  });
  it('keeps only declared attributes other than the edited one, drops undefined, and gets copies with the edited key', () => {
    let seen: unknown = null;
    const reg = defineBlocks([{
      ...base, type: 'acme/d',
      derive: (attrs: Record<string, unknown>, change: { key: string; previous: Record<string, unknown> }) => {
        seen = change;
        attrs.b = 'mutated'; // a copy: the editor's attrs are not touched
        return { a: 'self', b: `from ${String(attrs.a)}`, n: undefined, extra: 'no' };
      },
    }] as never);
    const blk = reg.get('acme/d')!;
    const now = { a: 'new', b: '', n: 0 };
    const prev = { a: 'old', b: '', n: 0 };
    expect(blk.derive(now, prev, 'a')).toEqual({ b: 'from new' });
    expect(now.b).toBe('');
    expect(seen).toEqual({ key: 'a', previous: prev });
    // an undeclared key is never passed on (and returns nothing)
    expect(blk.derive(now, prev, 'extra')).toBeNull();
  });
  it('null when there is no derive, it returns nothing / nothing usable, or it throws (logged)', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reg = defineBlocks([
      { ...base, type: 'acme/none' },
      { ...base, type: 'acme/void', derive: () => undefined },
      { ...base, type: 'acme/same', derive: () => ({ a: 'only the edited key' }) },
      { ...base, type: 'acme/arr', derive: () => ['b'] },
      { ...base, type: 'acme/throw', derive: () => { throw new Error('boom'); } },
    ] as never);
    for (const t of ['acme/none', 'acme/void', 'acme/same', 'acme/arr', 'acme/throw']) expect(reg.get(t)!.derive({ a: 'x', b: '', n: 0 }, { a: '', b: '', n: 0 }, 'a'), t).toBeNull();
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0][0])).toContain('acme/throw');
    err.mockRestore();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { auditDesign, createDesign, createRow, defineBlocks, normalizeDesign, renderHtml, renderPlainText, validateDesign, type CustomBlock, type CustomBlockDefinition, type Design } from '../src';
import { productCard } from '../examples/plugins/acme-product-card';
import { parseIcon } from '../src/core/blocks/custom';

const blocks = defineBlocks([productCard]);
function withBlock(b: Partial<CustomBlock> & { type: string }): Design {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push({ id: 'blk_1', padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs: {}, ...b } as CustomBlock);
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

  it('non-namespaced unknown types are still dropped (unchanged behaviour)', () => {
    expect(normalizeDesign(withBlock({ type: 'video' as never })).rows[0].columns[0].blocks).toHaveLength(0);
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
  } as Design);
  it('default (text + link) emits the dark text default; {} emits none', () => {
    const color = (html: string) => /\.mc-dk\d+\{color:/.test(html);
    expect(color(renderHtml(d(), { blocks: mk() }))).toBe(true);
    expect(color(renderHtml(d(), { blocks: mk(() => ({})) }))).toBe(false);
  });
});

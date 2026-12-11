// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, createI18n, defineBlocks, getDesignJsonSchema, type Design, type EditorInstance } from '../src';
import { productCard } from '../examples/plugins/acme-product-card';
import { collectExportWarnings } from '../src/embed/backend';
import { inserterItems, searchItems } from '../src/editor/inserter';
import { createEditorBlocks } from '../src/editor/blocks';

const blocks = defineBlocks([productCard]);
const design = (type = 'acme/product-card', attrs: Record<string, unknown> = { name: 'Wool hat', price: '$20' }): Design => ({
  body: {} as never,
  rows: [{ id: 'r1', ratios: [1], columns: [{ id: 'c1', blocks: [{ id: 'b1', type, padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs } as never] }] }],
} as unknown as Design);

let ed: EditorInstance | null = null;
afterEach(() => { ed?.destroy(); ed = null; document.body.replaceChildren(); });
const mount = (opts: Parameters<typeof createEditor>[1]) => { const el = document.createElement('div'); document.body.append(el); ed = createEditor(el, opts); return el; };

describe('custom blocks in the editor', () => {
  it('palette tile, canvas render and export use the editor registry', () => {
    const el = mount({ design: design(), blocks, locale: 'ja' });
    const tile = el.querySelector<HTMLElement>('.mc-palette [data-block-type="acme/product-card"]');
    expect(tile?.textContent).toContain('商品カード');
    expect(el.querySelector('.mc-block[data-id="b1"]')?.textContent).toContain('Wool hat');
    expect(ed!.exportHtml()).toContain('Wool hat');
  });

  // #91: the merge-tag { } button on plugin text / url / textarea fields, like the built-in fields; opt out per field
  it('panel: merge-tag { } button on plugin text / url fields (not with mergeTags: false, not without merge tags)', () => {
    const tags = [{ name: 'First name', value: '{{first_name}}' }, { name: 'Order URL', value: '{{order_url}}' }];
    const el = mount({ design: design(), blocks, locale: 'en', mergeTags: tags });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    const wrapped = (key: string) => !!el.querySelector(`.mc-panel .mc-input-tag [data-attr="${key}"]`)?.parentElement?.querySelector('.mc-mt-ins');
    for (const key of ['name', 'price', 'buttonText', 'href', 'badge']) expect(wrapped(key), key).toBe(true);
    expect(wrapped('image')).toBe(false); // mergeTags: false in the definition
    expect(el.querySelector('.mc-panel [data-attr="image"]')).not.toBeNull();
    // inserting: the tag lands at the caret and is stored in the block attrs
    const input = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="name"]')!;
    input.value = 'Hi !';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.setSelectionRange(3, 3);
    input.parentElement!.querySelector<HTMLButtonElement>('.mc-mt-ins')!.click();
    const search = document.querySelector<HTMLInputElement>('.mc-mt-search')!;
    search.value = 'first';
    search.dispatchEvent(new Event('input'));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const attrs = (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: Record<string, unknown> }).attrs;
    expect(attrs.name).toBe('Hi {{first_name}}!');
    expect(ed!.exportHtml()).toContain('Hi {{first_name}}!');
    // a url field keeps a merge-tag URL (safeUrl accepts `{{`)
    const href = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="href"]')!;
    href.value = '{{order_url}}';
    href.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ed!.exportHtml()).toContain('href="{{order_url}}"');
  });
  it('panel: no merge-tag button on plugin fields when the editor has no merge tags', () => {
    const el = mount({ design: design(), blocks, locale: 'en' });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    expect(el.querySelector('.mc-panel [data-attr="name"]')).not.toBeNull();
    expect(el.querySelectorAll('.mc-panel .mc-mt-ins')).toHaveLength(0);
  });

  it('accepts a plain definitions array as well as a registry', () => {
    mount({ design: design(), blocks: [productCard] });
    expect(ed!.exportHtml()).toContain('Wool hat');
  });

  it('without the plugin: placeholder on the canvas, kept in the design, not exported', () => {
    const el = mount({ design: design() });
    const b = el.querySelector('.mc-block[data-id="b1"]');
    expect(b?.querySelector('.mc-cb-missing')?.textContent).toContain('acme/product-card');
    expect(el.querySelector('.mc-palette [data-block-type="acme/product-card"]')).toBeNull();
    expect(ed!.exportHtml()).not.toContain('Wool hat');
    const saved = ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { type: string; attrs: Record<string, unknown> };
    expect(saved.type).toBe('acme/product-card');
    expect(saved.attrs).toEqual({ name: 'Wool hat', price: '$20' });
  });

  it('inserter search finds custom blocks by title in either language, keyword and type', () => {
    const eb = createEditorBlocks(blocks, () => createI18n('en'));
    const items = inserterItems(createI18n('en').t, eb);
    for (const q of ['product', '商品', 'shop', 'product-card']) expect(searchItems(items, q)[0]?.id, q).toBe('block:acme/product-card');
  });

  it('embed export warns about plugin blocks without their plugin', () => {
    expect(collectExportWarnings(design())).toEqual([expect.objectContaining({ code: 'custom-block-missing', path: 'rows[0].columns[0].blocks[0]' })]);
    expect(collectExportWarnings(design(), {}, blocks)).toEqual([]);
  });

  it('getDesignJsonSchema adds the registered blocks and a catch-all for unknown plugins', () => {
    const s = getDesignJsonSchema(blocks) as unknown as { $defs: { block: { oneOf: { properties: { type: { const?: string; pattern?: string } } }[] } } };
    const types = s.$defs.block.oneOf.map((o) => o.properties.type.const ?? o.properties.type.pattern);
    expect(types).toContain('acme/product-card');
    expect(types.some((t) => t?.includes('\\/'))).toBe(true);
  });

  it('editing an old-version block in the panel keeps what migrate produced (PR #62 review blocker 2)', () => {
    const renamed = defineBlocks([{
      type: 'acme/hdr', title: 'Hdr', version: 2,
      migrate: (a: Record<string, unknown>, from: number) => (from < 2 ? { heading: a.title, note: a.note } : a),
      attributes: { heading: { type: 'string', default: 'DEFAULT' }, note: { type: 'string', default: '' } },
      panel: [{ id: 'c', title: 'C', fields: [{ kind: 'text', key: 'heading', label: 'H' }, { kind: 'text', key: 'note', label: 'N' }] }],
      render: (a: { heading: string; note: string }, c: { html: (s: TemplateStringsArray, ...v: unknown[]) => never }) => c.html`<p>H=${a.heading} N=${a.note}</p>`,
    }] as never);
    const el = mount({ design: design('acme/hdr', { title: 'Saved heading', note: 'n1' }), blocks: renamed });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')?.click();
    const d0 = ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { v?: number };
    expect(d0.v).toBeUndefined();
    const note = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="note"]')!;
    note.value = 'n2';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    const saved = ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { v: number; attrs: Record<string, unknown> };
    expect(saved.v).toBe(2);
    expect(saved.attrs).toEqual({ heading: 'Saved heading', note: 'n2' });
    expect(ed!.exportHtml()).toContain('H=Saved heading N=n2');
  });

  it('a throwing migrate result does not break the panel (defaults are shown)', () => {
    const bad = defineBlocks([{
      type: 'acme/bad', title: 'Bad', version: 2,
      migrate: () => Object.defineProperty({}, 'x', { get() { throw new Error('boom'); }, enumerable: true }),
      attributes: { x: { type: 'string', default: 'dflt' } },
      panel: [{ id: 'c', title: 'C', fields: [{ kind: 'text', key: 'x', label: 'X' }] }],
      render: (a: { x: string }, c: { html: (s: TemplateStringsArray, ...v: unknown[]) => never }) => c.html`<p>${a.x}</p>`,
    }] as never);
    const el = mount({ design: design('acme/bad', { x: 'stored' }), blocks: bad });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')?.click();
    expect(el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="x"]')?.value).toBe('dflt');
  });
});

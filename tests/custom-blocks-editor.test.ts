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
});

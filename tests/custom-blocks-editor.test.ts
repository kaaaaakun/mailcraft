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
  // #115: the attribute limit is kept by the editor (not the native maxlength, which cuts pastes mid-tag; PR #118 review)
  const typeIn = (input: HTMLInputElement, value: string, caret = value.length) => {
    input.value = value;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  it('panel: limit from the attribute spec, counter near it, a tag that does not fit is refused', () => {
    const tags = [{ name: 'First name', value: '{{first_name}}' }];
    const el = mount({ design: design('acme/product-card', { name: 'x'.repeat(100), price: '$1' }), blocks, locale: 'en', mergeTags: tags });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    const input = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="name"]')!;
    expect(input.maxLength).toBe(-1); // no native maxlength
    expect(input.dataset.maxlength).toBe('120');
    expect(el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="badge"]')!.dataset.maxlength).toBe('20');
    expect(el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="href"]')!.dataset.maxlength).toBeUndefined(); // url
    const hint = document.getElementById(input.getAttribute('aria-describedby')!)!;
    expect(hint.textContent).toBe('Up to 120 characters');
    const count = input.closest('label')!.querySelector<HTMLElement>('.mc-count')!;
    expect(count.hidden).toBe(true); // 100 of 120: not near yet
    typeIn(input, 'x'.repeat(110));
    expect(count.hidden).toBe(false);
    expect(count.textContent).toBe('110 / 120');
    const pick = () => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.parentElement!.querySelector<HTMLButtonElement>('.mc-mt-ins')!.click();
      const search = document.querySelector<HTMLInputElement>('.mc-mt-search')!;
      search.value = 'first';
      search.dispatchEvent(new Event('input'));
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    };
    const name = () => (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: Record<string, unknown> }).attrs.name;
    pick(); // 110 + 14 > 120: refused, announced, shown
    expect(input.value).toBe('x'.repeat(110));
    expect(name()).toBe('x'.repeat(110));
    expect(el.querySelector('.mc-live')?.textContent).toContain('No room for First name');
    expect(count.textContent).toContain('No room for First name');
    typeIn(input, 'x'.repeat(106));
    pick(); // 106 + 14 = 120: fits
    expect(name()).toBe(`${'x'.repeat(106)}{{first_name}}`);
    expect(count.textContent).toBe('120 / 120');
    expect(count.classList.contains('mc-count-full')).toBe(true);
    expect(ed!.exportHtml()).toContain('{{first_name}}'); // (the long x run gets its break span; the tag is whole)
  });
  it('panel: a paste / commit past the limit is cut before the tag, the rest of the value kept (B1)', () => {
    const el = mount({ design: design('acme/product-card', { name: 'x'.repeat(110), price: '$1' }), blocks, locale: 'en' });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    const input = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="name"]')!;
    const name = () => (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: Record<string, unknown> }).attrs.name;
    // at the end: "{{first_name}} rest" does not fit → the tag goes whole, nothing half
    typeIn(input, `${'x'.repeat(110)}{{first_name}} rest`);
    expect(input.value).toBe('x'.repeat(110));
    expect(name()).toBe('x'.repeat(110));
    expect(input.closest('label')!.querySelector('.mc-count')!.textContent).toContain('Cut to the limit of 120');
    expect(el.querySelector('.mc-live')?.textContent).toContain('Cut to the limit of 120');
    // in the middle: the pasted part is cut, the text after the caret is kept
    typeIn(input, `${'x'.repeat(50)}abc {{last_name}}${'x'.repeat(60)}`, 50 + 17);
    expect(input.value).toBe(`${'x'.repeat(50)}abc ${'x'.repeat(60)}`);
    expect(input.selectionStart).toBe(54);
    // plain text is cut at the limit, by characters (no half emoji)
    typeIn(input, 'y'.repeat(110));
    typeIn(input, `${'y'.repeat(110)}0123456789😀`);
    expect(input.value).toBe(`${'y'.repeat(110)}0123456789`);
    // during IME composition nothing is cut; the commit is
    const c = new InputEvent('input', { bubbles: true, isComposing: true });
    input.value = `${'y'.repeat(110)}0123456789にほんご`;
    input.dispatchEvent(c);
    expect(input.value.length).toBe(124);
    input.dispatchEvent(new CompositionEvent('compositionend', { data: 'にほんご' }));
    expect(input.value).toBe(`${'y'.repeat(110)}0123456789`);
    expect(name()).toBe(`${'y'.repeat(110)}0123456789`);
    // the inserted part is where the caret was (beforeinput), not a guess from the diff: `{{a}}` pasted right before
    // `{{b}}` repeats its start (PR #118 re-review)
    const paste = (before: string, caret: number, text: string) => {
      typeIn(input, before);
      input.setSelectionRange(caret, caret);
      input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertFromPaste' }));
      input.value = before.slice(0, caret) + text + before.slice(caret);
      input.setSelectionRange(caret + text.length, caret + text.length);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    paste(`${'z'.repeat(112)}X{{b}}`, 113, '{{a}}');
    expect(input.value).toBe(`${'z'.repeat(112)}X{{b}}`); // 2 characters of room: {{a}} does not go in, {{b}} intact
    paste(`${'z'.repeat(100)}X{{b}}`, 101, '{{a}}{{a}}{{a}}{{a}}');
    expect(input.value).toBe(`${'z'.repeat(100)}X{{a}}{{a}}{{b}}`);
    expect(name()).toBe(`${'z'.repeat(100)}X{{a}}{{a}}{{b}}`);
    // typing on at the limit: shown each time, said once
    const live = () => el.querySelector('.mc-live')!.textContent;
    typeIn(input, 'w'.repeat(120));
    const said: string[] = [];
    const mo = new MutationObserver(() => said.push(live()));
    mo.observe(el.querySelector('.mc-live')!, { childList: true, characterData: true, subtree: true });
    for (let i = 0; i < 5; i++) typeIn(input, `${'w'.repeat(120)}k`);
    mo.disconnect();
    expect(said.filter((m) => m.includes('Cut to the limit')).length).toBeLessThanOrEqual(1);
    expect(input.closest('label')!.querySelector('.mc-count')!.textContent).toContain('Cut to the limit');
    // deleting from an over-long stored value is not blocked
    typeIn(input, 'y'.repeat(5));
    expect(name()).toBe('y'.repeat(5));
  });
  it('panel: an over-long stored value is cut before a custom-delimiter tag when another field is edited', () => {
    const el = mount({ design: design('acme/product-card', { name: `${'x'.repeat(110)}[[first_name]]`, price: '$1' }), blocks, locale: 'ja', mergeTagSyntax: { open: '[[', close: ']]' }, mergeTags: [{ name: 'N', value: '[[n]]' }] });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    const price = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="price"]')!;
    price.value = '$2';
    price.dispatchEvent(new Event('input', { bubbles: true }));
    const attrs = (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: Record<string, unknown> }).attrs;
    expect(attrs.name).toBe('x'.repeat(110));
    expect(ed!.exportHtml()).not.toContain('[[first');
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

  // NFR-1 (docs/requirements/non-functional.md): what a newer version of the plugin wrote stays, unseen by this one's code
  it('editing keeps attributes the definition does not declare, and never hands them to the plugin', () => {
    const seen: string[] = [];
    const look = (a: object) => { seen.push(...Object.keys(a)); };
    const def = (version: number) => defineBlocks([{
      type: 'acme/hdr', title: 'Hdr', version,
      migrate: (a: Record<string, unknown>) => a,
      attributes: { heading: { type: 'string', default: '' }, note: { type: 'string', default: '' } },
      derive: (a: object, x: { previous: object }) => { look(a); look(x.previous); return { note: 'derived', extra: 'from derive' }; },
      panel: [{ id: 'c', title: 'C', fields: [{ kind: 'text', key: 'heading', label: 'H' }, { kind: 'text', key: 'extra', label: 'X' }] }],
      render: (a: { heading: string }, c: { html: (s: TemplateStringsArray, ...v: unknown[]) => never }) => { look(a); return c.html`<p>${a.heading}</p>`; },
    }] as never);
    const edited = (stored: Record<string, unknown>, version: number, v?: number) => {
      ed?.destroy();
      const d = design('acme/hdr', stored);
      if (v) (d.rows[0].columns[0].blocks[0] as { v?: number }).v = v;
      const el = mount({ design: d, blocks: def(version) });
      el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
      expect(el.querySelector('.mc-panel [data-attr="extra"]'), 'no field for it').toBeNull();
      typeIn(el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="heading"]')!, 'new');
      const { v: savedV, attrs } = ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { v?: number; attrs: Record<string, unknown> };
      return { v: savedV, attrs };
    };
    const kept = { heading: 'new', note: 'derived', extra: { deep: [1] } };
    expect(edited({ heading: 'old', extra: { deep: [1] } }, 1)).toEqual({ v: undefined, attrs: kept });
    expect(edited({ heading: 'old', extra: { deep: [1] } }, 2, 3), 'a newer block stays one').toEqual({ v: 3, attrs: kept });
    // older than the definition: what the definition no longer has goes, as before
    expect(edited({ heading: 'old', extra: { deep: [1] } }, 2)).toEqual({ v: 2, attrs: { heading: 'new', note: 'derived' } });
    expect(new Set(seen)).toEqual(new Set(['heading', 'note']));
  });

  it('a derive that returns every attribute as it was changes nothing else: item settings stay, no field is rebuilt', () => {
    const listed = (derive: (a: Record<string, unknown>) => unknown) => defineBlocks([{
      type: 'acme/hdr', title: 'Hdr',
      attributes: { heading: { type: 'string', default: '' }, note: { type: 'string', default: '' }, items: { type: 'list', item: { t: { type: 'string', default: '' } } } },
      derive,
      panel: [{ id: 'c', title: 'C', fields: [{ kind: 'text', key: 'heading', label: 'H' }, { kind: 'list', key: 'items', label: 'Items', fields: [{ kind: 'text', key: 't', label: 'T' }] }] }],
      render: (a: { heading: string }, c: { html: (s: TemplateStringsArray, ...v: unknown[]) => never }) => c.html`<p>${a.heading}</p>`,
    }] as never);
    const items = [{ t: 'a', future: 'F' }];
    const edited = (derive: (a: Record<string, unknown>) => unknown) => {
      ed?.destroy();
      const el = mount({ design: design('acme/hdr', { heading: 'old', items }), blocks: listed(derive), locale: 'en' });
      el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
      const list = el.querySelector('.mc-panel .mc-list-item');
      typeIn(el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="heading"]')!, 'new');
      return { attrs: (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: Record<string, unknown> }).attrs, rebuilt: el.querySelector('.mc-panel .mc-list-item') !== list, said: el.textContent.includes('Also updated') };
    };
    expect(edited((a) => ({ ...a }))).toEqual({ attrs: { heading: 'new', note: '', items }, rebuilt: false, said: false });
    expect(edited((a) => ({ ...a, note: 'n' }))).toEqual({ attrs: { heading: 'new', note: 'n', items }, rebuilt: false, said: false });
    // a list it did change is taken as returned
    expect(edited((a) => ({ ...a, items: [{ t: 'z' }] }))).toEqual({ attrs: { heading: 'new', note: '', items: [{ t: 'z' }] }, rebuilt: true, said: true });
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

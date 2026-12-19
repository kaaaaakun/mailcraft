// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, defineBlocks, getDesignJsonSchema, renderHtml, type CustomBlockDefinition, type CustomRenderCtx, type Design, type EditorInstance, type ListItem } from '../src';
import { normalizeCustomBlock } from '../src/core/blocks/custom';

// a list attribute + its panel field (the root fix for the menu block's fixed 6 label/url slots)
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- attrs need the index signature of a type alias
type LinksAttrs = { links: ListItem[]; color: string };
const links: CustomBlockDefinition<LinksAttrs> = {
  type: 'test/links',
  title: { en: 'Links', ja: 'リンク' },
  attributes: {
    links: { type: 'list', min: 1, max: 3, item: { label: { type: 'string', maxLength: 20 }, url: { type: 'url', default: '#' }, bold: { type: 'boolean' } }, default: [{ label: 'Home', url: 'https://example.com/' }] },
    color: { type: 'color', default: '#333333' },
  },
  panel: [{ id: 'links', title: 'Links', fields: [
    { kind: 'list', key: 'links', label: { en: 'Links', ja: 'リンク' }, itemLabel: { en: 'Link', ja: 'リンク' }, titleKey: 'label', fields: [
      { kind: 'text', key: 'label', label: 'Text' },
      { kind: 'url', key: 'url', label: 'URL' },
      { kind: 'toggle', key: 'bold', label: 'Bold' },
    ] },
  ] }],
  render: (a, ctx) => ctx.html`<p>${a.links.map((l) => ctx.html`<a href="${ctx.url(String(l.url))}">${String(l.label)}</a>`)}</p>`,
};
const blocks = defineBlocks([links]);
const reg = blocks;

const blockWith = (attrs: Record<string, unknown>) => ({ id: 'b1', type: 'test/links', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs });
const design = (attrs: Record<string, unknown>): Design => ({
  body: {} as never,
  rows: [{ id: 'r1', ratios: [1], columns: [{ id: 'c1', blocks: [blockWith(attrs) as never] }] }],
} as unknown as Design);
const three = [{ label: 'A', url: 'https://a.example/' }, { label: 'B', url: 'https://b.example/' }, { label: 'C', url: 'https://c.example/' }];

describe('list attribute (core)', () => {
  const norm = (attrs: unknown) => reg.get('test/links')!.attrs(blockWith(attrs as Record<string, unknown>) as never) as { links: ListItem[] };
  it('normalizes items like single values, uses the default, cuts to max and fills to min', () => {
    expect(norm({}).links).toEqual([{ label: 'Home', url: 'https://example.com/', bold: false }]);
    expect(norm({ links: [{ label: 'x'.repeat(30), url: 'javascript:alert(1)', bold: 'yes' }] }).links).toEqual([{ label: 'x'.repeat(20), url: '#', bold: false }]);
    expect(norm({ links: [...three, { label: 'D' }] }).links.map((l) => l.label)).toEqual(['A', 'B', 'C']);
    expect(norm({ links: [] }).links).toEqual([{ label: '', url: '#', bold: false }]); // min 1
    expect(norm({ links: 'nope' }).links).toHaveLength(1); // not an array: default
    expect(norm({ links: [42, null] }).links).toEqual([{ label: '', url: '#', bold: false }, { label: '', url: '#', bold: false }]);
  });
  it('reports what it changed (normalizeCustomBlock)', () => {
    const errs: string[] = [];
    const c = { errors: [] as { path: string; message: string }[] };
    normalizeCustomBlock(blockWith({ links: [...three, { label: 'D' }, 5] }) as never, reg, c as never);
    for (const e of c.errors) errs.push(`${e.path}: ${e.message}`);
    expect(errs.join('\n')).toMatch(/links: more than 3 items; cut/);
  });
  it('rejects nested lists, a list without item values and a non-array default', () => {
    const def = (attributes: unknown) => () => defineBlocks([{ type: 'test/x', title: 'X', attributes, render: (_a: unknown, ctx: CustomRenderCtx) => ctx.html`` } as never]);
    expect(def({ l: { type: 'list', item: { inner: { type: 'list', item: { a: { type: 'string' } } } } } })).toThrow(/cannot be nested/);
    expect(def({ l: { type: 'list', item: {} } })).toThrow(/needs `item`/);
    expect(def({ l: { type: 'list', item: { a: { type: 'string' } }, default: 'x' } })).toThrow(/default must be an array/);
    expect(def({ l: { type: 'list', item: { a: { type: 'string' } }, min: 2, max: 1 } })).not.toThrow(); // min clamped to max
  });
  it('JSON schema: an array of item objects with the bounds', () => {
    const s = JSON.stringify(getDesignJsonSchema(blocks));
    expect(s).toContain('"links":{"type":"array","maxItems":3,"minItems":1,"items":{"type":"object","properties":{"label":{"type":"string","maxLength":20}');
  });
  it('render gets the normalized list', () => {
    const html = renderHtml(design({ links: three }), { blocks });
    expect(html.indexOf('https://a.example/')).toBeLessThan(html.indexOf('https://c.example/'));
  });
});

let ed: EditorInstance | null = null;
afterEach(() => { ed?.destroy(); ed = null; document.body.replaceChildren(); });
const mount = (attrs: Record<string, unknown>, locale: 'en' | 'ja' = 'en') => {
  const el = document.createElement('div');
  document.body.append(el);
  ed = createEditor(el, { design: design(attrs), blocks, locale });
  el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
  return el;
};
const listOf = () => (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: { links: ListItem[] } }).attrs.links;
const labels = () => listOf().map((l) => l.label);
const items = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('.mc-panel .mc-list-item'));
const btn = (el: HTMLElement, i: number, act: string) => el.querySelector<HTMLButtonElement>(`.mc-panel .mc-list-item[data-index="${i}"] [data-list-act="${act}"]`)!;
const live = (el: HTMLElement) => (el.querySelector('.mc-live')?.textContent ?? '').replace(/\u200b/g, '');

describe('list field (panel)', () => {
  it('one card per item: numbered title with the title value, the item fields, count / max', () => {
    const el = mount({ links: three.slice(0, 2) });
    expect(items(el)).toHaveLength(2);
    expect(items(el)[1].querySelector('.mc-list-title')!.textContent).toBe('Link 2 · B');
    expect(items(el)[0].querySelectorAll('.mc-list-body [data-attr]')).toHaveLength(3);
    expect(el.querySelector('.mc-panel .mc-list-count')!.textContent).toBe('2 / 3');
    expect(btn(el, 0, 'up').disabled).toBe(true);
    expect(btn(el, 1, 'down').disabled).toBe(true);
    expect(btn(el, 0, 'grip').getAttribute('aria-label')).toBe('Reorder A: drag, or press the up and down arrow keys');
  });

  it('editing an item field writes that item; typing is one undo step per field', () => {
    const el = mount({ links: three.slice(0, 2) });
    const input = items(el)[1].querySelector<HTMLInputElement>('[data-attr="label"]')!;
    for (const v of ['Bl', 'Blo', 'Blog']) { input.value = v; input.dispatchEvent(new Event('input', { bubbles: true })); }
    expect(labels()).toEqual(['A', 'Blog']);
    expect(ed!.exportHtml()).toContain('Blog');
    const box = items(el)[0].querySelector<HTMLInputElement>('[data-attr="bold"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(listOf()[0].bold).toBe(true);
    ed!.undo();
    expect(listOf()[0].bold).toBe(false);
    ed!.undo();
    expect(labels()).toEqual(['A', 'B']);
  });

  it('add: a default item, focus in its first field, announced; disabled at max', () => {
    const el = mount({ links: three.slice(0, 2) });
    el.querySelector<HTMLButtonElement>('.mc-panel .mc-list-add')!.click();
    expect(listOf()).toHaveLength(3);
    expect(listOf()[2]).toEqual({ label: '', url: '#', bold: false });
    expect(document.activeElement).toBe(items(el)[2].querySelector('[data-attr="label"]'));
    expect(live(el)).toBe('Link 3 added (3 in the list).');
    const add = el.querySelector<HTMLButtonElement>('.mc-panel .mc-list-add')!;
    expect(add.disabled).toBe(true);
    expect(el.querySelector('.mc-panel .mc-list-limit')!.textContent).toBe('Maximum reached (3).');
    ed!.undo(); // one step
    expect(listOf()).toHaveLength(2);
  });

  it('remove: focus to the neighbour, announced, one undo step; disabled at min', () => {
    const el = mount({ links: three });
    btn(el, 2, 'remove').click();
    expect(labels()).toEqual(['A', 'B']);
    expect(document.activeElement).toBe(btn(el, 1, 'remove'));
    expect(live(el)).toBe('C removed (2 left).');
    btn(el, 0, 'remove').click();
    expect(labels()).toEqual(['B']);
    expect(btn(el, 0, 'remove').disabled).toBe(true); // min 1
    expect(document.activeElement).toBe(btn(el, 0, 'grip')); // (not the disabled remove button: focus is not lost)
    ed!.undo();
    expect(labels()).toEqual(['A', 'B']);
    ed!.undo();
    expect(labels()).toEqual(['A', 'B', 'C']);
  });

  it('move by the arrow buttons: focus follows the item (the grip at the ends), announced, one undo step each', () => {
    const el = mount({ links: three });
    btn(el, 0, 'down').click();
    expect(labels()).toEqual(['B', 'A', 'C']);
    expect(document.activeElement).toBe(btn(el, 1, 'down'));
    expect(live(el)).toBe('A moved to position 2 of 3.');
    btn(el, 1, 'down').click(); // to the bottom: its down arrow is disabled -> the grip
    expect(labels()).toEqual(['B', 'C', 'A']);
    expect(document.activeElement).toBe(btn(el, 2, 'grip'));
    ed!.undo();
    expect(labels()).toEqual(['B', 'A', 'C']);
    ed!.undo();
    expect(labels()).toEqual(['A', 'B', 'C']);
  });

  it('keyboard: arrow keys / Home / End on the grip, Alt+Arrow in the card (not while typing)', () => {
    const el = mount({ links: three });
    const key = (t: HTMLElement, k: string, alt = false) => t.dispatchEvent(new KeyboardEvent('keydown', { key: k, altKey: alt, bubbles: true, cancelable: true }));
    key(btn(el, 0, 'grip'), 'ArrowDown');
    expect(labels()).toEqual(['B', 'A', 'C']);
    expect(document.activeElement).toBe(btn(el, 1, 'grip'));
    key(btn(el, 1, 'grip'), 'End');
    expect(labels()).toEqual(['B', 'C', 'A']);
    key(btn(el, 2, 'grip'), 'Home');
    expect(labels()).toEqual(['A', 'B', 'C']);
    key(btn(el, 0, 'grip'), 'ArrowUp'); // already first: nothing, no undo step
    expect(labels()).toEqual(['A', 'B', 'C']);
    key(btn(el, 2, 'remove'), 'ArrowUp', true);
    expect(labels()).toEqual(['A', 'C', 'B']);
    const input = items(el)[0].querySelector<HTMLInputElement>('[data-attr="label"]')!;
    key(input, 'ArrowDown', true); // a text field keeps Alt+Arrow
    expect(labels()).toEqual(['A', 'C', 'B']);
  });

  it('Japanese labels and announcements', () => {
    const el = mount({ links: three.slice(0, 2) }, 'ja');
    expect(el.querySelector('.mc-panel .mc-list-add')!.textContent).toBe('リンクを追加');
    expect(btn(el, 1, 'up').getAttribute('aria-label')).toBe('Bを上へ移動');
    btn(el, 1, 'up').click();
    expect(live(el)).toBe('Bを 2 件中 1 番目に移動しました。');
    btn(el, 0, 'remove').click();
    expect(live(el)).toBe('Bを削除しました。残り 1 件です。');
    expect(el.querySelector('.mc-panel .mc-list-limit')!.textContent).toBe('下限(1 件)に達しました。');
  });
  // #115 × #128: a list item's text field keeps the item value's maxLength (its own spec, not the block attribute's)
  it('an item text field: limit from the item spec, a paste cut before a merge tag, counter', () => {
    const el = mount({ links: [{ label: 'x'.repeat(10), url: 'https://a.example/' }] });
    const input = items(el)[0].querySelector<HTMLInputElement>('input[data-attr="label"]')!;
    expect(input.dataset.maxlength).toBe('20');
    expect(input.maxLength).toBe(-1);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)!.textContent).toBe('Up to 20 characters');
    expect(items(el)[0].querySelector('input[data-attr="url"]')!.getAttribute('data-maxlength')).toBeNull();
    input.value = `${'x'.repeat(10)}ab {{first_name}}`;
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(input.value).toBe(`${'x'.repeat(10)}ab `);
    expect(labels()).toEqual([`${'x'.repeat(10)}ab `]);
    expect(input.closest('label')!.querySelector('.mc-count')!.textContent).toContain('Cut to the limit of 20');
  });
});

// ROADMAP 3-3 (stage 1): `derive` runs for a top-level field edit only, never for a list item or list action
describe('derive and list fields', () => {
  it('a list item edit or a list action does not call derive; a top-level field does, with its key', () => {
    const calls: string[] = [];
    const withDerive = defineBlocks([{
      ...links,
      panel: [{ id: 'links', title: 'Links', fields: [...links.panel![0].fields, { kind: 'text', key: 'color', label: 'Color' }] }], // a text field: it has data-attr
      derive: (_a, change) => { calls.push(change.key); return undefined; },
    } as CustomBlockDefinition<LinksAttrs>]);
    const el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { design: design({ links: three.slice(0, 2) }), blocks: withDerive, locale: 'en' });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    const label = items(el)[0].querySelector<HTMLInputElement>('[data-attr="label"]')!;
    label.value = 'Home';
    label.dispatchEvent(new Event('input', { bubbles: true }));
    btn(el, 1, 'up').click();
    expect(calls).toEqual([]);
    const color = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="color"]')!;
    color.value = '#ff0000';
    color.dispatchEvent(new Event('input', { bubbles: true }));
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls)).toEqual(new Set(['color']));
  });
});

describe('derive in the panel: invalid values, fields without an input', () => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- attrs need the index signature of a type alias
  type A = { href: string; n: number; color: string; title: string };
  const def = (derive: CustomBlockDefinition<A>['derive']): CustomBlockDefinition<A> => ({
    type: 'test/derive', title: 'D',
    attributes: { href: { type: 'url', default: '' }, n: { type: 'number', default: 5, min: 0, max: 10 }, color: { type: 'color', default: '#333333' }, title: { type: 'string', default: '' } },
    panel: [{ id: 's', title: 'S', fields: [{ kind: 'text', key: 'title', label: 'Title' }, { kind: 'url', key: 'href', label: 'Link' }, { kind: 'number', key: 'n', label: 'Count' }, { kind: 'color', key: 'color', label: 'Color' }] }],
    render: (a, c) => c.html`<p>${a.title}</p>`,
    derive,
  });
  const mountD = (d: CustomBlockDefinition<A>, attrs: Partial<A>) => {
    const el = document.createElement('div');
    document.body.append(el);
    const des = design(attrs);
    (des.rows[0].columns[0].blocks[0] as unknown as { type: string }).type = 'test/derive';
    ed = createEditor(el, { design: des, blocks: defineBlocks([d]), locale: 'en' });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    return el;
  };
  const attrsNow = () => (ed!.getDesign().rows[0].columns[0].blocks[0] as unknown as { attrs: A }).attrs;
  const typeTitle = (el: HTMLElement, v: string) => {
    const input = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="title"]')!;
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input;
  };
  it('a value the normalizer reports an error for is dropped, never replaced by the default; the rest is kept', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const el = mountD(def(() => ({ href: 'javascript:alert(1)', n: 'abc' as never, color: '#ff0000' })), { href: 'https://mine.example/x', n: 8 });
    typeTitle(el, 'Hi');
    expect(attrsNow()).toMatchObject({ title: 'Hi', href: 'https://mine.example/x', n: 8, color: '#ff0000' });
    expect(err).toHaveBeenCalledTimes(2);
    expect(live(el)).toBe('Also updated: Color.');
    err.mockRestore();
  });
  it('a derived color shows in its field at once; the panel is not re-rendered', () => {
    const el = mountD(def((a) => ({ color: a.title === 'red' ? '#ff0000' : '#333333' })), {});
    const scroll = el.querySelector('.mc-panel > .mc-panel-scroll');
    const input = typeTitle(el, 'red');
    expect(attrsNow().color).toBe('#ff0000');
    expect(el.querySelector<HTMLInputElement>('.mc-panel input[type="color"]')!.value).toBe('#ff0000');
    expect(el.querySelector('.mc-panel .mc-hex')!.textContent).toBe('#ff0000');
    expect(el.querySelector('.mc-panel > .mc-panel-scroll')).toBe(scroll);
    expect(el.querySelector('.mc-panel input[data-attr="title"]')).toBe(input);
  });
  it('a value the normalizer only reformats is kept (a trimmed URL, list items in another key order)', () => {
    const withList = defineBlocks([{
      ...links,
      panel: [{ id: 'links', title: 'Links', fields: [...links.panel![0].fields, { kind: 'text', key: 'color', label: 'Color' }] }],
      derive: (_a, { key }) => (key === 'color' ? { links: [{ url: 'https://z.example/', label: 'Z', bold: true }] } : undefined),
    } as CustomBlockDefinition<LinksAttrs>]);
    const el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { design: design({ links: three.slice(0, 1) }), blocks: withList, locale: 'en' });
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    const color = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="color"]')!;
    color.value = '#ff0000';
    color.dispatchEvent(new Event('input', { bubbles: true }));
    expect(labels()).toEqual(['Z']);
    expect(items(el)).toHaveLength(1);
    expect(items(el)[0].querySelector<HTMLInputElement>('[data-attr="label"]')!.value).toBe('Z');
    expect(live(el)).toBe('Also updated: Links.');
    ed.destroy();
    document.body.replaceChildren();
    const el2 = mountD(def(() => ({ href: '  https://x.example/  ' })), {});
    typeTitle(el2, 'Hi');
    expect(attrsNow().href).toBe('https://x.example/');
  });
  it('an attribute shown by two fields: both are rebuilt', () => {
    const d = def((a) => (a.title === 'go' ? { href: 'https://ok.example/' } : undefined));
    const twice = { ...d, panel: [...d.panel!, { id: 't', title: 'T', fields: [{ kind: 'url' as const, key: 'href', label: 'Link again' }] }] };
    const el = mountD(twice, {});
    typeTitle(el, 'go');
    const hrefs = Array.from(el.querySelectorAll<HTMLInputElement>('.mc-panel input[data-attr="href"]'));
    expect(hrefs.map((x) => x.value)).toEqual(['https://ok.example/', 'https://ok.example/']);
  });
  it('a URL typed earlier and dropped is not shown again over a derived value', () => {
    const el = mountD(def((a) => (a.title === 'go' ? { href: 'https://ok.example/' } : undefined)), {});
    const href = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="href"]')!;
    href.value = 'javascript:bad';
    href.dispatchEvent(new Event('input', { bubbles: true }));
    href.dispatchEvent(new Event('change', { bubbles: true }));
    typeTitle(el, 'go');
    expect(attrsNow().href).toBe('https://ok.example/');
    const now = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="href"]')!;
    expect(now.value).toBe('https://ok.example/');
    expect(now.getAttribute('aria-invalid')).toBeNull();
    // and after a full re-render (selecting the block again)
    el.querySelector<HTMLElement>('.mc-block[data-id="b1"]')!.click();
    expect(el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="href"]')!.value).toBe('https://ok.example/');
  });
});

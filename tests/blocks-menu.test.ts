// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { auditDesign, createDesign, createEditor, createRow, defineBlocks, renderHtml, renderPlainText, type Design, type EditorInstance } from '../src';
import { menuBlock, menuItems, MENU_ITEMS, type MenuAttrs } from '../src/blocks';
import { renderBlockContent } from '../src/core/render';

const blocks = defineBlocks([menuBlock]);
function withMenu(attrs: Partial<MenuAttrs> = {}, extra: Partial<Design['body']> = {}): Design {
  const d = createDesign();
  Object.assign(d.body, extra);
  const r = createRow([1]);
  r.columns[0].blocks.push({ id: 'm1', type: 'mailcraft/menu', padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs });
  d.rows.push(r);
  return d;
}
/** The menu block's own markup in the export (between the cell's start and end). */
const menuHtml = (attrs: Partial<MenuAttrs> = {}) => {
  const html = renderHtml(withMenu(attrs), { blocks });
  const m = /<p style="margin:0;text-align:[^"]*;font-size:\d+px;line-height:1\.8">[\s\S]*?<\/p>/.exec(html);
  return m ? m[0] : '';
};

describe('mailcraft/menu: render', () => {
  it('defaults: four links separated by bars, centered, bold, in one wrapping line of whole items', async () => {
    const m = menuHtml();
    expect(m).toContain('text-align:center');
    expect((m.match(/<a /g) ?? []).length).toBe(4);
    expect((m.match(/>\|</g) ?? []).length).toBe(3); // separators only between items
    expect(m.match(/white-space:nowrap/g)?.length).toBe(4); // separator + label never split
    expect(m).toContain('font-weight:700');
    await expect(m + '\n').toMatchFileSnapshot('./golden/__blocks__/menu-default.html');
  });

  it('hidden items, separators, alignment, colors, uppercase / underline', async () => {
    const m = menuHtml({
      label1: 'Home', url1: 'https://shop.test/', label2: '', label3: 'Sale', url3: '/sale', label4: '  ', label5: 'Help', url5: 'mailto:help@shop.test',
      separator: 'dot', align: 'left', fontSize: 16, spacing: 20, bold: false, uppercase: true, underline: true,
      linkColor: '#ff0000', separatorColor: '#00ff00',
    });
    expect((m.match(/<a /g) ?? []).length).toBe(3); // empty / blank labels hidden
    expect(m).toContain('href="https://shop.test/"');
    expect(m).toContain('href="/sale"');
    expect(m).toContain('href="mailto:help@shop.test"');
    expect(m).toContain('text-align:left');
    expect(m).toContain('font-size:16px');
    expect(m).toContain('padding:0 10px 0 6px'); // spacing 20 -> 10 each side, minus the space (0.27em of 16px)
    expect(m).toContain('color:#ff0000');
    expect(m).toContain('color:#00ff00');
    expect(m).toContain('text-transform:uppercase');
    expect(m).toContain('text-decoration:underline');
    expect(m).toContain('font-weight:400');
    expect((m.match(/>·</g) ?? []).length).toBe(2);
    await expect(m + '\n').toMatchFileSnapshot('./golden/__blocks__/menu-styled.html');
    expect(menuHtml({ separator: 'none' })).not.toMatch(/>[|·/]</);
  });

  it('hostile values: labels escaped, unsafe URLs replaced, colors validated; nothing executable', () => {
    const m = menuHtml({
      label1: '<img src=x onerror=alert(1)>', url1: 'javascript:alert(1)', label2: '"><script>x</script>', url2: 'data:text/html,hi',
      linkColor: 'red;background:url(javascript:x)', separatorColor: 'expression(alert(1))',
    });
    expect(m).not.toMatch(/<img|<script|javascript:|data:text|expression\(/i);
    expect(m).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(m).toContain('href="#"');
  });

  it('merge tags stay whole in labels and URLs (wrap-safe)', () => {
    const m = menuHtml({ label1: '{{first_name}}’s account', url1: '{{account_url}}', label2: 'Preferences', url2: '{{ preferences_url }}' });
    expect(m).toContain('href="{{account_url}}"');
    expect(m).toContain('{{first_name}}');
  });

  it('a very long label may break inside (the #74 long-run wrap, so narrow columns never overflow); its text is intact', () => {
    const m = menuHtml({ label1: 'Supercalifragilisticexpialidocious12' });
    expect(m.replace(/<[^>]+>/g, '').replace(/&#8203;|\u200b/g, '')).toContain('Supercalifragilisticexpialidocious12');
    expect(m).toContain('word-break:break-all');
  });

  it('no items: nothing in the export, a dash on the canvas', () => {
    const none = { label1: '', label2: '', label3: '', label4: '' };
    expect(menuHtml(none)).toBe('');
    const d = withMenu(none);
    const blk = d.rows[0].columns[0].blocks[0];
    expect(renderBlockContent(blk, { blocks })).toContain('—');
  });

  it('dark mode: inherited link / separator colors make the export pin the defaults; own colors do not need them', () => {
    expect(menuBlock.inheritsColor!({ ...defaults(), linkColor: '', separatorColor: '' })).toEqual({ text: true, link: true });
    expect(menuBlock.inheritsColor!({ ...defaults(), linkColor: '#111111', separatorColor: '#999999' })).toEqual({ text: false, link: false });
    expect(menuBlock.inheritsColor!({ ...defaults(), separator: 'none' })).toEqual({ text: false, link: true });
  });

  it('every slot is editable and attribute keys match the panel', () => {
    expect(MENU_ITEMS).toBe(6);
    const keys = menuBlock.panel!.flatMap((s) => s.fields).flatMap((f) => ('key' in f ? [f.key] : []));
    for (const k of keys) expect(Object.keys(menuBlock.attributes)).toContain(k);
    for (let n = 1; n <= 6; n++) expect(keys).toEqual(expect.arrayContaining([`label${n}`, `url${n}`]));
  });
});

const defaults = (): MenuAttrs => Object.fromEntries(Object.entries(menuBlock.attributes).map(([k, s]) => [k, s.default])) as MenuAttrs;

describe('mailcraft/menu: plain text and audit', () => {
  it('plain text: one line per item with its link', () => {
    const t = renderPlainText(withMenu({ url1: 'https://shop.test/', url2: 'https://shop.test/new', url3: 'https://shop.test/sale', url4: 'https://shop.test/about' }), { blocks });
    expect(t).toMatch(/Shop.*https:\/\/shop\.test\//);
    expect(t).toMatch(/About.*https:\/\/shop\.test\/about/);
  });

  it('audit: items without a link, and a menu without items', () => {
    const msgs = (d: Design, locale: 'en' | 'ja' = 'en') => auditDesign(d, { blocks, locale }).filter((i) => i.code === 'block-custom').map((i) => i.message);
    expect(msgs(withMenu())).toHaveLength(4); // default "#" links
    expect(msgs(withMenu())[0]).toContain('"Shop" has no link');
    expect(msgs(withMenu({}), 'ja')[0]).toContain('「Shop」にリンク');
    expect(msgs(withMenu({ url1: 'https://a.test', url2: 'https://a.test', url3: 'https://a.test', url4: 'https://a.test' }))).toEqual([]);
    expect(msgs(withMenu({ label1: '', label2: '', label3: '', label4: '' }))[0]).toContain('no items');
  });

  it('menuItems: visible items in slot order', () => {
    expect(menuItems({ ...defaults(), label2: '', label6: 'Last', url6: '/x' }).map((i) => [i.n, i.label])).toEqual([[1, 'Shop'], [3, 'Sale'], [4, 'About'], [6, 'Last']]);
  });
});

describe('mailcraft/menu: in the editor', () => {
  let ed: EditorInstance | null = null;
  afterEach(() => { ed?.destroy(); ed = null; document.body.replaceChildren(); });

  it('palette tile; panel edits change the canvas and the export; one undo step per field', () => {
    const el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { locale: 'en', design: withMenu(), blocks });
    expect(el.querySelector('.mc-palette [data-block-type="mailcraft/menu"]')?.textContent).toContain('Menu');
    el.querySelector<HTMLElement>('.mc-block[data-id="m1"]')!.click();
    const input = el.querySelector<HTMLInputElement>('.mc-panel input[data-attr="label2"]')!;
    input.value = 'Journal';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.querySelector('.mc-block[data-id="m1"]')!.textContent).toContain('Journal');
    expect(ed.exportHtml()).toContain('>Journal</a>');
    ed.undo();
    expect(ed.exportHtml()).toContain('>New in</a>');
  });

  it('Japanese UI: title and panel labels', () => {
    const el = document.createElement('div');
    document.body.append(el);
    ed = createEditor(el, { locale: 'ja', design: withMenu(), blocks });
    expect(el.querySelector('.mc-palette [data-block-type="mailcraft/menu"]')?.textContent).toContain('メニュー');
    el.querySelector<HTMLElement>('.mc-block[data-id="m1"]')!.click();
    expect(el.querySelector('.mc-panel')!.textContent).toContain('項目 1');
  });
});

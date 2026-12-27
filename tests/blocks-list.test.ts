/** What docs/requirements/list-block.md does not say about "mailcraft/list": markup, options, the editor. The rest: list-block.spec.test.ts. */
import { afterEach, describe, expect, it } from 'vitest';
import { auditDesign, createDesign, createEditor, createRow, defineBlocks, renderHtml, renderPlainText, type Design, type EditorInstance } from '../src';
import { createListBlock, LIST_TEXT, listBlock } from '../src/blocks';

const blocks = defineBlocks([listBlock]);
const withList = (attrs: Record<string, unknown> = {}): Design => {
  const d = createDesign();
  const r = createRow([1]);
  r.columns[0].blocks.push({ id: 'l1', type: 'mailcraft/list', padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs: attrs as never });
  d.rows.push(r);
  return d;
};
const items = (...t: string[]) => t.map((text) => ({ text }));
const table = (d: Design) => /<table role="presentation" cellpadding="0" cellspacing="0" border="0">[\s\S]*?<\/table>/.exec(renderHtml(d, { blocks }))?.[0] ?? '';

describe('mailcraft/list', () => {
  it('markup: one table row per item', async () => {
    await expect(table(withList()) + '\n').toMatchFileSnapshot('./golden/__blocks__/list-default.html');
    await expect(table(withList({ style: 'number', markerColor: '#1a56db', fontSize: 18, spacing: 10, items: items('One', '<b>Two</b> & {{ name }}') })) + '\n').toMatchFileSnapshot('./golden/__blocks__/list-styled.html');
  });

  it('the column of the marks grows with the digits of the last number', () => {
    const width = (n: number) => Number(/<td width="(\d+)"/.exec(table(withList({ style: 'number', items: items(...Array.from({ length: n }, () => 'x')) })))![1]);
    expect(width(9)).toBeLessThan(width(10));
    expect(width(10)).toBe(width(50));
  });

  it('plain text: a long item continues under its text, not under the mark', () => {
    const text = renderPlainText(withList({ items: items('word '.repeat(20)) }), { blocks }).split('\n');
    expect(text[0]).toMatch(/^- word/);
    expect(text[1]).toMatch(/^ {2}word/);
  });

  it('audit: both backgrounds are checked, and the message names the background, the color and the needed contrast', () => {
    const d = withList({ style: 'number', markerColor: '#777777', items: items('x') });
    Object.assign(d.body, { contentBackgroundColor: '#ffffff', dark: { contentBackgroundColor: '#202020' } });
    const messages = (locale: 'en' | 'ja') => auditDesign(d, { blocks, locale }).filter((i) => i.code === 'block-custom').map((i) => i.message);
    expect(messages('en')).toEqual([expect.stringMatching(/#777777 is hard to see on the background \(contrast 4\.47:1, needs 4\.5:1\)/), expect.stringMatching(/#777777 is hard to see in dark mode .*needs 4\.5:1/)]);
    expect(messages('ja')).toHaveLength(2);
  });

  describe('in the editor', () => {
    let ed: EditorInstance | undefined;
    afterEach(() => { ed?.destroy(); ed = undefined; document.body.innerHTML = ''; });
    it('a new list has the items of `createListBlock({ items })`; an empty list shows a hint on the canvas', () => {
      const ja = defineBlocks([createListBlock({ items: LIST_TEXT.ja })]);
      expect((ja.get('mailcraft/list')!.create('x').attrs.items as { text: string }[]).map((i) => i.text)).toEqual([...LIST_TEXT.ja]);
      const el = document.createElement('div');
      document.body.append(el);
      ed = createEditor(el, { blocks, design: withList({ items: [] }), locale: 'ja' });
      expect(el.querySelector('[data-block-id="l1"], [data-id="l1"]')?.textContent).toContain('—');
      expect(ed.exportHtml()).not.toContain('—');
    });
  });
});

// @vitest-environment jsdom
/**
 * #127: a plugin `string` attribute over its maxLength (possible via the API / loadDesign) is cut keeping merge tags whole.
 * The export already got the custom `mergeTagSyntax` delimiters (#118); the plain-text part and the editor canvas now do too.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, defineBlocks, renderHtml, renderPlainText, type CustomBlockDefinition, type Design, type EditorInstance } from '../src';
import { renderBlockContent } from '../src/core/render';

const note: CustomBlockDefinition = {
  type: 'acme/note', title: 'Note',
  attributes: { text: { type: 'string', default: '', maxLength: 12 } },
  render: (a, c) => c.html`<p>${a.text}</p>`,
  plainText: (a) => `NOTE: ${a.text as string}`,
};
const blocks = defineBlocks([note]);
const SYNTAX = { open: '[[', close: ']]' };
// the limit (12) falls inside the tag: "Hi there [[f" when sliced
const VALUE = 'Hi there [[first_name]]!';
const design = (): Design => ({
  body: {} as never,
  rows: [{ id: 'r1', ratios: [1], columns: [{ id: 'c1', blocks: [{ id: 'b1', type: 'acme/note', padding: { top: 0, right: 0, bottom: 0, left: 0 }, attrs: { text: VALUE } } as never] }] }],
} as unknown as Design);
const block = () => design().rows[0].columns[0].blocks[0];

describe('maxLength cut with custom merge-tag delimiters (#127)', () => {
  it('renderPlainText: the tag is dropped whole with mergeTagSyntax, split without (as before)', () => {
    expect(renderPlainText(design(), { blocks, mergeTagSyntax: SYNTAX })).toContain('NOTE: Hi there\n');
    expect(renderPlainText(design(), { blocks, mergeTagSyntax: SYNTAX })).not.toContain('[[');
    expect(renderPlainText(design(), { blocks })).toContain('NOTE: Hi there [[f'); // no delimiters given: the old behavior
    expect(renderPlainText(design(), { blocks, mergeTagSyntax: 'mailchimp' })).toContain('NOTE: Hi there [[f'); // presets do not change it
  });

  it('renderBlockContent (the canvas render) and renderHtml agree', () => {
    expect(renderBlockContent(block(), { blocks, mergeTagSyntax: SYNTAX })).toContain('<p>Hi there </p>');
    expect(renderBlockContent(block(), { blocks })).toContain('Hi there [[f');
    expect(renderHtml(design(), { blocks, mergeTagSyntax: SYNTAX })).toContain('Hi there </p>');
  });

  describe('editor', () => {
    let ed: EditorInstance | null = null;
    afterEach(() => { ed?.destroy(); ed = null; document.body.replaceChildren(); });
    const mount = (opts: Parameters<typeof createEditor>[1]) => { const el = document.createElement('div'); document.body.append(el); ed = createEditor(el, opts); return el; };

    it('canvas and the plain-text preview use the editor mergeTagSyntax, also after setMergeTags changes it', () => {
      const el = mount({ design: design(), blocks, mergeTagSyntax: SYNTAX });
      const canvasText = () => el.querySelector('.mc-block[data-id="b1"] p')?.textContent;
      expect(canvasText()).toBe('Hi there ');
      el.querySelector<HTMLButtonElement>('[data-action="preview"]')!.click();
      el.querySelector<HTMLButtonElement>('.mc-pv [data-tab="text"]')!.click();
      expect(el.querySelector('.mc-pv-text')?.textContent).toContain('NOTE: Hi there\n');
      expect(el.querySelector('.mc-pv-text')?.textContent).not.toContain('[[');
      ed!.setMergeTags([], 'curly'); // back to a preset: custom tags are text again
      ed!.loadDesign(design());
      expect(canvasText()).toBe('Hi there [[f');
    });
  });
});

/**
 * First-party block "mailcraft/list" (ROADMAP 3-5): a bullet or numbered list whose marks can have their own color, built
 * on the public custom-block API. What it must do: docs/requirements/list-block.md (run as tests).
 *
 *   import { createEditor, defineBlocks, renderHtml } from 'mailcraft';
 *   import { listBlock } from 'mailcraft/blocks';
 *   const blocks = defineBlocks([listBlock]);
 *   createEditor(el, { blocks });   renderHtml(design, { blocks });
 *
 * Exported as a table with one row per item (mark | text), not as `<ul>`: an `<li>` can only color its mark together with
 * its text, and giving the text its color back would pin it in dark mode. The table also lines up the second line of a
 * long item with the first, in Outlook too. Without a mark color, mark and text inherit the email's color.
 */
import type { CustomBlockDefinition, CustomRenderCtx, LocalizedText } from '../index.js';

/** Most items in one list. */
export const LIST_ITEMS = 50;
/** The items of a new block per language, for `createListBlock({ items })`. */
export const LIST_TEXT = { en: ['First item', 'Second item', 'Third item'], ja: ['1つ目の項目', '2つ目の項目', '3つ目の項目'] } as const;

// a type, not an interface: `CustomBlockDefinition<A extends Attrs>` needs the implicit index signature of a type alias
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type ListEntry = { text: string };
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type ListAttrs = { items: ListEntry[]; style: string; markerColor: string; fontSize: number; spacing: number };

export interface ListBlockOptions {
  /** The items of a new block, e.g. `LIST_TEXT.ja` for a Japanese editor (default `LIST_TEXT.en`). Stored in the block like any edit. */
  items?: readonly string[];
}

const numbered = (a: ListAttrs) => a.style === 'number';
/** The items a reader sees: those with a text (invisible characters, as pasted from web pages, are none), in order. */
export const listItems = (a: ListAttrs): string[] => a.items.map((i) => i.text.trim()).filter((t) => t.replace(/[\p{Cf}\s]/gu, ''));
const mark = (a: ListAttrs, index: number) => (numbered(a) ? `${index + 1}.` : '•');

export function createListBlock(opts: ListBlockOptions = {}): CustomBlockDefinition<ListAttrs> {
  return {
    type: 'mailcraft/list',
    title: { en: 'List', ja: 'リスト' },
    description: { en: 'A bullet or numbered list with colored marks', ja: 'マークの色を選べる箇条書きと番号付きの一覧' },
    keywords: ['list', 'bullet', 'bullets', 'numbered', 'ordered', 'items', 'リスト', '箇条書き', '番号', '一覧', '項目'],
    icon: '<circle cx="5" cy="7" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="5" cy="17" r="1.5"/><path d="M10 7h10M10 12h10M10 17h10"/>',
    attributes: {
      items: { type: 'list', max: LIST_ITEMS, item: { text: { type: 'string' } }, default: (opts.items ?? LIST_TEXT.en).map((text) => ({ text })) },
      style: { type: 'enum', options: ['bullet', 'number'], default: 'bullet' },
      markerColor: { type: 'color', default: '', allowEmpty: true },
      fontSize: { type: 'number', min: 10, max: 28, default: 15 },
      spacing: { type: 'number', min: 0, max: 40, default: 4 },
    },
    panel: [
      { id: 'items', title: { en: 'Items', ja: '項目' }, fields: [
        { kind: 'list', key: 'items', label: { en: 'Items', ja: '項目' }, itemLabel: { en: 'Item', ja: '項目' }, titleKey: 'text', fields: [
          { kind: 'text', key: 'text', label: { en: 'Text', ja: '文' } },
        ] },
        { kind: 'hint', text: { en: `Up to ${LIST_ITEMS} items. An item with empty text is not shown.`, ja: `項目は ${LIST_ITEMS} 個まで。文が空の項目は表示されません。` } },
      ] },
      { id: 'style', title: { en: 'Style', ja: 'スタイル' }, fields: [
        { kind: 'select', key: 'style', label: { en: 'Marks', ja: 'マーク' }, options: [['bullet', { en: 'Bullets •', ja: '箇条書き •' }], ['number', { en: 'Numbers 1.', ja: '番号 1.' }]] },
        { kind: 'color', key: 'markerColor', label: { en: 'Mark color (empty = text color)', ja: 'マークの色(空 = 文と同じ)' } },
        { kind: 'number', key: 'fontSize', label: { en: 'Font size', ja: '文字サイズ' } },
        { kind: 'number', key: 'spacing', label: { en: 'Space between items (px)', ja: '項目の間隔(px)' } },
      ] },
    ],
    render(a, ctx) {
      const html: CustomRenderCtx['html'] = (strings, ...values) => ctx.html(strings, ...values);
      const items = listItems(a);
      // nothing to show: an empty line in the export, a hint on the canvas
      if (!items.length) return ctx.export ? html`` : html`<p style="margin:0;color:#9ca3af;font-size:13px;">${'—'}</p>`;
      // the column fits the widest mark (a digit is about 0.6em) and a gap; `width` too, because Outlook reads that one
      const width = Math.round(a.fontSize * (numbered(a) ? 0.6 * String(items.length).length + 0.9 : 1.2));
      const color = a.markerColor ? `color:${ctx.color(a.markerColor, 'inherit')};` : '';
      const font = `font-size:${a.fontSize}px;line-height:1.6;`;
      // no width on the table: it would spread over the first column in clients that share the rest between both
      const rows = items.map((text, i) => {
        const gap = `vertical-align:top;padding:${i ? a.spacing : 0}px 0 0 0;`;
        return html`<tr><td width="${width}" valign="top" style="width:${width}px;white-space:nowrap;${gap}${font}${color}">${mark(a, i)}</td><td valign="top" style="${gap}${font}">${text}</td></tr>`;
      });
      return html`<table role="presentation" cellpadding="0" cellspacing="0" border="0">${rows}</table>`;
    },
    // as the text block writes a list: "- " or "1. ", the second line of a long item under the first
    plainText(a, ctx) {
      const tag = numbered(a) ? 'ol' : 'ul';
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return ctx.paragraphs(`<${tag}>${listItems(a).map((t) => `<li>${esc(t)}</li>`).join('')}</${tag}>`);
    },
    audit(a, ctx) {
      if (!listItems(a).length) ctx.report('warning', { en: 'The list has no items (every text is empty).', ja: '一覧に項目がありません(文がすべて空です)。' });
      // a number is read as text (4.5:1), a bullet is a shape (3:1); compared unrounded, shown rounded down
      const min = numbered(a) ? 4.5 : 3;
      const check = (ratio: number | null | undefined, message: (ratio: string) => LocalizedText) => {
        if (a.markerColor && listItems(a).length && typeof ratio === 'number' && ratio < min) ctx.report('warning', message((Math.floor(ratio * 100) / 100).toFixed(2)));
      };
      check(ctx.lightContrast?.(a.markerColor), (r) => ({ en: `The mark color ${a.markerColor} is hard to see on the background (contrast ${r}:1, needs ${min}:1).`, ja: `マークの色 ${a.markerColor} は背景にまぎれて見えにくくなります(コントラスト ${r}:1、${min}:1 必要)。` }));
      check(ctx.darkContrast(a.markerColor), (r) => ({ en: `The mark color ${a.markerColor} is hard to see in dark mode (contrast ${r}:1, needs ${min}:1).`, ja: `マークの色 ${a.markerColor} はダークモードで見えにくくなります(コントラスト ${r}:1、${min}:1 必要)。` }));
    },
    inheritsColor: () => ({ text: true, link: false }),
  };
}

/** The default block. */
export const listBlock: CustomBlockDefinition<ListAttrs> = createListBlock();

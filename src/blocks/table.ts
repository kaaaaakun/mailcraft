/**
 * First-party block "mailcraft/table" (ROADMAP 3-5): a data table (prices, dates, comparisons) of plain texts, built on the
 * public custom-block API. What it must do: docs/requirements/table-block.md (run as tests).
 *
 *   import { createEditor, defineBlocks, renderHtml } from 'mailcraft';
 *   import { tableBlock } from 'mailcraft/blocks';
 *   const blocks = defineBlocks([tableBlock]);
 *   createEditor(el, { blocks });   renderHtml(design, { blocks });
 *
 * Exported as a real table (role="table", `<th scope="col">`), so that screen readers say which column a cell is
 * in. The columns are equally wide and every text may break anywhere: that is what keeps six columns on a phone without
 * any media query. What is the same for every cell sits on the table, because 300 cells soon reach Gmail's 102 KB.
 */
import type { CustomBlockDefinition, CustomRenderCtx, LocalizedText } from '../core/index.js';
import { hasText } from './has-text.js';

/** Most rows and columns in an email. What is stored past them stays stored. */
export const TABLE_ROWS = 50;
export const TABLE_COLUMNS = 6;
/** The cells of a new block per language, for `createTableBlock({ cells })`. */
export const TABLE_TEXT = {
  en: [['Item', 'Price'], ['Coffee', '$4'], ['Tea', '$3']],
  ja: [['品名', '値段'], ['コーヒー', '400円'], ['紅茶', '350円']],
} as const;

// a type, not an interface: `CustomBlockDefinition<A extends Attrs>` needs the implicit index signature of a type alias
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type TableAttrs = { cells: string[][]; header: boolean; headerBackground: string; headerColor: string; borderColor: string; fontSize: number; cellPadding: number };

export interface TableBlockOptions {
  /** The cells of a new block, row by row, e.g. `TABLE_TEXT.ja` for a Japanese editor (default `TABLE_TEXT.en`). */
  cells?: readonly (readonly string[])[];
  /**
   * The pre-send check says so when a text is left out of the email because it is past row 50 or column 6 (default true).
   * `false` turns only this notice off; the email stays the same.
   */
  overLimitNotice?: boolean;
}

/** The rows that the email shows, all equally long: within the limits, without the rows that have no text. */
function shown(a: TableAttrs): { header: string[] | null; body: string[][] } {
  const rows = a.cells.slice(0, TABLE_ROWS).map((r) => r.slice(0, TABLE_COLUMNS));
  const columns = Math.max(0, ...rows.map((r) => r.length));
  const full = rows.map((r) => [...r, ...Array.from({ length: columns - r.length }, () => '')]);
  const filled = (r: string[]) => r.some(hasText);
  const header = a.header && full.length && filled(full[0]) ? full[0] : null;
  return { header, body: full.slice(a.header ? 1 : 0).filter(filled) };
}
const leftOut = (a: TableAttrs) => a.cells.some((r, i) => r.some((t, j) => (i >= TABLE_ROWS || j >= TABLE_COLUMNS) && hasText(t)));

/** A row of the plain-text version: "a / b / c". `ctx.line` joins neighbouring spaces, so the one after an empty cell is marked. */
const GAP = '\ue000';
const textRow = (cells: readonly string[]) => {
  const texts = cells.map((t) => t.split(/[\r\n]+/).map((x) => x.trim()).join(' ').trim());
  return texts.map((t, i) => (i ? `${texts[i - 1] ? ' ' : GAP}/ ${t}` : t)).join('');
};

export function createTableBlock(opts: TableBlockOptions = {}): CustomBlockDefinition<TableAttrs> {
  return {
    type: 'mailcraft/table',
    title: { en: 'Table', ja: '表' },
    description: { en: 'Prices, dates or comparisons in rows and columns', ja: '料金、日程、比較などを行と列に並べる' },
    keywords: ['table', 'rows', 'columns', 'cells', 'price', 'schedule', 'compare', '表', '行', '列', '料金', '日程', '比較'],
    icon: '<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M3.5 10h17M3.5 14.5h17M9.5 5v14M15 5v14"/>',
    attributes: {
      cells: { type: 'table', maxRows: TABLE_ROWS, maxColumns: TABLE_COLUMNS, default: opts.cells ?? TABLE_TEXT.en },
      header: { type: 'boolean', default: true },
      headerBackground: { type: 'color', default: '#f1f3f4', allowEmpty: true },
      headerColor: { type: 'color', default: '#202124' },
      borderColor: { type: 'color', default: '#dddddd', allowEmpty: true },
      fontSize: { type: 'number', min: 10, max: 28, default: 15 },
      cellPadding: { type: 'number', min: 0, max: 16, default: 8 },
    },
    panel: [
      { id: 'cells', title: { en: 'Cells', ja: 'セル' }, fields: [
        { kind: 'table', key: 'cells', label: { en: 'Cells', ja: 'セル' } },
        { kind: 'toggle', key: 'header', label: { en: 'The first row is the header', ja: '1 行目を見出しにする' } },
      ] },
      { id: 'style', title: { en: 'Style', ja: 'スタイル' }, fields: [
        { kind: 'color', key: 'headerBackground', label: { en: 'Header background (empty = none)', ja: '見出しの背景色(空 = なし)' } },
        { kind: 'color', key: 'headerColor', label: { en: 'Header text color', ja: '見出しの文字色' } },
        { kind: 'color', key: 'borderColor', label: { en: 'Line color (empty = no lines)', ja: '枠線の色(空 = なし)' } },
        { kind: 'number', key: 'fontSize', label: { en: 'Font size', ja: '文字サイズ' } },
        { kind: 'number', key: 'cellPadding', label: { en: 'Space in the cells (px)', ja: 'セルの余白(px)' } },
      ] },
    ],
    render(a, ctx) {
      const html: CustomRenderCtx['html'] = (strings, ...values) => ctx.html(strings, ...values);
      const { header, body } = shown(a);
      const columns = (header ?? body.at(0))?.length;
      // nothing to show: an empty line in the export, a hint on the canvas
      if (!columns) return ctx.export ? html`` : html`<p style="margin:0;color:#9ca3af;font-size:13px;">${'—'}</p>`;
      const font = `font-size:${a.fontSize}px;line-height:1.6;`; // on every cell: Outlook does not take it from the table
      const border = a.borderColor ? `border:1px solid ${ctx.color(a.borderColor, '#dddddd')};` : '';
      const width = `${Math.floor(100 / columns)}%`;
      const bg = a.headerBackground ? ctx.color(a.headerBackground, '') : '';
      const color = `color:${ctx.color(a.headerColor, 'inherit')};`;
      const th = (t: string) => (bg
        ? html`<th scope="col" width="${width}" align="left" bgcolor="${bg}" style="${border}${font}text-align:left;font-weight:bold;background-color:${bg};${color}">${t}</th>`
        : html`<th scope="col" width="${width}" align="left" style="${border}${font}text-align:left;font-weight:bold;${color}">${t}</th>`);
      // the first row decides the widths of a fixed table
      const td = (t: string, first: boolean) => (first ? html`<td width="${width}" style="${border}${font}">${t}</td>` : html`<td style="${border}${font}">${t}</td>`);
      const rows = body.map((r, i) => html`<tr align="left" valign="top">${r.map((t) => td(t, !header && i === 0))}</tr>`);
      return html`<table role="table" width="100%" cellpadding="${a.cellPadding}" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;word-break:break-word;overflow-wrap:break-word;">${header ? html`<tr align="left" valign="top">${header.map(th)}</tr>` : ''}${rows}</table>`;
    },
    plainText(a, ctx) {
      const { header, body } = shown(a);
      return [...(header ? [header] : []), ...body].flatMap((r) => ctx.line(textRow(r)).map((l) => l.replaceAll(`${GAP}/`, ' /')));
    },
    audit(a, ctx) {
      const { header, body } = shown(a);
      if (!header && !body.length) ctx.report('warning', { en: `The table has no text within its ${TABLE_ROWS} rows and ${TABLE_COLUMNS} columns, so the email shows no table.`, ja: `表に、メールに出る文がありません(${TABLE_ROWS} 行、${TABLE_COLUMNS} 列までのセルがすべて空です)。` });
      if (opts.overLimitNotice !== false && leftOut(a)) ctx.report('warning', { en: `A table shows up to ${TABLE_ROWS} rows and ${TABLE_COLUMNS} columns. The texts past that are not in the email.`, ja: `表は ${TABLE_ROWS} 行、${TABLE_COLUMNS} 列までです。超えた所の文はメールに出ません。` });
      if (!header) return;
      // read as text: 4.5:1, compared unrounded, shown rounded down
      const check = (ratio: number | null | undefined, message: (ratio: string) => LocalizedText) => {
        if (typeof ratio === 'number' && ratio < 4.5) ctx.report('warning', message((Math.floor(ratio * 100) / 100).toFixed(2)));
      };
      check(ctx.lightContrast?.(a.headerColor, a.headerBackground), (r) => ({ en: `The header text ${a.headerColor} is hard to read on its background (contrast ${r}:1, needs 4.5:1).`, ja: `見出し行の文字色 ${a.headerColor} は背景にまぎれて読みにくくなります(コントラスト ${r}:1、4.5:1 必要)。` }));
      check(ctx.darkContrast(a.headerColor, a.headerBackground), (r) => ({ en: `The header text ${a.headerColor} is hard to read in dark mode (contrast ${r}:1, needs 4.5:1).`, ja: `見出し行の文字色 ${a.headerColor} はダークモードで読みにくくなります(コントラスト ${r}:1、4.5:1 必要)。` }));
    },
    inheritsColor: () => ({ text: true, link: false }),
  };
}

/** The default block. */
export const tableBlock: CustomBlockDefinition<TableAttrs> = /* @__PURE__ */ createTableBlock();

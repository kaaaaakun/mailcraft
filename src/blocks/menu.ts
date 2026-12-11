/**
 * First-party block "mailcraft/menu" (ROADMAP 3-5): a row of navigation links ("Shop | New in | Sale | About"), built on
 * the public custom-block API (`defineBlocks`), so it renders the same way on the server and needs no core change.
 *
 *   import { createEditor, defineBlocks, renderHtml } from 'mailcraft';
 *   import { menuBlock } from 'mailcraft/blocks';
 *   const blocks = defineBlocks([menuBlock]);
 *   createEditor(el, { blocks });   renderHtml(design, { blocks });
 *
 * Up to six items (an empty label hides the item; v1 has fixed slots, the custom panel has no repeatable list yet).
 * The links wrap as whole items on narrow screens (separator and label never split), which works in every client
 * without media queries. Link and separator colors are optional: empty = the email's default colors, which the export
 * keeps readable in dark mode.
 */
import type { CustomBlockDefinition, CustomRenderCtx, SafeHtml } from '../index.js';

/** Number of item slots. */
export const MENU_ITEMS = 6;
const SLOTS = [1, 2, 3, 4, 5, 6] as const;

// a type, not an interface: `CustomBlockDefinition<A extends Attrs>` needs the implicit index signature of a type alias
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type MenuAttrs = {
  label1: string; url1: string; label2: string; url2: string; label3: string; url3: string;
  label4: string; url4: string; label5: string; url5: string; label6: string; url6: string;
  separator: string; align: string; fontSize: number; spacing: number; bold: boolean; uppercase: boolean; underline: boolean;
  linkColor: string; separatorColor: string;
};

const SEPARATORS: Record<string, string> = { bar: '|', dot: '·', slash: '/', none: '' };

/** The visible items: a label (trimmed) and its URL as stored. */
export function menuItems(a: MenuAttrs): { n: number; label: string; url: string }[] {
  return SLOTS.map((n) => ({ n, label: a[`label${n}`].trim(), url: a[`url${n}`].trim() })).filter((i) => i.label);
}

const label = (n: number) => ({ en: `Item ${n}`, ja: `項目 ${n}` });

export const menuBlock: CustomBlockDefinition<MenuAttrs> = {
  type: 'mailcraft/menu',
  title: { en: 'Menu', ja: 'メニュー' },
  description: { en: 'A row of navigation links', ja: '横に並んだナビゲーションのリンク' },
  keywords: ['menu', 'nav', 'navigation', 'links', 'header', 'メニュー', 'ナビ', 'リンク', 'ヘッダー'],
  icon: '<rect x="3" y="8.5" width="18" height="7" rx="1.5"/><path d="M6.5 12h2.5M10.75 12h2.5M15 12h2.5"/>',
  attributes: {
    label1: { type: 'string', default: 'Shop', maxLength: 40 }, url1: { type: 'url', default: '#' },
    label2: { type: 'string', default: 'New in', maxLength: 40 }, url2: { type: 'url', default: '#' },
    label3: { type: 'string', default: 'Sale', maxLength: 40 }, url3: { type: 'url', default: '#' },
    label4: { type: 'string', default: 'About', maxLength: 40 }, url4: { type: 'url', default: '#' },
    label5: { type: 'string', default: '', maxLength: 40 }, url5: { type: 'url', default: '' },
    label6: { type: 'string', default: '', maxLength: 40 }, url6: { type: 'url', default: '' },
    separator: { type: 'enum', options: ['bar', 'dot', 'slash', 'none'], default: 'bar' },
    align: { type: 'enum', options: ['left', 'center', 'right'], default: 'center' },
    fontSize: { type: 'number', min: 10, max: 28, default: 14 },
    spacing: { type: 'number', min: 0, max: 40, default: 10 },
    bold: { type: 'boolean', default: true },
    uppercase: { type: 'boolean', default: false },
    underline: { type: 'boolean', default: false },
    linkColor: { type: 'color', default: '', allowEmpty: true },
    separatorColor: { type: 'color', default: '', allowEmpty: true },
  },
  panel: [
    { id: 'items', title: { en: 'Links', ja: 'リンク' }, fields: [
      { kind: 'hint', text: { en: 'Up to six links. Leave a label empty to hide that item.', ja: 'リンクは 6 個まで。文言を空にするとその項目は表示されません。' } },
      ...SLOTS.flatMap((n) => [
        { kind: 'text' as const, key: `label${n}`, label: label(n) },
        { kind: 'url' as const, key: `url${n}`, label: { en: `Item ${n} link`, ja: `項目 ${n} のリンク` }, placeholder: { en: 'https://', ja: 'https://' } },
      ]),
    ] },
    { id: 'style', title: { en: 'Style', ja: 'スタイル' }, fields: [
      { kind: 'align', key: 'align' },
      { kind: 'select', key: 'separator', label: { en: 'Separator', ja: '区切り' }, options: [
        ['bar', { en: 'Bar |', ja: '縦線 |' }], ['dot', { en: 'Dot ·', ja: '中黒 ·' }], ['slash', { en: 'Slash /', ja: 'スラッシュ /' }], ['none', { en: 'None', ja: 'なし' }],
      ] },
      { kind: 'number', key: 'fontSize', label: { en: 'Font size', ja: '文字サイズ' } },
      { kind: 'number', key: 'spacing', label: { en: 'Space between items (px)', ja: '項目の間隔(px)' } },
      { kind: 'toggle', key: 'bold', label: { en: 'Bold', ja: '太字' } },
      { kind: 'toggle', key: 'uppercase', label: { en: 'Uppercase', ja: '大文字' } },
      { kind: 'toggle', key: 'underline', label: { en: 'Underline links', ja: 'リンクに下線' } },
      { kind: 'color', key: 'linkColor', label: { en: 'Link color (empty = default)', ja: 'リンクの色(空 = 既定)' } },
      { kind: 'color', key: 'separatorColor', label: { en: 'Separator color (empty = default)', ja: '区切りの色(空 = 既定)' } },
    ] },
  ],
  render(a, ctx) {
    const html: CustomRenderCtx['html'] = (strings, ...values) => ctx.html(strings, ...values);
    const items = menuItems(a);
    const align = ['left', 'center', 'right'].includes(a.align) ? a.align : 'center';
    if (!items.length) {
      // nothing to show: an empty line in the export, a hint on the canvas
      return ctx.export ? html`` : html`<p style="margin:0;text-align:${align};color:#9ca3af;font-size:13px;">${'—'}</p>`;
    }
    const half = Math.round(a.spacing / 2);
    const sep = SEPARATORS[a.separator] ?? '|';
    const linkStyle = linkCss(a, ctx);
    // the space between two units (the line-break opportunity) already adds about 0.27em on the left of the separator:
    // take it off its left padding so the separator sits in the middle
    const space = Math.round(a.fontSize * 0.27);
    const pad = `padding:0 ${half}px 0 ${Math.max(0, half - space)}px;`;
    // Outlook (Word) ignores padding on inline elements: no-break spaces there instead (about 0.27em each)
    const nb = Math.round(half / Math.max(1, space));
    // (a fresh island per use: one ctx.mso() result is inserted once)
    const msoGap = () => (nb ? ctx.mso(html`${'\u00a0'.repeat(nb)}`) : null);
    const sepStyle = `${a.separatorColor ? `color:${ctx.color(a.separatorColor, '#9ca3af')};` : ''}${pad}`;
    const parts: SafeHtml[] = items.map((it, i) => {
      const link = html`<a href="${ctx.url(it.url)}" style="${linkStyle}">${it.label}</a>`;
      const lead = i === 0 ? null : sep ? html`${msoGap()}<span style="${sepStyle}">${sep}</span>${msoGap()}` : html`<span style="${pad}"></span>${msoGap()}${msoGap()}`;
      // one unbreakable unit per item (separator + label): wrapping happens between items only; a space between the
      // units is the break opportunity
      return html`<span style="white-space:nowrap;">${lead}${link}</span> `;
    });
    // no font-family: the text inherits the email's full stack (web font first) from the block's cell (PR #121 review)
    return html`<p style="margin:0;text-align:${align};font-size:${a.fontSize}px;line-height:1.8;">${parts}</p>`;
  },
  // an item without a real link: its label only (no "Label ()" / "Label (#)")
  plainText: (a, ctx) => menuItems(a).flatMap((it) => ctx.line(hasLink(it.url) ? `${it.label} ${ctx.link(it.url)}` : it.label)),
  audit(a, ctx) {
    const items = menuItems(a);
    if (!items.length) ctx.report('warning', { en: 'The menu has no items (every label is empty).', ja: 'メニューに項目がありません(文言がすべて空です)。' });
    for (const it of items) {
      // (the core puts the block title in front: "Menu: ...")
      if (!hasLink(it.url)) ctx.report('warning', { en: `"${it.label}" has no link yet.`, ja: `「${it.label}」にリンクがまだありません。` });
    }
    // custom colors stay as they are in dark mode: check them on the dark background (the defaults adapt by themselves)
    const low = (c: string, min: number) => { const r = c ? ctx.darkContrast(c) : null; return r !== null && r < min ? r : null; };
    const lr = low(a.linkColor, 4.5);
    if (lr !== null) ctx.report('warning', { en: `The link color ${a.linkColor} is hard to read in dark mode (contrast ${lr}:1, needs 4.5:1). Pick a lighter color or leave it empty (default).`, ja: `リンクの色 ${a.linkColor} はダークモードで読みにくくなります(コントラスト ${lr}:1、4.5:1 必要)。明るい色にするか空(既定)にしてください。` });
    const sr = low(a.separatorColor, 3);
    if (sr !== null) ctx.report('warning', { en: `The separator color ${a.separatorColor} is hard to see in dark mode (contrast ${sr}:1, needs 3:1).`, ja: `区切りの色 ${a.separatorColor} はダークモードで見えにくくなります(コントラスト ${sr}:1、3:1 必要)。` });
  },
  // separators without their own color inherit the text color; links without their own color the link color
  inheritsColor: (a) => ({ text: !!a.separator && a.separator !== 'none' && !a.separatorColor, link: !a.linkColor }),
};

const hasLink = (url: string) => !!url && url !== '#';

function linkCss(a: MenuAttrs, ctx: CustomRenderCtx): string {
  return [
    a.linkColor ? `color:${ctx.color(a.linkColor, '#1d4ed8')};` : '',
    `text-decoration:${a.underline ? 'underline' : 'none'};`,
    `font-weight:${a.bold ? 700 : 400};`,
    a.uppercase ? 'text-transform:uppercase;letter-spacing:0.04em;' : '',
  ].join('');
}

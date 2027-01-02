/**
 * First-party block "mailcraft/menu" (ROADMAP 3-5): a row of navigation links ("Shop | New in | Sale | About"), built on
 * the public custom-block API (`defineBlocks`), so it renders the same way on the server and needs no core change.
 *
 *   import { createEditor, defineBlocks, renderHtml } from 'mailcraft';
 *   import { menuBlock } from 'mailcraft/blocks';
 *   const blocks = defineBlocks([menuBlock]);
 *   createEditor(el, { blocks });   renderHtml(design, { blocks });
 *
 * A list of links (up to MENU_ITEMS; an empty label hides the item), edited as a repeatable list in the panel: add,
 * remove, reorder by buttons / keyboard / drag. v1 stored six fixed slots (`label1`..`label6`, `url1`..`url6`); `migrate`
 * turns them into `links` (v2).
 * The links wrap as whole items on narrow screens (separator and label never split), which works in every client
 * without media queries. Link and separator colors are optional: empty = the email's default colors, which the export
 * keeps readable in dark mode.
 */
import type { CustomBlockDefinition, CustomRenderCtx, SafeHtml } from '../core/index.js';

/** Most links in one menu. */
export const MENU_ITEMS = 12;
/** v1 slots (migrate). */
const V1_SLOTS = [1, 2, 3, 4, 5, 6] as const;

// a type, not an interface: `CustomBlockDefinition<A extends Attrs>` needs the implicit index signature of a type alias
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type MenuLink = { label: string; url: string };
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type MenuAttrs = {
  links: MenuLink[];
  separator: string; align: string; fontSize: number; spacing: number; bold: boolean; uppercase: boolean; underline: boolean;
  linkColor: string; separatorColor: string;
};

const SEPARATORS: Record<string, string> = { bar: '|', dot: '·', slash: '/', none: '' };

/** The visible items in order: a label (trimmed) and its URL as stored; `n` = position in the list (1-based). */
export function menuItems(a: MenuAttrs): { n: number; label: string; url: string }[] {
  return a.links.map((l, i) => ({ n: i + 1, label: l.label.trim(), url: l.url.trim() })).filter((i) => i.label);
}

/** How v1 read a string attribute (core fStr): numbers / booleans as text, anything else unset (the default). */
const v1Str = (v: unknown, d: string): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : d);

/** v1 (six fixed slots) -> v2 (`links`): the slots with a label, in order; the slot keys are dropped. */
function migrateV1(attrs: Record<string, unknown>): Record<string, unknown> {
  const { links: _old, ...rest } = attrs;
  const links: MenuLink[] = [];
  const slotKeys = new Set<string>();
  // v1 defaults: a slot that was never edited is absent from the stored attrs and showed its default
  const v1Default = (n: number): MenuLink => (n <= 4 ? { label: ['Shop', 'New in', 'Sale', 'About'][n - 1], url: '#' } : { label: '', url: '' });
  for (const n of V1_SLOTS) {
    slotKeys.add(`label${n}`); slotKeys.add(`url${n}`);
    const d = v1Default(n);
    const label = v1Str(attrs[`label${n}`], d.label);
    const url = v1Str(attrs[`url${n}`], d.url);
    if (label.trim()) links.push({ label, url });
  }
  return { ...Object.fromEntries(Object.entries(rest).filter(([k]) => !slotKeys.has(k))), links };
}

export const menuBlock: CustomBlockDefinition<MenuAttrs> = {
  type: 'mailcraft/menu',
  title: { en: 'Menu', ja: 'メニュー' },
  description: { en: 'A row of navigation links', ja: '横に並んだナビゲーションのリンク' },
  keywords: ['menu', 'nav', 'navigation', 'links', 'header', 'メニュー', 'ナビ', 'リンク', 'ヘッダー'],
  icon: '<rect x="3" y="8.5" width="18" height="7" rx="1.5"/><path d="M6.5 12h2.5M10.75 12h2.5M15 12h2.5"/>',
  version: 2,
  migrate: (attrs, from) => (from < 2 ? migrateV1(attrs) : attrs),
  attributes: {
    links: {
      type: 'list', max: MENU_ITEMS,
      item: { label: { type: 'string', maxLength: 40 }, url: { type: 'url', default: '#' } },
      default: [{ label: 'Shop', url: '#' }, { label: 'New in', url: '#' }, { label: 'Sale', url: '#' }, { label: 'About', url: '#' }],
    },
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
      { kind: 'list', key: 'links', label: { en: 'Links', ja: 'リンク' }, itemLabel: { en: 'Link', ja: 'リンク' }, titleKey: 'label', fields: [
        { kind: 'text', key: 'label', label: { en: 'Text', ja: '文言' } },
        { kind: 'url', key: 'url', label: { en: 'Link', ja: 'リンク先' }, placeholder: { en: 'https://', ja: 'https://' } },
      ] },
      { kind: 'hint', text: { en: `Up to ${MENU_ITEMS} links. A link with empty text is not shown.`, ja: `リンクは ${MENU_ITEMS} 個まで。文言が空のリンクは表示されません。` } },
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
    // compared unrounded (4.495 fails 4.5); shown rounded down, so the message never shows "4.5" for a failing value
    const low = (c: string, min: number) => { const r = c ? ctx.darkContrast(c) : null; return r !== null && r < min ? (Math.floor(r * 100) / 100).toFixed(2) : null; };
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

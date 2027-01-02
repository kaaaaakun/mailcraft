/**
 * First-party block "mailcraft/social" (ROADMAP 3-5): links to social profiles ("X  Instagram  Facebook"), built on the
 * public custom-block API (`defineBlocks`), so it renders the same way on the server and needs no core change.
 *
 *   import { createEditor, defineBlocks, renderHtml } from 'mailcraft';
 *   import { socialBlock, createSocialBlock } from 'mailcraft/blocks';
 *   const blocks = defineBlocks([socialBlock]);                       // text buttons (default)
 *   const withIcons = defineBlocks([createSocialBlock({ iconBaseUrl: 'https://cdn.example.com/social' })]);
 *   createEditor(el, { blocks });   renderHtml(design, { blocks });
 *
 * - Default: accessible **text buttons** ("Instagram" on a colored pill). Every client shows them; Outlook gets
 *   table cells (no VML), the others wrapping inline blocks (whole items, no media queries).
 * - Icons only when the host gives `iconBaseUrl` (https): the host serves icon files it is licensed to use, named
 *   `<service>.png` (brand colors), `<service>-black.png` and `<service>-white.png` (see SOCIAL_SERVICES). mailcraft
 *   ships no logos. The image has the service name (or the item's label) as its alt text and a fixed width / height.
 * - The design JSON is the same in both modes: the host picks the mode per editor / per render.
 */
import type { CustomAuditCtx, CustomBlockDefinition, CustomRenderCtx, LocalizedText, SafeHtml } from '../core/index.js';

/** Most links in one block. */
export const SOCIAL_ITEMS = 12;

/** The services, their names (button text / alt text) and the background of their text button (white text: AA). */
export const SOCIAL_SERVICES = {
  x: { name: 'X', color: '#000000' },
  facebook: { name: 'Facebook', color: '#0866ff' },
  instagram: { name: 'Instagram', color: '#c13584' },
  linkedin: { name: 'LinkedIn', color: '#0a66c2' },
  youtube: { name: 'YouTube', color: '#cc0000' },
  tiktok: { name: 'TikTok', color: '#000000' },
  line: { name: 'LINE', color: '#00803d' },
  pinterest: { name: 'Pinterest', color: '#e60023' },
  threads: { name: 'Threads', color: '#000000' },
  email: { name: 'Email', color: '#4b5563' },
  website: { name: 'Website', color: '#374151' },
} as const satisfies Record<string, { name: string; color: string }>;
export type SocialService = keyof typeof SOCIAL_SERVICES;
const SERVICES = Object.keys(SOCIAL_SERVICES) as SocialService[];
const SERVICE_LABEL: Record<SocialService, LocalizedText> = {
  x: 'X', facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', line: 'LINE',
  pinterest: 'Pinterest', threads: 'Threads', email: { en: 'Email', ja: 'メール' }, website: { en: 'Website', ja: 'ウェブサイト' },
};

// a type, not an interface: `CustomBlockDefinition<A extends Attrs>` needs the implicit index signature of a type alias
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type SocialLink = { service: string; url: string; label: string };
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type SocialAttrs = { links: SocialLink[]; align: string; size: number; spacing: number; shape: string; color: string };

/** The visible items in order: service (known), its URL as stored and the text / alt (the label, else the service name). */
export function socialItems(a: SocialAttrs): { n: number; service: SocialService; url: string; name: string }[] {
  return a.links.flatMap((l, i) => {
    const service = (SERVICES as string[]).includes(l.service) ? (l.service as SocialService) : null;
    return service ? [{ n: i + 1, service, url: l.url.trim(), name: l.label.trim() || SOCIAL_SERVICES[service].name }] : [];
  });
}

/**
 * The usable icon base URL: https, host and path only (no query, fragment, credentials, quotes, spaces or merge tags),
 * without a trailing slash; '' otherwise. File names are fixed (`<service>[-black|-white].png`), so nothing from the
 * design ends up in the image URL.
 */
export function socialIconBaseUrl(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim().replace(/\/+$/, '');
  return s.length <= 500 && /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?(?:\/[A-Za-z0-9._~%-]+)*$/i.test(s) ? s : '';
}

export interface SocialBlockOptions {
  /**
   * Where the host serves the icons (https; e.g. 'https://cdn.example.com/social'). Without it (or when it is not a
   * plain https URL) the block shows text buttons. The host provides icons it is licensed to use.
   */
  iconBaseUrl?: string;
}

const hasLink = (url: string) => !!url && url !== '#';
const isMergeTagOnly = (url: string) => /^\{\{[^{}]+\}\}$|^\{\{\{[^{}]+\}\}\}$|^\*\|[^|]+\|\*$|^%%[^%]+%%$/.test(url);

/** The block definition; `socialBlock` is the default one (text buttons). The block type is the same either way. */
export function createSocialBlock(opts: SocialBlockOptions = {}): CustomBlockDefinition<SocialAttrs> {
  const base = socialIconBaseUrl(opts.iconBaseUrl);
  return {
    type: 'mailcraft/social',
    title: { en: 'Social links', ja: 'SNS リンク' },
    description: { en: 'Links to your social profiles', ja: 'SNS アカウントへのリンク' },
    keywords: ['social', 'sns', 'follow', 'x', 'twitter', 'instagram', 'facebook', 'linkedin', 'youtube', 'tiktok', 'line', 'footer', 'ソーシャル', 'フォロー', 'インスタ', 'フッター'],
    icon: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.9l7.6-3.8M8.2 13.1l7.6 3.8"/>',
    attributes: {
      links: {
        type: 'list', max: SOCIAL_ITEMS,
        item: { service: { type: 'enum', options: SERVICES, default: 'website' }, url: { type: 'url', default: '' }, label: { type: 'string', maxLength: 40 } },
        default: [{ service: 'x', url: '', label: '' }, { service: 'instagram', url: '', label: '' }, { service: 'facebook', url: '', label: '' }],
      },
      align: { type: 'enum', options: ['left', 'center', 'right'], default: 'center' },
      size: { type: 'number', min: 24, max: 48, default: 32 }, // (24px: the WCAG 2.2 target size)
      spacing: { type: 'number', min: 0, max: 32, default: 8 },
      shape: { type: 'enum', options: ['circle', 'rounded', 'square'], default: 'circle' },
      color: { type: 'enum', options: ['brand', 'black', 'white'], default: 'brand' },
    },
    panel: [
      { id: 'items', title: { en: 'Links', ja: 'リンク' }, fields: [
        { kind: 'list', key: 'links', label: { en: 'Links', ja: 'リンク' }, itemLabel: { en: 'Link', ja: 'リンク' }, titleKey: 'service', fields: [
          { kind: 'select', key: 'service', label: { en: 'Service', ja: 'サービス' }, options: SERVICES.map((s) => [s, SERVICE_LABEL[s]] as const) },
          { kind: 'url', key: 'url', label: { en: 'Link', ja: 'リンク先' }, placeholder: { en: 'https:// or mailto:', ja: 'https:// または mailto:' } },
          { kind: 'text', key: 'label', label: { en: 'Text (empty = service name)', ja: '表示名(空 = サービス名)' }, mergeTags: false },
        ] },
        { kind: 'hint', text: { en: `Up to ${SOCIAL_ITEMS} links. The text is also what screen readers say.`, ja: `リンクは ${SOCIAL_ITEMS} 個まで。表示名はスクリーンリーダーの読み上げにも使われます。` } },
      ] },
      { id: 'style', title: { en: 'Style', ja: 'スタイル' }, fields: [
        { kind: 'align', key: 'align' },
        { kind: 'select', key: 'shape', label: { en: 'Shape', ja: '形' }, options: [['circle', { en: 'Round', ja: '丸' }], ['rounded', { en: 'Rounded', ja: '角丸' }], ['square', { en: 'Square', ja: '四角' }]] },
        { kind: 'select', key: 'color', label: { en: 'Colors', ja: '色' }, options: [['brand', { en: 'Brand colors', ja: 'ブランドカラー' }], ['black', { en: 'Black', ja: '黒' }], ['white', { en: 'White', ja: '白' }]] },
        { kind: 'number', key: 'size', label: base ? { en: 'Icon size (px)', ja: 'アイコンの大きさ(px)' } : { en: 'Button height (px)', ja: 'ボタンの高さ(px)' } },
        { kind: 'number', key: 'spacing', label: { en: 'Space between items (px)', ja: '項目の間隔(px)' } },
      ] },
    ],
    render: (a, ctx) => renderSocial(a, ctx, base),
    plainText: (a, ctx) => socialItems(a).flatMap((it) => ctx.line(hasLink(it.url) ? `${it.name}: ${ctx.link(it.url)}` : it.name)),
    audit: (a, ctx) => { auditSocial(a, ctx, base); },
    // every color is its own (button / icon): nothing inherits the email's text or link color
    inheritsColor: () => ({ text: false, link: false }),
  };
}

/** The default block: text buttons (no icons). */
export const socialBlock: CustomBlockDefinition<SocialAttrs> = /* @__PURE__ */ createSocialBlock();

const COLORS = { black: { bg: '#111111', fg: '#ffffff', border: '' }, white: { bg: '#ffffff', fg: '#111111', border: '#d1d5db' } } as const;

function renderSocial(a: SocialAttrs, ctx: CustomRenderCtx, base: string): SafeHtml {
  const html: CustomRenderCtx['html'] = (strings, ...values) => ctx.html(strings, ...values);
  const items = socialItems(a);
  const align = ['left', 'center', 'right'].includes(a.align) ? a.align : 'center';
  if (!items.length) return ctx.export ? html`` : html`<p style="margin:0;text-align:${align};color:#9ca3af;font-size:13px;">${'—'}</p>`;
  const size = Math.round(a.size);
  const half = Math.round(a.spacing / 2);
  const radius = (h: number) => (a.shape === 'circle' ? Math.ceil(h / 2) : a.shape === 'rounded' ? Math.round(h / 4) : 0);
  const variant = a.color === 'black' || a.color === 'white' ? a.color : 'brand';
  const colorsOf = (s: SocialService) => (variant === 'brand' ? { bg: SOCIAL_SERVICES[s].color, fg: '#ffffff', border: '' } : COLORS[variant]);

  // one item: an icon image or a text "pill" (font size from the height; padding keeps it at `size` px high)
  const fontSize = Math.max(11, Math.round(size * 0.4));
  const padY = Math.max(0, Math.round((size - fontSize * 1.25) / 2) - (variant === 'white' ? 1 : 0));
  const padX = Math.max(8, Math.round(size * 0.4));
  const pill = (it: (typeof items)[number]) => {
    const c = colorsOf(it.service);
    return `display:inline-block;background-color:${c.bg};color:${c.fg};${c.border ? `border:1px solid ${c.border};` : ''}border-radius:${radius(size)}px;padding:${padY}px ${padX}px;font-size:${fontSize}px;line-height:1.25;font-weight:700;text-decoration:none;white-space:nowrap;`;
  };
  const icon = (it: (typeof items)[number]) => {
    const file = `${it.service}${variant === 'brand' ? '' : `-${variant}`}.png`;
    return html`<img src="${ctx.imageSrc(`${base}/${file}`)}" alt="${it.name}" width="${size}" height="${size}" style="display:block;width:${size}px;height:${size}px;border:0;border-radius:${radius(size)}px;">`;
  };
  const link = (it: (typeof items)[number]) => base
    ? html`<a href="${ctx.url(it.url)}" style="display:inline-block;text-decoration:none;">${icon(it)}</a>`
    : html`<a href="${ctx.url(it.url)}" style="${pill(it)}">${it.name}</a>`;

  // everyone but Outlook: inline blocks that wrap as whole items (no media queries)
  const inline = html`<div style="text-align:${align};line-height:0;">${items.map((it) => html`<span style="display:inline-block;padding:${half}px;vertical-align:middle;line-height:normal;">${link(it)}</span> `)}</div>`;
  if (!ctx.export) return inline;
  // Outlook (Word): table cells (it ignores inline-block padding and radius); no VML, so the text stays real text
  const cell = (it: (typeof items)[number]) => {
    if (base) return html`<td style="padding:${half}px;">${link(it)}</td>`;
    const c = colorsOf(it.service);
    return html`<td style="padding:${half}px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${c.bg}" style="background-color:${c.bg};${c.border ? `border:1px solid ${c.border};` : ''}padding:${padY}px ${padX}px;"><a href="${ctx.url(it.url)}" style="color:${c.fg};font-family:${ctx.fontFamily};font-size:${fontSize}px;font-weight:700;text-decoration:none;">${it.name}</a></td></tr></table></td>`;
  };
  const table = html`<table role="presentation" align="${align}" cellpadding="0" cellspacing="0" border="0"><tr>${items.map(cell)}</tr></table>`;
  return html`${ctx.mso(table)}${ctx.notMso(inline)}`;
}

function auditSocial(a: SocialAttrs, ctx: CustomAuditCtx, base: string): void {
  const items = socialItems(a);
  if (!items.length) ctx.report('warning', { en: 'The block has no links.', ja: 'リンクがありません。' });
  for (const it of items) {
    // (the core puts the block title in front: "Social links: ...")
    if (!hasLink(it.url)) ctx.report('warning', { en: `"${it.name}" has no link yet.`, ja: `「${it.name}」にリンクがまだありません。` });
    else if (it.service === 'email' && !/^mailto:/i.test(it.url) && !isMergeTagOnly(it.url)) ctx.report('warning', { en: `"${it.name}" is an email link but does not start with mailto: (${it.url}).`, ja: `「${it.name}」はメールのリンクですが mailto: で始まっていません(${it.url})。` });
  }
  // white icons have no backdrop of their own: check them on the light background (text buttons carry their fill)
  if (base && a.color === 'white' && items.length) {
    const r = ctx.lightContrast?.('#ffffff') ?? null;
    if (r !== null && r < 3) ctx.report('warning', { en: `White icons are hard to see on this background (contrast ${(Math.floor(r * 100) / 100).toFixed(2)}:1, needs 3:1). Use brand colors or black icons, or a darker row background.`, ja: `白のアイコンはこの背景では見えにくくなります(コントラスト ${(Math.floor(r * 100) / 100).toFixed(2)}:1、3:1 必要)。ブランドカラーか黒にするか、行の背景を暗くしてください。` });
  }
  // black icons have no backdrop of their own: check them on the dark-mode background (text buttons carry their fill)
  if (base && a.color === 'black' && items.length) {
    const r = ctx.darkContrast('#111111');
    if (r !== null && r < 3) ctx.report('warning', { en: `Black icons are hard to see in dark mode (contrast ${(Math.floor(r * 100) / 100).toFixed(2)}:1, needs 3:1). Use brand colors or white icons.`, ja: `黒のアイコンはダークモードで見えにくくなります(コントラスト ${(Math.floor(r * 100) / 100).toFixed(2)}:1、3:1 必要)。ブランドカラーか白にしてください。` });
  }
}

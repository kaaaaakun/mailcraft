/**
 * Example plugin: "acme/product-card" (docs/PLUGINS.md). A product photo, name, price and a "Buy" button.
 *
 *   import { createEditor, defineBlocks, renderHtml } from 'mailcraft';
 *   import { productCard } from './acme-product-card';
 *   const blocks = defineBlocks([productCard]);
 *   createEditor(el, { blocks });            // palette, "+", "/", list view, properties panel
 *   renderHtml(design, { blocks });          // the same output on the server
 */
import type { CustomBlockDefinition } from '../../src/index';

type ProductCard = {
  image: string; name: string; price: string; oldPrice: string; buttonText: string; href: string;
  accent: string; layout: string; showBadge: boolean; badge: string;
};

export const productCard: CustomBlockDefinition<ProductCard> = {
  type: 'acme/product-card',
  title: { en: 'Product card', ja: '商品カード' },
  description: { en: 'Photo, name, price and a buy button', ja: '写真・商品名・価格・購入ボタン' },
  keywords: ['product', 'shop', 'price', '商品', 'ショップ', '価格'],
  icon: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 12h16M8 16h5"/><circle cx="16.5" cy="16" r="1"/>',
  version: 2,
  // v1 stored the price as a number of cents ("priceCents"); v2 stores the display text
  migrate: (attrs, from) => (from < 2 && typeof attrs.priceCents === 'number' ? { ...attrs, price: `$${(attrs.priceCents / 100).toFixed(2)}` } : attrs),
  attributes: {
    image: { type: 'url', default: '' },
    name: { type: 'string', default: 'Merino crew sweater', maxLength: 120 },
    price: { type: 'string', default: '$89.00', maxLength: 40 },
    oldPrice: { type: 'string', default: '', maxLength: 40 },
    buttonText: { type: 'string', default: 'Buy now', maxLength: 60 },
    href: { type: 'url', default: '{{shop_url}}' },
    accent: { type: 'color', default: '#1d4ed8' },
    layout: { type: 'enum', options: ['stacked', 'side'], default: 'stacked' },
    showBadge: { type: 'boolean', default: false },
    badge: { type: 'string', default: 'New', maxLength: 20 },
  },
  panel: [
    { id: 'content', title: { en: 'Product', ja: '商品' }, fields: [
      { kind: 'url', key: 'image', label: { en: 'Image URL', ja: '画像 URL' }, mergeTags: false, image: true }, // (like the built-in image source)
      { kind: 'text', key: 'name', label: { en: 'Name', ja: '商品名' } },
      { kind: 'text', key: 'price', label: { en: 'Price', ja: '価格' } },
      { kind: 'text', key: 'oldPrice', label: { en: 'Old price (struck through)', ja: '元の価格(取り消し線)' } },
      { kind: 'text', key: 'buttonText', label: { en: 'Button text', ja: 'ボタンの文言' } },
      { kind: 'url', key: 'href', label: { en: 'Link URL', ja: 'リンク URL' } },
    ] },
    { id: 'style', title: { en: 'Style', ja: 'スタイル' }, fields: [
      { kind: 'select', key: 'layout', label: { en: 'Layout', ja: 'レイアウト' }, options: [['stacked', { en: 'Stacked', ja: '縦並び' }], ['side', { en: 'Image left', ja: '画像を左' }]] },
      { kind: 'color', key: 'accent', label: { en: 'Accent', ja: 'アクセント' } },
      { kind: 'toggle', key: 'showBadge', label: { en: 'Show badge', ja: 'バッジを表示' } },
      { kind: 'text', key: 'badge', label: { en: 'Badge text', ja: 'バッジの文言' } },
    ] },
  ],
  render(a, ctx) {
    const { html } = ctx;
    const accent = ctx.color(a.accent, '#1d4ed8');
    const photo = a.image
      ? ctx.image({ src: a.image, alt: a.name, href: a.href, widthPercent: 100 })
      : html`<div style="height:140px;background:#eef2f7;border-radius:6px;"></div>`;
    const badge = a.showBadge && a.badge
      ? html`<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${accent};color:#ffffff;font-size:12px;font-weight:600;">${a.badge}</span>`
      : null;
    const old = a.oldPrice ? html`<s style="color:#6b7280;">${a.oldPrice}</s> ` : null;
    const info = html`${badge}<p style="margin:6px 0 4px;font-size:18px;font-weight:600;color:#111827;">${a.name}</p><p style="margin:0 0 12px;font-size:16px;color:#111827;">${old}<strong style="color:${accent};">${a.price}</strong></p>`;
    const button = ctx.button({ text: a.buttonText, href: a.href, backgroundColor: accent, align: a.layout === 'side' ? 'left' : 'center', borderRadius: 6 });
    if (a.layout === 'side') {
      return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="40%" valign="top" style="width:40%;padding-right:16px;">${photo}</td><td valign="top">${info}${button}</td></tr></table>`;
    }
    return ctx.box({ padding: 0, align: 'center' }, html`${photo}${info}${button}`);
  },
  plainText: (a, ctx) => [
    ...ctx.line(`${a.name}: ${a.oldPrice ? `${a.oldPrice} -> ` : ''}${a.price}`),
    ...ctx.line(`[${a.buttonText}] ${ctx.link(a.href)}`),
  ],
  audit(a, ctx) {
    if (!a.image) ctx.report('warning', { en: 'No product photo yet.', ja: '商品写真がまだありません。' });
    if (!a.price.trim()) ctx.report('error', { en: 'The price is empty.', ja: '価格が空です。' });
  },
};

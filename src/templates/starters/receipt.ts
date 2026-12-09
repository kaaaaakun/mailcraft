import { pad } from '../../core/defaults.js';
import type { Design } from '../../core/types.js';
import { ACCENTS, base, button, C, divider, footer, header, heading, link, row, text, type Lang, type TemplateCopy } from '../kit.js';

/** Copy tables, built on demand (no work at module load, so unused templates tree-shake). */
const T = (): TemplateCopy<{
  preheader: string; title: string; intro: string; orderLabel: string; dateLabel: string;
  totals: [string, string][]; totalLabel: string; total: string; shipTitle: string; ship: string; payTitle: string; pay: string;
  cta: string; help: string; reason: string; preferences: string; address: string;
}> => ({
  en: {
    preheader: 'Order {{order_number}} is confirmed. We will email you again when it ships.',
    title: 'Thanks for your order, {{first_name}}',
    intro: 'We have received your order and are getting it ready. You will get another email with tracking details as soon as it ships.',
    orderLabel: 'Order',
    dateLabel: 'Placed on',
    totals: [['Subtotal', '{{order_subtotal}}'], ['Shipping', '{{order_shipping}}'], ['Tax', '{{order_tax}}']],
    totalLabel: 'Total',
    total: '{{order_total}}',
    shipTitle: 'Shipping to',
    ship: '{{shipping_name}}<br>{{shipping_address}}',
    payTitle: 'Payment',
    pay: 'Visa ending in {{card_last4}}',
    cta: 'View your order',
    help: `Need to change something? ${link('{{support_url}}', 'Contact support')} within 2 hours of ordering.`,
    reason: 'This is a service email about your order. You receive it even if you unsubscribed from marketing emails.',
    preferences: 'Manage email preferences',
    address: '{{company_name}} &middot; {{company_address}}',
  },
  ja: {
    preheader: 'ご注文 {{order_number}} を承りました。発送時にあらためてご連絡します。',
    title: '{{first_name}} 様、ご注文ありがとうございます',
    intro: 'ご注文を承り、発送の準備を進めております。発送が完了しましたら、お荷物の追跡番号をメールでお知らせします。',
    orderLabel: 'ご注文番号',
    dateLabel: 'ご注文日',
    totals: [['小計', '{{order_subtotal}}'], ['送料', '{{order_shipping}}'], ['うち消費税', '{{order_tax}}']],
    totalLabel: '合計(税込)',
    total: '{{order_total}}',
    shipTitle: 'お届け先',
    ship: '{{shipping_name}} 様<br>{{shipping_address}}',
    payTitle: 'お支払い方法',
    pay: 'Visa(末尾 {{card_last4}})',
    cta: 'ご注文内容を確認する',
    help: `ご注文内容の変更は、ご注文から2時間以内に${link('{{support_url}}', 'サポート')}までご連絡ください。`,
    reason: 'このメールはご注文に関する重要なお知らせです。広告メールの配信を停止されている場合もお送りしています。',
    preferences: 'メールの配信設定',
    address: '{{company_name}} &middot; {{company_address}}',
  },
});

/** Order receipt (transactional): a line-item row (repeat it with your ESP's loop), totals, shipping / payment, order link. */
export function orderReceipt(lang: Lang, brand = '{{company_name}}'): Design {
  const t = T()[lang];
  const a = ACCENTS.slate;
  const d = base(lang, t.preheader);
  const small = (html: string, o = {}) => text(html, { fontSize: 14, color: C.muted, dark: { color: C.dark.muted }, ...o });
  d.rows.push(
    header(brand, a),
    row([1], [[
      heading(t.title, { level: 1, fontSize: 26, padding: pad(12, 24, 6, 24) }),
      text(t.intro, { padding: pad(4, 24, 8, 24) }),
    ]]),
    row([1, 1], [
      [small(`${t.orderLabel}<br><b>{{order_number}}</b>`, { padding: pad(8, 24, 8, 24) })],
      [small(`${t.dateLabel}<br><b>{{order_date}}</b>`, { align: 'right', padding: pad(8, 24, 8, 24) })],
    ], { bg: C.soft, darkBg: C.dark.soft, padding: pad(8, 0, 8, 0), stackOnMobile: false }),
    // One line-item row with merge tags. Merge tags cannot repeat: wrap this row in your ESP's loop syntax
    // (e.g. {% for item in order.items %} ... {% endfor %}) or duplicate it per item.
    row([3, 1], [
      [text(`<p style="margin:0;font-weight:700">{{item_name}}</p><p style="margin:2px 0 0;font-size:14px">{{item_details}}</p>`, { fontSize: 15, padding: pad(12, 24, 4, 24) })],
      [text('{{item_price}}', { fontSize: 15, align: 'right', padding: pad(12, 24, 4, 8) })],
    ], { stackOnMobile: false }),
    row([1], [[divider({ padding: pad(12, 24, 4, 24) })]]),
    ...t.totals.map(([k, v]) => row([3, 1], [[small(k, { padding: pad(2, 24, 2, 24) })], [small(v, { align: 'right', padding: pad(2, 24, 2, 8) })]], { stackOnMobile: false })),
    row([3, 1], [
      [text(`<p style="margin:0;font-weight:700">${t.totalLabel}</p>`, { fontSize: 17, color: C.ink, dark: { color: C.dark.ink }, padding: pad(8, 24, 8, 24) })],
      [text(`<p style="margin:0;font-weight:700">${t.total}</p>`, { fontSize: 17, align: 'right', color: C.ink, dark: { color: C.dark.ink }, padding: pad(8, 24, 8, 8) })],
    ], { stackOnMobile: false, padding: pad(0, 0, 8, 0) }),
    row([1, 1], [
      [heading(t.shipTitle, { level: 2, fontSize: 15, padding: pad(12, 24, 2, 24) }), small(t.ship, { padding: pad(0, 24, 8, 24) })],
      [heading(t.payTitle, { level: 2, fontSize: 15, padding: pad(12, 24, 2, 24) }), small(t.pay, { padding: pad(0, 24, 8, 24) })],
    ], { bg: C.soft, darkBg: C.dark.soft, padding: pad(8, 0, 8, 0) }),
    row([1], [[
      button(t.cta, '{{order_url}}', a, { padding: pad(24, 24, 8, 24) }),
      text(t.help, { fontSize: 15, align: 'center', padding: pad(4, 24, 8, 24) }),
    ]]),
    footer(t),
  );
  return d;
}

import { pad } from '../../core/defaults.js';
import type { Design } from '../../core/types.js';
import { ACCENTS, base, button, C, footer, header, heading, row, text, type Lang, type TemplateCopy } from '../kit.js';

/** Copy tables, built on demand (no work at module load, so unused templates tree-shake). */
const T = (): TemplateCopy<{
  preheader: string; banner: string; title: string; percent: string; sub: string; codeLabel: string; code: string; expiry: string;
  cta: string; picksTitle: string; picks: [string, string, string][]; terms: string;
  reason: string; preferences: string; unsubscribe: string; address: string;
}> => ({
  en: {
    preheader: '48 hours only: 30% off everything with your personal code.',
    banner: 'MEMBERS-ONLY SALE &middot; ENDS SUNDAY 11:59 PM',
    title: 'A little thank-you, {{first_name}}',
    percent: '30% OFF',
    sub: 'Everything in store, including new arrivals. For the next 48 hours only.',
    codeLabel: 'Your code',
    code: 'THANKYOU30',
    expiry: 'Valid until Sunday 11:59 pm. One use per customer.',
    cta: 'Shop the sale',
    picksTitle: 'Customer favorites',
    picks: [
      ['Everyday tote', '$68 &rarr; <b>$47.60</b>', '{{shop_url}}/tote'],
      ['Linen shirt', '$84 &rarr; <b>$58.80</b>', '{{shop_url}}/linen-shirt'],
      ['Ceramic mug set', '$42 &rarr; <b>$29.40</b>', '{{shop_url}}/mugs'],
    ],
    terms: 'Discount applies at checkout when the code is entered. Not combinable with other offers. Gift cards excluded.',
    reason: 'You are receiving this email because you are a {{company_name}} member.',
    preferences: 'Email preferences',
    unsubscribe: 'Unsubscribe',
    address: '{{company_name}} &middot; {{company_address}}',
  },
  ja: {
    preheader: '48時間限定:あなた専用のコードで全品30%オフ。',
    banner: '会員限定セール &middot; 日曜 23:59まで',
    title: '{{first_name}} さんへ、日頃の感謝をこめて',
    percent: '30%オフ',
    sub: '新作を含む全商品が対象です。これから48時間だけの特別セールです。',
    codeLabel: 'あなたのクーポンコード',
    code: 'THANKYOU30',
    expiry: '有効期限:日曜 23:59まで。お一人様1回限り。',
    cta: 'セール会場へ',
    picksTitle: '人気のアイテム',
    picks: [
      ['デイリートート', '7,480円 &rarr; <b>5,236円</b>', '{{shop_url}}/tote'],
      ['リネンシャツ', '9,240円 &rarr; <b>6,468円</b>', '{{shop_url}}/linen-shirt'],
      ['陶器のマグセット', '4,620円 &rarr; <b>3,234円</b>', '{{shop_url}}/mugs'],
    ],
    terms: 'ご注文手続きの際にコードを入力すると割引が適用されます。他の特典との併用はできません。ギフトカードは対象外です。',
    reason: 'このメールは、{{company_name}} の会員の方にお送りしています。',
    preferences: '配信設定',
    unsubscribe: '配信停止',
    address: '{{company_name}} &middot; {{company_address}}',
  },
});

/** Sale / coupon: banner, big discount, coupon code panel, CTA, three picks, terms, footer. */
export function saleCoupon(lang: Lang, brand = '{{company_name}}'): Design {
  const t = T()[lang];
  const a = ACCENTS.rose;
  const d = base(lang, t.preheader);
  d.rows.push(
    row([1], [[text(`<p style="margin:0;letter-spacing:1px;font-weight:700">${t.banner}</p>`, { fontSize: 14, align: 'center', color: '#ffffff', dark: undefined, padding: pad(10, 16, 10, 16) })]], { bg: a.bg, darkBg: a.darkBg }),
    header(brand, a, 'center'),
    row([1], [[
      heading(t.title, { level: 1, fontSize: 22, align: 'center', padding: pad(4, 24, 0, 24) }),
      heading(t.percent, { level: 2, fontSize: 56, align: 'center', color: a.text, dark: { color: a.darkText }, padding: pad(4, 24, 0, 24) }),
      text(t.sub, { fontSize: 17, align: 'center', padding: pad(4, 32, 12, 32) }),
    ]], { padding: pad(4, 0, 8, 0) }),
    row([1], [[
      text(`<p style="margin:0;letter-spacing:1px">${t.codeLabel}</p>`, { fontSize: 14, align: 'center', color: C.muted, dark: { color: C.dark.muted }, padding: pad(0, 24, 2, 24) }),
      text(`<p style="margin:0;letter-spacing:4px;font-weight:700">${t.code}</p>`, { fontSize: 30, align: 'center', color: C.ink, dark: { color: C.dark.ink }, padding: pad(2, 24, 2, 24) }),
      text(t.expiry, { fontSize: 14, align: 'center', color: C.muted, dark: { color: C.dark.muted }, padding: pad(2, 24, 4, 24) }),
    ]], { bg: a.tint, darkBg: a.darkTint, padding: pad(20, 0, 20, 0) }),
    row([1], [[button(t.cta, '{{shop_url}}/sale', a, { fontSize: 18, innerPaddingX: 40, padding: pad(20, 24, 12, 24) })]]),
    row([1], [[heading(t.picksTitle, { level: 2, fontSize: 20, align: 'center', padding: pad(16, 24, 4, 24) })]]),
    row([1, 1, 1], t.picks.map(([name, price, url]) => [
      heading(name, { level: 3, fontSize: 17, align: 'center', padding: pad(8, 12, 2, 12) }),
      text(price, { fontSize: 15, align: 'center', padding: pad(0, 12, 4, 12) }),
      button(lang === 'ja' ? `${name}を見る` : `View ${name.toLowerCase()}`, url, a, { fontSize: 14, innerPaddingY: 12, innerPaddingX: 16, borderRadius: 6, backgroundColor: a.tint, color: a.text, dark: { backgroundColor: a.darkTint, color: a.darkText }, padding: pad(4, 12, 12, 12) }),
    ]), { padding: pad(0, 8, 8, 8) }),
    row([1], [[text(t.terms, { fontSize: 14, align: 'center', color: C.muted, dark: { color: C.dark.muted }, padding: pad(8, 32, 0, 32) })]]),
    footer(t),
  );
  return d;
}

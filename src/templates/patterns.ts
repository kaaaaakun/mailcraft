/**
 * Starter patterns: ready-made groups of rows (en + ja) to insert into any email: the inserter's Patterns tab and the slash
 * menu (`/hero`). Entry point `mailcraft/templates`, next to the starter templates; pass them per editor:
 *
 *   import { starterPatterns } from 'mailcraft/templates';
 *   createEditor(el, { patterns: starterPatterns });
 *
 * Core-only (no DOM). Every `create()` returns fresh rows with new ids. Like the templates, patterns use no images and
 * `{{merge_tags}}` for links (`TEMPLATE_MERGE_TAGS`). Every row carries its own background (light + dark), so a pattern
 * stays readable whatever the email around it uses; contrast and the pre-send checks are verified in tests/patterns.test.ts.
 */
import { createBlock, pad } from '../core/defaults.js';
import type { ImageBlock, Row } from '../core/types.js';
import { ACCENTS, button, C, divider, heading, langOf, link, P, paras, row, spacer, text, type Accent, type Lang, type RowOpts } from './kit.js';
import type { LocalizedText } from './index.js';
import type { TemplateMergeTag } from './merge-tags.js';

export type StarterPatternId =
  | 'hero'
  | 'features-3'
  | 'testimonial'
  | 'cta-band'
  | 'product-grid'
  | 'section-break'
  | 'order-summary'
  | 'footer-social';

/** Pattern categories (translated in the editor; custom patterns may use any string). */
export type StarterPatternCategory = 'header' | 'content' | 'promotion' | 'commerce' | 'layout' | 'footer';

export interface StarterPatternOptions {
  /** Copy language: "en" (default) or "ja" (other values fall back to English). */
  locale?: string;
}

export interface StarterPattern {
  id: StarterPatternId;
  name: LocalizedText;
  description: LocalizedText;
  category: StarterPatternCategory;
  tags: readonly string[];
  /** Merge tags the pattern uses. */
  mergeTags: readonly TemplateMergeTag[];
  /** Builds fresh rows (new ids every time). */
  create(options?: StarterPatternOptions): Row[];
}

const A = ACCENTS.blue;
/** Rows on the content background (explicit, also in dark mode: the pattern does not depend on the email's body). */
const onContent = (o: RowOpts = {}): RowOpts => ({ bg: C.content, darkBg: C.dark.content, ...o });
const onSoft = (o: RowOpts = {}): RowOpts => ({ bg: C.soft, darkBg: C.dark.soft, ...o });
const muted = { color: C.muted, dark: { color: C.dark.muted } };

// ---------------------------------------------------------------- copy (built on demand)
const COPY = () => ({
  en: {
    hero: {
      eyebrow: 'NEW THIS MONTH',
      title: 'Everything you need, in one place',
      text: 'Plan, write and send beautiful emails in minutes. Start with a pattern, make it yours, and reach every inbox.',
      cta: 'Get started',
      second: `or ${link('{{site_url}}/tour', 'take the two-minute tour')}`,
    },
    features: {
      title: 'Why teams choose us',
      items: [
        ['Fast to set up', 'Import your list and send your first campaign the same day.'],
        ['Works everywhere', 'Tested in Gmail, Outlook, Apple Mail and on every phone.'],
        ['Friendly support', 'Real people answer within hours, seven days a week.'],
      ] as [string, string][],
    },
    testimonial: {
      quote: '“We cut the time we spend on our weekly newsletter in half, and our readers noticed the difference right away.”',
      who: '<b>Jamie Rivera</b> · Head of Marketing, Northwind',
      more: link('{{site_url}}/customers', 'Read more customer stories'),
    },
    cta: {
      title: 'Ready when you are',
      text: 'Join thousands of teams who send better email. No credit card needed.',
      button: 'Start your free trial',
    },
    products: {
      title: 'Picked for you',
      items: [
        ['Merino crew sweater', 'Soft, breathable and warm without the bulk.', '$89', '{{shop_url}}/sweater'],
        ['Waxed-cotton jacket', 'Weatherproof, with a corduroy collar.', '$189', '{{shop_url}}/jacket'],
        ['Leather card holder', 'Six slots, hand-stitched, ages beautifully.', '$45', '{{shop_url}}/card-holder'],
        ['Wool beanie', 'Ribbed knit in eight seasonal colors.', '$29', '{{shop_url}}/beanie'],
      ] as [string, string, string, string][],
      view: 'View',
      all: link('{{shop_url}}', 'See all products'),
    },
    order: {
      title: 'Order summary',
      number: 'Order <b>{{order_number}}</b> · {{order_date}}',
      totals: [['Subtotal', '{{order_subtotal}}'], ['Shipping', '{{order_shipping}}'], ['Tax', '{{order_tax}}']] as [string, string][],
      total: 'Total',
      button: 'View your order',
    },
    footer: {
      follow: 'Follow us',
      social: [['Instagram', '{{instagram_url}}'], ['X', '{{x_url}}'], ['LinkedIn', '{{linkedin_url}}']] as [string, string][],
      reason: 'You are receiving this email because you signed up at {{company_name}}.',
      preferences: 'Email preferences',
      unsubscribe: 'Unsubscribe',
      address: '{{company_name}} &middot; {{company_address}}',
    },
  },
  ja: {
    hero: {
      eyebrow: '今月の新着',
      // headlines fit one line at 320 px (CJK wraps between any two characters: 「ひと/つ」, orphans, issue #84)
      title: 'ぜんぶ、ここに',
      text: 'きれいなメールを、数分で企画・作成・配信。パターンから始めて自分らしく仕上げ、すべての受信箱へ届けましょう。',
      cta: 'はじめる',
      second: `${link('{{site_url}}/tour', '2分でわかるツアー')}もご覧ください`,
    },
    features: {
      title: '選ばれている理由',
      items: [
        ['すぐに使える', 'リストを取り込めば、その日のうちに最初の配信ができます。'],
        ['どこでも同じ見た目', 'Gmail・Outlook・Apple Mail、スマートフォンで確認済みです。'],
        ['親身なサポート', 'スタッフが毎日、数時間以内にお答えします。'],
      ] as [string, string][],
    },
    testimonial: {
      quote: '「毎週のニュースレターにかける時間が半分になり、読者の反応もすぐに変わりました。」',
      who: '<b>山田 彩</b> · Northwind マーケティング責任者',
      more: link('{{site_url}}/customers', 'お客様の声をもっと読む'),
    },
    cta: {
      title: 'いつでも、どうぞ',
      text: 'より良いメールを届けている多くのチームに加わりませんか。クレジットカードは不要です。',
      button: '無料で試してみる',
    },
    products: {
      title: 'あなたへのおすすめ',
      items: [
        ['メリノウールのセーター', 'やわらかく通気性がよく、着ぶくれしない暖かさ。', '¥12,800', '{{shop_url}}/sweater'],
        ['オイルドコットンのジャケット', '雨風に強く、コーデュロイの襟つき。', '¥27,500', '{{shop_url}}/jacket'],
        ['革のカードケース', '6 つのポケット、手縫い、使うほどに味わいが増します。', '¥6,600', '{{shop_url}}/card-holder'],
        ['ウールのニット帽', '季節の 8 色をそろえたリブ編み。', '¥4,200', '{{shop_url}}/beanie'],
      ] as [string, string, string, string][],
      view: '詳しく見る',
      all: link('{{shop_url}}', 'すべての商品を見る'),
    },
    order: {
      title: 'ご注文内容',
      number: 'ご注文番号 <b>{{order_number}}</b> · {{order_date}}',
      totals: [['小計', '{{order_subtotal}}'], ['送料', '{{order_shipping}}'], ['税', '{{order_tax}}']] as [string, string][],
      total: '合計',
      button: 'ご注文の詳細を見る',
    },
    footer: {
      follow: 'フォローする',
      social: [['Instagram', '{{instagram_url}}'], ['X', '{{x_url}}'], ['LinkedIn', '{{linkedin_url}}']] as [string, string][],
      reason: 'このメールは、{{company_name}} にご登録いただいた方にお送りしています。',
      preferences: '配信設定',
      unsubscribe: '配信停止',
      address: '{{company_name}} &middot; {{company_address}}',
    },
  },
});

// ---------------------------------------------------------------- builders
type Build = (lang: Lang) => Row[];

const hero: Build = (lang) => {
  const t = COPY()[lang].hero;
  return [row([1], [[
    text(P(`<span style="letter-spacing:.08em;font-weight:700">${t.eyebrow}</span>`), { fontSize: 14, align: 'center', color: A.text, dark: { color: A.darkText }, padding: pad(0, 24, 4, 24) }),
    heading(t.title, { level: 1, fontSize: 34, align: 'center', padding: pad(4, 24, 8, 24) }),
    text(t.text, { fontSize: 17, align: 'center', padding: pad(4, 32, 8, 32) }),
    button(t.cta, '{{site_url}}/signup', A, { padding: pad(14, 24, 6, 24) }),
    text(t.second, { fontSize: 15, align: 'center', ...muted, padding: pad(4, 24, 0, 24) }),
  ]], onContent({ padding: pad(40, 8, 36, 8) }))];
};

const features3: Build = (lang) => {
  const t = COPY()[lang].features;
  return [
    row([1], [[heading(t.title, { level: 2, fontSize: 24, align: 'center', padding: pad(4, 24, 4, 24) })]], onContent({ padding: pad(28, 0, 4, 0) })),
    row([1, 1, 1], t.items.map(([h, p], i) => [
      text(P(`<span style="font-weight:700">${i + 1}</span>`), { fontSize: 20, align: 'center', color: A.text, dark: { color: A.darkText }, padding: pad(12, 16, 0, 16) }),
      heading(h, { level: 3, fontSize: 18, align: 'center', padding: pad(4, 16, 4, 16) }),
      text(p, { fontSize: 15, align: 'center', ...muted, padding: pad(0, 16, 12, 16) }),
    ]), onContent({ padding: pad(4, 8, 24, 8) })),
  ];
};

const testimonial: Build = (lang) => {
  const t = COPY()[lang].testimonial;
  return [row([1], [[
    text(P(t.quote), { fontSize: 20, lineHeight: 1.5, align: 'center', color: C.ink, dark: { color: C.dark.ink }, padding: pad(4, 40, 12, 40) }),
    text(t.who, { fontSize: 15, align: 'center', ...muted, padding: pad(0, 24, 4, 24) }),
    text(t.more, { fontSize: 15, align: 'center', color: A.text, dark: { color: A.darkText }, padding: pad(4, 24, 0, 24) }),
  ]], onSoft({ padding: pad(32, 8, 32, 8) }))];
};

const ctaBand = (a: Accent): Build => (lang) => {
  const t = COPY()[lang].cta;
  return [row([1], [[
    heading(t.title, { level: 2, fontSize: 26, align: 'center', color: '#ffffff', dark: undefined, padding: pad(4, 24, 6, 24) }),
    text(t.text, { fontSize: 16, align: 'center', color: '#ffffff', dark: undefined, padding: pad(0, 32, 8, 32) }),
    button(t.button, '{{site_url}}/signup', a, { backgroundColor: '#ffffff', color: a.bg, dark: undefined, padding: pad(10, 24, 4, 24) }),
  ]], { bg: a.bg, darkBg: a.bg, padding: pad(32, 8, 32, 8) })];
};

const productGrid: Build = (lang) => {
  const t = COPY()[lang].products;
  // An empty image slot per product: the canvas shows a drop target (upload / Media Library), the export leaves it out
  // until an image is set (patterns host no images). alt / link are filled in already.
  const image = (alt: string, href: string): ImageBlock => ({ ...(createBlock('image') as ImageBlock), alt, href, padding: pad(16, 16, 0, 16) });
  const card = ([name, desc, price, href]: [string, string, string, string]) => [
    image(name, href),
    heading(name, { level: 3, fontSize: 18, padding: pad(16, 16, 2, 16) }),
    text(desc, { fontSize: 15, ...muted, padding: pad(0, 16, 4, 16) }),
    text(P(`<b>${price}</b>`), { fontSize: 17, color: C.ink, dark: { color: C.dark.ink }, padding: pad(2, 16, 4, 16) }),
    button(t.view, href, A, { align: 'left', fontSize: 15, innerPaddingY: 10, innerPaddingX: 20, padding: pad(4, 16, 16, 16) }),
  ];
  return [
    row([1], [[heading(t.title, { level: 2, fontSize: 24, padding: pad(4, 24, 4, 24) })]], onContent({ padding: pad(28, 0, 4, 0) })),
    row([1, 1], [card(t.items[0]), card(t.items[1])], onContent({ padding: pad(4, 8, 0, 8) })),
    row([1, 1], [card(t.items[2]), card(t.items[3])], onContent({ padding: pad(0, 8, 4, 8) })),
    row([1], [[text(t.all, { fontSize: 15, align: 'center', color: A.text, dark: { color: A.darkText }, padding: pad(4, 24, 0, 24) })]], onContent({ padding: pad(0, 0, 24, 0) })),
  ];
};

const sectionBreak: Build = () => [
  row([1], [[spacer(16), divider({ padding: pad(0, 24, 0, 24) }), spacer(16)]], onContent()),
];

const orderSummary: Build = (lang) => {
  const t = COPY()[lang].order;
  const small = (html: string, align: 'left' | 'right' = 'left') => text(html, { fontSize: 15, align, ...muted, padding: pad(2, 24, 2, align === 'right' ? 8 : 24) });
  const line = (k: string, v: string) => row([3, 1], [[small(k)], [small(v, 'right')]], onContent({ stackOnMobile: false }));
  return [
    row([1], [[
      heading(t.title, { level: 2, fontSize: 22, padding: pad(4, 24, 2, 24) }),
      text(t.number, { fontSize: 15, ...muted, padding: pad(0, 24, 4, 24) }),
    ]], onContent({ padding: pad(24, 0, 4, 0) })),
    // One line item with merge tags: repeat this row with your ESP's loop syntax (or duplicate it per item).
    row([3, 1], [
      [text(paras('<b>{{item_name}}</b>', '{{item_details}}').replace('margin:12px 0 0', 'margin:2px 0 0'), { fontSize: 15, padding: pad(10, 24, 4, 24) })],
      [text('{{item_price}}', { fontSize: 15, align: 'right', padding: pad(10, 24, 4, 8) })],
    ], onSoft({ stackOnMobile: false, padding: pad(4, 0, 4, 0) })),
    ...t.totals.map(([k, v]) => line(k, v)),
    row([3, 1], [
      [text(P(`<b>${t.total}</b>`), { fontSize: 17, color: C.ink, dark: { color: C.dark.ink }, padding: pad(6, 24, 6, 24) })],
      [text(P('<b>{{order_total}}</b>'), { fontSize: 17, align: 'right', color: C.ink, dark: { color: C.dark.ink }, padding: pad(6, 24, 6, 8) })],
    ], onContent({ stackOnMobile: false })),
    row([1], [[button(t.button, '{{order_url}}', A, { padding: pad(12, 24, 8, 24) })]], onContent({ padding: pad(0, 0, 20, 0) })),
  ];
};

const footerSocial: Build = (lang) => {
  const t = COPY()[lang].footer;
  const social = t.social.map(([label, href]) => link(href, label)).join(' &nbsp;&middot;&nbsp; ');
  const links = [link('{{preferences_url}}', t.preferences), link('{{unsubscribe_url}}', t.unsubscribe)].join(' &middot; ');
  return [row([1], [[
    divider({ padding: pad(8, 24, 8, 24) }),
    text(paras(`<b>${t.follow}</b>`, social).replace('margin:12px 0 0', 'margin:4px 0 0'), { fontSize: 15, align: 'center', color: C.body, dark: { color: C.dark.body }, padding: pad(8, 24, 4, 24) }),
    text(paras(t.reason, links, t.address), { fontSize: 14, align: 'center', ...muted, padding: pad(8, 32, 4, 32) }),
  ]], onContent({ padding: pad(16, 0, 24, 0) }))];
};

// ---------------------------------------------------------------- registry
const def = (id: StarterPatternId, build: Build, meta: Omit<StarterPattern, 'id' | 'create'>): StarterPattern => ({
  id, ...meta, create: (o = {}) => build(langOf(o.locale)),
});

export const starterPatterns: readonly StarterPattern[] = /* @__PURE__ */ Object.freeze([
  /* @__PURE__ */ def('hero', hero, {
    name: { en: 'Hero', ja: 'ヒーロー' },
    description: { en: 'Eyebrow, big headline, intro and a call-to-action button.', ja: '小見出し・大きな見出し・導入文・ボタン。' },
    category: 'header', tags: ['hero', 'header', 'headline', 'cta', 'banner', 'ヘッダー', '見出し'], mergeTags: ['site_url'],
  }),
  /* @__PURE__ */ def('features-3', features3, {
    name: { en: 'Three features', ja: '3 つの特長' },
    description: { en: 'A section title and three numbered columns.', ja: '見出しと番号つきの 3 列。' },
    category: 'content', tags: ['features', 'benefits', 'columns', '3 columns', '特長', '3列'], mergeTags: [],
  }),
  /* @__PURE__ */ def('testimonial', testimonial, {
    name: { en: 'Testimonial', ja: 'お客様の声' },
    description: { en: 'A customer quote with name, role and a link to more stories.', ja: '引用・名前と肩書き・ほかの事例へのリンク。' },
    category: 'content', tags: ['testimonial', 'quote', 'review', 'social proof', '引用', 'レビュー'], mergeTags: ['site_url'],
  }),
  /* @__PURE__ */ def('cta-band', ctaBand(ACCENTS.blue), {
    name: { en: 'Call-to-action band', ja: '行動を促す帯' },
    description: { en: 'A colored band with a headline, one line and a button.', ja: '色つきの帯に見出し・一文・ボタン。' },
    category: 'promotion', tags: ['cta', 'call to action', 'banner', 'signup', 'ボタン', 'バナー'], mergeTags: ['site_url'],
  }),
  /* @__PURE__ */ def('product-grid', productGrid, {
    name: { en: 'Product grid', ja: '商品グリッド' },
    description: { en: 'Four products in a 2 × 2 grid: image, name, price and button (stacked on phones).', ja: '商品 4 点の 2 × 2 グリッド: 画像・商品名・価格・ボタン(スマートフォンでは縦並び)。' },
    category: 'commerce', tags: ['products', 'grid', 'shop', 'ecommerce', 'images', '2 columns', '商品', 'ショップ', '画像', '2列'], mergeTags: ['shop_url'],
  }),
  /* @__PURE__ */ def('section-break', sectionBreak, {
    name: { en: 'Section break', ja: '区切り' },
    description: { en: 'Space, a thin rule and space: separates two parts of an email.', ja: '余白・細い線・余白で、メールの区切りに。' },
    category: 'layout', tags: ['divider', 'spacer', 'separator', 'break', '区切り線', '余白'], mergeTags: [],
  }),
  /* @__PURE__ */ def('order-summary', orderSummary, {
    name: { en: 'Order summary', ja: 'ご注文内容' },
    description: { en: 'Order number, a line item (repeat it with your ESP loop), totals and a button.', ja: '注文番号・明細行(ESP のループで繰り返す)・合計・ボタン。' },
    category: 'commerce', tags: ['order', 'receipt', 'summary', 'transactional', '注文', '明細'],
    mergeTags: ['order_number', 'order_date', 'item_name', 'item_details', 'item_price', 'order_subtotal', 'order_shipping', 'order_tax', 'order_total', 'order_url'],
  }),
  /* @__PURE__ */ def('footer-social', footerSocial, {
    name: { en: 'Footer with social links', ja: 'フッター(SNS リンクつき)' },
    description: { en: 'Social links, why the reader gets the email, preferences / unsubscribe and the sender address.', ja: 'SNS リンク・配信理由・配信設定 / 配信停止・送信者の住所。' },
    category: 'footer', tags: ['footer', 'social', 'unsubscribe', 'address', 'フッター', 'SNS', '配信停止'],
    mergeTags: ['instagram_url', 'x_url', 'linkedin_url', 'company_name', 'company_address', 'preferences_url', 'unsubscribe_url'],
  }),
]);

/** Accepts any string (unknown ids give `undefined`), with completion for the built-in ids. */
export function getStarterPattern(id: StarterPatternId | (string & {})): StarterPattern | undefined {
  return starterPatterns.find((p) => p.id === id);
}

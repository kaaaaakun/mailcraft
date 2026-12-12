/**
 * Starter templates: ready-made, accessible email designs (en + ja) to start from. Entry point `mailcraft/templates`
 * (kept out of the main entry so that apps that only render / edit do not ship the template copy).
 *
 *   import { starterTemplates, createFromTemplate } from 'mailcraft/templates';
 *   const design = createFromTemplate('welcome', { locale: 'ja' });
 *
 * Core-only (no DOM, no editor / i18n dependency). Every call returns a fresh design with new ids.
 * Templates use no images (nothing to host; add your logo / photos in the editor) and `{{merge_tags}}` for links and
 * personal data: see `TEMPLATE_MERGE_TAGS`. Nothing runs at module load (copy tables are built on demand, the registry
 * is `@__PURE__`), so bundlers drop what is not used.
 */
import type { Design } from '../core/types.js';
import { langOf } from './kit.js';
import { eventInvitation } from './starters/event.js';
import { productLaunch } from './starters/launch.js';
import { newsletter } from './starters/newsletter.js';
import { orderReceipt } from './starters/receipt.js';
import { reEngagement } from './starters/reengage.js';
import { saleCoupon } from './starters/sale.js';
import { passwordReset } from './starters/security.js';
import { welcome } from './starters/welcome.js';

export { createSampleDesign } from './sample.js';
export { starterPatterns, getStarterPattern } from './patterns.js';
export { starterStyleVariations } from './style-variations.js';
export type { StarterPattern, StarterPatternId, StarterPatternCategory, StarterPatternOptions } from './patterns.js';
export { TEMPLATE_MERGE_TAGS } from './merge-tags.js';
export type { MergeTagInfo, TemplateMergeTag } from './merge-tags.js';
import type { TemplateMergeTag } from './merge-tags.js';

export type StarterTemplateId =
  | 'welcome'
  | 'newsletter'
  | 'product-launch'
  | 'sale-coupon'
  | 'event-invitation'
  | 'order-receipt'
  | 'password-reset'
  | 're-engagement';

export type StarterTemplateCategory = 'onboarding' | 'newsletter' | 'promotion' | 'event' | 'transactional' | 'retention';

// (a type alias, not an interface, so it fits `Record<string, string>`: the editor's template gallery takes `StarterTemplate`s as they are)
export type LocalizedText = { en: string; ja: string };

export interface StarterTemplateOptions {
  /** Copy language: "en" (default) or "ja" (other values fall back to English). */
  locale?: string;
  /** Brand name shown in the header. Default `{{company_name}}`. */
  brand?: string;
}

export interface StarterTemplate {
  id: StarterTemplateId;
  name: LocalizedText;
  description: LocalizedText;
  category: StarterTemplateCategory;
  tags: readonly string[];
  /** Transactional / service email (no unsubscribe link; a preferences link instead). */
  transactional: boolean;
  /** Merge tags the template uses (for the host's merge-tag list). */
  mergeTags: readonly TemplateMergeTag[];
  /** Builds a fresh design (new ids every time). */
  create(options?: StarterTemplateOptions): Design;
}

type Builder = (lang: 'en' | 'ja', brand?: string) => Design;
const COMMON_TAGS: TemplateMergeTag[] = ['company_name', 'company_address', 'preferences_url'];
const def = (
  id: StarterTemplateId,
  build: Builder,
  meta: Omit<StarterTemplate, 'id' | 'create' | 'mergeTags'> & { mergeTags: TemplateMergeTag[] },
): StarterTemplate => ({
  id,
  ...meta,
  mergeTags: [...new Set([...COMMON_TAGS, ...meta.mergeTags])],
  create: (o = {}) => build(langOf(o.locale), typeof o.brand === 'string' && o.brand.trim() ? o.brand : undefined),
});

export const starterTemplates: readonly StarterTemplate[] = /* @__PURE__ */ Object.freeze([
  /* @__PURE__ */ def('welcome', welcome, {
    name: { en: 'Welcome / onboarding', ja: 'ようこそ・オンボーディング' },
    description: { en: 'Greet new sign-ups and walk them through three first steps.', ja: '新規登録の方へのあいさつと、最初の3ステップのご案内。' },
    category: 'onboarding',
    tags: ['welcome', 'onboarding', 'saas', 'checklist'],
    transactional: false,
    mergeTags: ['first_name', 'onboarding_url', 'support_url', 'unsubscribe_url'],
  }),
  /* @__PURE__ */ def('newsletter', newsletter, {
    name: { en: 'Newsletter', ja: 'ニュースレター' },
    description: { en: 'A lead story, two articles side by side and short news items.', ja: '特集記事、2列の記事、短いお知らせで構成したニュースレター。' },
    category: 'newsletter',
    tags: ['newsletter', 'articles', 'multi-column', 'blog'],
    transactional: false,
    mergeTags: ['site_url', 'unsubscribe_url'],
  }),
  /* @__PURE__ */ def('product-launch', productLaunch, {
    name: { en: 'Product launch', ja: '新商品のご案内' },
    description: { en: 'Hero with a call to action, three highlights and an offer panel.', ja: 'ヒーローとボタン、3つの特長、特典の案内。' },
    category: 'promotion',
    tags: ['launch', 'promo', 'hero', 'ecommerce', 'features'],
    transactional: false,
    mergeTags: ['first_name', 'shop_url', 'unsubscribe_url'],
  }),
  /* @__PURE__ */ def('sale-coupon', saleCoupon, {
    name: { en: 'Sale / coupon', ja: 'セール・クーポン' },
    description: { en: 'Time-limited discount with a coupon code and featured products.', ja: '期間限定の割引、クーポンコード、おすすめ商品。' },
    category: 'promotion',
    tags: ['sale', 'coupon', 'discount', 'ecommerce'],
    transactional: false,
    mergeTags: ['first_name', 'shop_url', 'unsubscribe_url'],
  }),
  /* @__PURE__ */ def('event-invitation', eventInvitation, {
    name: { en: 'Event invitation', ja: 'イベントのご招待' },
    description: { en: 'Date, place and dress code, an RSVP button, agenda and a calendar link.', ja: '日時・会場・服装、出欠ボタン、プログラム、カレンダー登録。' },
    category: 'event',
    tags: ['event', 'invitation', 'rsvp', 'webinar'],
    transactional: false,
    mergeTags: ['first_name', 'event_address', 'rsvp_url', 'calendar_url', 'unsubscribe_url'],
  }),
  /* @__PURE__ */ def('order-receipt', orderReceipt, {
    name: { en: 'Order receipt', ja: 'ご注文の確認' },
    description: { en: 'Order confirmation: a line-item row (repeat it with your ESP loop), totals, shipping and payment, all as merge tags.', ja: '注文確認。明細行(ESP のループで繰り返す)・合計・お届け先・お支払い方法をすべてマージタグで。' },
    category: 'transactional',
    tags: ['receipt', 'order', 'confirmation', 'ecommerce', 'transactional'],
    transactional: true,
    mergeTags: ['first_name', 'order_number', 'order_date', 'item_name', 'item_details', 'item_price', 'order_subtotal', 'order_shipping', 'order_tax', 'order_total', 'shipping_name', 'shipping_address', 'card_last4', 'order_url', 'support_url'],
  }),
  /* @__PURE__ */ def('password-reset', passwordReset, {
    name: { en: 'Password reset', ja: 'パスワードの再設定' },
    description: { en: 'Security email with an expiring link, a plain-URL fallback and request details.', ja: '有効期限つきのリンク、URL の直接表示、リクエストの詳細を含むセキュリティ通知。' },
    category: 'transactional',
    tags: ['password', 'security', 'account', 'transactional'],
    transactional: true,
    mergeTags: ['first_name', 'email', 'reset_url', 'request_time', 'request_device', 'request_location', 'support_url'],
  }),
  /* @__PURE__ */ def('re-engagement', reEngagement, {
    name: { en: 'We miss you', ja: 'お久しぶりです(再訪のご案内)' },
    description: { en: 'Win back inactive users: what is new, a gift and an easy opt-out.', ja: '休眠ユーザー向け:新機能、特典、分かりやすい配信停止。' },
    category: 'retention',
    tags: ['re-engagement', 'win-back', 'retention', 'gift'],
    transactional: false,
    mergeTags: ['first_name', 'site_url', 'unsubscribe_url'],
  }),
]);

/** Accepts any string (unknown ids give `undefined`), with completion for the built-in ids. */
export function getStarterTemplate(id: StarterTemplateId | (string & {})): StarterTemplate | undefined {
  return starterTemplates.find((t) => t.id === id);
}

/** Fresh design from a starter template, or `null` for an unknown id. */
export function createFromTemplate(id: StarterTemplateId | (string & {}), options: StarterTemplateOptions = {}): Design | null {
  return getStarterTemplate(id)?.create(options) ?? null;
}

/**
 * Starter templates: ready-made, accessible email designs (en + ja) to start from.
 *
 *   import { starterTemplates, createFromTemplate } from 'mailcraft';
 *   const design = createFromTemplate('welcome', { locale: 'ja' });
 *
 * Core-only (no DOM, no editor / i18n dependency). Every call returns a fresh design with new ids.
 * Templates use no images (nothing to host; add your logo / photos in the editor) and `{{merge_tags}}` for links and
 * personal data (`{{first_name}}`, `{{shop_url}}`, `{{unsubscribe_url}}`, `{{preferences_url}}`, `{{company_address}}`, ...).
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

export type StarterTemplateCategory = 'onboarding' | 'newsletter' | 'promotion' | 'event' | 'transactional' | 'retention';

export interface LocalizedText { en: string; ja: string }

export interface StarterTemplateOptions {
  /** Copy language: "en" (default) or "ja" (other values fall back to English). */
  locale?: string;
  /** Brand name shown in the header. Default `{{company_name}}`. */
  brand?: string;
}

export interface StarterTemplate {
  id: string;
  name: LocalizedText;
  description: LocalizedText;
  category: StarterTemplateCategory;
  tags: readonly string[];
  /** Transactional / service email (no unsubscribe link; a preferences link instead). */
  transactional: boolean;
  /** Merge tags the template uses (for the host's merge-tag list). */
  mergeTags: readonly string[];
  /** Builds a fresh design (new ids every time). */
  create(options?: StarterTemplateOptions): Design;
}

type Builder = (lang: 'en' | 'ja', brand?: string) => Design;
const COMMON_TAGS = ['company_name', 'company_address', 'preferences_url'];
const def = (
  id: string,
  build: Builder,
  meta: Omit<StarterTemplate, 'id' | 'create' | 'mergeTags'> & { mergeTags: string[] },
): StarterTemplate => ({
  id,
  ...meta,
  mergeTags: [...new Set([...COMMON_TAGS, ...meta.mergeTags])],
  create: (o = {}) => build(langOf(o.locale), typeof o.brand === 'string' && o.brand.trim() ? o.brand : undefined),
});

export const starterTemplates: readonly StarterTemplate[] = Object.freeze([
  def('welcome', welcome, {
    name: { en: 'Welcome / onboarding', ja: 'ようこそ・オンボーディング' },
    description: { en: 'Greet new sign-ups and walk them through three first steps.', ja: '新規登録の方へのあいさつと、最初の3ステップのご案内。' },
    category: 'onboarding',
    tags: ['welcome', 'onboarding', 'saas', 'checklist'],
    transactional: false,
    mergeTags: ['first_name', 'onboarding_url', 'help_url', 'unsubscribe_url'],
  }),
  def('newsletter', newsletter, {
    name: { en: 'Newsletter', ja: 'ニュースレター' },
    description: { en: 'A lead story, two articles side by side and short news items.', ja: '特集記事、2列の記事、短いお知らせで構成したニュースレター。' },
    category: 'newsletter',
    tags: ['newsletter', 'articles', 'multi-column', 'blog'],
    transactional: false,
    mergeTags: ['shop_url', 'unsubscribe_url'],
  }),
  def('product-launch', productLaunch, {
    name: { en: 'Product launch', ja: '新商品のご案内' },
    description: { en: 'Hero with a call to action, three highlights and an offer panel.', ja: 'ヒーローとボタン、3つの特長、特典の案内。' },
    category: 'promotion',
    tags: ['launch', 'promo', 'hero', 'ecommerce', 'features'],
    transactional: false,
    mergeTags: ['first_name', 'shop_url', 'unsubscribe_url'],
  }),
  def('sale-coupon', saleCoupon, {
    name: { en: 'Sale / coupon', ja: 'セール・クーポン' },
    description: { en: 'Time-limited discount with a coupon code and featured products.', ja: '期間限定の割引、クーポンコード、おすすめ商品。' },
    category: 'promotion',
    tags: ['sale', 'coupon', 'discount', 'ecommerce'],
    transactional: false,
    mergeTags: ['first_name', 'shop_url', 'unsubscribe_url'],
  }),
  def('event-invitation', eventInvitation, {
    name: { en: 'Event invitation', ja: 'イベントのご招待' },
    description: { en: 'Date, place and dress code, an RSVP button, agenda and a calendar link.', ja: '日時・会場・服装、出欠ボタン、プログラム、カレンダー登録。' },
    category: 'event',
    tags: ['event', 'invitation', 'rsvp', 'webinar'],
    transactional: false,
    mergeTags: ['first_name', 'event_address', 'rsvp_url', 'calendar_url', 'unsubscribe_url'],
  }),
  def('order-receipt', orderReceipt, {
    name: { en: 'Order receipt', ja: 'ご注文の確認' },
    description: { en: 'Order confirmation with line items, totals, shipping and payment.', ja: '商品明細・合計・お届け先・お支払い方法を含む注文確認。' },
    category: 'transactional',
    tags: ['receipt', 'order', 'confirmation', 'ecommerce', 'transactional'],
    transactional: true,
    mergeTags: ['first_name', 'order_number', 'order_date', 'shipping_name', 'shipping_address', 'card_last4', 'order_url', 'help_url'],
  }),
  def('password-reset', passwordReset, {
    name: { en: 'Password reset', ja: 'パスワードの再設定' },
    description: { en: 'Security email with an expiring link, a plain-URL fallback and request details.', ja: '有効期限つきのリンク、URL の直接表示、リクエストの詳細を含むセキュリティ通知。' },
    category: 'transactional',
    tags: ['password', 'security', 'account', 'transactional'],
    transactional: true,
    mergeTags: ['first_name', 'email', 'reset_url', 'request_time', 'request_device', 'request_location', 'support_url'],
  }),
  def('re-engagement', reEngagement, {
    name: { en: 'We miss you', ja: 'お久しぶりです(再訪のご案内)' },
    description: { en: 'Win back inactive users: what is new, a gift and an easy opt-out.', ja: '休眠ユーザー向け:新機能、特典、分かりやすい配信停止。' },
    category: 'retention',
    tags: ['re-engagement', 'win-back', 'retention', 'gift'],
    transactional: false,
    mergeTags: ['first_name', 'shop_url', 'unsubscribe_url'],
  }),
]);

export function getStarterTemplate(id: string): StarterTemplate | undefined {
  return starterTemplates.find((t) => t.id === id);
}

/** Fresh design from a starter template, or `null` for an unknown id. */
export function createFromTemplate(id: string, options: StarterTemplateOptions = {}): Design | null {
  return getStarterTemplate(id)?.create(options) ?? null;
}

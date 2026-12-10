/**
 * Every merge tag the starter templates and patterns use, with its meaning and an example value. Naming scheme:
 * - `*_url`: absolute URLs. `site_url` = your website / app (SaaS); `shop_url` = your online store (e-commerce);
 *   task-specific links are named after the task (`reset_url`, `rsvp_url`, `order_url`, ...).
 * - `company_*`: the sender; `first_name` / `email`: the recipient; `order_*` / `item_*` / `shipping_*`: the order;
 *   `request_*`: the security request.
 * Replace `{{tag}}` with your ESP's syntax if it differs (e.g. Mailchimp `*|FNAME|*`).
 */
export interface MergeTagInfo {
  description: { en: string; ja: string };
  example: string;
}

export const TEMPLATE_MERGE_TAGS = {
  company_name: { description: { en: 'Sender / brand name', ja: '送信者(ブランド)名' }, example: 'Northwind' },
  company_address: { description: { en: 'Sender postal address (required by anti-spam laws)', ja: '送信者の住所(特定電子メール法などで必要)' }, example: '500 Market Street, San Francisco, CA 94105' },
  preferences_url: { description: { en: 'Email preferences page', ja: '配信設定ページ' }, example: 'https://northwind.test/preferences' },
  unsubscribe_url: { description: { en: 'One-click unsubscribe link', ja: 'ワンクリック配信停止リンク' }, example: 'https://northwind.test/unsubscribe/abc' },
  first_name: { description: { en: 'Recipient first name', ja: '受信者の名前' }, example: 'Alex' },
  email: { description: { en: 'Recipient email address', ja: '受信者のメールアドレス' }, example: 'alex@example.com' },
  instagram_url: { description: { en: 'Your Instagram profile', ja: 'Instagram のプロフィール' }, example: 'https://instagram.com/northwind' },
  x_url: { description: { en: 'Your X (Twitter) profile', ja: 'X(Twitter)のプロフィール' }, example: 'https://x.com/northwind' },
  linkedin_url: { description: { en: 'Your LinkedIn page', ja: 'LinkedIn のページ' }, example: 'https://www.linkedin.com/company/northwind' },
  site_url: { description: { en: 'Website / app base URL (no trailing slash)', ja: 'サイト / アプリの URL(末尾の / なし)' }, example: 'https://northwind.test' },
  shop_url: { description: { en: 'Online store base URL (no trailing slash)', ja: 'オンラインストアの URL(末尾の / なし)' }, example: 'https://shop.northwind.test' },
  support_url: { description: { en: 'Help center / contact page', ja: 'ヘルプ・問い合わせページ' }, example: 'https://northwind.test/support' },
  onboarding_url: { description: { en: 'Account setup page', ja: 'アカウント設定の開始ページ' }, example: 'https://northwind.test/setup' },
  rsvp_url: { description: { en: 'RSVP form', ja: '出欠回答フォーム' }, example: 'https://northwind.test/rsvp/123' },
  calendar_url: { description: { en: 'Add-to-calendar link (.ics or calendar URL)', ja: 'カレンダー登録リンク' }, example: 'https://northwind.test/event.ics' },
  event_address: { description: { en: 'Event venue address', ja: '会場の住所' }, example: '88 Harbor Way, San Francisco' },
  order_number: { description: { en: 'Order number', ja: '注文番号' }, example: '#10482' },
  order_date: { description: { en: 'Order date (formatted)', ja: '注文日(整形済み)' }, example: 'October 3, 2026' },
  order_url: { description: { en: 'Order details page', ja: '注文詳細ページ' }, example: 'https://shop.northwind.test/orders/10482' },
  order_subtotal: { description: { en: 'Subtotal (formatted with currency)', ja: '小計(通貨記号つき)' }, example: '$89.00' },
  order_shipping: { description: { en: 'Shipping cost', ja: '送料' }, example: 'Free' },
  order_tax: { description: { en: 'Tax', ja: '税額' }, example: '$7.12' },
  order_total: { description: { en: 'Order total', ja: '合計' }, example: '$96.12' },
  item_name: { description: { en: 'Line item name (repeat the row with your ESP loop)', ja: '商品名(行は ESP のループで繰り返す)' }, example: 'Merino crew sweater' },
  item_details: { description: { en: 'Line item variant / quantity', ja: '商品の仕様・数量' }, example: 'Size M · Charcoal · Qty 1' },
  item_price: { description: { en: 'Line item price', ja: '商品の金額' }, example: '$89.00' },
  shipping_name: { description: { en: 'Recipient name for delivery', ja: 'お届け先の氏名' }, example: 'Alex Morgan' },
  shipping_address: { description: { en: 'Delivery address', ja: 'お届け先の住所' }, example: '42 Elm Road, Portland, OR 97205' },
  card_last4: { description: { en: 'Last 4 digits of the payment card', ja: 'カード番号の末尾 4 桁' }, example: '4242' },
  reset_url: { description: { en: 'Password reset link (single use, expiring)', ja: 'パスワード再設定リンク(1 回限り・期限つき)' }, example: 'https://northwind.test/reset/7f3a9c' },
  request_time: { description: { en: 'Time of the request', ja: 'リクエスト日時' }, example: 'October 3, 2026, 9:41 am (UTC)' },
  request_device: { description: { en: 'Device / browser of the request', ja: 'リクエスト元の端末' }, example: 'Chrome on macOS' },
  request_location: { description: { en: 'Approximate location of the request', ja: 'リクエスト元のおおよその場所' }, example: 'Lisbon, Portugal' },
} satisfies Record<string, MergeTagInfo>;

export type TemplateMergeTag = keyof typeof TEMPLATE_MERGE_TAGS;

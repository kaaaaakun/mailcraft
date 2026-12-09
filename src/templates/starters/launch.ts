import { pad } from '../../core/defaults.js';
import type { Design } from '../../core/types.js';
import { ACCENTS, base, button, C, footer, header, heading, link, row, text, type Lang, type TemplateCopy } from '../kit.js';

/** Copy tables, built on demand (no work at module load, so unused templates tree-shake). */
const T = (): TemplateCopy<{
  preheader: string; heroTitle: string; heroText: string; heroCta: string; intro: string;
  features: [string, string][]; offerTitle: string; offerText: string; offerCta: string;
  reason: string; preferences: string; unsubscribe: string; address: string;
}> => ({
  en: {
    preheader: 'Fresh picks for the season, plus 20% off this week.',
    heroTitle: 'The autumn collection is here',
    heroText: 'Warm textures, earthy tones and everyday pieces made to last. Discover what is new this season.',
    heroCta: 'Shop the collection',
    intro: `Hi {{first_name}}, thanks for being part of our community. This season we focused on fewer, better pieces: soft wool knits, waxed-cotton outerwear and leather goods that age beautifully. ${link('{{shop_url}}/lookbook', 'Browse the lookbook')} to see them styled.`,
    features: [
      ['Crafted locally', 'Every piece is made in small batches by partner studios near us.'],
      ['Built to last', 'Natural materials and honest construction for years of daily use.'],
      ['Free returns', 'Changed your mind? Send it back within 30 days, no questions asked.'],
    ],
    offerTitle: '20% off',
    offerText: 'Use the code <b>AUTUMN20</b> at checkout. Valid until Sunday on all full-price items.',
    offerCta: 'Claim the offer',
    reason: 'You are receiving this email because you subscribed to our newsletter.',
    preferences: 'Email preferences',
    unsubscribe: 'Unsubscribe',
    address: '{{company_name}} &middot; {{company_address}}',
  },
  ja: {
    preheader: '今季のおすすめと、今週限定の20%オフをお届けします。',
    heroTitle: '秋の新作コレクションが登場',
    heroText: 'ぬくもりのある素材感と深みのある色合い。長く使える毎日のアイテムを、今シーズンの新作とともにご紹介します。',
    heroCta: 'コレクションを見る',
    intro: `{{first_name}} さん、いつもご愛顧いただきありがとうございます。今シーズンは「少なく、良いものを」をテーマに、柔らかなウールニット、オイルドコットンのアウター、使うほどに味わいの増す革小物をそろえました。${link('{{shop_url}}/lookbook', 'ルックブック')}でコーディネート例もご覧いただけます。`,
    features: [
      ['地元の工房で製作', 'すべて近隣の提携工房で、少量ずつ丁寧に作っています。'],
      ['長く使える品質', '天然素材と誠実な作りで、何年も毎日使えます。'],
      ['返品無料', 'イメージと違った場合も、30日以内ならお気軽にご返品ください。'],
    ],
    offerTitle: '20%オフ',
    offerText: 'ご注文時にコード <b>AUTUMN20</b> を入力してください。日曜日まで、定価商品すべてが対象です。',
    offerCta: '特典を受け取る',
    reason: 'このメールは、ニュースレターにご登録いただいた方にお送りしています。',
    preferences: '配信設定',
    unsubscribe: '配信停止',
    address: '{{company_name}} &middot; {{company_address}}',
  },
});

/**
 * Product launch / new collection: header, dark hero with CTA, intro, three features, an offer panel, footer.
 * (Also `createSampleDesign`: keep the row / block order stable, editor tests and docs refer to it.)
 */
export function productLaunch(lang: Lang, brand = '{{company_name}}'): Design {
  const t = T()[lang];
  const a = ACCENTS.emerald;
  const d = base(lang, t.preheader);
  const hero = '#14231c';
  d.rows.push(
    header(brand, a, 'center'),
    row([1], [[
      heading(t.heroTitle, { fontSize: 36, align: 'center', color: '#ffffff', dark: undefined, padding: pad(4, 24, 8, 24) }),
      text(t.heroText, { align: 'center', fontSize: 17, color: '#d1e7dd', dark: undefined, padding: pad(4, 32, 12, 32) }),
      button(t.heroCta, '{{shop_url}}/autumn', a, { backgroundColor: '#ffffff', color: hero, borderRadius: 28, dark: undefined, padding: pad(10, 24, 4, 24) }),
    ]], { bg: hero, padding: pad(44, 16, 44, 16) }),
    row([1], [[text(t.intro, { fontSize: 17, padding: pad(4, 24, 4, 24) })]], { padding: pad(28, 0, 8, 0) }),
    row([1, 1, 1], t.features.map(([h, p]) => [
      heading(h, { level: 2, fontSize: 18, padding: pad(12, 16, 4, 16) }),
      text(p, { fontSize: 15, color: C.muted, dark: { color: C.dark.muted }, padding: pad(0, 16, 12, 16) }),
    ]), { padding: pad(8, 8, 16, 8) }),
    row([1, 2], [
      [heading(t.offerTitle, { level: 2, fontSize: 38, color: a.text, dark: { color: a.darkText }, align: 'center', padding: pad(16, 12, 12, 12) })],
      [
        text(t.offerText, { fontSize: 16, padding: pad(10, 16, 6, 16) }),
        button(t.offerCta, '{{shop_url}}/offer', a, { align: 'left', padding: pad(8, 16, 10, 16) }),
      ],
    ], { bg: a.tint, darkBg: a.darkTint, padding: pad(20, 12, 20, 12) }),
    footer(t),
  );
  return d;
}

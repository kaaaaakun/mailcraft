import { pad } from '../../core/defaults.js';
import type { Design } from '../../core/types.js';
import { ACCENTS, base, button, C, footer, header, heading, link, row, text, type Lang, type TemplateCopy } from '../kit.js';

/** Copy tables, built on demand (no work at module load, so unused templates tree-shake). */
const T = (): TemplateCopy<{
  preheader: string; title: string; intro: string; newTitle: string; news: [string, string][]; giftTitle: string; gift: string;
  cta: string; optOut: string; reason: string; preferences: string; unsubscribe: string; address: string;
}> => ({
  en: {
    preheader: 'A lot has changed since your last visit, and we saved you a welcome-back gift.',
    title: 'We miss you, {{first_name}}',
    intro: 'It has been a while since we last saw you. We have been busy making {{company_name}} simpler and faster, and we would love for you to take another look.',
    newTitle: 'What is new since your last visit',
    news: [
      ['A cleaner home screen', 'Everything you need on one page, with fewer clicks to get things done.'],
      ['Twice as fast', 'Pages now load in under a second, even on slow connections.'],
      ['Shared workspaces', 'Invite family or teammates and plan together in real time.'],
    ],
    giftTitle: 'A welcome-back gift',
    gift: 'Come back this month and get your next three months at half price. No code needed: the discount is applied automatically.',
    cta: 'Take another look',
    optOut: `Not interested anymore? No hard feelings. You can ${link('{{preferences_url}}', 'get fewer emails')} or ${link('{{unsubscribe_url}}', 'unsubscribe')} with one click.`,
    reason: 'You are receiving this email because you have a {{company_name}} account.',
    preferences: 'Email preferences',
    unsubscribe: 'Unsubscribe',
    address: '{{company_name}} &middot; {{company_address}}',
  },
  ja: {
    preheader: '前回のご利用から、たくさんの機能が新しくなりました。おかえりなさい特典もご用意しています。',
    title: '{{first_name}} さん、お久しぶりです',
    intro: 'しばらくお会いできていませんでしたね。この間、{{company_name}} はよりシンプルで速くなりました。ぜひもう一度のぞいてみてください。',
    newTitle: '前回からの主な変更点',
    news: [
      ['すっきりしたホーム画面', '必要なものを1ページに集め、少ない操作で用事が済むようになりました。'],
      ['表示速度が2倍に', '回線が遅い環境でも、1秒以内にページが表示されます。'],
      ['共有ワークスペース', '家族やチームを招待して、リアルタイムで一緒に計画できます。'],
    ],
    giftTitle: 'おかえりなさい特典',
    gift: '今月中にご利用を再開いただくと、次の3か月間が半額になります。コードの入力は不要で、自動で適用されます。',
    cta: 'もう一度のぞいてみる',
    optOut: `ご興味がなくなった場合は、${link('{{preferences_url}}', 'メールの頻度を減らす')}か、ワンクリックで${link('{{unsubscribe_url}}', '配信を停止')}できます。`,
    reason: 'このメールは、{{company_name}} のアカウントをお持ちの方にお送りしています。',
    preferences: '配信設定',
    unsubscribe: '配信停止',
    address: '{{company_name}} &middot; {{company_address}}',
  },
});

/** Re-engagement ("we miss you"): what is new, a gift, CTA and an easy, friendly opt-out. */
export function reEngagement(lang: Lang, brand = '{{company_name}}'): Design {
  const t = T()[lang];
  const a = ACCENTS.amber;
  const d = base(lang, t.preheader);
  d.rows.push(
    header(brand, a, 'center'),
    row([1], [[
      heading(t.title, { level: 1, fontSize: 32, align: 'center', padding: pad(12, 24, 8, 24) }),
      text(t.intro, { fontSize: 17, align: 'center', padding: pad(4, 32, 16, 32) }),
    ]]),
    row([1], [[heading(t.newTitle, { level: 2, fontSize: 20, padding: pad(8, 24, 4, 24) })]]),
    ...t.news.map(([h, p]) => row([1], [[
      heading(h, { level: 3, fontSize: 17, color: a.text, dark: { color: a.darkText }, padding: pad(10, 24, 2, 24) }),
      text(p, { fontSize: 15, padding: pad(0, 24, 4, 24) }),
    ]])),
    row([1], [[
      heading(t.giftTitle, { level: 2, fontSize: 22, align: 'center', padding: pad(4, 24, 4, 24) }),
      text(t.gift, { fontSize: 16, align: 'center', padding: pad(4, 32, 8, 32) }),
      button(t.cta, '{{site_url}}/welcome-back', a, { fontSize: 17, padding: pad(12, 24, 4, 24) }),
    ]], { bg: a.tint, darkBg: a.darkTint, padding: pad(24, 0, 24, 0) }),
    row([1], [[text(t.optOut, { fontSize: 15, align: 'center', color: C.muted, dark: { color: C.dark.muted }, padding: pad(20, 32, 4, 32) })]]),
    footer(t),
  );
  return d;
}

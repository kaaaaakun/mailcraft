import { pad } from '../../core/defaults.js';
import type { Design } from '../../core/types.js';
import { ACCENTS, base, brandLine, button, C, divider, footer, heading, link, row, text, type Lang, type TemplateCopy } from '../kit.js';

type Story = { kicker: string; title: string; body: string; more: string; url: string };
/** Copy tables, built on demand (no work at module load, so unused templates tree-shake). */
const T = (): TemplateCopy<{
  preheader: string; issue: string; lead: Story; stories: Story[]; briefTitle: string; briefs: string[]; cta: string;
  reason: string; preferences: string; unsubscribe: string; address: string;
}> => ({
  en: {
    preheader: 'This week: a calmer way to plan your sprint, two customer stories and what is new in the app.',
    issue: 'The Weekly Brief &middot; Issue 42',
    lead: {
      kicker: 'FEATURE',
      title: 'How small teams plan calmer sprints',
      body: 'We asked forty teams how they keep planning meetings short. The answers were surprisingly simple: fewer priorities, written proposals, and one decision owner per topic. Here is what worked, with templates you can copy.',
      more: 'Read the full story',
      url: '{{site_url}}/blog/calmer-sprints',
    },
    stories: [
      { kicker: 'CUSTOMER STORY', title: 'From spreadsheets to one shared board', body: 'How a twelve-person design studio cut status meetings in half.', more: 'Read the case study', url: '{{site_url}}/stories/studio' },
      { kicker: 'PRODUCT', title: 'Recurring tasks, finally', body: 'Set a task to repeat weekly, monthly or on a custom schedule.', more: 'See what is new', url: '{{site_url}}/changelog' },
    ],
    briefTitle: 'In brief',
    briefs: [
      `Our ${link('{{site_url}}/webinar', 'live Q&amp;A')} is on Thursday at 5 pm CET.`,
      `The mobile app now works offline. ${link('{{site_url}}/mobile', 'Update it here')}.`,
      `We are hiring a support engineer in Lisbon. ${link('{{site_url}}/careers', 'See the role')}.`,
    ],
    cta: 'Open your dashboard',
    reason: 'You are receiving The Weekly Brief because you subscribed on our website.',
    preferences: 'Email preferences',
    unsubscribe: 'Unsubscribe',
    address: '{{company_name}} &middot; {{company_address}}',
  },
  ja: {
    preheader: '今週のトピック:落ち着いたスプリント計画のコツ、お客様の事例2本、アプリの新機能。',
    issue: 'ウィークリーブリーフ &middot; 第42号',
    lead: {
      kicker: '特集',
      title: '小さなチームが計画会議を短くする方法',
      body: '40のチームに、計画会議を短く保つ工夫を聞きました。答えは意外にシンプルで、優先事項を絞る、提案は文章で出す、テーマごとに決定者を1人にする、の3つでした。そのまま使えるテンプレートとあわせてご紹介します。',
      more: '記事を読む',
      url: '{{site_url}}/blog/calmer-sprints',
    },
    stories: [
      { kicker: '導入事例', title: '表計算から、ひとつの共有ボードへ', body: '12人のデザインスタジオが、進捗会議を半分に減らした方法。', more: '事例を読む', url: '{{site_url}}/stories/studio' },
      { kicker: '新機能', title: '繰り返しタスクに対応しました', body: '毎週・毎月・任意の間隔で、タスクを自動で繰り返せます。', more: '新機能を見る', url: '{{site_url}}/changelog' },
    ],
    briefTitle: 'そのほかのお知らせ',
    briefs: [
      `${link('{{site_url}}/webinar', 'オンライン質問会')}を木曜 17時から開催します。`,
      `モバイルアプリがオフラインでも使えるようになりました。${link('{{site_url}}/mobile', 'アップデートはこちら')}。`,
      `福岡オフィスでサポートエンジニアを募集しています。${link('{{site_url}}/careers', '募集要項を見る')}。`,
    ],
    cta: 'ダッシュボードを開く',
    reason: 'このメールは、ウェブサイトでウィークリーブリーフにご登録いただいた方にお送りしています。',
    preferences: '配信設定',
    unsubscribe: '配信停止',
    address: '{{company_name}} &middot; {{company_address}}',
  },
});

export function newsletter(lang: Lang, brand = '{{company_name}}'): Design {
  const t = T()[lang];
  const a = ACCENTS.violet;
  const d = base(lang, t.preheader);
  const kicker = (k: string) => text(`<p style="margin:0;letter-spacing:1px;font-weight:700">${k}</p>`, { fontSize: 14, color: a.text, dark: { color: a.darkText }, padding: pad(4, 24, 0, 24) });
  const story = (s: Story, side = false) => [
    kicker(s.kicker),
    heading(s.title, { level: side ? 2 : 1, fontSize: side ? 19 : 26, padding: pad(4, 24, 4, 24) }),
    text(s.body, { fontSize: side ? 15 : 17, padding: pad(2, 24, 4, 24) }),
    text(`<p style="margin:0;font-weight:700">${link(s.url, `${s.more} &rarr;`)}</p>`, { fontSize: 15, color: a.text, dark: { color: a.darkText }, padding: pad(4, 24, 12, 24) }),
  ];
  d.rows.push(
    row([1, 1], [
      [brandLine(brand, a)],
      [text(t.issue, { fontSize: 14, align: 'right', color: C.muted, dark: { color: C.dark.muted }, padding: pad(6, 24, 4, 24) })],
    ], { padding: pad(24, 0, 8, 0), stackOnMobile: false }),
    row([1], [[divider({ padding: pad(4, 24, 12, 24) }), ...story(t.lead)]], { padding: pad(0, 0, 8, 0) }),
    row([1, 1], t.stories.map((s) => story(s, true)), { bg: C.soft, darkBg: C.dark.soft, padding: pad(16, 0, 12, 0) }),
    row([1], [[
      heading(t.briefTitle, { level: 2, fontSize: 20, padding: pad(16, 24, 4, 24) }),
      text(`<ul style="margin:0;padding-left:20px">${t.briefs.map((b) => `<li style="margin:0 0 8px">${b}</li>`).join('')}</ul>`, { padding: pad(4, 24, 4, 24) }),
      button(t.cta, '{{site_url}}/dashboard', a, { align: 'left', padding: pad(12, 24, 16, 24) }),
    ]]),
    footer(t),
  );
  return d;
}

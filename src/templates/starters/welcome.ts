import { pad } from '../../core/defaults.js';
import type { Design } from '../../core/types.js';
import { ACCENTS, base, button, C, footer, header, heading, link, paras, row, text, type Lang, type TemplateCopy } from '../kit.js';

/** Copy tables, built on demand (no work at module load, so unused templates tree-shake). */
const T = (): TemplateCopy<{
  preheader: string; title: string; intro: string; stepsTitle: string; steps: [string, string][]; cta: string; help: string;
  reason: string; preferences: string; unsubscribe: string; address: string;
}> => ({
  en: {
    preheader: 'Your account is ready. Here are three quick steps to get the most out of it.',
    title: 'Welcome aboard, {{first_name}}',
    intro: 'Thanks for signing up for {{company_name}}. Your account is ready, and we have put together a short checklist so you can get set up in about five minutes.',
    stepsTitle: 'Get started in three steps',
    steps: [
      ['1. Complete your profile', 'Add your name and a photo so your teammates know who you are.'],
      ['2. Invite your team', 'Projects work best together. Invite colleagues with a single link.'],
      ['3. Create your first project', 'Start from a template or a blank page. You can change everything later.'],
    ],
    cta: 'Finish setting up',
    help: `Questions? Read our ${link('{{support_url}}', 'getting started guide')} or just reply to this email. A real person will answer.`,
    reason: 'You are receiving this email because you created an account with {{company_name}}.',
    preferences: 'Email preferences',
    unsubscribe: 'Unsubscribe',
    address: '{{company_name}} &middot; {{company_address}}',
  },
  ja: {
    preheader: 'アカウントの準備ができました。最初の3ステップをご案内します。',
    title: '{{first_name}} さん、ようこそ',
    intro: '{{company_name}} にご登録いただきありがとうございます。アカウントの準備が整いました。5分ほどで始められるよう、最初にやることをまとめました。',
    stepsTitle: '3ステップではじめましょう',
    steps: [
      ['1. プロフィールを設定', 'お名前と写真を登録すると、チームのメンバーにあなただと分かります。'],
      ['2. チームを招待', 'プロジェクトはみんなで進めるのがいちばん。リンクひとつで招待できます。'],
      ['3. 最初のプロジェクトを作成', 'テンプレートからでも白紙からでも始められます。あとから自由に変更できます。'],
    ],
    cta: '設定を完了する',
    help: `ご不明な点は${link('{{support_url}}', 'はじめてガイド')}をご覧いただくか、このメールにそのままご返信ください。担当者がお答えします。`,
    reason: 'このメールは、{{company_name}} のアカウントを作成された方にお送りしています。',
    preferences: '配信設定',
    unsubscribe: '配信停止',
    address: '{{company_name}} &middot; {{company_address}}',
  },
});

export function welcome(lang: Lang, brand = '{{company_name}}'): Design {
  const t = T()[lang];
  const a = ACCENTS.blue;
  const d = base(lang, t.preheader);
  d.rows.push(
    header(brand, a),
    row([1], [[
      heading(t.title, { level: 1, fontSize: 30, padding: pad(16, 24, 8, 24) }),
      text(t.intro, { fontSize: 17 }),
      button(t.cta, '{{onboarding_url}}', a, { align: 'left', padding: pad(18, 24, 12, 24) }),
    ]], { padding: pad(0, 0, 16, 0) }),
    row([1], [[
      heading(t.stepsTitle, { level: 2, fontSize: 20, padding: pad(8, 24, 4, 24) }),
      ...t.steps.flatMap(([h, p]) => [
        heading(h, { level: 3, fontSize: 17, color: a.text, dark: { color: a.darkText }, padding: pad(14, 24, 2, 24) }),
        text(p, { padding: pad(0, 24, 4, 24) }),
      ]),
    ]], { bg: C.soft, darkBg: C.dark.soft, padding: pad(20, 0, 24, 0) }),
    row([1], [[text(paras(t.help), { padding: pad(24, 24, 8, 24) })]]),
    footer(t),
  );
  return d;
}

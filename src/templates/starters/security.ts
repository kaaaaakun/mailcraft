import { pad } from '../../core/defaults.js';
import type { Design } from '../../core/types.js';
import { ACCENTS, base, button, C, footer, header, heading, link, paras, row, text, type Lang, type TemplateCopy } from '../kit.js';

/** Copy tables, built on demand (no work at module load, so unused templates tree-shake). */
const T = (): TemplateCopy<{
  preheader: string; title: string; intro: string; cta: string; expiry: string; fallback: string; detailsTitle: string;
  details: [string, string][]; notYou: string; tip: string; reason: string; preferences: string; address: string;
}> => ({
  en: {
    preheader: 'Use this link within 60 minutes to choose a new password. If this was not you, you can ignore this email.',
    title: 'Reset your password',
    intro: 'Hi {{first_name}}, we received a request to reset the password for your {{company_name}} account ({{email}}). Click the button below to choose a new one.',
    cta: 'Choose a new password',
    expiry: 'For your security, this link expires in 60 minutes and can only be used once.',
    fallback: 'If the button does not work, copy and paste this address into your browser:<br>{{reset_url}}',
    detailsTitle: 'Request details',
    details: [['Time', '{{request_time}}'], ['Device', '{{request_device}}'], ['Approximate location', '{{request_location}}']],
    notYou: `Did not request this? You can safely ignore this email: your password will not change. If you think someone else is trying to access your account, ${link('{{support_url}}', 'contact our security team')}.`,
    tip: '{{company_name}} will never ask for your password by email or phone.',
    reason: 'This is a security email about your account. You receive it even if you unsubscribed from marketing emails.',
    preferences: 'Manage email preferences',
    address: '{{company_name}} &middot; {{company_address}}',
  },
  ja: {
    preheader: '60分以内にこのリンクから新しいパスワードを設定してください。お心当たりがない場合は、このメールを無視してください。',
    title: 'パスワードの再設定',
    intro: '{{first_name}} 様、{{company_name}} アカウント({{email}})のパスワード再設定のリクエストを受け付けました。下のボタンから新しいパスワードを設定してください。',
    cta: '新しいパスワードを設定する',
    expiry: '安全のため、このリンクの有効期限は60分で、1回のみ使用できます。',
    fallback: 'ボタンが動作しない場合は、次のアドレスをブラウザに貼り付けてください。<br>{{reset_url}}',
    detailsTitle: 'リクエストの詳細',
    details: [['日時', '{{request_time}}'], ['端末', '{{request_device}}'], ['おおよその場所', '{{request_location}}']],
    notYou: `お心当たりがない場合は、このメールを無視してください。パスワードは変更されません。第三者による不正なアクセスが疑われる場合は、${link('{{support_url}}', 'セキュリティ窓口')}までご連絡ください。`,
    tip: '{{company_name}} がメールや電話でパスワードをお尋ねすることはありません。',
    reason: 'このメールはアカウントのセキュリティに関する重要なお知らせです。広告メールの配信を停止されている場合もお送りしています。',
    preferences: 'メールの配信設定',
    address: '{{company_name}} &middot; {{company_address}}',
  },
});

/** Password reset / security notice (transactional): CTA, expiry, plain-URL fallback, request details, "not you?". */
export function passwordReset(lang: Lang, brand = '{{company_name}}'): Design {
  const t = T()[lang];
  const a = ACCENTS.slate;
  const d = base(lang, t.preheader);
  const muted = { color: C.muted, dark: { color: C.dark.muted } };
  d.rows.push(
    header(brand, a),
    row([1], [[
      heading(t.title, { level: 1, fontSize: 26, padding: pad(12, 24, 6, 24) }),
      text(t.intro, { padding: pad(4, 24, 8, 24) }),
      button(t.cta, '{{reset_url}}', a, { align: 'left', padding: pad(16, 24, 12, 24) }),
      text(t.expiry, { fontSize: 15, padding: pad(4, 24, 4, 24) }),
      text(`<p style="margin:0;word-break:break-all">${t.fallback}</p>`, { fontSize: 14, ...muted, padding: pad(4, 24, 16, 24) }),
    ]]),
    row([1], [[
      heading(t.detailsTitle, { level: 2, fontSize: 16, padding: pad(4, 24, 4, 24) }),
      text(paras(...t.details.map(([k, v]) => `<b>${k}:</b> ${v}`)).replace(/margin:12px 0 0/g, 'margin:4px 0 0'), { fontSize: 14, padding: pad(2, 24, 4, 24) }),
    ]], { bg: C.soft, darkBg: C.dark.soft, padding: pad(16, 0, 16, 0) }),
    row([1], [[
      text(t.notYou, { fontSize: 15, padding: pad(20, 24, 4, 24) }),
      text(t.tip, { fontSize: 14, ...muted, padding: pad(4, 24, 4, 24) }),
    ]]),
    footer(t),
  );
  return d;
}

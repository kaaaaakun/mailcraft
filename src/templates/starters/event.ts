import { pad } from '../../core/defaults.js';
import type { Design } from '../../core/types.js';
import { ACCENTS, base, button, C, footer, header, heading, link, row, text, type Lang, type TemplateCopy } from '../kit.js';

/** Copy tables, built on demand (no work at module load, so unused templates tree-shake). */
const T = (): TemplateCopy<{
  preheader: string; eyebrow: string; title: string; intro: string; facts: [string, string][]; rsvp: string; rsvpNote: string;
  agendaTitle: string; agenda: [string, string][]; speakers: string; calendar: string;
  reason: string; preferences: string; unsubscribe: string; address: string;
}> => ({
  en: {
    preheader: 'Join us on Thursday, October 22 for an evening of talks, demos and good conversation. Seats are limited.',
    eyebrow: 'YOU ARE INVITED',
    title: 'Product Night 2026',
    intro: 'Dear {{first_name}}, we would love to see you at our annual Product Night. Hear what our team has been building, try the new features before anyone else and meet other customers over dinner.',
    facts: [
      ['Date', 'Thursday, October 22<br>6:30 pm &ndash; 9:30 pm'],
      ['Location', 'The Glasshouse<br>{{event_address}}'],
      ['Dress code', 'Smart casual<br>Dinner and drinks included'],
    ],
    rsvp: 'RSVP now',
    rsvpNote: 'Please reply by October 15. Seats are limited to 120 guests.',
    agendaTitle: 'Agenda',
    agenda: [
      ['6:30 pm', 'Welcome drinks and live demos'],
      ['7:15 pm', 'Keynote: the year ahead'],
      ['8:00 pm', 'Dinner and open conversation'],
    ],
    speakers: 'Speakers include our CEO, the product team and two customers who will share how they work.',
    calendar: `Can't make it in person? ${link('{{calendar_url}}', 'Add the livestream to your calendar')}.`,
    reason: 'You are receiving this invitation because you are a {{company_name}} customer.',
    preferences: 'Email preferences',
    unsubscribe: 'Unsubscribe',
    address: '{{company_name}} &middot; {{company_address}}',
  },
  ja: {
    preheader: '10月22日(木)、トーク・デモ・交流の夕べにご招待します。お席に限りがあります。',
    eyebrow: 'ご招待',
    title: 'プロダクトナイト 2026',
    intro: '{{first_name}} さん、毎年恒例のプロダクトナイトにぜひお越しください。チームが取り組んできた新機能をいち早く体験いただけるほか、ディナーを囲んで他のお客様とも交流いただけます。',
    facts: [
      ['日時', '10月22日(木)<br>18:30〜21:30'],
      ['会場', 'ザ・グラスハウス<br>{{event_address}}'],
      ['服装', 'スマートカジュアル<br>お食事・お飲み物つき'],
    ],
    rsvp: '出欠を回答する',
    rsvpNote: '10月15日までにご回答ください。定員は120名です。',
    agendaTitle: 'プログラム',
    agenda: [
      ['18:30', 'ウェルカムドリンク・デモ展示'],
      ['19:15', '基調講演:これからの一年'],
      ['20:00', 'ディナー・交流会'],
    ],
    speakers: '登壇者:代表、プロダクトチーム、そして実際の活用法を紹介してくださるお客様2名。',
    calendar: `会場にお越しになれない方は、${link('{{calendar_url}}', 'ライブ配信をカレンダーに追加')}してください。`,
    reason: 'このご招待は、{{company_name}} をご利用のお客様にお送りしています。',
    preferences: '配信設定',
    unsubscribe: '配信停止',
    address: '{{company_name}} &middot; {{company_address}}',
  },
});

/** Event invitation: title, date / place / dress code, RSVP, agenda, calendar link, footer. */
export function eventInvitation(lang: Lang, brand = '{{company_name}}'): Design {
  const t = T()[lang];
  const a = ACCENTS.blue;
  const d = base(lang, t.preheader);
  const panel = '#0f1b3d';
  d.rows.push(
    header(brand, a, 'center'),
    row([1], [[
      text(`<p style="margin:0;letter-spacing:2px;font-weight:700">${t.eyebrow}</p>`, { fontSize: 14, align: 'center', color: '#bfd0ff', dark: undefined, padding: pad(0, 24, 6, 24) }),
      heading(t.title, { fontSize: 38, align: 'center', color: '#ffffff', dark: undefined, padding: pad(0, 24, 4, 24) }),
    ]], { bg: panel, padding: pad(40, 16, 40, 16) }),
    row([1], [[text(t.intro, { fontSize: 17, padding: pad(4, 24, 4, 24) })]], { padding: pad(28, 0, 12, 0) }),
    row([1, 1, 1], t.facts.map(([k, v]) => [
      text(`<p style="margin:0;letter-spacing:1px;font-weight:700">${k.toUpperCase()}</p>`, { fontSize: 14, color: a.text, dark: { color: a.darkText }, padding: pad(12, 16, 2, 16) }),
      text(v, { fontSize: 15, color: C.ink, dark: { color: C.dark.ink }, padding: pad(0, 16, 12, 16) }),
    ]), { bg: C.soft, darkBg: C.dark.soft, padding: pad(8, 8, 8, 8) }),
    row([1], [[
      button(t.rsvp, '{{rsvp_url}}', a, { fontSize: 18, innerPaddingX: 44, padding: pad(24, 24, 6, 24) }),
      text(t.rsvpNote, { fontSize: 14, align: 'center', color: C.muted, dark: { color: C.dark.muted }, padding: pad(2, 24, 12, 24) }),
    ]]),
    row([1], [[heading(t.agendaTitle, { level: 2, fontSize: 20, padding: pad(12, 24, 4, 24) })]]),
    ...t.agenda.map(([time, what]) => row([1, 3], [
      [text(`<p style="margin:0;font-weight:700">${time}</p>`, { fontSize: 15, color: a.text, dark: { color: a.darkText }, padding: pad(6, 24, 6, 24) })],
      [text(what, { fontSize: 15, padding: pad(6, 24, 6, 12) })],
    ], { stackOnMobile: false })),
    row([1], [[text(t.speakers, { fontSize: 15, padding: pad(12, 24, 4, 24) }), text(t.calendar, { fontSize: 15, padding: pad(4, 24, 8, 24) })]]),
    footer(t),
  );
  return d;
}

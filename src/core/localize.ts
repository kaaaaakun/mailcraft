/** A string, or one per language (`{ en: 'Countdown', ja: 'カウントダウン' }`). */
export type LocalizedText = string | { readonly [lang: string]: string };

/** Pick a language: exact locale ("pt-BR") -> language ("pt") -> "en" -> the first one written. '' if none. */
export function pickText(v: LocalizedText | undefined, locale: string): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  const lang = locale.split('-')[0];
  for (const k of [locale, lang, 'en']) if (typeof v[k] === 'string') return v[k];
  return Object.values(v).find((x) => typeof x === 'string') ?? '';
}

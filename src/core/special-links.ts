/**
 * Special links (ROADMAP 6-2): links the host defines once (unsubscribe, view in browser, preferences, ...), usually an
 * ESP merge tag such as `{{unsubscribe_url}}` or `*|UNSUB|*`. The editor offers them in the link popover and the link
 * fields; the pre-send checks can require them. The URL is inserted as is and must pass `safeUrl` like any other link.
 */
import { pickText, type LocalizedText } from './localize.js';
import { safeUrl } from './safe.js';

export interface SpecialLink {
  /** Shown on the suggestion (and used as the link text when nothing is selected), e.g. `{ en: 'Unsubscribe', ja: '配信停止' }`. */
  label: LocalizedText;
  /** Inserted as the href as is, e.g. `{{unsubscribe_url}}`, `*|ARCHIVE|*` or `https://example.com/prefs`. Must pass `safeUrl`. */
  url: string;
  /** The pre-send checks report `link-required-missing` while the email has no link to this URL. */
  required?: boolean;
  /** A link to this URL counts as the unsubscribe link (`unsubscribe-missing` is not reported). */
  unsubscribe?: boolean;
}

export const SPECIAL_LINK_LIMITS = { count: 20, label: 80, url: 2000 } as const;

const labelOk = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0 && s.length <= SPECIAL_LINK_LIMITS.label;

/**
 * The usable entries of untyped input (host options, postMessage): a label (string or per-language strings), a URL that
 * `safeUrl` keeps unchanged (not `#`), at most 20. Anything else is dropped. Duplicated URLs keep the first entry.
 */
export function normalizeSpecialLinks(v: unknown): SpecialLink[] {
  if (!Array.isArray(v)) return [];
  const out: SpecialLink[] = [];
  const seen = new Set<string>();
  for (const x of v as unknown[]) {
    if (out.length >= SPECIAL_LINK_LIMITS.count) break;
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const url = typeof o.url === 'string' ? o.url.trim() : '';
    if (!url || url.length > SPECIAL_LINK_LIMITS.url || url === '#' || safeUrl(url) !== url || seen.has(url)) continue;
    let label: LocalizedText;
    if (labelOk(o.label)) label = o.label.trim();
    else if (o.label && typeof o.label === 'object' && !Array.isArray(o.label)) {
      const per = Object.fromEntries(Object.entries(o.label as Record<string, unknown>).filter((e): e is [string, string] => labelOk(e[1])).map(([k, s]) => [k, s.trim()]));
      if (!Object.keys(per).length) continue;
      label = per;
    } else continue;
    seen.add(url);
    out.push({ label, url, ...(o.required === true ? { required: true } : {}), ...(o.unsubscribe === true ? { unsubscribe: true } : {}) });
  }
  return out;
}

/** The label in a language. */
export const specialLinkLabel = (l: SpecialLink, locale: string): string => pickText(l.label, locale);

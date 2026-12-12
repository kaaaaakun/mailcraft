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

export const SPECIAL_LINK_LIMITS = { count: 20, label: 80, url: 2000, inspected: 200 } as const;

/**
 * A URL as compared with the special links: trimmed, with the spacing inside merge tags removed, so a link written
 * `{{ unsubscribe_url }}` (or `*| UNSUB |*`, `%% view %%`, `{{{ x }}}`) matches `{{unsubscribe_url}}`.
 */
export function specialLinkKey(u: string): string {
  return u.trim()
    .replace(/\{\{\{\s*([^{}]*?)\s*\}\}\}/g, '{{{$1}}}')
    .replace(/\{\{\s*([^{}]*?)\s*\}\}/g, '{{$1}}')
    .replace(/\*\|\s*([^|]*?)\s*\|\*/g, '*|$1|*')
    .replace(/%%\s*([^%]*?)\s*%%/g, '%%$1%%');
}

const labelOk = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0 && s.length <= SPECIAL_LINK_LIMITS.label;

/**
 * The usable entries of untyped input (host options, postMessage): a label (string or per-language strings), a URL that
 * `safeUrl` keeps unchanged (not `#`), at most 20 kept of the first 200 looked at. Anything else (also an entry whose
 * getters throw) is dropped. Duplicated URLs (same `specialLinkKey`) keep the first entry.
 */
export function normalizeSpecialLinks(v: unknown): SpecialLink[] {
  if (!Array.isArray(v)) return [];
  const out: SpecialLink[] = [];
  const seen = new Set<string>();
  const add = (x: unknown): void => {
    if (!x || typeof x !== 'object') return;
    const o = x as Record<string, unknown>;
    const [rawUrl, rawLabel, required, unsubscribe] = [o.url, o.label, o.required, o.unsubscribe]; // (each getter read once)
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!url || url.length > SPECIAL_LINK_LIMITS.url || url === '#' || safeUrl(url) !== url || seen.has(specialLinkKey(url))) return;
    let label: LocalizedText;
    if (labelOk(rawLabel)) label = rawLabel.trim();
    else if (rawLabel && typeof rawLabel === 'object' && !Array.isArray(rawLabel)) {
      const per = Object.fromEntries(Object.entries(rawLabel as Record<string, unknown>).filter((e): e is [string, string] => labelOk(e[1])).map(([k, t]) => [k, t.trim()]));
      if (!Object.keys(per).length) return;
      label = per;
    } else return;
    seen.add(specialLinkKey(url));
    out.push({ label, url, ...(required === true ? { required: true } : {}), ...(unsubscribe === true ? { unsubscribe: true } : {}) });
  };
  const n = Math.min(v.length, SPECIAL_LINK_LIMITS.inspected); // (a huge list is not scanned to the end)
  for (let i = 0; i < n && out.length < SPECIAL_LINK_LIMITS.count; i++) {
    try { add(v[i]); } catch { /* an entry with a throwing getter (or a hostile proxy) is skipped */ }
  }
  return out;
}

/** The label in a language. */
export const specialLinkLabel = (l: SpecialLink, locale: string): string => pickText(l.label, locale);

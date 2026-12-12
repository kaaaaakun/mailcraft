// ---------- an image URL as people type / paste it (image block `src`) ----------
//
// The export drops an image whose URL `safeImgSrc` rejects (no scheme, full-width "ｈｔｔｐｓ：／／", javascript:, ...),
// and a URL of a web page (a Wikipedia article with its photo viewer open, `…#/media/ファイル:Penguin.jpg`) is not an
// image either: the mail client shows nothing. The editor used to say nothing in both cases ("画像のurl入れても反応
// しません"). This module is the pure part of the fix (no DOM; not used by the renderer, so not in the render bundle):
//
//   typed value ──fixImageUrl──▶ value to store + what was changed     (editor: on Enter / leaving the field)
//        └──────imageUrlIssue──▶ why it still cannot be shown, if anything      (editor: message under the field)
import { tagSpans } from './merge-tag-scan.js';
import { safeImgSrc } from './safe.js';
import { toDirectImageUrl } from './wikimedia-url.js';

export type ImageUrlFix = 'width' | 'space' | 'scheme' | 'wikimedia';
/** `scheme`/`invalid`: dropped by the export; `webPage`: most likely a page, not an image; `mergeTag`: filled in when sent (no preview). */
export type ImageUrlIssue = 'scheme' | 'invalid' | 'webPage' | 'mergeTag';

/** Full-width ASCII (U+FF01..U+FF5E) and the ideographic space, as a Japanese IME types them. */
const FULL_WIDTH = /[\uFF01-\uFF5E\u3000]/g;
const halfWidth = (s: string) => s.replace(FULL_WIDTH, (c) => (c === '\u3000' ? ' ' : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** `www.example.com/…`, `cdn.example.co.jp:8080/…`, `example.com`: a host name with a dot and a top-level domain. */
const BARE_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(?::\d{1,5})?(?:[/?#]|$)/i;
/** Wikimedia projects (all languages, mobile `xx.m.` hosts included). */
const WIKI_HOST = /^(?:[a-z0-9-]+\.)*(?:wikipedia|wikimedia|wikivoyage|wikibooks|wikinews|wiktionary|wikiquote|wikisource|wikiversity|mediawiki|wikidata)\.org$/i;
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/**
 * The URL to store for what was typed, and what was changed. Only changes that make an unusable URL usable (or a
 * usable one portable) are made:
 * - full-width characters in the scheme / host part ("ｈｔｔｐｓ：／／ｅｘａｍｐｌｅ．ｃｏｍ/…") -> half-width (the path is kept),
 * - spaces inside the URL -> `%20` (mail clients do not encode them),
 * - a missing scheme ("www.example.com/a.png", "//cdn.example.com/a.png") -> `https://`,
 * - a Wikipedia / Wikimedia Commons page that shows an image (MediaViewer `#/media/File:…`, a `File:` page) -> that
 *   wiki's `Special:FilePath/<file>?width=1200`, which redirects to the image on upload.wikimedia.org (`toDirectImageUrl`).
 * Data URLs and URLs with merge tags are only trimmed. When the changes would not make the URL usable, the typed text is
 * kept as it is (trimmed), so the user sees it with the reason.
 */
export function fixImageUrl(raw: string): { value: string; fixes: ImageUrlFix[] } {
  const typed = raw.trim();
  let v = typed;
  const fixes: ImageUrlFix[] = [];
  if (!v || /^data:/i.test(v) || tagSpans(v).length) return { value: v, fixes };
  // full-width only up to the end of the host: the conversion is 1:1 in UTF-16 units, so the indexes line up
  FULL_WIDTH.lastIndex = 0;
  if (FULL_WIDTH.test(v)) {
    const half = halfWidth(v);
    const start = /^[a-z][a-z0-9+.-]*:\/\//i.exec(half)?.[0].length ?? (half.startsWith('//') ? 2 : 0);
    const rest = half.slice(start).search(/[/?#]/);
    const end = rest < 0 ? half.length : start + rest;
    const next = (half.slice(0, end) + v.slice(end)).trim();
    if (next !== v) { v = next; fixes.push('width'); }
  }
  if (/\s/.test(v)) { v = v.replace(/\s+/g, '%20'); fixes.push('space'); }
  if (v.startsWith('//')) { v = `https:${v}`; fixes.push('scheme'); }
  else if (!SCHEME.test(v) && !v.startsWith('/') && BARE_HOST.test(v)) { v = `https://${v}`; fixes.push('scheme'); }
  if (fixes.length && !safeImgSrc(v)) return { value: typed, fixes: [] };
  const direct = toDirectImageUrl(v);
  // (the file name's spaces become `_` there: no "spaces -> %20" note for it)
  if (direct !== v && safeImgSrc(direct)) return { value: direct, fixes: [...fixes.filter((f) => f !== 'space'), 'wikimedia'] };
  return { value: v, fixes };
}

/** A page rather than an image file: `.html` / `.php` / … paths, a Wikipedia article, a Google image search result. */
function looksLikePage(u: URL): boolean {
  if (/\.(?:html?|php|aspx?|jsp|cgi)$/i.test(u.pathname)) return true;
  if (WIKI_HOST.test(u.hostname) && u.pathname.startsWith('/wiki/') && !/^\/wiki\/(?:special|特別):filepath\//i.test(decode(u.pathname))) return true;
  return /(^|\.)google\.[a-z.]+$/i.test(u.hostname) && /^\/(?:search|imgres)$/.test(u.pathname);
}

/** Why an image URL cannot be shown (null: fine, or empty). `webPage` and `mergeTag` are warnings: the URL is kept. */
export function imageUrlIssue(src: string): ImageUrlIssue | null {
  const v = src.trim();
  if (!v || /^data:/i.test(v)) return v && !safeImgSrc(v) ? 'invalid' : null;
  if (!safeImgSrc(v)) return SCHEME.test(v) && !/^https?:/i.test(v) ? 'scheme' : 'invalid';
  if (tagSpans(v).length) return 'mergeTag';
  try { if (looksLikePage(new URL(v))) return 'webPage'; } catch { /* root-relative: nothing to say */ }
  return null;
}

/**
 * Turns a Wikipedia / Wikimedia Commons *page* URL that shows an image into a
 * URL that serves the image itself, so it works as an `<img src>`.
 *
 * Handled (any language, percent-encoded or not, any localized file namespace
 * such as `File:` / `ファイル:` / `Datei:` / `Fichier:` / `Файл:`):
 *   - MediaViewer links: `https://ja.wikipedia.org/wiki/Article#/media/ファイル:X.jpg`
 *   - File description pages: `https://commons.wikimedia.org/wiki/File:X.jpg`,
 *     `https://en.wikipedia.org/wiki/File:X.jpg`, `/w/index.php?title=File:X.jpg`
 *
 * The result is `https://<same wiki>/wiki/Special:FilePath/<file>?width=1200`.
 * The same wiki (not always Commons) is used because a file can be local to
 * that wiki; Special:FilePath there also finds Commons files. It answers with
 * a redirect to upload.wikimedia.org (a ≤1200px thumbnail; SVG becomes PNG).
 *
 * Anything else comes back unchanged (same string), so callers can compare
 * `toDirectImageUrl(u) !== u` to know whether it converted. Pure: no network.
 */
const WIKI_HOST = /^(?:[a-z0-9-]+\.)*(?:wikipedia|wikimedia)\.org$/i;
const IMAGE_EXT = /\.(?:jpe?g|png|gif|webp|svg|tiff?)$/i;
/** `Namespace:File.ext` — the namespace is any localized name, the file has no `/`. */
const NS_FILE = /^[^:/]+:([^/]+)$/;
const WIDTH = 1200;

const decode = (s: string): string | null => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return null;
  }
};

const fileOf = (title: string | null): string | null => {
  if (title === null) return null;
  const m = NS_FILE.exec(title.trim());
  const file = m?.[1]?.trim().replace(/ /g, '_');
  return file && IMAGE_EXT.test(file) ? file : null;
};

export function toDirectImageUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return url;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !WIKI_HOST.test(u.hostname)) return url;
  // upload.wikimedia.org already serves the file directly.
  if (/^upload\./i.test(u.hostname)) return url;

  let file: string | null = null;
  if (u.hash.startsWith('#/media/')) {
    file = fileOf(decode(u.hash.slice('#/media/'.length)));
  } else if (u.pathname.startsWith('/wiki/')) {
    file = fileOf(decode(u.pathname.slice('/wiki/'.length)));
  } else if (u.pathname === '/w/index.php') {
    file = fileOf(u.searchParams.get('title'));
  }
  if (!file) return url;

  // The mobile site (`ja.m.wikipedia.org`) is the same wiki as `ja.wikipedia.org`.
  const host = u.hostname.toLowerCase().replace(/\.m\.(wikipedia|wikimedia)\.org$/, '.$1.org');
  return `https://${host}/wiki/Special:FilePath/${encodeURIComponent(file)}?width=${WIDTH}`;
}

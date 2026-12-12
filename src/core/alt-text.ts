// A leaf module (no imports): the core audit and the first-party blocks (`mailcraft/blocks`) share it.

/**
 * Alt text that does not describe the image: a generic word, a file name (`IMG_1234.jpg`, `hero.png`), a camera /
 * screenshot name, or the image's own file name (with or without the extension, at least 3 characters).
 */
const ALT_GENERIC = /^(?:image|img|picture|pic|photo|photograph|graphic|icon|banner|spacer|untitled|alt|alt text|画像|写真|イメージ|図|アイコン|バナー)$/i;
const ALT_FILE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|tiff?|heic)$/i;
const ALT_CAMERA = /^(?:img|dsc|dscn|dcim|pxl|mvimg|screenshot|screen shot|スクリーンショット)[\s_-]?\d/i;
export function altLooksUnhelpful(alt: string, src: string): boolean {
  const a = alt.trim().toLowerCase();
  if (!a) return false;
  if (ALT_GENERIC.test(a) || ALT_FILE.test(a) || ALT_CAMERA.test(a)) return true;
  if (/^data:/i.test(src)) return false;
  const file = (src.split(/[?#]/)[0].split('/').pop() ?? '').toLowerCase();
  const stem = file.replace(/\.[a-z0-9]{1,5}$/, '');
  return stem.length >= 3 && (a === file || a === stem); // a one- or two-letter name (a.png) matches too much by chance
}

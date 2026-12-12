// A leaf module (no imports): the core audit and the first-party blocks (`mailcraft/blocks`) share it.

/**
 * Alt text that does not describe the image: a generic word, a file name (`IMG_1234.jpg`, `hero.png`), a camera /
 * screenshot name as the whole text, or the image's own file name when it looks like one (has `-`, `_` or a digit).
 */
const ALT_GENERIC = /^(?:image|img|picture|pic|photo|photograph|graphic|icon|banner|spacer|untitled|alt|alt text|画像|写真|イメージ|図|アイコン|バナー)$/i;
const ALT_FILE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|tiff?|heic)$/i;
/** A camera / screenshot name as the whole alt (`IMG_1234`, `PXL_20231012_123456`, `Screenshot 2024-01-02 at 10.11.12 (2)`), not "Img 2 of our store". */
const ALT_CAMERA = /^(?:(?:img|dsc|dscn|dcim|pxl|mvimg)[\s_-]?\d[\d_-]*|(?:screenshot|screen shot|スクリーンショット)(?:[\s_-]*\d[\d\s_.:-]*(?:at[\s\d_.:-]+(?:[ap]\.?m\.?)?)?)?)(?:\s*\(\d+\))?$/i;
export function altLooksUnhelpful(alt: string, src: string): boolean {
  const a = alt.trim().toLowerCase();
  if (!a) return false;
  if (ALT_GENERIC.test(a) || ALT_FILE.test(a) || ALT_CAMERA.test(a)) return true;
  if (/^data:/i.test(src)) return false;
  const file = (src.split(/[?#]/)[0].split('/').pop() ?? '').toLowerCase();
  const stem = file.replace(/\.[a-z0-9]{1,5}$/, '');
  // the image's own file name, only when it looks like one (`banner-autumn`, `hero_2x`, `photo1`): "Map" on map.png is a fair alt
  return a === stem && /[-_\d]/.test(stem) && stem.length >= 3;
}

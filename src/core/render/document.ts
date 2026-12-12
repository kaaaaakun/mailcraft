import { esc } from '../safe.js';
import { LANG_RE, normalizeForExport } from '../validate.js';
import type { Design } from '../types.js';
import { backdrops, classAttr, createDarkSink, darkDefaults, isDarkBg, LIGHT_LINK, LIGHT_TEXT } from './dark.js';
import { inherits } from './inherits.js';
import { msoHead } from './mso.js';
import { renderRow } from './row.js';
import { customDelims } from './wrap.js';
import { conditionOf, conditionsById, wrapRowHtml } from '../conditions.js';
import type { RenderOptions } from './shared.js';
import { stylesOf, webFontLinks, withoutWebFonts } from '../styles.js';

/**
 * Invisible characters appended to the preheader so clients do not fill the inbox preview with the first lines of
 * the body (zero-width non-joiner + combining grapheme joiner + non-breaking space, a widely used filler).
 */
const PREHEADER_FILLER = '&zwnj;&#847;&nbsp;'.repeat(40);
const DIRS = ['ltr', 'rtl', 'auto'] as const;
const SCHEMES = ['light', 'light dark', 'light only'] as const;

/**
 * Design JSON → table-based, inline-styled, responsive email HTML.
 * The input is first run through `normalizeForExport` (= `normalizeDesign` for everything the export uses; never throws; one O(size) pass), so partial / hostile JSON is safe.
 */
export function renderHtml(input: Design, opts: RenderOptions = {}): string {
  const d = normalizeForExport(input);
  const trusted = !!opts.trustedHtml;
  const nl = opts.minify ? '' : '\n';
  const w = d.body.contentWidth;
  const lang = [opts.lang, d.body.lang].find((v): v is string => typeof v === 'string' && LANG_RE.test(v.trim()))?.trim() ?? 'en';
  const dir = [opts.dir, d.body.dir].find((v): v is (typeof DIRS)[number] => (DIRS as readonly unknown[]).includes(v)) ?? 'ltr';
  const title = esc(typeof opts.title === 'string' ? opts.title : '');
  const preheader = typeof opts.preheader === 'string' ? opts.preheader : d.body.preheader;
  const styles = stylesOf(d);
  const fontLinks = webFontLinks(styles, Array.isArray(opts.fontHosts) ? opts.fontHosts : undefined);

  // "auto": declare dark support only when the page / content background has a dark color. Declaring `light dark`
  // makes clients switch the UA default text / link colors to light ones, which is only readable on a dark background.
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty color means unset
  const bodyDark = !!(d.body.dark?.backgroundColor || d.body.dark?.contentBackgroundColor);
  const scheme = (SCHEMES as readonly unknown[]).includes(opts.colorScheme) ? (opts.colorScheme as string) : bodyDark ? 'light dark' : 'light';
  const darkOn = scheme === 'light dark';

  // Rows first: they register their dark-mode overrides in `dark`, which the <head> needs.
  // With "light" / "light only" the overrides are not emitted at all (the email keeps its designed colors).
  const dark = createDarkSink(darkOn);
  const bodyCls = dark.add({ backgroundColor: d.body.dark?.backgroundColor });
  const contentCls = dark.add({ backgroundColor: d.body.dark?.contentBackgroundColor });
  const conds = conditionsById(opts.displayConditions);
  const rows = d.rows.map((r) => wrapRowHtml(renderRow(r, d, trusted, dark, opts.blocks, customDelims(opts.mergeTagSyntax)), conditionOf(r, conds))).join(nl);
  // Dark mode defaults for uncolored text / links (Custom HTML), issue #23: when the painted dark content background is
  // actually dark, the wrapper's inherited color switches to light (`!important` beats the inline light-mode
  // `color:#000000`). Registered after the rows so that their class numbers do not change. Links: rule in the main
  // <style> below, before the rows' own `.mc-dkN a` rules (same specificity, so a row's rule wins inside the row).
  // Only when something inherits them (Custom HTML, image alt text, links without a color; see render/inherits.ts).
  const need = inherits(d.rows, opts.blocks);
  const wrap = darkOn && isDarkBg(backdrops(d.body).contentDark) ? darkDefaults(d.body, backdrops(d.body).contentDark) : null;
  const wrapCls = dark.add({ color: need.text ? wrap?.text : '' });

  const ind = nl ? '  ' : '';
  const css = [
    `:root{color-scheme:${scheme};supported-color-schemes:${scheme};}`,
    `body{margin:0;padding:0;width:100% !important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}`,
    `table{border-collapse:collapse;mso-table-lspace:0;mso-table-rspace:0;}`,
    `img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic;}`,
    `a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;font-size:inherit !important;font-family:inherit !important;font-weight:inherit !important;line-height:inherit !important;}`,
    `@media (max-width:${w + 20}px){`,
    `${ind}.mc-container{width:100% !important;}`,
    `${ind}.mc-col{display:block !important;width:100% !important;max-width:100% !important;}`,
    `${ind}.mc-img{max-width:100% !important;}`,
    `}`,
    // With `light dark` declared, clients turn the UA default text / link colors light. Pin the light-mode defaults so
    // text and links without their own color (e.g. in Custom HTML) do not become white on a white background.
    ...(darkOn ? [`.mc-wrap a{color:${LIGHT_LINK};}`] : []),
    // ... and with a dark content area, light defaults in dark mode (not `!important`: links with an inline color win).
    ...(wrap && need.link ? [`@media (prefers-color-scheme:dark){.mc-wrap a{color:${wrap.link};}}`, `[data-ogsc] .mc-wrap a{color:${wrap.link};}`] : []),
  ]
    .map((r) => ind + r)
    .join(nl);
  const darkCss = dark.css(nl);

  const pre = preheader
    ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${esc(preheader)}${PREHEADER_FILLER}</div>`
    : '';
  const bg = esc(d.body.backgroundColor);
  const cbg = esc(d.body.contentBackgroundColor);
  return [
    `<!DOCTYPE html>`,
    `<html lang="${esc(lang)}" dir="${dir}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<meta http-equiv="X-UA-Compatible" content="IE=edge">`,
    `<meta name="x-apple-disable-message-reformatting">`,
    `<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">`,
    `<meta name="color-scheme" content="${scheme}">`,
    `<meta name="supported-color-schemes" content="${scheme}">`,
    `<title>${title}</title>`,
    msoHead(withoutWebFonts(d.body.fontFamily, styles)),
    ...(fontLinks ? [fontLinks] : []),
    `<style>`,
    css + (darkCss ? nl + darkCss : ''),
    `</style>`,
    ...(typeof opts.headHtml === 'string' && opts.headHtml ? [opts.headHtml] : []),
    `</head>`,
    `<body${classAttr(bodyCls)} style="margin:0;padding:0;background-color:${bg};">`,
    ...(pre ? [pre] : []),
    // role=article + aria-roledescription: screen readers announce "email"; lang/dir repeated because some clients drop <html>.
    `<div role="article" aria-roledescription="email"${title ? ` aria-label="${title}"` : ''} lang="${esc(lang)}" dir="${dir}"${darkOn ? `${classAttr('mc-wrap', wrapCls)} style="color:${LIGHT_TEXT};"` : ''}>`,
    `<table role="presentation"${classAttr(bodyCls)} width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${bg}" style="background-color:${bg};"><tr><td align="center">`,
    `<table role="presentation"${classAttr('mc-container', contentCls)} width="${w}" cellpadding="0" cellspacing="0" border="0" bgcolor="${cbg}" style="width:${w}px;max-width:100%;background-color:${cbg};">`,
    rows,
    `</table>`,
    `</td></tr></table>`,
    `</div>`,
    `</body>`,
    `</html>`,
  ].join(nl);
}

import { stylesOf, withoutWebFonts } from '../styles.js';
import { esc } from '../safe.js';
import type { Design, Row } from '../types.js';
import type { BlockRegistry } from '../blocks/custom-types.js';
import { getBlockDef } from '../blocks/registry.js';
import { renderNormalizedBlock } from './blocks/index.js';
import { backdrops, classAttr, darkDefaults, isDarkBg, rowBackdrop, type DarkSink } from './dark.js';
import { inherits } from './inherits.js';
import { MSO_FONT_CLASS, msoOnly } from './mso.js';
import { paddingCss, pct } from './shared.js';
import { breakLongRuns, type Delims } from './wrap.js';

const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;

/**
 * One `<tr>` of the content table.
 *
 * - `stackOnMobile: true` (default): "hybrid" columns. Each column is an `inline-block` `<div>` with a pixel
 *   `max-width`, so it sits side by side on desktop and wraps on narrow screens even where `@media` is not supported
 *   (Gmail app with non-Google accounts, ...). The `@media` rule in the head makes wrapped columns full width.
 *   Outlook (Word engine) does not know `inline-block` / `max-width`, so it gets an invisible "ghost" table with
 *   fixed-width cells around the divs (`<!--[if mso]>`).
 * - `stackOnMobile: false`: a plain table with percentage cells (never stacks; works everywhere incl. Outlook).
 */
export function renderRow(row: Row, d: Design, trustedHtml: boolean, dark: DarkSink, reg?: BlockRegistry, delims?: Delims): string {
  const total = row.ratios.reduce((a, b) => a + b, 0) || 1;
  const inner = Math.max(1, d.body.contentWidth - row.padding.left - row.padding.right);
  const font = d.body.fontFamily;
  const msoFont = withoutWebFonts(font, stylesOf(d)); // (Outlook: VML button labels never use a web font)
  const colPx = row.ratios.map((r) => Math.max(1, Math.floor((inner * r) / total)));

  // trusted Custom HTML is emitted verbatim (RenderOptions.trustedHtml): no spans added there
  const wrapLong = (b: Row['columns'][number]['blocks'][number], html: string) => (trustedHtml && b.type === 'html' ? html : breakLongRuns(html, delims));
  const colTable = (ci: number) => {
    const blocks = row.columns[ci].blocks
      .filter((b) => getBlockDef(b.type as string) ?? reg?.get(b.type)) // (a block nobody can render here leaves no gap either)
      .map((b) => {
        const width = Math.max(1, colPx[ci] - b.padding.left - b.padding.right);
        // long URLs / words wrap instead of widening the column (issue #70): only the long runs get a breakable span
        // (wrap.ts); `overflow-wrap:break-word` does not change min-content, so columns still size to amounts etc.
        return `<tr><td class="${MSO_FONT_CLASS}" style="padding:${paddingCss(b.padding)};font-family:${esc(font)};overflow-wrap:break-word;">${wrapLong(b, renderNormalizedBlock(b, trustedHtml, { width, fontFamily: msoFont, dark, delims }, reg))}</td></tr>`;
      })
      .join('');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${blocks || `<tr><td style="font-size:0;line-height:0;">&nbsp;</td></tr>`}</table>`;
  };

  // Dark mode: uncolored text / links inherit the defaults of the content area (see renderHtml). A row whose painted
  // dark background is on the other side (a light row in dark content, a dark row in light content) gets its own.
  const content = backdrops(d.body).contentDark;
  const rowBg = rowBackdrop(row, content, true);
  // blocks with a light-mode text color and no dark one get a readable dark color where dark mode darkens their background
  dark.backdrop = { body: d.body, light: rowBackdrop(row, backdrops(d.body).contentLight, false), dark: rowBg };
  const own = isDarkBg(rowBg) !== isDarkBg(content) ? darkDefaults(d.body, rowBg) : null;
  const need = own ? inherits([row], reg) : null;
  const bgAttr = classAttr(dark.add({ backgroundColor: row.dark?.backgroundColor, color: own && need?.text ? own.text : '', link: own && need?.link ? own.link : '' })) + (row.backgroundColor ? ` bgcolor="${esc(row.backgroundColor)}"` : '');
  const bgCss = row.backgroundColor ? `background-color:${esc(row.backgroundColor)};` : '';

  if (!row.stackOnMobile) {
    const cols = row.columns
      .map((_, i) => {
        const w = pct((row.ratios[i] / total) * 100);
        return `<td width="${w}%" valign="top" style="width:${w}%;vertical-align:top;">${colTable(i)}</td>`;
      })
      .join('');
    return `<tr><td${bgAttr} style="${bgCss}padding:${paddingCss(row.padding)};"><table ${TABLE} width="100%"><tr>${cols}</tr></table></td></tr>`;
  }

  const cols = row.columns
    .map((_, i) => {
      const ghost = i === 0 ? msoOnly(`<table ${TABLE} width="${inner}"><tr><td width="${colPx[i]}" valign="top" style="width:${colPx[i]}px;">`) : msoOnly(`</td><td width="${colPx[i]}" valign="top" style="width:${colPx[i]}px;">`);
      return `${ghost}<div class="mc-col" style="display:inline-block;width:100%;max-width:${colPx[i]}px;vertical-align:top;font-size:16px;">${colTable(i)}</div>`;
    })
    .join('');
  return `<tr><td${bgAttr} style="${bgCss}padding:${paddingCss(row.padding)};font-size:0;">${cols}${msoOnly('</td></tr></table>')}</td></tr>`;
}

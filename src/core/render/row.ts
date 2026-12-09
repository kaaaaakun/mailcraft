import { esc } from '../safe.js';
import type { Design, Row } from '../types.js';
import { renderNormalizedBlock } from './blocks/index.js';
import { paddingCss, pct } from './shared.js';

/** One `<tr>` of the content table: a nested table with one `<td class="mc-col">` per column. */
export function renderRow(row: Row, d: Design, trustedHtml: boolean): string {
  const total = row.ratios.reduce((a, b) => a + b, 0) || 1;
  const cols = row.columns
    .map((col, i) => {
      const w = pct((row.ratios[i] / total) * 100);
      const blocks = col.blocks
        .map((b) => `<tr><td style="padding:${paddingCss(b.padding)};font-family:${esc(d.body.fontFamily)};">${renderNormalizedBlock(b, trustedHtml)}</td></tr>`)
        .join('');
      const inner = blocks || `<tr><td style="font-size:0;line-height:0;">&nbsp;</td></tr>`;
      return `<td class="${row.stackOnMobile ? 'mc-col' : ''}" width="${w}%" valign="top" style="width:${w}%;vertical-align:top;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${inner}</table></td>`;
    })
    .join('');
  const bg = row.backgroundColor ? ` bgcolor="${esc(row.backgroundColor)}" style="background-color:${esc(row.backgroundColor)};padding:${paddingCss(row.padding)};"` : ` style="padding:${paddingCss(row.padding)};"`;
  return `<tr><td${bg}><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cols}</tr></table></td></tr>`;
}

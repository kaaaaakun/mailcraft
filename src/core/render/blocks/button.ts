import { esc, safeUrl } from '../../safe.js';
import type { ButtonBlock } from '../../types.js';
import { classAttr } from '../dark.js';
import { estimateTextWidth, MSO_FONT_CLASS, msoFontStack, msoOnly, notMso, vmlColor, vmlFill } from '../mso.js';
import type { ExportCtx } from '../shared.js';

/** Line height of the button label (shared by the HTML button and the VML height). */
const LINE = 1.2;

/**
 * Button. The HTML version (padding on the link, so the whole area is clickable) is what every client shows. With an
 * export context, Outlook (Word engine) instead gets a "bulletproof" VML `<v:roundrect>` (rounded corners, fill
 * color, whole shape clickable) and the HTML version is hidden from it with `<!--[if !mso]>`.
 */
export function renderButton(b: ButtonBlock, x?: ExportCtx): string {
  const href = esc(safeUrl(b.href) || '#');
  const tdCls = classAttr(x?.dark.add({ backgroundColor: b.dark?.backgroundColor }));
  const aCls = classAttr(x?.dark.add({ color: b.dark?.color }));
  const margin = b.align === 'center' ? '0 auto' : b.align === 'right' ? '0 0 0 auto' : '0';
  const html =
    `<table role="presentation" align="${b.align}" cellpadding="0" cellspacing="0" border="0" style="margin:${margin};border-collapse:separate;"><tr>` +
    `<td${tdCls} align="center" bgcolor="${esc(b.backgroundColor)}" style="background-color:${esc(b.backgroundColor)};border-radius:${b.borderRadius}px;">` +
    `<a${aCls} href="${href}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:${b.innerPaddingY}px ${b.innerPaddingX}px;font-size:${b.fontSize}px;font-weight:600;line-height:${LINE};color:${esc(b.color)};text-decoration:none;border-radius:${b.borderRadius}px;">${esc(b.text)}</a>` +
    `</td></tr></table>`;
  if (!x) return html;

  const height = Math.round(b.fontSize * LINE + 2 * b.innerPaddingY);
  // at least as wide as tall, but never wider than the column (clamped last)
  const width = Math.max(1, Math.min(x.width, Math.max(height, estimateTextWidth(b.text, b.fontSize) + 2 * b.innerPaddingX)));
  // arcsize = corner radius as a percentage of the shorter side (same formula as buttons.cm); 50% = pill.
  const arc = Math.min(50, Math.round((b.borderRadius / Math.min(width, height)) * 100));
  const fill = vmlFill(b.backgroundColor); // generated from a validated color: `filled="f"` or `fillcolor="#rrggbb"`
  const vml =
    `<table role="presentation" align="${b.align}" cellpadding="0" cellspacing="0" border="0"><tr><td>` +
    `<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:${height}px;v-text-anchor:middle;width:${width}px;" arcsize="${arc}%" stroke="f" ${fill}>` +
    `<w:anchorlock/><center class="${MSO_FONT_CLASS}" style="color:${esc(vmlColor(b.color))};font-family:${esc(msoFontStack(x.fontFamily))};font-size:${b.fontSize}px;font-weight:bold;">${esc(b.text)}</center>` +
    `</v:roundrect></td></tr></table>`;
  return msoOnly(vml) + notMso(html);
}

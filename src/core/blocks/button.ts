import { pad } from '../ids.js';
import { classAttr } from '../render/dark.js';
import { estimateTextWidth, msoBgcolor, MSO_FONT_CLASS, msoFontStack, msoOnly, notMso, vmlColor, vmlFill } from '../render/mso.js';
import { hasMergeTagText } from '../render/wrap.js';
import { esc, safeUrl } from '../safe.js';
import type { ButtonBlock } from '../types.js';
import { ALIGNS, LIMITS } from './fields.js';
import { defineBlock, type BlockSchema } from './types.js';

/** Line height of the button label (shared by the HTML button and the VML height). */
const LINE = 1.2;
/** The exported button's height in px (label line + vertical padding): the VML button and the `tap-target-small` check. */
export const buttonHeight = (b: Pick<ButtonBlock, 'fontSize' | 'innerPaddingY'>) => Math.round(b.fontSize * LINE + 2 * b.innerPaddingY);

/**
 * Call-to-action button. The HTML version (padding on the link, so the whole area is clickable) is what every client
 * shows. With an export context, Outlook (Word engine) instead gets a "bulletproof" VML `<v:roundrect>` (rounded
 * corners, fill color, whole shape clickable) and the HTML version is hidden from it with `<!--[if !mso]>`.
 */
export const buttonBlock = defineBlock<ButtonBlock>({
  type: 'button',
  label: 'blockButton',
  icon: 'button',
  create: (id, labels) => ({ id, type: 'button', text: labels.button ?? 'Click me', href: 'https://example.com', backgroundColor: '#2f6fed', color: '#ffffff', borderRadius: 6, fontSize: 16, innerPaddingY: 12, innerPaddingX: 28, align: 'center', padding: pad(14, 20, 14, 20) }),
  normalize: (f, base, d) => ({ ...base, text: f.str('text', d.text), href: f.str('href', d.href), backgroundColor: f.color('backgroundColor', d.backgroundColor), color: f.color('color', d.color), borderRadius: f.num('borderRadius', LIMITS.borderRadius, d.borderRadius), fontSize: f.num('fontSize', LIMITS.fontSize, d.fontSize), innerPaddingY: f.num('innerPaddingY', LIMITS.innerPaddingY, d.innerPaddingY), innerPaddingX: f.num('innerPaddingX', LIMITS.innerPaddingX, d.innerPaddingX), align: f.enum('align', ALIGNS, d.align), ...f.dark(['backgroundColor', 'color']) }),
  render(b, x) {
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

    if (hasMergeTagText(b.text, x.delims)) {
      // The label is filled in by the ESP: its real length is unknown, and a VML shape has a fixed width (estimated from
      // the tag text, it clips longer values). Outlook (Word) gets a table button that grows with its text instead:
      // a filled cell with the padding (Word ignores padding on <a>), square corners. Other clients keep the HTML button.
      // The fill goes through the same conversion as the VML one (Word reads `#rrggbb`, not rgb() / hsl() / 8-digit hex).
      const mso =
        `<table role="presentation" align="${b.align}" cellpadding="0" cellspacing="0" border="0"><tr>` +
        `<td align="center"${msoBgcolor(b.backgroundColor)} style="padding:${b.innerPaddingY}px ${b.innerPaddingX}px;">` +
        `<a href="${href}" target="_blank" class="${MSO_FONT_CLASS}" style="font-family:${esc(msoFontStack(x.fontFamily))};font-size:${b.fontSize}px;font-weight:bold;line-height:${LINE};color:${esc(vmlColor(b.color))};text-decoration:none;">${esc(b.text)}</a>` +
        `</td></tr></table>`;
      return msoOnly(mso) + notMso(html);
    }
    const height = buttonHeight(b);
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
  },
  plainText(b, env) {
    const label = b.text.replace(/\s+/g, ' ').trim();
    const href = safeUrl(b.href);
    const target = href && href !== '#' ? env.showUrl(href) : '';
    if (!label && !target) return [];
    return env.line([label ? `[${label}]` : '', target].filter(Boolean).join(' '));
  },
  inheritsColor: () => ({}), // label and background carry their own colors (HTML and VML)
});

/** JSON Schema of the block (only `designJsonSchema` uses it; a separate export so renderers do not bundle it). */
export const buttonSchema: BlockSchema = (s) => ({
    properties: { text: { type: 'string' }, href: { type: 'string' }, backgroundColor: s.color, color: s.color, borderRadius: s.range(LIMITS.borderRadius), fontSize: s.range(LIMITS.fontSize), innerPaddingY: s.range(LIMITS.innerPaddingY), innerPaddingX: s.range(LIMITS.innerPaddingX), align: s.align, dark: s.dark('backgroundColor', 'color') },
    description: 'Call-to-action button.',
  });

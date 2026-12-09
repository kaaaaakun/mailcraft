import { esc, safeUrl } from '../../safe.js';
import type { ButtonBlock } from '../../types.js';

export function renderButton(b: ButtonBlock): string {
  const margin = b.align === 'center' ? '0 auto' : b.align === 'right' ? '0 0 0 auto' : '0';
  return (
    `<table role="presentation" align="${b.align}" cellpadding="0" cellspacing="0" border="0" style="margin:${margin};border-collapse:separate;"><tr>` +
    `<td align="center" bgcolor="${esc(b.backgroundColor)}" style="background-color:${esc(b.backgroundColor)};border-radius:${b.borderRadius}px;">` +
    `<a href="${esc(safeUrl(b.href) || '#')}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:${b.innerPaddingY}px ${b.innerPaddingX}px;font-size:${b.fontSize}px;font-weight:600;line-height:1.2;color:${esc(b.color)};text-decoration:none;border-radius:${b.borderRadius}px;">${esc(b.text)}</a>` +
    `</td></tr></table>`
  );
}

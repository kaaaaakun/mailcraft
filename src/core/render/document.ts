import { esc } from '../safe.js';
import { normalizeDesign } from '../validate.js';
import type { Design } from '../types.js';
import { renderRow } from './row.js';
import type { RenderOptions } from './shared.js';

/**
 * Design JSON → table-based, inline-styled, responsive email HTML.
 * The input is first run through `normalizeDesign` (never throws; one O(size) pass), so partial / hostile JSON is safe.
 */
export function renderHtml(input: Design, opts: RenderOptions = {}): string {
  const d = normalizeDesign(input);
  const trusted = !!opts.trustedHtml;
  const w = d.body.contentWidth;
  const pre = d.body.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(d.body.preheader)}</div>`
    : '';
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(opts.title ?? '')}</title>
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
  table{border-collapse:collapse;mso-table-lspace:0;mso-table-rspace:0;}
  img{-ms-interpolation-mode:bicubic;}
  @media (max-width:${w + 20}px){
    .mc-container{width:100% !important;}
    .mc-col{display:block !important;width:100% !important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:${esc(d.body.backgroundColor)};">
${pre}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${esc(d.body.backgroundColor)}" style="background-color:${esc(d.body.backgroundColor)};"><tr><td align="center">
<table role="presentation" class="mc-container" width="${w}" cellpadding="0" cellspacing="0" border="0" bgcolor="${esc(d.body.contentBackgroundColor)}" style="width:${w}px;max-width:100%;background-color:${esc(d.body.contentBackgroundColor)};">
${d.rows.map((r) => renderRow(r, d, trusted)).join('\n')}
</table>
</td></tr></table>
</body>
</html>`;
}

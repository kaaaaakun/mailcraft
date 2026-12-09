import { parse } from 'parse5';

const VOID = new Set(['meta', 'img', 'br', 'hr', 'col', 'link', 'input', 'area', 'base', 'source', 'wbr']);

/** Tag balance of raw markup (comments and `<style>` removed first). XML-style self-closing tags are only accepted for Office namespaces (o:, v:, w:). */
function balance(markup: string, label: string): string[] {
  const body = markup.replace(/<!--[\s\S]*?-->/g, '').replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  const open: Record<string, number> = {};
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*(?::[a-zA-Z][a-zA-Z0-9]*)?)(?:"[^"]*"|'[^']*'|[^'">])*>/g)) {
    const name = m[2].toLowerCase();
    if (VOID.has(name)) continue;
    if (m[0].endsWith('/>') && /^[ovw]:/.test(name)) continue;
    open[name] = (open[name] ?? 0) + (m[1] ? -1 : 1);
  }
  return Object.entries(open)
    .filter(([, v]) => v !== 0)
    .map(([k, v]) => `${label}unbalanced <${k}> (${v > 0 ? '+' : ''}${v})`);
}

/**
 * What Outlook for Windows (Word engine) renders: `<!--[if mso]>X<![endif]-->` reveals X, and
 * `<!--[if !mso]><!-->Y<!--<![endif]-->` hides Y.
 */
export function outlookView(html: string): string {
  return html.replace(/<!--\[if !mso\]><!-->[\s\S]*?<!--<!\[endif\]-->/g, '').replace(/<!--\[if mso\]>([\s\S]*?)<!\[endif\]-->/g, '$1');
}

/**
 * HTML syntax smoke check for exported email HTML (no runtime deps: parse5 is a devDependency, already used by jsdom).
 * Returns human-readable problems; an empty array means:
 * - the document parses without any WHATWG parse error,
 * - every non-void element in the raw source is closed (browsers silently repair, email clients may not),
 * - Outlook conditional comments are balanced, and
 * - the Outlook view (conditional blocks revealed / hidden as Outlook does) is balanced as well (ghost tables, VML).
 */
export function htmlProblems(html: string): string[] {
  const out: string[] = [];
  parse(html, {
    onParseError: (e) => out.push(`parse error ${e.code} at ${e.startLine}:${e.startCol}`),
  });
  out.push(...balance(html, ''));
  const ifs = (html.match(/<!--\[if /g) ?? []).length;
  const endifs = (html.match(/<!\[endif\]-->/g) ?? []).length;
  if (ifs !== endifs) out.push(`conditional comments: ${ifs} [if] vs ${endifs} [endif]`);
  else out.push(...balance(outlookView(html), 'outlook view: '));
  return out;
}

/** UTF-8 byte length (Gmail clips messages whose HTML exceeds ~102KB). */
export const byteLength = (s: string) => new TextEncoder().encode(s).length;

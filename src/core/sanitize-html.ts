/**
 * DOM-free allow-list HTML sanitizer (runs in Node, workers and browsers).
 *
 * It tokenizes the input and re-serializes ONLY allow-listed tags / attributes / style properties, so the output
 * is well-formed (balanced) by construction and never depends on a browser parser. Disallowed tags are unwrapped
 * (text kept); dangerous containers (script, style, svg, math, iframe, ...) are dropped together with their content.
 *
 * Profiles:
 *  - `rich`: rich-text subset (text blocks, contenteditable output).
 *  - `html`: rich-text subset + table / layout markup (custom HTML block).
 */
import { esc, isSafeColor, isSafeFontFamily, safeImgSrc, safeUrl } from './safe.js';

export type SanitizeProfile = 'rich' | 'html';

const RICH_TAGS = 'p br b strong i em u s strike del ins sub sup small a ul ol li span div h1 h2 h3 h4 h5 h6 blockquote img hr pre code font mark';
const HTML_EXTRA = 'table thead tbody tfoot tr td th caption colgroup col center section article header footer figure figcaption dl dt dd abbr cite address big tt q';
const ALLOWED: Record<SanitizeProfile, Set<string>> = {
  rich: new Set(RICH_TAGS.split(' ')),
  html: new Set(`${RICH_TAGS} ${HTML_EXTRA}`.split(' ')),
};
const VOID = new Set(['br', 'hr', 'img', 'col']);
/** Dropped together with their content. */
const DROP_WITH_CONTENT = new Set('script style iframe frame frameset object embed applet noscript template svg math title textarea xmp noembed noframes plaintext select datalist'.split(' '));

/**
 * Named character references we understand. Lookup is case-sensitive, like the HTML spec (`&Tab;` exists, `&TAB;` does
 * not). A reference we do NOT know is left undecoded and therefore re-escaped as text (`&amp;name;`), so a browser can
 * never decode something the validators did not see. Every reference that can spell a URL scheme separator or a
 * whitespace/control character (`colon`, `Tab`, `NewLine`, `sol`, ...) MUST be in this table.
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', AMP: '&', lt: '<', LT: '<', gt: '>', GT: '>', quot: '"', QUOT: '"', apos: "'", nbsp: '\u00a0',
  colon: ':', Tab: '\t', NewLine: '\n', lpar: '(', rpar: ')', sol: '/', bsol: '\\', period: '.', comma: ',', semi: ';', num: '#',
  excl: '!', equals: '=', quest: '?', lbrack: '[', rbrack: ']', lsqb: '[', rsqb: ']', lcub: '{', rcub: '}', lbrace: '{', rbrace: '}',
  percnt: '%', plus: '+', ast: '*', midast: '*', commat: '@', dollar: '$', lowbar: '_', grave: '`', Hat: '^', verbar: '|', vert: '|', hyphen: '\u2010', dash: '\u2010',
  copy: '\u00a9', COPY: '\u00a9', reg: '\u00ae', REG: '\u00ae', trade: '\u2122', deg: '\u00b0', times: '\u00d7', divide: '\u00f7', middot: '\u00b7',
  laquo: '\u00ab', raquo: '\u00bb', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2', euro: '\u20ac', sect: '\u00a7', para: '\u00b6', shy: '\u00ad',
  iexcl: '\u00a1', iquest: '\u00bf', plusmn: '\u00b1', micro: '\u00b5', frac12: '\u00bd', frac14: '\u00bc', frac34: '\u00be',
  hellip: '\u2026', mdash: '\u2014', ndash: '\u2013', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', bull: '\u2022',
  zwj: '\u200d', zwnj: '\u200c', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009',
  aacute: '\u00e1', Aacute: '\u00c1', agrave: '\u00e0', Agrave: '\u00c0', acirc: '\u00e2', auml: '\u00e4', Auml: '\u00c4', aring: '\u00e5', atilde: '\u00e3',
  eacute: '\u00e9', Eacute: '\u00c9', egrave: '\u00e8', Egrave: '\u00c8', ecirc: '\u00ea', euml: '\u00eb',
  iacute: '\u00ed', igrave: '\u00ec', icirc: '\u00ee', iuml: '\u00ef',
  oacute: '\u00f3', Oacute: '\u00d3', ograve: '\u00f2', ocirc: '\u00f4', ouml: '\u00f6', Ouml: '\u00d6', otilde: '\u00f5', oslash: '\u00f8',
  uacute: '\u00fa', Uacute: '\u00da', ugrave: '\u00f9', ucirc: '\u00fb', uuml: '\u00fc', Uuml: '\u00dc',
  ccedil: '\u00e7', Ccedil: '\u00c7', ntilde: '\u00f1', Ntilde: '\u00d1', szlig: '\u00df', yacute: '\u00fd', yuml: '\u00ff',
};

/**
 * Names the HTML spec also recognises WITHOUT a trailing `;` ("legacy" references; the full legacy list is the
 * Latin-1 set). Only these may decode without `;`, and in attribute values only when the next character is
 * neither `=` nor alphanumeric (HTML spec, "named character reference state", attribute rule).
 */
const LEGACY_NO_SEMI = new Set(
  ('amp AMP lt LT gt GT quot QUOT nbsp copy COPY reg REG deg times divide middot laquo raquo pound yen cent sect para shy iexcl iquest plusmn micro frac12 frac14 frac34 ' +
    'aacute Aacute agrave Agrave acirc auml Auml aring atilde eacute Eacute egrave Egrave ecirc euml iacute igrave icirc iuml oacute Oacute ograve ocirc ouml Ouml otilde oslash ' +
    'uacute Uacute ugrave ucirc uuml Uuml ccedil Ccedil ntilde Ntilde szlig yacute yuml').split(' '),
);

/** Windows-1252 remapping of numeric references 0x80-0x9F (HTML spec). */
const C1_REMAP: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152,
  0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a,
  0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

/**
 * Decode character references in an ATTRIBUTE value the way browsers do (HTML spec 13.2.5.72-80), so validators see
 * exactly what the browser would see:
 *  - numeric (`&#106;`, `&#x6a`, with or without `;`, any number of digits); 0, surrogates and > U+10FFFF become U+FFFD,
 *    0x80-0x9F are remapped per Windows-1252;
 *  - named with `;` when known;
 *  - named without `;` only for legacy names, and not when followed by `=` or an alphanumeric
 *    (so `?q=mail&num=20`, `?id=1&tab=x`, `?a=1&gt=2` stay literal URLs);
 *  - anything else stays literal (and is re-escaped on output).
 */
export function decodeAttrEntities(s: string): string {
  return s.replace(/&(?:#[xX]([0-9a-fA-F]+);?|#(\d+);?|([a-zA-Z][a-zA-Z0-9]*)(;?))/g, (m: string, hex: string | undefined, dec: string | undefined, name: string | undefined, semi: string | undefined, off: number) => {
    if (name) {
      if (semi) return NAMED_ENTITIES[name] ?? m;
      // Longest legacy prefix, per spec (e.g. `&ampx` -> prefix `amp` followed by `x`).
      for (let k = name.length; k >= 2; k--) {
        const pre = name.slice(0, k);
        if (!LEGACY_NO_SEMI.has(pre)) continue;
        const next = k < name.length ? name[k] : s.charAt(off + m.length); // '' at the end
        if (next === '=' || /[a-zA-Z0-9]/.test(next)) return m; // attribute legacy rule: not a reference
        return NAMED_ENTITIES[pre] + name.slice(k);
      }
      return m;
    }
    const digits = (hex ?? dec ?? '').replace(/^0+/, ''); // one of the two matched
    let cp = digits.length > 8 ? Infinity : parseInt(digits === '' ? '0' : digits, hex ? 16 : 10);
    if (C1_REMAP[cp]) cp = C1_REMAP[cp];
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '\ufffd';
  });
}

// ---- style filtering ------------------------------------------------------------------------------------------

const STYLE_PROPS = new Set((
  'color background-color background font-family font-size font-weight font-style line-height text-align text-decoration text-transform letter-spacing word-spacing ' +
  'margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left ' +
  'border border-top border-right border-bottom border-left border-color border-width border-style border-radius border-collapse border-spacing ' +
  'width height max-width min-width max-height min-height display vertical-align white-space list-style-type text-indent opacity word-break overflow-wrap table-layout'
).split(' '));
const COLOR_PROPS = new Set(['color', 'background-color', 'background', 'border-color']);
const DISPLAY_OK = new Set(['block', 'inline', 'inline-block', 'none', 'table', 'table-cell', 'table-row']);
const CSS_FUNCS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'calc', 'min', 'max', 'clamp', '']);

function cssValueOk(prop: string, raw: string): boolean {
  // = raw.replace(/\s*!important\s*$/i, '').trim(), without the regex (quadratic on a long whitespace run, PR #72 review)
  let v = raw.trimEnd();
  if (v.slice(-10).toLowerCase() === '!important') v = v.slice(0, -10);
  v = v.trim();
  if (!v || v.length > 200) return false;
  if (/\\|\/\*|\*\/|[<>{};@]|&/.test(v)) return false;
  if (prop === 'font-family') return isSafeFontFamily(v) && (v.match(/'/g)?.length ?? 0) % 2 === 0 && (v.match(/"/g)?.length ?? 0) % 2 === 0;
  if (!/^[A-Za-z0-9\s#%.,()+\-/!]*$/.test(v)) return false;
  for (const m of v.matchAll(/([a-zA-Z-]*)\(/g)) if (!CSS_FUNCS.has(m[1].toLowerCase())) return false;
  if (/url|expression|javascript|behavior|binding|import|image/i.test(v)) return false;
  if (COLOR_PROPS.has(prop) && !isSafeColor(v) && !/^(inherit|none)$/i.test(v)) return false;
  if (prop === 'display') return DISPLAY_OK.has(v.toLowerCase());
  return true;
}

/** Keep only allow-listed, value-validated declarations. */
export function filterStyle(style: string): string {
  const out: string[] = [];
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (STYLE_PROPS.has(prop) && cssValueOk(prop, val)) out.push(`${prop}:${val}`);
  }
  return out.join(';');
}

// ---- attribute filtering --------------------------------------------------------------------------------------

const DIGITS = /^\d{1,4}%?$/;
const SMALL_INT = /^\d{1,3}$/;

/** Returns the sanitized value for an attribute, or null to drop it. */
function attrValue(tag: string, name: string, value: string, profile: SanitizeProfile): string | null {
  const v = decodeAttrEntities(value);
  switch (name) {
    case 'style': { const s = filterStyle(v); return s || null; }
    case 'title': return v.slice(0, 300);
    case 'lang': return /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,2}$/.test(v) ? v : null;
    case 'dir': return /^(ltr|rtl|auto)$/i.test(v) ? v.toLowerCase() : null;
    case 'align': return /^(left|center|right|justify)$/i.test(v) ? v.toLowerCase() : null;
  }
  if (tag === 'a') {
    if (name === 'href') return safeUrl(v) || null;
    if (name === 'target') return v === '_blank' ? v : null;
  }
  if (tag === 'img') {
    if (name === 'src') return safeImgSrc(v) || null;
    if (name === 'alt') return v.slice(0, 500);
    if (name === 'width' || name === 'height') return DIGITS.test(v.trim()) ? v.trim() : null;
  }
  if (tag === 'ol') {
    if (name === 'start') return /^-?\d{1,5}$/.test(v.trim()) ? v.trim() : null;
    if (name === 'type') return /^[1aAiI]$/.test(v) ? v : null;
  }
  if (tag === 'font') {
    if (name === 'color') return isSafeColor(v) ? v.trim() : null;
    if (name === 'size') return /^[1-7]$/.test(v.trim()) ? v.trim() : null;
    if (name === 'face') return isSafeFontFamily(v) ? v.trim() : null;
  }
  if (profile === 'html') {
    if (name === 'width' || name === 'height') return DIGITS.test(v.trim()) ? v.trim() : null;
    if (name === 'scope' && tag === 'th') return /^(col|row|colgroup|rowgroup)$/i.test(v) ? v.toLowerCase() : null;
    if (name === 'valign') return /^(top|middle|bottom|baseline)$/i.test(v) ? v.toLowerCase() : null;
    if (name === 'bgcolor') return isSafeColor(v) ? v.trim() : null;
    if (name === 'cellpadding' || name === 'cellspacing' || name === 'border' || name === 'colspan' || name === 'rowspan') return SMALL_INT.test(v.trim()) ? v.trim() : null;
    if (name === 'role') { const r = v.toLowerCase(); return r === 'presentation' || (r === 'table' && tag === 'table') ? r : null; }
  }
  return null;
}

// ---- tokenizer ------------------------------------------------------------------------------------------------

interface TagToken { name: string; attrs: [string, string][]; end: number }

const WS = /[\t\n\f\r ]/;

/** Parse a start/end tag beginning at `s[i] === '<'`. Returns null if the input ends inside the tag. */
function parseTag(s: string, i: number): TagToken | null {
  let p = i + 1;
  if (s[p] === '/') p++;
  const ns = p;
  while (p < s.length && !WS.test(s[p]) && s[p] !== '/' && s[p] !== '>') p++;
  const name = s.slice(ns, p).toLowerCase();
  const attrs: [string, string][] = [];
  while (p < s.length) {
    while (p < s.length && (WS.test(s[p]) || s[p] === '/')) p++;
    if (p >= s.length) return null;
    if (s[p] === '>') return { name, attrs, end: p + 1 };
    const as = p;
    p++; // an attribute name may start with '=' per the HTML spec
    while (p < s.length && !WS.test(s[p]) && s[p] !== '/' && s[p] !== '>' && s[p] !== '=') p++;
    const an = s.slice(as, p).toLowerCase();
    while (p < s.length && WS.test(s[p])) p++;
    let val = '';
    if (s[p] === '=') {
      p++;
      while (p < s.length && WS.test(s[p])) p++;
      if (s[p] === '"' || s[p] === "'") {
        const q = s[p];
        const e = s.indexOf(q, p + 1);
        if (e < 0) return null;
        val = s.slice(p + 1, e);
        p = e + 1;
      } else {
        const vs = p;
        while (p < s.length && !WS.test(s[p]) && s[p] !== '>') p++;
        val = s.slice(vs, p);
      }
    }
    attrs.push([an, val]);
  }
  return null;
}

const MAX_DEPTH = 100;

export function sanitizeHtml(input: unknown, profile: SanitizeProfile = 'rich'): string {
  const s = typeof input === 'string' ? input : '';
  const allowed = ALLOWED[profile];
  const out: string[] = [];
  const stack: string[] = [];
  let i = 0;
  const n = s.length;
  const text = (t: string) => { if (t) out.push(t.replace(/</g, '&lt;').replace(/>/g, '&gt;')); };

  while (i < n) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { text(s.slice(i)); break; }
    text(s.slice(i, lt));
    i = lt;
    const next = s[i + 1] ?? '';
    if (s.startsWith('<!--', i)) {
      const e = s.indexOf('-->', i + 4);
      if (e < 0) break;
      i = e + 3;
      continue;
    }
    if (next === '!' || next === '?') {
      const e = s.indexOf('>', i);
      if (e < 0) break;
      i = e + 1;
      continue;
    }
    const isEnd = next === '/';
    if (!/[a-zA-Z]/.test(isEnd ? (s[i + 2] ?? '') : next)) { out.push('&lt;'); i++; continue; }
    const tok = parseTag(s, i);
    if (!tok) break; // unterminated tag: drop the rest
    i = tok.end;
    const name = tok.name;

    if (isEnd) {
      const at = stack.lastIndexOf(name);
      if (at >= 0) while (stack.length > at) out.push(`</${stack.pop()}>`);
      continue;
    }
    if (DROP_WITH_CONTENT.has(name)) {
      if (name === 'plaintext') break;
      const re = new RegExp(`</${name}(?=[\\s/>])`, 'i');
      const m = re.exec(s.slice(i));
      if (!m) break;
      const close = s.indexOf('>', i + m.index);
      if (close < 0) break;
      i = close + 1;
      continue;
    }
    if (!allowed.has(name)) continue; // unwrap: keep children, drop the tag
    let attrs = '';
    const seen = new Set<string>();
    let srcOk = true;
    for (const [an, av] of tok.attrs) {
      if (seen.has(an)) continue; // first occurrence wins, like browsers
      seen.add(an);
      const val = attrValue(name, an, av, profile);
      if (val === null) { if (name === 'img' && an === 'src') srcOk = false; continue; }
      attrs += ` ${an}="${esc(val)}"`;
    }
    if (name === 'img' && (!srcOk || !attrs.includes(' src="'))) continue;
    if (name === 'a' && attrs.includes(' target="')) attrs += ' rel="noopener noreferrer"';
    if (VOID.has(name)) { out.push(`<${name}${attrs}>`); continue; }
    if (stack.length >= MAX_DEPTH) continue;
    stack.push(name);
    out.push(`<${name}${attrs}>`);
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return out.join('');
}

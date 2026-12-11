/**
 * email-lint: a dependency-free checker for exported email HTML (Outlook / Gmail / Apple Mail robustness).
 * Used by tests/render-matrix.test.ts and examples/render-matrix.html; also a CLI:
 *
 *   node scripts/email-lint.mjs email.html [more.html …]     → JSON Lines, one finding per line; exit 1 on any error
 *
 * The HTML is read twice: as most clients see it (`<!--[if mso]>…<![endif]-->` is a comment, `<!--[if !mso]><!-->…`
 * is visible) and as Outlook for Windows (Word engine) sees it (the reverse). Both views must be well formed.
 * Rules follow caniemail.com support data and the usual Outlook / Gmail constraints; each finding has a rule id, a
 * severity (`error` breaks rendering or safety somewhere, `warn` is a risk) and a short snippet.
 */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['style', 'script', 'title', 'textarea']);
/** Elements whose end tag HTML lets you leave out (the parser closes them): a missing one is a warning, not broken markup. */
const OPTIONAL_END = new Set(['p', 'li', 'dt', 'dd', 'td', 'th', 'tr', 'thead', 'tbody', 'tfoot', 'option', 'colgroup', 'caption', 'html', 'head', 'body']);
/** Active content no email client runs, and that a sanitized export must never contain. */
const UNSAFE_TAGS = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'base', 'portal']);
/** CSS that runs code or loads behaviour (old IE / Firefox). */
const UNSAFE_CSS = /expression\s*\(|javascript\s*:|vbscript\s*:|behavior\s*:|-moz-binding/i;
/** Gmail clips messages over ~102 KB of HTML ("[Message clipped] View entire message"). */
export const GMAIL_CLIP = 102 * 1024;
/** Gmail drops a `<style>` block larger than this. */
export const STYLE_BLOCK_MAX = 16 * 1024;
/** [open, the first character that ends the tag's content, close]: `{{x}}`, `*|X|*`, `%%x%%`, `{$x}`, `[[x]]`. */
const MERGE_SYNTAX = [['{{', '}', '}}'], ['*|', '|', '|*'], ['%%', '%', '%%'], ['{$', '}', '}'], ['[[', ']', ']]']];
/**
 * Whether `s` contains a merge tag. Linear (a regex like /\{\{[^}]*\}\}/ is quadratic on "{{{{…" without a close): every
 * opening before the first stop character shares that stop character, so the search resumes just before it.
 */
export function hasMergeTag(s) {
  for (const [open, stop, close] of MERGE_SYNTAX) {
    for (let from = 0; ;) {
      const start = s.indexOf(open, from);
      if (start < 0) break;
      const j = s.indexOf(stop, start + open.length);
      if (j < 0) break;
      if (s.startsWith(close, j)) return true;
      from = Math.max(start + 1, j - open.length + 1);
    }
  }
  return false;
}
/** Findings kept per rule and severity; the rest are counted in one "… and N more" finding (a broken file stays readable). */
export const MAX_FINDINGS_PER_RULE = 500;
/** Longest button label compared (VML ↔ HTML); real labels are a few words. Keeps the scan linear on hostile input. */
const LABEL_MAX = 512;

/** Rule ids and what they check (shown in the examples page). */
export const RULES = {
  doctype: 'Starts with <!DOCTYPE html> (standards mode in every client).',
  'html-lang': '<html lang> is set (screen readers pick the voice).',
  'meta-charset': '<meta charset="utf-8"> is present.',
  'meta-viewport': '<meta name="viewport"> is present (mobile clients scale the email otherwise).',
  title: '<title> is present and not empty (shown by some clients and in the browser view).',
  'tag-balance': 'Every element is closed, in order: in the normal view and in the Outlook (MSO) view (an end tag HTML lets you omit, such as </p> or </td>, is a warning).',
  'conditional-comment': 'Outlook conditional comments are balanced and not nested.',
  'duplicate-id': 'id values are unique.',
  'gmail-clip': `The HTML is under ${GMAIL_CLIP} bytes (Gmail clips longer messages; warn from 90 %).`,
  'style-block-size': `Each <style> block is under ${STYLE_BLOCK_MAX} bytes (Gmail drops larger blocks).`,
  'css-unsupported': 'No CSS that major clients ignore or break on, in style="" and in <style> blocks: flex / grid / position (error); float, calc(), var(), background images, @import (warn).',
  'unsafe-markup': 'No active content: <script>, <iframe>, <object> / <embed>, <form>, <base>, on* event handlers, srcdoc / formaction, script URLs in other URL attributes (SVG xlink:href / <animate> / <set>, VML href, background, srcset), <meta http-equiv="refresh">, CSS expression() / behavior / javascript: (clients strip it; a sanitized export never has it).',
  'img-alt': '<img> has an alt attribute (alt="" for decorative images).',
  'img-width': '<img> has a width attribute (Outlook ignores CSS widths and shows the file at its natural size).',
  'img-src': 'Image sources are https or cid: (http: warn; data: / relative warn: blocked or broken in many clients; other schemes error).',
  'link-href': 'Links are https:, mailto:, tel:, sms:, #anchors or merge tags (http: / relative / empty warn; javascript: and other schemes error, also when written with character references).',
  'table-role': 'Layout tables have role="presentation" (screen readers do not announce a grid).',
  'table-attrs': 'Layout tables set cellpadding / cellspacing / border (Outlook defaults are not 0).',
  'vml-button': 'Each Outlook VML button (v:roundrect) has href, fillcolor and a label, and matches the HTML button other clients see.',
  'dark-meta': 'Dark-mode CSS comes with <meta name="color-scheme"> (Apple Mail ignores the CSS otherwise).',
  'dark-outlook': 'Dark-mode CSS also targets Outlook.com ([data-ogsc] / [data-ogsb] selectors).',
  'dark-class': 'Every class used in the dark-mode CSS exists in the body, and every mc-dk* class in the body has a dark rule.',
  bgcolor: 'Tables / cells with a CSS background color (hex, rgb(), hsl() or a name) also set bgcolor (Outlook and some webmail drop the CSS when forwarding).',
  'img-display': 'Block images (not inline in a line of text, not display:inline*) are display:block (otherwise Gmail / Outlook add a gap below them).',
  'vml-merge-label': 'A VML button whose label is a merge tag has a fixed width estimated from the tag text (Outlook clips longer values).',
};

/**
 * @typedef {{ rule: keyof typeof RULES, severity: 'error' | 'warn', message: string, at?: string }} Finding
 * @typedef {{ type: 'tag', name: string, attrs: Record<string, string>, close: boolean, selfClose: boolean, raw: string, view: View }
 *   | { type: 'text', text: string, view: View } | { type: 'cc', kind: 'mso-open' | 'notmso-open' | 'end' | 'bad', raw: string }} Token
 * @typedef {'both' | 'mso' | 'notmso'} View
 */

const utf8 = new TextEncoder();
const snip = (s) => (s.length > 120 ? s.slice(0, 117) + '…' : s);

/** Named character references that matter in attribute values (URL schemes, CSS); the rest are left as they are. */
const NAMED = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', colon: ':', tab: '\t', newline: '\n', sol: '/', bsol: '\\', lpar: '(', rpar: ')', period: '.', comma: ',', semi: ';', excl: '!', num: '#', percnt: '%', equals: '=', quest: '?', commat: '@', lsqb: '[', rsqb: ']', lowbar: '_', hyphen: '-', dash: '-', plus: '+', ast: '*' };

/** Decode character references the way a browser does in an attribute value (numeric with or without ";", the named ones above). */
export function decodeEntities(v) {
  if (!v.includes('&')) return v;
  // any number of digits, as a browser reads them (`&#x000000006a;` is "j"): leading zeros dropped, then too many significant
  // digits is out of range (U+FFFD) without parsing a huge number. One match per reference: linear.
  return v.replace(/&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([a-zA-Z][a-zA-Z0-9]{1,31});)/g, (m, hex, dec, name) => {
    if (name !== undefined) { const c = NAMED[name.toLowerCase()]; return c ?? m; }
    const digits = (hex ?? dec).replace(/^0+/, '');
    const cp = digits.length > (hex !== undefined ? 6 : 7) ? -1 : hex !== undefined ? parseInt(digits || '0', 16) : Number(digits || '0');
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '�';
  });
}

const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
const isAlpha = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');

/**
 * Read one start / end tag at `lt` (html[lt] === '<', next char a letter or '/' + letter), like an HTML tokenizer: names end at
 * space, "/" or ">", attribute values may be quoted. Linear in the tag's length.
 * @returns {{ end: number, name: string, close: boolean, selfClose: boolean, attrs: Record<string, string> } | null} null = runs to the end
 */
function readTag(html, lt) {
  const n = html.length;
  let i = lt + 1;
  const close = html[i] === '/';
  if (close) i++;
  const ns = i;
  while (i < n && !isSpace(html[i]) && html[i] !== '/' && html[i] !== '>') i++;
  const name = html.slice(ns, i).toLowerCase();
  /** @type {Record<string, string>} */
  const attrs = Object.create(null); // no inherited names: `constructor` / `__proto__` attributes are read like any other
  let selfClose = false;
  for (;;) {
    while (i < n && (isSpace(html[i]) || html[i] === '/')) { selfClose = html[i] === '/'; i++; }
    if (i >= n) return null;
    if (html[i] === '>') return { end: i + 1, name, close, selfClose, attrs };
    selfClose = false;
    const as = i;
    i++; // an attribute name may start with "=" or a quote
    while (i < n && !isSpace(html[i]) && html[i] !== '/' && html[i] !== '>' && html[i] !== '=') i++;
    const an = html.slice(as, i).toLowerCase();
    let j = i;
    while (j < n && isSpace(html[j])) j++;
    let value = '';
    if (html[j] === '=') {
      j++;
      while (j < n && isSpace(html[j])) j++;
      if (html[j] === '"' || html[j] === "'") {
        const q = html.indexOf(html[j], j + 1);
        if (q < 0) return null;
        value = html.slice(j + 1, q);
        i = q + 1;
      } else {
        const vs = j;
        while (j < n && !isSpace(html[j]) && html[j] !== '>') j++;
        value = html.slice(vs, j);
        i = j;
      }
    }
    if (!close && !(an in attrs)) attrs[an] = decodeEntities(value); // the first one wins, like in a browser
  }
}

/**
 * Tokenize, marking what is inside Outlook conditional comments. Linear in the input's length (one pass, the lower-cased
 * copy for raw-text end tags made once).
 * @param {string} html @param {Finding[]} findings
 * @returns {Token[]}
 */
function tokenize(html, findings = []) {
  /** @type {Token[]} */
  const out = [];
  /** @type {View} */
  let view = 'both';
  let i = 0;
  let lower = '';
  let endA = -2; // next "-->" / "--!>" (-1: none left)
  let endB = -2;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { out.push({ type: 'text', text: html.slice(i), view }); break; }
    if (lt > i) out.push({ type: 'text', text: html.slice(i, lt), view });
    if (html.startsWith('<!--', lt)) {
      // conditional comments
      const mso = /^<!--\[if\s+([^\]]*)\]>/i.exec(html.slice(lt, lt + 80));
      if (mso) {
        const cond = mso[1].trim().toLowerCase();
        const negated = cond.startsWith('!');
        if (view !== 'both') findings.push({ rule: 'conditional-comment', severity: 'error', message: 'nested conditional comment', at: snip(html.slice(lt, lt + 60)) });
        if (negated) {
          // downlevel-revealed: <!--[if !mso]><!--> … <!--<![endif]-->
          const rev = html.startsWith('<!-->', lt + mso[0].length) ? 5 : html.startsWith('<!-- -->', lt + mso[0].length) ? 8 : 0;
          if (!rev) findings.push({ rule: 'conditional-comment', severity: 'error', message: '<!--[if !mso]> must be followed by <!--> so other clients see the content', at: snip(html.slice(lt, lt + 60)) });
          view = 'notmso';
          out.push({ type: 'cc', kind: 'notmso-open', raw: mso[0] });
          i = lt + mso[0].length + rev;
        } else {
          view = 'mso';
          out.push({ type: 'cc', kind: 'mso-open', raw: mso[0] });
          i = lt + mso[0].length;
        }
        continue;
      }
      if (html.startsWith('<!--<![endif]-->', lt)) {
        if (view !== 'notmso') findings.push({ rule: 'conditional-comment', severity: 'error', message: '<!--<![endif]--> without <!--[if !mso]><!-->', at: '<!--<![endif]-->' });
        view = 'both';
        out.push({ type: 'cc', kind: 'end', raw: '<!--<![endif]-->' });
        i = lt + 16;
        continue;
      }
      // as the HTML tokenizer ends a comment: `<!-->` / `<!--->` are whole (empty) comments, and `--!>` closes one too
      // (otherwise `<!--><script>` would hide live markup from the rules). The next `-->` / `--!>` are kept, not searched
      // again for every comment: linear.
      if (html.startsWith('>', lt + 4)) { i = lt + 5; continue; }
      if (html.startsWith('->', lt + 4)) { i = lt + 6; continue; }
      if (endA !== -1 && endA < lt + 4) endA = html.indexOf('-->', lt + 4);
      if (endB !== -1 && endB < lt + 4) endB = html.indexOf('--!>', lt + 4);
      const end = endA < 0 ? endB : endB < 0 ? endA : Math.min(endA, endB);
      i = end < 0 ? n : end + (end === endA ? 3 : 4);
      continue;
    }
    if (html.startsWith('<![endif]-->', lt)) {
      if (view !== 'mso') findings.push({ rule: 'conditional-comment', severity: 'error', message: '<![endif]--> without <!--[if mso]>', at: '<![endif]-->' });
      view = 'both';
      out.push({ type: 'cc', kind: 'end', raw: '<![endif]-->' });
      i = lt + 12;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) { const e = html.indexOf('>', lt); out.push({ type: 'tag', name: '!doctype', attrs: {}, close: false, selfClose: true, raw: html.slice(lt, e < 0 ? n : e + 1), view }); i = e < 0 ? n : e + 1; continue; }
    const c1 = html[lt + 1] ?? '';
    if (!(isAlpha(c1) || (c1 === '/' && isAlpha(html[lt + 2] ?? '')))) { out.push({ type: 'text', text: '<', view }); i = lt + 1; continue; }
    const t = readTag(html, lt);
    if (!t) {
      // a browser drops a tag that never ends (no ">" or an unclosed quote) together with the rest of the document
      findings.push({ rule: 'tag-balance', severity: 'error', message: 'a tag is not terminated before the end of the document (the rest is lost)', at: snip(html.slice(lt, lt + 60)) });
      break;
    }
    out.push({ type: 'tag', name: t.name, attrs: t.attrs, close: t.close, selfClose: t.selfClose, raw: html.slice(lt, t.end), view });
    i = t.end;
    if (!t.close && RAW.has(t.name)) {
      const close = (lower ||= html.toLowerCase()).indexOf(`</${t.name}`, i);
      const stop = close < 0 ? n : close;
      out.push({ type: 'text', text: html.slice(i, stop), view });
      i = stop;
    }
  }
  if (view !== 'both') findings.push({ rule: 'conditional-comment', severity: 'error', message: 'conditional comment not closed at the end of the document' });
  return out;
}

/** Tokens a client sees: `mso` = Outlook (Word), `std` = everyone else. */
const inView = (t, v) => t.type === 'cc' || t.view === 'both' || (v === 'mso' ? t.view === 'mso' : t.view === 'notmso');

/** Opening one of these closes an open <p> (HTML "closes a p element"). */
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'center', 'details', 'dialog', 'dir', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);

/**
 * Stack check, linear: a count per open name makes "no such open element" O(1); popping is paid for by the pushes.
 * Returns the findings' view-independent keys; `same` (the normal view's keys) drops an Outlook-view repeat of the same problem.
 * @param {Set<string>} [same]
 */
function checkBalance(tokens, v, findings, same) {
  const where = v === 'mso' ? 'Outlook view' : 'normal view';
  const keys = new Set();
  const out = findings;
  findings = { push: (x) => { const key = `${x.severity}|${x.message.slice(where.length)}|${x.at ?? ''}`; keys.add(key); if (!same?.has(key)) out.push(x); } };
  /** @type {string[]} */
  const stack = [];
  /** @type {Map<string, number>} */
  const open = new Map();
  const push = (name) => { stack.push(name); open.set(name, (open.get(name) ?? 0) + 1); };
  const pop = () => { const name = stack.pop(); open.set(name, open.get(name) - 1); return name; };
  const over = out.over ?? (() => false);
  const implied = (name, by) => over('tag-balance', 'warn') || findings.push({ rule: 'tag-balance', severity: 'warn', message: `${where}: <${name}> closed implicitly by ${by} (valid HTML; close it explicitly)` });
  for (const t of tokens) {
    if (t.type !== 'tag' || !inView(t, v) || t.name === '!doctype') continue;
    if (t.close) {
      if (VOID.has(t.name)) continue;
      if (!open.get(t.name)) { if (!over('tag-balance', 'error')) findings.push({ rule: 'tag-balance', severity: 'error', message: `${where}: </${t.name}> without an open <${t.name}>`, at: snip(t.raw) }); continue; }
      const left = [];
      while (stack[stack.length - 1] !== t.name) left.push(pop());
      pop();
      const hard = left.filter((x) => !OPTIONAL_END.has(x));
      if (hard.length) findings.push({ rule: 'tag-balance', severity: 'error', message: snip(`${where}: <${left.reverse().join('>, <')}> not closed before </${t.name}>`), at: snip(t.raw) });
      else for (const x of left) implied(x, `</${t.name}>`);
      continue;
    }
    if (VOID.has(t.name) || t.selfClose) continue;
    // the end tags HTML lets you leave out: closed by the next sibling / block
    const top = stack[stack.length - 1];
    if (top === 'p' && CLOSES_P.has(t.name)) { pop(); implied('p', `<${t.name}>`); }
    else if ((t.name === 'li' && top === 'li') || ((t.name === 'td' || t.name === 'th') && (top === 'td' || top === 'th'))
      || ((t.name === 'dt' || t.name === 'dd') && (top === 'dt' || top === 'dd')) || (t.name === 'option' && top === 'option')) { implied(pop(), `<${t.name}>`); }
    else if (t.name === 'tr' && (top === 'td' || top === 'th' || top === 'tr')) {
      while (stack.length && ['td', 'th', 'tr'].includes(stack[stack.length - 1])) { const x = pop(); implied(x, '<tr>'); if (x === 'tr') break; }
    }
    push(t.name);
  }
  const hard = stack.filter((x) => !OPTIONAL_END.has(x));
  if (hard.length) findings.push({ rule: 'tag-balance', severity: 'error', message: snip(`${where}: not closed at the end: <${stack.join('>, <')}>`) });
  else for (const x of stack) if (x !== 'html' && x !== 'body' && x !== 'head') implied(x, 'the end of the document');
  return keys;
}

/** Classify a URL. `kind` 'ok' | 'http' | 'relative' | 'empty' | 'data' | 'unsafe'. Decode character references first (attribute values from `lintEmail` already are). */
export function classifyUrl(raw) {
  const u = String(raw ?? '').trim();
  if (!u) return 'empty';
  // eslint-disable-next-line no-control-regex -- browsers ignore controls and spaces inside a scheme ("java\tscript:")
  const bare = u.replace(/[\u0000- ]+/g, '');
  if (hasMergeTag(u) && !/^(javascript|vbscript|data|file):/i.test(bare)) return 'ok';
  if (/^https:\/\//i.test(u) || /^(mailto|tel|sms|cid):/i.test(u) || u.startsWith('#')) return 'ok';
  if (/^http:\/\//i.test(u)) return 'http';
  if (/^data:/i.test(bare)) return 'data';
  if (/^[a-z][a-z0-9+.-]*:/i.test(bare) || u.startsWith('//')) return 'unsafe';
  return 'relative';
}

const CSS_ERROR = [/^\s*display\s*:\s*(?:inline-)?(?:flex|grid)\b/i, /^\s*position\s*:\s*(?:absolute|fixed|sticky)\b/i];
const CSS_WARN = [[/^\s*float\s*:/i, 'float'], [/calc\(/i, 'calc()'], [/var\(--/i, 'var()'], [/^\s*background(?:-image)?\s*:.*url\(/i, 'background image']];
/** The declarations of a style attribute or a rule body, one by one (so every pattern runs on one short declaration). */
const declarations = (css) => css.split(/[;{}]/);
/** CSS support findings for one style attribute / <style> block: one per pattern, like a client would hit it once. */
function cssFindings(css, where, at, f) {
  const decls = declarations(css);
  for (const re of CSS_ERROR) { const d = decls.find((x) => re.test(x)); if (d) f.push({ rule: 'css-unsupported', severity: 'error', message: `${where} uses ${d.trim()}`, ...(at ? { at } : {}) }); }
  for (const [re, what] of CSS_WARN) if (decls.some((x) => re.test(x))) f.push({ rule: 'css-unsupported', severity: 'warn', message: `${where} uses ${what}`, ...(at ? { at } : {}) });
}
/** `v` with its `url(…)` parts replaced by a space; an unclosed one runs to the end. One pass (a `/url\([^)]*\)/g` regex is
 * quadratic on `url(url(url(…` without a ")"). */
const withoutUrls = (v) => {
  let out = '';
  for (let i = 0; ;) {
    const u = v.indexOf('url(', i);
    if (u < 0) return out + v.slice(i);
    out += v.slice(i, u) + ' ';
    const c = v.indexOf(')', u + 4);
    if (c < 0) return out;
    i = c + 1;
  }
};
/** A CSS background color value (not none / transparent / an image only). */
const bgColorOf = (style) => {
  for (const d of declarations(style)) {
    const m = /^\s*background(-color)?\s*:\s*(.*)$/i.exec(d);
    if (!m) continue;
    const v = m[2].replace(/!important/i, '').trim().toLowerCase();
    if (/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/.test(v)) return v;
    const word = withoutUrls(v).split(/\s+/).find((w) => /^[a-z]+$/.test(w) && !/^(none|transparent|inherit|initial|unset|revert|currentcolor|repeat|no-repeat|repeat-x|repeat-y|top|bottom|left|right|center|scroll|fixed|local|cover|contain|auto)$/.test(w));
    if (word) return word;
  }
  return '';
};

/** CSS as a parser reads it, for the code checks: comments dropped (`expr` + comment + `ession(` is `expression(`) and escapes decoded (`\\65 xpression(`). Linear. */
const cssPlain = (css) => {
  if (!css.includes('\\') && !css.includes('/*')) return css;
  let out = '';
  for (let i = 0; ;) {
    const o = css.indexOf('/*', i);
    if (o < 0) { out += css.slice(i); break; }
    out += css.slice(i, o);
    const c = css.indexOf('*/', o + 2);
    if (c < 0) break;
    i = c + 2;
  }
  return out.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|(.))/g, (_, hex, ch) => (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff) || 0xfffd) : ch));
};
/** Attributes that hold a URL (beyond <a href> / <img src>, which have their own rules). */
const URL_ATTRS = ['href', 'xlink:href', 'src', 'background', 'poster', 'action', 'lowsrc', 'dynsrc', 'longdesc', 'cite'];
/** Attributes of `t` whose URL would run code (`javascript:`, `vbscript:`, a data: document): SVG `xlink:href`, VML `href`,
 * `background`, every `srcset` candidate, and SVG `<animate>` / `<set>` that set an href to one. */
function unsafeUrlAttrs(t) {
  const a = t.attrs;
  const bad = [];
  const scripty = (u, link) => { const k = classifyUrl(u); return k === 'unsafe' || (link && k === 'data'); };
  for (const name of URL_ATTRS) {
    if (!(name in a) || (name === 'href' && t.name === 'a') || (name === 'src' && t.name === 'img')) continue;
    if (scripty(a[name], name.endsWith('href') || name === 'action')) bad.push(name);
  }
  if ('srcset' in a && a.srcset.split(',').some((c) => scripty(c.trim().split(/\s/)[0] ?? '', false))) bad.push('srcset');
  if ((t.name === 'animate' || t.name === 'set') && /^(?:xlink:)?href$/i.test((a.attributename ?? '').trim())) {
    for (const k of ['to', 'from', 'values', 'by']) if (k in a && a[k].split(';').some((u) => scripty(u, true))) bad.push(k);
  }
  return bad;
}

/**
 * Lint one exported email. Linear in the input's length (every pass is one walk over the tokens).
 * @param {string} html
 * @returns {{ findings: Finding[], errors: number, warnings: number, bytes: number }}
 */
export function lintEmail(html) {
  /** @type {Finding[]} */
  const f = [];
  /** @type {Map<string, number>} */
  const seen = new Map();
  const kept = f.push.bind(f);
  f.push = (x) => { const k = `${x.rule}\u0000${x.severity}`; const c = (seen.get(k) ?? 0) + 1; seen.set(k, c); return c <= MAX_FINDINGS_PER_RULE ? kept(x) : f.length; };
  /** True (and counted) when `rule` / `severity` is already full: the caller skips building the finding (hot loops on huge input). */
  const over = (rule, severity) => { const k = `${rule}\u0000${severity}`; const c = seen.get(k) ?? 0; if (c < MAX_FINDINGS_PER_RULE) return false; seen.set(k, c + 1); return true; };
  Object.defineProperty(f, 'over', { value: over });
  const tokens = tokenize(html, f);
  const bytes = utf8.encode(html).length;
  const tags = tokens.filter((t) => t.type === 'tag');
  const std = tags.filter((t) => inView(t, 'std'));

  if (!/^\s*<!doctype html>/i.test(html)) f.push({ rule: 'doctype', severity: 'error', message: 'missing <!DOCTYPE html>' });
  const htmlTag = std.find((t) => t.name === 'html' && !t.close);
  if (!htmlTag?.attrs.lang) f.push({ rule: 'html-lang', severity: 'warn', message: '<html> has no lang' });
  if (!std.some((t) => t.name === 'meta' && (t.attrs.charset || /charset=/i.test(t.attrs.content ?? '')))) f.push({ rule: 'meta-charset', severity: 'error', message: 'no <meta charset>' });
  if (!std.some((t) => t.name === 'meta' && t.attrs.name === 'viewport')) f.push({ rule: 'meta-viewport', severity: 'warn', message: 'no <meta name="viewport">' });
  const ti = tokens.findIndex((t) => t.type === 'tag' && t.name === 'title' && !t.close);
  if (ti < 0 || !(tokens[ti + 1]?.type === 'text' && tokens[ti + 1].text.trim())) f.push({ rule: 'title', severity: 'warn', message: ti < 0 ? 'no <title>' : 'empty <title>' });

  checkBalance(tokens, 'mso', f, checkBalance(tokens, 'std', f));

  const ids = new Map();
  for (const t of std) if (!t.close && t.attrs.id) ids.set(t.attrs.id, (ids.get(t.attrs.id) ?? 0) + 1);
  for (const [id, c] of ids) if (c > 1) f.push({ rule: 'duplicate-id', severity: 'warn', message: `id="${snip(id)}" used ${c} times` });

  if (bytes >= GMAIL_CLIP) f.push({ rule: 'gmail-clip', severity: 'error', message: `${bytes} bytes: Gmail clips at ${GMAIL_CLIP}` });
  else if (bytes >= GMAIL_CLIP * 0.9) f.push({ rule: 'gmail-clip', severity: 'warn', message: `${bytes} bytes: close to Gmail's ${GMAIL_CLIP} clip limit` });

  // <style> blocks (normal view)
  let darkCss = false, ogsc = false;
  const darkSelectors = new Set();
  tokens.forEach((t, k) => {
    if (t.type !== 'tag' || t.name !== 'style' || t.close) return;
    const css = tokens[k + 1]?.type === 'text' ? tokens[k + 1].text : '';
    if (UNSAFE_CSS.test(cssPlain(css))) f.push({ rule: 'unsafe-markup', severity: 'error', message: '<style> block runs code (expression() / behavior / javascript:)' });
    if (t.view !== 'mso') {
      // a UTF-8 character is at most 3 bytes per UTF-16 unit: short blocks need no encoding
      const size = css.length * 3 <= STYLE_BLOCK_MAX ? 0 : utf8.encode(css).length;
      if (size > STYLE_BLOCK_MAX) f.push({ rule: 'style-block-size', severity: 'error', message: `<style> block of ${size} bytes` });
      if (/@import/i.test(css)) f.push({ rule: 'css-unsupported', severity: 'warn', message: '@import in <style>' });
      // CSS_WARN's var() also matches: reported once, as before
      cssFindings(css.replace(/var\(--/gi, 'var(__'), '<style>', '', f);
      if (/var\(--/i.test(css)) f.push({ rule: 'css-unsupported', severity: 'warn', message: 'var() in <style>' });
      if (/prefers-color-scheme\s*:\s*dark/i.test(css)) {
        darkCss = true;
        for (const m of css.matchAll(/\.(mc-dk\d+)\b/g)) darkSelectors.add(m[1]);
      }
      if (/\[data-ogs[cb]\]/i.test(css)) ogsc = true;
    }
  });
  if (darkCss && !std.some((t) => t.name === 'meta' && t.attrs.name === 'color-scheme')) f.push({ rule: 'dark-meta', severity: 'warn', message: 'dark-mode CSS without <meta name="color-scheme">' });
  if (darkCss && !ogsc) f.push({ rule: 'dark-outlook', severity: 'warn', message: 'dark-mode CSS without [data-ogsc] / [data-ogsb] rules (Outlook.com)' });

  if (darkCss) {
    const used = new Set();
    for (const t of std) if (!t.close && t.attrs.class) for (const c of t.attrs.class.split(/\s+/)) if (/^mc-dk\d+$/.test(c)) used.add(c);
    for (const c of darkSelectors) if (!used.has(c)) f.push({ rule: 'dark-class', severity: 'warn', message: `.${c} has a dark rule but no element uses it` });
    for (const c of used) if (!darkSelectors.has(c)) f.push({ rule: 'dark-class', severity: 'error', message: `.${c} is used but has no dark rule` });
  }

  /** An <img> in a line of text (text right before or after it, in the same view) is inline on purpose. */
  const textNear = (k, dir) => {
    for (let j = k + dir, steps = 0; j >= 0 && j < tokens.length && steps < 4; j += dir, steps++) {
      const u = tokens[j];
      if (u.type === 'text') { if (u.text.trim()) return true; continue; }
      if (u.type === 'tag' && ['b', 'strong', 'i', 'em', 'span', 'a', 'u', 'small', 'sup', 'sub', 'font'].includes(u.name)) continue;
      return false;
    }
    return false;
  };
  tokens.forEach((t, k) => {
    if (t.type !== 'tag' || t.close) return;
    if (UNSAFE_TAGS.has(t.name)) f.push({ rule: 'unsafe-markup', severity: 'error', message: `<${t.name}> element`, at: snip(t.raw) });
    if (t.name === 'meta' && /^refresh$/i.test((t.attrs['http-equiv'] ?? '').trim())) f.push({ rule: 'unsafe-markup', severity: 'error', message: '<meta http-equiv="refresh">', at: snip(t.raw) });
    const bad = [];
    for (const a in t.attrs) if ((a.charCodeAt(0) === 111 && a.charCodeAt(1) === 110 && /^on[a-z]/.test(a)) || a === 'srcdoc' || a === 'formaction') bad.push(a);
    if (bad.length) f.push({ rule: 'unsafe-markup', severity: 'error', message: `<${t.name}> has ${bad.join(', ')}`, at: snip(t.raw) });
    if (t.attrs.style && UNSAFE_CSS.test(cssPlain(t.attrs.style))) f.push({ rule: 'unsafe-markup', severity: 'error', message: `<${t.name}> style runs code (expression() / behavior / javascript:)`, at: snip(t.raw) });
    const urlBad = unsafeUrlAttrs(t);
    if (urlBad.length) f.push({ rule: 'unsafe-markup', severity: 'error', message: `<${t.name}> has a script URL in ${urlBad.join(', ')}`, at: snip(t.raw) });
    if ((t.name === 'td' || t.name === 'table') && !t.attrs.bgcolor && bgColorOf(t.attrs.style ?? '')) f.push({ rule: 'bgcolor', severity: 'warn', message: `<${t.name}> has a CSS background color but no bgcolor`, at: snip(t.raw) });
    if (t.name === 'img' && !/display\s*:\s*(?:block|inline)/i.test(t.attrs.style ?? '') && !textNear(k, -1) && !textNear(k, 1)) f.push({ rule: 'img-display', severity: 'warn', message: '<img> is not display:block', at: snip(t.raw) });
    const style = t.attrs.style ?? '';
    if (style && t.view !== 'mso') cssFindings(style, `<${t.name}>`, snip(t.raw), f);
    if (t.name === 'img') {
      if (!('alt' in t.attrs)) f.push({ rule: 'img-alt', severity: 'error', message: '<img> without alt', at: snip(t.raw) });
      if (!t.attrs.width) f.push({ rule: 'img-width', severity: 'warn', message: '<img> without a width attribute', at: snip(t.raw) });
      const kind = classifyUrl(t.attrs.src);
      if (kind === 'unsafe' || kind === 'empty') f.push({ rule: 'img-src', severity: 'error', message: `image source is ${kind}`, at: snip(t.raw) });
      else if (kind !== 'ok') f.push({ rule: 'img-src', severity: 'warn', message: `image source is ${kind}`, at: snip(t.raw) });
    }
    if (t.name === 'a') {
      if (!('href' in t.attrs)) { if (!t.attrs.name && !t.attrs.id) f.push({ rule: 'link-href', severity: 'warn', message: '<a> without href', at: snip(t.raw) }); return; }
      if (t.attrs.href.trim() === '#') { f.push({ rule: 'link-href', severity: 'warn', message: 'link is a bare "#" (goes nowhere: a dropped or missing URL?)', at: snip(t.raw) }); return; }
      const kind = classifyUrl(t.attrs.href);
      if (kind === 'unsafe' || kind === 'data') f.push({ rule: 'link-href', severity: 'error', message: `link is ${kind === 'data' ? 'a data: URL' : 'an unsafe scheme'}`, at: snip(t.raw) });
      else if (kind !== 'ok') f.push({ rule: 'link-href', severity: 'warn', message: `link is ${kind}`, at: snip(t.raw) });
    }
  });

  // tables: layout vs data (a data table has <th> directly in it, or role="table" / "grid"). One pass with a stack.
  /** @type {{ t: any, th: boolean }[]} */
  const tables = [];
  /** @type {{ t: any, th: boolean }[]} */
  const openTables = [];
  for (const u of tokens) {
    if (u.type !== 'tag') continue;
    if (u.name === 'table') {
      if (u.close) openTables.pop();
      else { const rec = { t: u, th: false }; tables.push(rec); openTables.push(rec); }
    } else if (u.name === 'th' && !u.close && openTables.length) openTables[openTables.length - 1].th = true;
  }
  for (const { t, th } of tables) {
    if (th || /^(table|grid)$/i.test(t.attrs.role ?? '')) continue;
    if (t.attrs.role !== 'presentation' && !over('table-role', 'warn')) f.push({ rule: 'table-role', severity: 'warn', message: `${t.view === 'mso' ? 'Outlook-only ' : ''}layout <table> without role="presentation"`, at: snip(t.raw) });
    const miss = ['cellpadding', 'cellspacing', 'border'].filter((a) => !(a in t.attrs));
    if (miss.length && !over('table-attrs', 'warn')) f.push({ rule: 'table-attrs', severity: 'warn', message: `layout <table> without ${miss.join(', ')}`, at: snip(t.raw) });
  }

  // VML buttons ↔ the HTML button other clients see (the next <a> inside a <!--[if !mso]> block, before the next VML button).
  // Linear: the text of every token is laid end to end once (`texts`); a label is a capped slice of it.
  let texts = '';
  const textAt = new Array(tokens.length + 1);
  for (let k = 0; k < tokens.length; k++) { textAt[k] = texts.length; if (tokens[k].type === 'text') texts += tokens[k].text; }
  textAt[tokens.length] = texts.length;
  const span = (from, to) => texts.slice(textAt[from], Math.min(textAt[to], textAt[from] + LABEL_MAX));
  // next VML button / HTML button / </a> / </v:roundrect> at or after each index
  const next = (pred) => { const r = new Array(tokens.length + 1).fill(tokens.length); for (let k = tokens.length - 1; k >= 0; k--) r[k] = pred(tokens[k]) ? k : r[k + 1]; return r; };
  const isTag = (u, name, close) => u.type === 'tag' && u.name === name && u.close === close;
  const nextVml = next((u) => isTag(u, 'v:roundrect', false));
  const nextVmlEnd = next((u) => isTag(u, 'v:roundrect', true));
  const nextA = next((u) => isTag(u, 'a', false) && u.view === 'notmso');
  const nextAEnd = next((u) => isTag(u, 'a', true));
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (!isTag(t, 'v:roundrect', false)) continue;
    const j = nextVmlEnd[k + 1];
    const closed = j < tokens.length;
    const label = span(k + 1, j);
    const href = t.attrs.href ?? '';
    const problems = [];
    if (!closed) problems.push('not closed');
    if (!t.attrs.fillcolor && t.attrs.filled !== 'f') problems.push('no fillcolor');
    if (!href) problems.push('no href');
    else if (href.trim() === '#') f.push({ rule: 'link-href', severity: 'warn', message: 'VML button href is a bare "#"', at: snip(t.raw) });
    const text = label.replace(/&nbsp;|\s+/g, ' ').trim();
    if (!text) problems.push('no label');
    const from = Math.min(j, tokens.length);
    const ai = nextA[from];
    const a = ai < nextVml[from] && ai < tokens.length ? tokens[ai] : null;
    if (!a) problems.push('no matching HTML button for other clients');
    else {
      const atext = span(ai + 1, Math.min(nextAEnd[ai + 1], nextVml[ai + 1]));
      if ((a.attrs.href ?? '') !== href) problems.push(`href differs from the HTML button (${snip(href)} vs ${snip(a.attrs.href ?? '')})`);
      if (atext.replace(/&nbsp;|\s+/g, ' ').trim() !== text) problems.push('label differs from the HTML button');
    }
    if (hasMergeTag(text)) f.push({ rule: 'vml-merge-label', severity: 'warn', message: `label "${snip(text)}" is a merge tag: the VML width is estimated from the tag text`, at: snip(t.raw) });
    if (problems.length) f.push({ rule: 'vml-button', severity: 'error', message: problems.join('; '), at: snip(t.raw) });
  }

  for (const [k, c] of seen) {
    if (c <= MAX_FINDINGS_PER_RULE) continue;
    const [rule, severity] = k.split('\u0000');
    kept({ rule, severity, message: `… and ${c - MAX_FINDINGS_PER_RULE} more ${rule} ${severity === 'error' ? 'errors' : 'warnings'} (only the first ${MAX_FINDINGS_PER_RULE} are listed)` });
  }
  const findings = [...f];
  return { findings, errors: findings.filter((x) => x.severity === 'error').length, warnings: findings.filter((x) => x.severity === 'warn').length, bytes };
}

// CLI (`node scripts/email-lint.mjs a.html …`); node: modules are loaded only here, so the module also runs in a browser
const proc = globalThis.process;
if (proc?.argv?.[1] && proc.versions?.node) {
  const { pathToFileURL } = await import('node:url');
  const { readFileSync, realpathSync } = await import('node:fs');
  let self = '';
  try { self = pathToFileURL(realpathSync(proc.argv[1])).href; } catch { /* not a file (REPL, -e) */ }
  if (self === import.meta.url) {
    let errors = 0;
    for (const file of proc.argv.slice(2)) {
      const r = lintEmail(readFileSync(file, 'utf8'));
      errors += r.errors;
      for (const x of r.findings) proc.stdout.write(JSON.stringify({ file, ...x }) + '\n');
      proc.stderr.write(`${file}: ${r.errors} errors, ${r.warnings} warnings, ${r.bytes} bytes\n`);
    }
    proc.exitCode = errors ? 1 : 0;
  }
}

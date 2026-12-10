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
/** Gmail clips messages over ~102 KB of HTML ("[Message clipped] View entire message"). */
export const GMAIL_CLIP = 102 * 1024;
/** Gmail drops a `<style>` block larger than this. */
export const STYLE_BLOCK_MAX = 16 * 1024;
const MERGE_TAG = /\{\{[^}]*\}\}|\*\|[^|]*\|\*|%%[^%]*%%|\{\$[^}]*\}|\[\[[^\]]*\]\]/;

/** Rule ids and what they check (shown in the examples page). */
export const RULES = {
  doctype: 'Starts with <!DOCTYPE html> (standards mode in every client).',
  'html-lang': '<html lang> is set (screen readers pick the voice).',
  'meta-charset': '<meta charset="utf-8"> is present.',
  'meta-viewport': '<meta name="viewport"> is present (mobile clients scale the email otherwise).',
  title: '<title> is present and not empty (shown by some clients and in the browser view).',
  'tag-balance': 'Every element is closed, in order: in the normal view and in the Outlook (MSO) view.',
  'conditional-comment': 'Outlook conditional comments are balanced and not nested.',
  'duplicate-id': 'id values are unique.',
  'gmail-clip': `The HTML is under ${GMAIL_CLIP} bytes (Gmail clips longer messages; warn from 90 %).`,
  'style-block-size': `Each <style> block is under ${STYLE_BLOCK_MAX} bytes (Gmail drops larger blocks).`,
  'css-unsupported': 'No CSS that major clients ignore or break on: flex / grid / position (error); float, calc(), var(), background images, @import (warn).',
  'img-alt': '<img> has an alt attribute (alt="" for decorative images).',
  'img-width': '<img> has a width attribute (Outlook ignores CSS widths and shows the file at its natural size).',
  'img-src': 'Image sources are https (http: warn; data: / relative warn: blocked or broken in many clients; other schemes error).',
  'link-href': 'Links are https:, mailto:, tel:, sms:, #anchors or merge tags (http: / relative / empty warn; javascript: and other schemes error).',
  'table-role': 'Layout tables have role="presentation" (screen readers do not announce a grid).',
  'table-attrs': 'Layout tables set cellpadding / cellspacing / border (Outlook defaults are not 0).',
  'vml-button': 'Each Outlook VML button (v:roundrect) has href, fillcolor and a label, and matches the HTML button other clients see.',
  'dark-meta': 'Dark-mode CSS comes with <meta name="color-scheme"> (Apple Mail ignores the CSS otherwise).',
  'dark-outlook': 'Dark-mode CSS also targets Outlook.com ([data-ogsc] / [data-ogsb] selectors).',
  'dark-class': 'Every class used in the dark-mode CSS exists in the body, and every mc-dk* class in the body has a dark rule.',
  bgcolor: 'Tables / cells with a CSS background-color also set bgcolor (Outlook and some webmail drop the CSS when forwarding).',
  'img-display': 'Images that are not inline in text are display:block (otherwise Gmail / Outlook add a gap below them).',
  'vml-merge-label': 'A VML button whose label is a merge tag has a fixed width estimated from the tag text (Outlook clips longer values).',
};

/**
 * @typedef {{ rule: keyof typeof RULES, severity: 'error' | 'warn', message: string, at?: string }} Finding
 * @typedef {{ type: 'tag', name: string, attrs: Record<string, string>, close: boolean, selfClose: boolean, raw: string, view: View }
 *   | { type: 'text', text: string, view: View } | { type: 'cc', kind: 'mso-open' | 'notmso-open' | 'end' | 'bad', raw: string }} Token
 * @typedef {'both' | 'mso' | 'notmso'} View
 */

const snip = (s) => (s.length > 120 ? s.slice(0, 117) + '…' : s);

/** @returns {Record<string, string>} lowercased names → raw (entity-decoded for &amp; / &quot;) values */
function parseAttrs(s) {
  const out = {};
  const re = /([^\s=/>"']+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
  let m;
  while ((m = re.exec(s))) {
    let v = m[2] ?? '';
    if (v.startsWith('"') || v.startsWith("'")) v = v.slice(1, -1);
    out[m[1].toLowerCase()] = v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  }
  return out;
}

/**
 * Tokenize, marking what is inside Outlook conditional comments.
 * @param {string} html @param {Finding[]} findings
 * @returns {Token[]}
 */
function tokenize(html, findings = []) {
  /** @type {Token[]} */
  const out = [];
  /** @type {View} */
  let view = 'both';
  let i = 0;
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
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (html.startsWith('<![endif]-->', lt)) {
      if (view !== 'mso') findings.push({ rule: 'conditional-comment', severity: 'error', message: '<![endif]--> without <!--[if mso]>', at: '<![endif]-->' });
      view = 'both';
      out.push({ type: 'cc', kind: 'end', raw: '<![endif]-->' });
      i = lt + 12;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) { const e = html.indexOf('>', lt); out.push({ type: 'tag', name: '!doctype', attrs: {}, close: false, selfClose: true, raw: html.slice(lt, e + 1), view }); i = e < 0 ? n : e + 1; continue; }
    const m = /^<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(html.slice(lt, lt + 20000));
    if (!m) { out.push({ type: 'text', text: '<', view }); i = lt + 1; continue; }
    const name = m[2].toLowerCase();
    const selfClose = /\/\s*$/.test(m[3]);
    out.push({ type: 'tag', name, attrs: m[1] ? {} : parseAttrs(m[3].replace(/\/\s*$/, '')), close: !!m[1], selfClose, raw: m[0], view });
    i = lt + m[0].length;
    if (!m[1] && RAW.has(name)) {
      const close = html.toLowerCase().indexOf(`</${name}`, i);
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

function checkBalance(tokens, v, findings) {
  const stack = [];
  for (const t of tokens) {
    if (t.type !== 'tag' || !inView(t, v) || t.name === '!doctype') continue;
    if (t.close) {
      if (VOID.has(t.name)) continue;
      const at = stack.lastIndexOf(t.name);
      if (at < 0) { findings.push({ rule: 'tag-balance', severity: 'error', message: `${v === 'mso' ? 'Outlook view' : 'normal view'}: </${t.name}> without an open <${t.name}>`, at: t.raw }); continue; }
      if (at !== stack.length - 1) findings.push({ rule: 'tag-balance', severity: 'error', message: `${v === 'mso' ? 'Outlook view' : 'normal view'}: <${stack.slice(at + 1).join('>, <')}> not closed before </${t.name}>`, at: t.raw });
      stack.length = at;
    } else if (!VOID.has(t.name) && !t.selfClose) stack.push(t.name);
  }
  if (stack.length) findings.push({ rule: 'tag-balance', severity: 'error', message: `${v === 'mso' ? 'Outlook view' : 'normal view'}: not closed at the end: <${stack.join('>, <')}>` });
}

/** Classify a URL. `kind` 'ok' | 'http' | 'relative' | 'empty' | 'data' | 'unsafe'. */
export function classifyUrl(raw) {
  const u = String(raw ?? '').trim();
  if (!u) return 'empty';
  if (MERGE_TAG.test(u) && !/^(javascript|vbscript|data|file):/i.test(u.replace(/\s+/g, ''))) return 'ok';
  if (/^https:\/\//i.test(u) || /^(mailto|tel|sms):/i.test(u) || u.startsWith('#')) return 'ok';
  if (/^http:\/\//i.test(u)) return 'http';
  if (/^data:/i.test(u)) return 'data';
  // eslint-disable-next-line no-control-regex -- browsers ignore controls and spaces inside a scheme ("java\tscript:")
  if (/^[a-z][a-z0-9+.-]*:/i.test(u.replace(/[\u0000-\u0020]+/g, '')) || u.startsWith('//')) return 'unsafe';
  return 'relative';
}

const CSS_ERROR = [/(?:^|;)\s*display\s*:\s*(?:inline-)?(?:flex|grid)\b/i, /(?:^|;)\s*position\s*:\s*(?:absolute|fixed|sticky)\b/i];
const CSS_WARN = [[/(?:^|;)\s*float\s*:/i, 'float'], [/calc\(/i, 'calc()'], [/var\(--/i, 'var()'], [/background(?:-image)?\s*:[^;]*url\(/i, 'background image']];

/**
 * Lint one exported email.
 * @param {string} html
 * @returns {{ findings: Finding[], errors: number, warnings: number, bytes: number }}
 */
export function lintEmail(html) {
  /** @type {Finding[]} */
  const f = [];
  const tokens = tokenize(html, f);
  const bytes = new TextEncoder().encode(html).length;
  const tags = tokens.filter((t) => t.type === 'tag');
  const std = tags.filter((t) => inView(t, 'std'));

  if (!/^\s*<!doctype html>/i.test(html)) f.push({ rule: 'doctype', severity: 'error', message: 'missing <!DOCTYPE html>' });
  const htmlTag = std.find((t) => t.name === 'html' && !t.close);
  if (!htmlTag?.attrs.lang) f.push({ rule: 'html-lang', severity: 'warn', message: '<html> has no lang' });
  if (!std.some((t) => t.name === 'meta' && (t.attrs.charset || /charset=/i.test(t.attrs.content ?? '')))) f.push({ rule: 'meta-charset', severity: 'error', message: 'no <meta charset>' });
  if (!std.some((t) => t.name === 'meta' && t.attrs.name === 'viewport')) f.push({ rule: 'meta-viewport', severity: 'warn', message: 'no <meta name="viewport">' });
  const ti = tokens.findIndex((t) => t.type === 'tag' && t.name === 'title' && !t.close);
  if (ti < 0 || !(tokens[ti + 1]?.type === 'text' && tokens[ti + 1].text.trim())) f.push({ rule: 'title', severity: 'warn', message: ti < 0 ? 'no <title>' : 'empty <title>' });

  checkBalance(tokens, 'std', f);
  checkBalance(tokens, 'mso', f);

  const ids = new Map();
  for (const t of std) if (!t.close && t.attrs.id) ids.set(t.attrs.id, (ids.get(t.attrs.id) ?? 0) + 1);
  for (const [id, c] of ids) if (c > 1) f.push({ rule: 'duplicate-id', severity: 'warn', message: `id="${id}" used ${c} times` });

  if (bytes >= GMAIL_CLIP) f.push({ rule: 'gmail-clip', severity: 'error', message: `${bytes} bytes: Gmail clips at ${GMAIL_CLIP}` });
  else if (bytes >= GMAIL_CLIP * 0.9) f.push({ rule: 'gmail-clip', severity: 'warn', message: `${bytes} bytes: close to Gmail's ${GMAIL_CLIP} clip limit` });

  // <style> blocks (normal view)
  let darkCss = false, ogsc = false;
  const darkSelectors = new Set();
  tokens.forEach((t, k) => {
    if (t.type !== 'tag' || t.name !== 'style' || t.close) return;
    const css = tokens[k + 1]?.type === 'text' ? tokens[k + 1].text : '';
    if (t.view !== 'mso') {
      const size = new TextEncoder().encode(css).length;
      if (size > STYLE_BLOCK_MAX) f.push({ rule: 'style-block-size', severity: 'error', message: `<style> block of ${size} bytes` });
      if (/@import/i.test(css)) f.push({ rule: 'css-unsupported', severity: 'warn', message: '@import in <style>' });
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

  for (const t of tags) {
    if (t.close) continue;
    if ((t.name === 'td' || t.name === 'table') && /(?:^|;)\s*background(?:-color)?\s*:\s*#/i.test(t.attrs.style ?? '') && !t.attrs.bgcolor) f.push({ rule: 'bgcolor', severity: 'warn', message: `<${t.name}> has a CSS background color but no bgcolor`, at: snip(t.raw) });
    if (t.name === 'img' && !/display\s*:\s*block/i.test(t.attrs.style ?? '')) f.push({ rule: 'img-display', severity: 'warn', message: '<img> is not display:block', at: snip(t.raw) });
    const style = t.attrs.style ?? '';
    if (style && t.view !== 'mso') {
      for (const re of CSS_ERROR) if (re.test(style)) f.push({ rule: 'css-unsupported', severity: 'error', message: `<${t.name}> uses ${re.exec(style)[0].replace(/^[;\s]+/, '')}`, at: snip(t.raw) });
      for (const [re, what] of CSS_WARN) if (re.test(style)) f.push({ rule: 'css-unsupported', severity: 'warn', message: `<${t.name}> uses ${what}`, at: snip(t.raw) });
    }
    if (t.name === 'img') {
      if (!('alt' in t.attrs)) f.push({ rule: 'img-alt', severity: 'error', message: '<img> without alt', at: snip(t.raw) });
      if (!t.attrs.width) f.push({ rule: 'img-width', severity: 'warn', message: '<img> without a width attribute', at: snip(t.raw) });
      const k = classifyUrl(t.attrs.src);
      if (k === 'unsafe' || k === 'empty') f.push({ rule: 'img-src', severity: 'error', message: `image source is ${k}`, at: snip(t.raw) });
      else if (k !== 'ok') f.push({ rule: 'img-src', severity: 'warn', message: `image source is ${k}`, at: snip(t.raw) });
    }
    if (t.name === 'a') {
      if (!('href' in t.attrs)) { if (!t.attrs.name && !t.attrs.id) f.push({ rule: 'link-href', severity: 'warn', message: '<a> without href', at: snip(t.raw) }); continue; }
      if (t.attrs.href.trim() === '#') { f.push({ rule: 'link-href', severity: 'warn', message: 'link is a bare "#" (goes nowhere: a dropped or missing URL?)', at: snip(t.raw) }); continue; }
      const k = classifyUrl(t.attrs.href);
      if (k === 'unsafe' || k === 'data') f.push({ rule: 'link-href', severity: 'error', message: `link is ${k === 'data' ? 'a data: URL' : 'an unsafe scheme'}`, at: snip(t.raw) });
      else if (k !== 'ok') f.push({ rule: 'link-href', severity: 'warn', message: `link is ${k}`, at: snip(t.raw) });
    }
  }

  // tables: layout vs data (a data table has <th> or role="table" / "grid")
  const tableIdx = [];
  tokens.forEach((t, k) => { if (t.type === 'tag' && t.name === 'table' && !t.close) tableIdx.push(k); });
  for (const k of tableIdx) {
    const t = tokens[k];
    if (/^(table|grid)$/i.test(t.attrs.role ?? '')) continue;
    let depth = 0, hasTh = false;
    for (let j = k + 1; j < tokens.length; j++) {
      const u = tokens[j];
      if (u.type !== 'tag') continue;
      if (u.name === 'table') { if (u.close) { if (depth === 0) break; depth--; } else depth++; }
      else if (depth === 0 && u.name === 'th' && !u.close) { hasTh = true; break; }
    }
    if (hasTh) continue;
    if (t.attrs.role !== 'presentation') f.push({ rule: 'table-role', severity: 'warn', message: `${t.view === 'mso' ? 'Outlook-only ' : ''}layout <table> without role="presentation"`, at: snip(t.raw) });
    const miss = ['cellpadding', 'cellspacing', 'border'].filter((a) => !(a in t.attrs));
    if (miss.length) f.push({ rule: 'table-attrs', severity: 'warn', message: `layout <table> without ${miss.join(', ')}`, at: snip(t.raw) });
  }

  // VML buttons ↔ the HTML button other clients see (the next <a> inside a <!--[if !mso]> block)
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type !== 'tag' || t.name !== 'v:roundrect' || t.close) continue;
    let label = '', closed = false, j = k + 1;
    for (; j < tokens.length; j++) {
      const u = tokens[j];
      if (u.type === 'tag' && u.name === 'v:roundrect' && u.close) { closed = true; break; }
      if (u.type === 'text') label += u.text;
    }
    const href = t.attrs.href ?? '';
    const problems = [];
    if (!closed) problems.push('not closed');
    if (!t.attrs.fillcolor && t.attrs.filled !== 'f') problems.push('no fillcolor');
    if (!href) problems.push('no href');
    else if (href.trim() === '#') f.push({ rule: 'link-href', severity: 'warn', message: 'VML button href is a bare "#"', at: snip(t.raw) });
    const text = label.replace(/&nbsp;|\s+/g, ' ').trim();
    if (!text) problems.push('no label');
    let a = null, atext = '';
    for (let m = j; m < tokens.length; m++) {
      const u = tokens[m];
      if (u.type === 'tag' && u.name === 'v:roundrect' && !u.close) break;
      if (!a && u.type === 'tag' && u.name === 'a' && !u.close && u.view === 'notmso') { a = u; continue; }
      if (a && u.type === 'tag' && u.name === 'a' && u.close) break;
      if (a && u.type === 'text') atext += u.text;
    }
    if (!a) problems.push('no matching HTML button for other clients');
    else {
      if ((a.attrs.href ?? '') !== href) problems.push(`href differs from the HTML button (${snip(href)} vs ${snip(a.attrs.href ?? '')})`);
      if (atext.replace(/&nbsp;|\s+/g, ' ').trim() !== text) problems.push('label differs from the HTML button');
    }
    if (MERGE_TAG.test(text)) f.push({ rule: 'vml-merge-label', severity: 'warn', message: `label "${snip(text)}" is a merge tag: the VML width is estimated from the tag text`, at: snip(t.raw) });
    if (problems.length) f.push({ rule: 'vml-button', severity: 'error', message: problems.join('; '), at: snip(t.raw) });
  }

  return { findings: f, errors: f.filter((x) => x.severity === 'error').length, warnings: f.filter((x) => x.severity === 'warn').length, bytes };
}

// CLI
const proc = globalThis.process;
if (proc?.argv?.[1] && import.meta.url === new URL(`file://${proc.argv[1]}`).href) {
  const { readFileSync } = await import('node:fs');
  let errors = 0;
  for (const file of proc.argv.slice(2)) {
    const r = lintEmail(readFileSync(file, 'utf8'));
    errors += r.errors;
    for (const x of r.findings) proc.stdout.write(JSON.stringify({ file, ...x }) + '\n');
    proc.stderr.write(`${file}: ${r.errors} errors, ${r.warnings} warnings, ${r.bytes} bytes\n`);
  }
  proc.exitCode = errors ? 1 : 0;
}

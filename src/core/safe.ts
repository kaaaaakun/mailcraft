/**
 * Primitive escaping / validation helpers shared by the renderer, the sanitizer and the validator.
 * Nothing in here touches the DOM, so it runs in Node, workers and browsers.
 */

export function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Characters browsers ignore inside URL schemes (controls, spaces, zero-width). */
// eslint-disable-next-line no-control-regex
const URL_NOISE = /[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\u2060\ufeff]/g;
// eslint-disable-next-line no-control-regex
const URL_CTRL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/*
 * `\/(?![/\\])` = root-relative path (`/path`). Protocol-relative `//host` and `/\host` (browsers treat `\` like `/`)
 * point at another origin, so they are rejected.
 */
const SAFE_URL = /^(?:https?:|mailto:|tel:|#|\/(?![/\\]))/i;
const SAFE_IMG = /^(?:https?:|\/(?![/\\]))/i;
/**
 * A merge tag in one of the built-in syntaxes: `{{x}}` / `{{ x | filter: "a" }}`, triple-brace `{{{ pm:unsubscribe }}}`
 * (Postmark, Handlebars-based ESPs), Mailchimp `*|X|*`, `%%x%%` incl. AMPscript `%%=RedirectTo(@u)=%%`. No `<` `>` or line
 * breaks inside (quotes are fine: the attribute is escaped on output).
 */
const TAG = String.raw`(?:\{\{\{[^{}<>\x60\n\r]{1,200}\}\}\}|\{\{[^{}<>\x60\n\r]{1,200}\}\}|\*\|[^|*<>"'\x60\s]{1,200}\|\*|%%[^%<>"'\x60\s]{1,200}%%)`;
const LEAD_TAGS = new RegExp(String.raw`^(?:${TAG})+`);
const TAG_ONLY = new RegExp(String.raw`^${TAG}$`);
const TAGS = new RegExp(TAG, 'g');
/**
 * Block-helper tags. Handlebars / Mustache: open `{{#if x}}` / `{{#each l}}` / `{{^x}}`, `{{else}}` / `{{else if y}}` /
 * `{{^}}`, close `{{/if}}` (`~` trims allowed). Mailchimp: `*|IF:X|*` / `*|IFNOT:X|*` / `*|INTERESTED:…|*`,
 * `*|ELSE:|*` / `*|ELSEIF:X|*`, `*|END:IF|*` / `*|END:INTERESTED|*`.
 */
const HB_HELPER = /\{\{~?\s*(?:([#^/])\s*([\w.-]*)|(else)\b)([^{}<>\n\r]{0,200}?)~?\}\}/g;
const MC_HELPER = /\*\|(?:(IF|IFNOT|INTERESTED):[^|*]{0,200}|(ELSE):|(ELSEIF):[^|*]{0,200}|END:(IF|INTERESTED))\|\*/gi;
interface Helper { at: number; end: number; kind: 'open' | 'else' | 'close'; name: string; plainElse?: boolean; loop?: boolean }
const CTRL_OR_SPACE = new RegExp(URL_NOISE.source); // (same set as URL_NOISE, without the g flag)
/** Most block helpers / rendered variants a URL may have (each block is checked branch by branch). */
const MAX_HELPERS = 4;
const MAX_VARIANTS = 16;

function helpersOf(v: string): Helper[] {
  const out: Helper[] = [];
  for (const m of v.matchAll(HB_HELPER)) {
    if (v[m.index + 2] === '{') continue; // (`{{{x}}}` is a tag, not a helper)
    const at = m.index;
    const end = at + m[0].length;
    if (m[3] || (m[1] === '^' && !m[2])) out.push({ at, end, kind: 'else', name: '', plainElse: !m[3] || !m[4].trim() });
    else if (m[1] === '/') out.push({ at, end, kind: 'close', name: m[2] });
    // (a loop / Mustache section may render many times; if / unless / with once at most)
    else out.push({ at, end, kind: 'open', name: m[2], loop: m[1] === '#' && !/^(?:if|unless|with)$/.test(m[2]) });
  }
  for (const m of v.matchAll(MC_HELPER)) {
    const at = m.index;
    const end = at + m[0].length;
    if (m[1]) out.push({ at, end, kind: 'open', name: m[1].toUpperCase() === 'INTERESTED' ? 'INTERESTED' : 'IF' });
    else if (m[4]) out.push({ at, end, kind: 'close', name: m[4].toUpperCase() });
    else out.push({ at, end, kind: 'else', name: '', plainElse: !!m[2] });
  }
  return out.sort((x, y) => x.at - y.at);
}

/**
 * Every way an ESP can render the block helpers of a URL (#89 review N1): the ESP renders ONE branch, so each one must be
 * safe on its own, not their concatenation. A block is a choice of one of its sections (split by the else tags), or
 * nothing when there is no plain else; a loop may also repeat (twice covers every boundary). null when the helpers are
 * unbalanced or there are too many (the URL is rejected).
 */
function helperVariants(v: string): string[] | null {
  const toks = v.includes('{{') || v.includes('*|') ? helpersOf(v) : [];
  if (!toks.length) return [v];
  if (toks.length > MAX_HELPERS * 3) return null;
  let t = 0;
  let blocks = 0;
  const cross = (xs: string[], ys: string[]): string[] => {
    const out = xs.flatMap((x) => ys.map((y) => x + y));
    if (out.length > MAX_VARIANTS) throw new Error('too many');
    return out;
  };
  // a run of text and blocks, up to the next else / close of the enclosing block (or the end)
  const run = (from: number): { vars: string[]; at: number; stop?: Helper } => {
    let vars = [''];
    let at = from;
    while (t < toks.length) {
      const h = toks[t++];
      vars = cross(vars, [v.slice(at, h.at)]);
      at = h.end;
      if (h.kind !== 'open') return { vars, at, stop: h };
      if (++blocks > MAX_HELPERS) throw new Error('too many');
      const sections: string[][] = [];
      let plainElse = false;
      for (;;) {
        const r = run(at);
        sections.push(r.vars);
        at = r.at;
        if (!r.stop) throw new Error('unclosed');
        if (r.stop.kind === 'close') { if (r.stop.name !== h.name) throw new Error('mismatched'); break; }
        plainElse ||= !!r.stop.plainElse;
      }
      const opts = [...sections.flat(), ...(plainElse ? [] : ['']), ...(h.loop ? sections[0].map((x) => x + x) : [])];
      vars = cross(vars, [...new Set(opts)]);
    }
    return { vars: cross(vars, [v.slice(at)]), at: v.length };
  };
  try {
    const r = run(0);
    return r.stop ? null : r.vars; // (an else / close with no open block)
  } catch {
    return null;
  }
}

/**
 * A URL led by merge tags (`{{unsubscribe_url}}`, `{{site_url}}/blog`, `{{url}}&utm=1`, `{{base}}.example.com/x`): tags
 * followed by text that can never turn into a scheme or a protocol-relative host, whatever the ESP puts in the tags: no
 * `:` before the first `/` `?` `#`, no `//` or `/\` right after the tags, no backslash, control or space.
 */
function tagLedOk(s: string): boolean {
  const lead = LEAD_TAGS.exec(s);
  if (!lead) return false;
  const rest = s.slice(lead[0].length);
  // (text between later tags counts too: `{{a}}?x={{b}}:y` is fine, the `:` comes after `?`)
  const lit = rest.replace(TAGS, 'x');
  if (!lit) return true;
  if (/^\/[/\\]/.test(lit) || lit.includes('\\') || CTRL_OR_SPACE.test(lit)) return false;
  const end = lit.search(/[/?#]/);
  return !(end < 0 ? lit : lit.slice(0, end)).includes(':');
}

/**
 * One rendered variant: a safe scheme / root-relative / `#` URL, or merge-tag-led (see tagLedOk); '' renders no link.
 * Any tag may also render empty (an unknown variable, a loop item's context), so the text without the tags must not
 * start a protocol-relative host (`/{{x}}/evil.example`, `{{a}}/{{b}}/evil.example`) or another scheme either.
 */
function variantOk(w: string, safe: RegExp): boolean {
  const probe = w.replace(URL_NOISE, '');
  if (!probe) return true;
  const bare = probe.replace(TAGS, '');
  const end = bare.search(/[/?#]/);
  if (/^[/\\]{2}/.test(bare) || ((end < 0 ? bare : bare.slice(0, end)).includes(':') && !safe.test(bare))) return false;
  return safe.test(probe) || (tagLedOk(probe) && tagLedOk(w));
}

/** True when every way the ESP can render `v` (block helpers) is a safe URL; never true for ''. */
function urlOk(v: string, safe: RegExp): boolean {
  const vars = v ? helperVariants(v) : null;
  return !!vars && vars.every((w) => variantOk(w, safe));
}

/**
 * Allow only safe URL schemes, root-relative / `#` URLs and merge-tag-led URLs (see tagLedOk), checked for every branch
 * of the block helpers (`{{#if vip}}https://a{{else}}https://b{{/if}}`). Anything else becomes ''.
 */
export function safeUrl(u: unknown): string {
  if (typeof u !== 'string') return '';
  const v = u.trim();
  return urlOk(v, SAFE_URL) ? v.replace(URL_CTRL, '') : '';
}

/** True when the URL is exactly one merge tag (the ESP fills in the whole URL). */
export function isMergeTagUrl(u: unknown): boolean {
  return typeof u === 'string' && TAG_ONLY.test(u.trim());
}

/** Image source: http(s), root-relative, merge-tag-led URL, or a base64 raster data URL (no SVG). */
export function safeImgSrc(u: unknown): string {
  if (typeof u !== 'string') return '';
  const v = u.trim();
  const probe = v.replace(URL_NOISE, '');
  if (/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(probe)) return probe;
  return urlOk(v, SAFE_IMG) ? v.replace(URL_CTRL, '') : '';
}

const ci = (w: string) => w.split('').map((c) => (c.toLowerCase() === c.toUpperCase() ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`)).join('');

export const NAMED_COLORS = [
  'transparent', 'black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gray', 'grey', 'silver', 'maroon', 'navy', 'teal', 'olive', 'lime', 'aqua', 'cyan', 'magenta', 'fuchsia', 'brown', 'gold', 'indigo', 'violet', 'crimson', 'coral', 'salmon', 'tomato', 'beige', 'ivory', 'khaki', 'lavender', 'whitesmoke', 'lightgray', 'lightgrey', 'darkgray', 'darkgrey', 'dimgray', 'dimgrey',
];

// `\d+(?:\.\d*)?`, not `\d+\.?\d*`: the latter can split a digit run O(n) ways (quadratic on `000…0x`, PR #72 review).
const NUM = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const ARG = `${NUM}(?:%|[a-zA-Z]{1,4})?`;
const SEP = '(?:\\s*,\\s*|\\s+)';
const ALPHA = `(?:\\s*[,/]\\s*${NUM}%?)?`;

/** Source of the regex a color string must fully match (case-insensitive by construction, usable as a JSON Schema `pattern`). */
export const COLOR_PATTERN =
  '^(?:' +
  '#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})' +
  `|(?:${ci('rgb')}|${ci('rgba')}|${ci('hsl')}|${ci('hsla')})\\(\\s*${ARG}${SEP}${ARG}${SEP}${ARG}${ALPHA}\\s*\\)` +
  `|(?:${NAMED_COLORS.map(ci).join('|')})` +
  ')$';
const COLOR_RE = new RegExp(COLOR_PATTERN);

export function isSafeColor(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 80 && COLOR_RE.test(v.trim());
}
export function safeColor(v: unknown, fallback: string): string {
  return isSafeColor(v) ? v.trim() : fallback;
}

/** Font stacks: letters, digits, spaces, commas, quotes, dashes, dots and non-ASCII letters only. */
// eslint-disable-next-line no-control-regex
const FONT_BAD = /[;{}()\\<>&:/@!*=[\]`|^~$%#+?\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
export function isSafeFontFamily(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= 200 && !FONT_BAD.test(v) && !/url|expression|javascript|import/i.test(v);
}
export function safeFontFamily(v: unknown, fallback: string): string {
  return isSafeFontFamily(v) ? v.trim() : fallback;
}

/** A numeric string longer than this is not a meaningful design value (and is not parsed). */
export const MAX_NUMBER_STRING = 64;
const NUMBER_RE = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s*$/; // unambiguous: linear (the old `\d+\.?\d*` was quadratic)
export function toNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.length <= MAX_NUMBER_STRING && NUMBER_RE.test(v)) return Number(v);
  return undefined;
}

/** Finite number clamped to [min, max]; anything else -> fallback. `int` rounds; otherwise 2 decimals. */
export function clampNum(v: unknown, min: number, max: number, fallback: number, int = true): number {
  const n = toNumber(v);
  if (n === undefined) return fallback;
  const c = Math.min(max, Math.max(min, n));
  return int ? Math.round(c) : Math.round(c * 100) / 100;
}

export function pickEnum<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

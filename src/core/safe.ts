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
const SAFE_URL = /^(?:https?:|mailto:|tel:|sms:|#|\/(?![/\\]))/i;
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
 * Block-helper tags. Handlebars / Mustache: open `{{#if x}}` / `{{#each l}}` / `{{^x}}` (1 `#`/`^`/`/`, 2 the name), else
 * `{{else}}` / `{{else if y}}` / `{{^}}`, close `{{/if}}` (`~` trims allowed). Mailchimp: open `*|IF:X|*` / `*|IFNOT:X|*` /
 * `*|INTERESTED:…|*` (3), close `*|END:IF|*` (4), else `*|ELSE:|*` / `*|ELSEIF:X|*`.
 */
const HELPER = /\{\{~?\s*(?:([#^/])\s*([\w.-]*)|else\b)[^{}<>\n\r]{0,200}?~?\}\}|\*\|(?:(IF|IFNOT|INTERESTED):|END:(IF|INTERESTED)|ELSE(?:IF:)?)[^|*]{0,200}\|\*/gi;
const PLAIN_ELSE = /^(?:\{\{~?\s*(?:else|\^)\s*~?\}\}|\*\|ELSE:\|\*)$/i;
const CTRL_OR_SPACE = new RegExp(URL_NOISE.source); // (same set as URL_NOISE, without the g flag)

/**
 * Every way an ESP can render the block helpers of a URL (#89 review N1): the ESP renders ONE branch, so each one must be
 * safe on its own, not their concatenation. A block is one of its sections (split by the else tags), or nothing without a
 * plain else; a loop may also repeat (twice covers every boundary). null when the helpers are unbalanced or there are
 * more than 4 blocks / 16 variants (the URL is rejected).
 */
const TOO_MANY = new Error('helpers-too-many');
const UNBALANCED = new Error('helpers-unbalanced');
/** A HELPER match (unmatched groups are undefined). */
interface Tok { 0: string; 1?: string; 2?: string; 3?: string; 4?: string; index: number }

function helperVariants(v: string): string[] | UrlRejection {
  const toks = [...v.matchAll(HELPER)].filter((m) => v[m.index + 2] !== '{') as unknown as Tok[]; // (`{{{x}}}` is a tag, not a helper)
  let t = 0;
  let blocks = 0;
  const cross = (xs: string[], ys: string[]) => {
    const out = xs.flatMap((x) => ys.map((y) => x + y));
    if (out.length > 16) throw TOO_MANY;
    return out;
  };
  // text and blocks up to the next else / close (returned) or the end
  const run = (at: number): [string[], number, (Tok)?] => {
    let vars = [''];
    while (t < toks.length) {
      const m = toks[t++];
      vars = cross(vars, [v.slice(at, m.index)]);
      at = m.index + m[0].length;
      const name = (m[2] ?? m[3] ?? m[4] ?? '').toLowerCase().replace(/not$/, '');
      if (!(m[3] || (m[1] && m[1] !== '/' && m[2]))) return [vars, at, m]; // else / close
      if (++blocks > 4) throw TOO_MANY;
      let opts: string[] = [];
      let plain = false;
      for (let end: (Tok) | undefined; ; ) {
        const [sec, next, stop] = run(at);
        if (!opts.length && m[1] === '#' && !/^(?:if|unless|with)$/.test(name)) opts = sec.map((x) => x + x); // (a loop)
        opts.push(...sec);
        at = next;
        end = stop;
        if (!end) throw UNBALANCED;
        if (end[1] === '/' || end[4]) { if ((end[2] ?? end[4] ?? '').toLowerCase() !== name) throw UNBALANCED; break; }
        plain ||= PLAIN_ELSE.test(end[0]);
      }
      vars = cross(vars, [...new Set(plain ? opts : [...opts, ''])]);
    }
    return [cross(vars, [v.slice(at)]), at];
  };
  try {
    const [vars, , stop] = run(0);
    return stop ? 'helpers-unbalanced' : vars; // (an else / close with no open block)
  } catch (e) {
    return e === TOO_MANY ? 'helpers-too-many' : 'helpers-unbalanced';
  }
}

/**
 * A URL led by merge tags (`{{unsubscribe_url}}`, `{{site_url}}/blog`, `{{url}}&utm=1`, `{{base}}.example.com/x`): tags
 * followed by text that can never turn into a scheme or a protocol-relative host, whatever the ESP puts in the tags: no
 * `:` before the first `/` `?` `#`, no `//` or `/\` right after the tags, no backslash, control or space.
 */
function tagLedWhy(s: string): UrlRejection | '' {
  const lead = LEAD_TAGS.exec(s);
  if (!lead) return 'unsupported';
  // (text between later tags counts too: `{{a}}?x={{b}}:y` is fine, the `:` comes after `?`)
  const lit = s.slice(lead[0].length).replace(TAGS, 'x');
  if (/^\/[/\\]/.test(lit)) return 'host';
  if (lit.includes('\\') || CTRL_OR_SPACE.test(lit)) return 'chars';
  const end = lit.search(/[/?#]/);
  return (end < 0 ? lit : lit.slice(0, end)).includes(':') ? 'scheme' : '';
}

/**
 * One rendered variant: a safe scheme / root-relative / `#` URL, or merge-tag-led (see tagLedWhy); '' renders no link.
 * Any tag may also render empty (an unknown variable, a loop item's context), so the text without the tags must not form
 * another scheme, nor a protocol-relative host unless the URL starts with a tag (`/{{x}}/evil.example` is dropped;
 * `{{site}}/{{lang}}/page` is kept: the leading tag is the site, empty only when the ESP data is broken).
 */
function variantWhy(w: string, safe: RegExp): UrlRejection | '' {
  const probe = w.replace(URL_NOISE, '');
  if (!probe) return '';
  const bare = probe.replace(TAGS, '');
  const end = bare.search(/[/?#]/);
  if ((end < 0 ? bare : bare.slice(0, end)).includes(':') && !safe.test(bare)) return 'scheme';
  if (/^[/\\]{2}/.test(bare) && !LEAD_TAGS.test(probe)) return 'host';
  return safe.test(probe) ? '' : tagLedWhy(probe) || tagLedWhy(w);
}

/** Why `v` is not kept as a URL ('' when it is): checked for every way the ESP can render its block helpers. */
function urlWhy(v: string, safe: RegExp): UrlRejection | '' {
  if (!v) return 'unsupported';
  const vars = helperVariants(v);
  if (typeof vars === 'string') return vars;
  for (const w of vars) { const why = variantWhy(w, safe); if (why) return why; }
  return '';
}

/**
 * Why a link (or, with `img`, an image source) is dropped on export, '' when it is kept: `scheme` (a scheme other than
 * http(s) / mailto / tel / sms could form, in some branch), `host` (a protocol-relative `//host`), `chars` (backslash, control
 * character or space after the tags), `helpers-unbalanced` / `helpers-too-many` (block helpers), `unsupported` (anything
 * else: relative paths, other tag syntaxes). For the pre-send checks (`link-unsupported`).
 */
export function urlRejection(u: unknown, img = false): UrlRejection | '' {
  if (typeof u !== 'string') return 'unsupported';
  const v = u.trim();
  if (img && /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(v.replace(URL_NOISE, ''))) return '';
  return urlWhy(v, img ? SAFE_IMG : SAFE_URL);
}
export type UrlRejection = 'scheme' | 'host' | 'chars' | 'helpers-unbalanced' | 'helpers-too-many' | 'unsupported';

/**
 * Allow only safe URL schemes, root-relative / `#` URLs and merge-tag-led URLs (see tagLedOk), checked for every branch
 * of the block helpers (`{{#if vip}}https://a{{else}}https://b{{/if}}`). Anything else becomes '' (see urlRejection).
 */
export function safeUrl(u: unknown): string {
  if (typeof u !== 'string') return '';
  const v = u.trim();
  return urlWhy(v, SAFE_URL) ? '' : v.replace(URL_CTRL, '');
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
  return urlWhy(v, SAFE_IMG) ? '' : v.replace(URL_CTRL, '');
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
  return typeof v === 'string' && v.trim().length > 0 && v.length <= 200 && !FONT_BAD.test(v) && !/url\s*\(|expression\s*\(|javascript\s*:|@import/i.test(v); // (tokens, not substrings: "Curlz", "Important" are fonts)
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

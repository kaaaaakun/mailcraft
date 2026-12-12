/**
 * Pre-send checklist ("audit") for a design. DOM-free: runs in Node, workers and the browser.
 *
 *   auditDesign(design, { locale: 'ja', subject }) → AuditIssue[]
 *
 * Each issue has a stable `code`, a `severity`, the `path` / ids of the element (for "click to select" in a UI), the
 * values used in the message (`params`) and a localized `message`. Issues are in document order (document-level
 * issues first). Paths refer to `normalizeDesign(design)`, which is the design itself for any design the editor produced.
 */
import { AUDIT_BLOCK_NAMES, AUDIT_MESSAGES, LINK_REJECTIONS, type AuditCode } from './audit-messages.js';
import { contrastRatio, over, parseColorAlpha, toHex, type RGBA } from './color.js';
import { buttonHeight } from './blocks/button.js';
import { createBlock } from './defaults.js';
import { autoDarkText, backdrops, darkDefaults, rowBackdrop } from './render/dark.js';
import { renderHtmlWithReport, GMAIL_CLIP_BYTES } from './render/report.js';
import type { RenderOptions } from './render/shared.js';
import { findMergeTagProblems, mergeTagDelims, resolveMergeTags, type MergeTagsInput, type MergeTagSyntax } from './merge-tags.js';
import { safeImgSrc, safeUrl, urlRejection } from './safe.js';
import { decodeAttrEntities, sanitizeHtml } from './sanitize-html.js';
import type { Block, CustomBlock, Design, Row } from './types.js';
import type { BlockRegistry } from './blocks/custom-types.js';
import { pickText } from './localize.js';
import { normalizeSpecialLinks, specialLinkKey, specialLinkLabel, type SpecialLink } from './special-links.js';
import { normalizeDesign } from './validate.js';
import { conditionsById } from './conditions.js';

export type { AuditCode } from './audit-messages.js';
export { AUDIT_CODES } from './audit-messages.js';

export type AuditSeverity = 'error' | 'warning' | 'info';

export interface AuditIssue {
  severity: AuditSeverity;
  code: AuditCode;
  /**
   * Localized, human-readable message. **Plain text**: it can contain user content verbatim (link text, URLs, `<`),
   * so render it with `textContent` (or escape it), never with `innerHTML`.
   */
  message: string;
  /** `''` (whole email), `'subject'`, `'body.preheader'`, `'rows[0]'` or `'rows[0].columns[1].blocks[2]'`. */
  path: string;
  rowId?: string;
  columnId?: string;
  blockId?: string;
  /** Values interpolated into the message (plain text as well; strings are cut to 200 characters). */
  params: Record<string, string | number>;
  /**
   * A one-step fix the UI can offer (merge-tag checks): replace `find` at offset `at` in `field` of the element at `path`
   * (`'html'` / `'text'` / `'href'` / `'alt'` / `'src'` of a block, or `'preheader'` of `body`) with `replace`.
   */
  fix?: AuditFix;
}

export interface AuditFix {
  field: 'html' | 'text' | 'href' | 'alt' | 'src' | 'preheader';
  /** The text to replace, and where it starts in the field (the fix applies only if it is still there). */
  find: string;
  at: number;
  replace: string;
}

export interface AuditOptions {
  /** Message language ("en" or "ja"; other values fall back to English). Default "en". */
  locale?: string;
  /** Custom / additional message templates by code (`{param}` placeholders). */
  messages?: Partial<Record<AuditCode, string>>;
  /**
   * Subject line to check. Defaults to `renderOptions.title`. When both are undefined the subject checks are skipped
   * (the design JSON has no subject); pass `''` to get `subject-missing`.
   */
  subject?: string;
  /** The options you export with (`colorScheme`, `preheader`, `minify`, ...): size and dark-mode checks use them. */
  renderOptions?: RenderOptions;
  /** Turn individual checks off, e.g. `{ 'unsubscribe-missing': true }` for transactional email. */
  disable?: Partial<Record<AuditCode, boolean>>;
  /**
   * Image URLs the editor's browser could not load (404, a web page instead of an image, blocked): reported as
   * `image-not-loaded`. The editor fills this in; `auditDesign` itself never fetches anything.
   */
  unloadedImages?: readonly string[];
  /** Extra placeholder texts to report as `default-text` (e.g. your own template's sample copy). Case-insensitive. */
  placeholders?: readonly string[];
  /**
   * The merge tags your sending platform knows (the editor passes its `mergeTags`): a tag in `mergeTagSyntax` that is not
   * in it is reported as `merge-tag-unknown` (with the closest known tag as the fix). Values (`['{{first_name}}']`) or the
   * `mergeTags` option's shape. Without it only `merge-tag-unbalanced` runs.
   */
  mergeTags?: readonly string[] | MergeTagsInput;
  /** Syntax of the merge tags (`'curly'` default, `'mailchimp'`, `'percent'`, `{ open, close }`). */
  mergeTagSyntax?: MergeTagSyntax;
  /**
   * Custom blocks (`defineBlocks`): their `audit` hooks run, plugin blocks without a definition are reported, and the Gmail
   * clip size estimate renders them like the export (issue #135; `renderOptions.blocks` wins when both are given).
   */
  blocks?: BlockRegistry;
  /**
   * The host's special links (`EditorOptions.specialLinks`): a `required` one that no link in the email points to is reported
   * as `link-required-missing`; a link to an `unsubscribe` one counts as the unsubscribe link.
   */
  specialLinks?: readonly SpecialLink[];
}

/** Thresholds used by the checks (exported for documentation / UI). */
export const AUDIT_LIMITS = {
  subjectLength: 60,
  preheaderLength: 140,
  nearClipBytes: 80 * 1024,
  dataImageBytes: 50 * 1024,
  minFontWarning: 12,
  /**
   * Buttons below this height (px) get `tap-target-small`. 44 px is the recommendation (Apple HIG 44pt, WCAG 2.5.5 AAA);
   * the check starts a little lower so the default button (16px label, 12px padding: 43px) is not reported.
   */
  minTapTarget: 40,
  recommendedTapTarget: 44,
  minFontInfo: 14,
  /** Visible characters below which an email with images counts as "all images". */
  minTextWithImages: 50,
  /** Most merge-tag issues reported for the whole design (each field is also capped at 50, MAX_TAG_PROBLEMS). */
  mergeTagIssues: 200,
} as const;

const SEVERITY: Record<AuditCode, AuditSeverity> = {
  'empty-design': 'error',
  'subject-missing': 'warning',
  'subject-long': 'info',
  'preheader-missing': 'warning',
  'preheader-long': 'info',
  'size-gmail-clip': 'error',
  'size-near-clip': 'warning',
  'unsubscribe-missing': 'warning',
  'link-required-missing': 'warning',
  'all-images': 'warning',
  'image-src-missing': 'error',
  'image-alt-missing': 'info', // alt="" is correct for decorative images; the schema cannot tell them apart
  'image-link-alt-missing': 'error',
  'image-alt-filename': 'warning',
  'image-data-url': 'warning',
  'image-too-large': 'warning',
  'image-insecure': 'warning',
  'image-not-loaded': 'warning',
  'link-empty': 'warning',
  'link-unsupported': 'warning',
  'link-placeholder': 'warning',
  'link-insecure': 'info',
  'link-text-generic': 'info',
  'button-link-missing': 'error',
  'text-empty': 'warning',
  'default-text': 'warning',
  'contrast-low': 'warning',
  'font-small': 'info',
  'heading-skip': 'info',
  'tap-target-small': 'info',
  'dark-contrast-low': 'warning',
  'dark-html-uncolored': 'warning',
  'dark-html-own-bg': 'warning',
  'dark-ignored': 'info',
  'merge-tag-unknown': 'warning',
  'merge-tag-unbalanced': 'warning',
  'block-custom': 'warning', // the plugin's severity is used
  'block-unknown': 'warning',
  'condition-unknown': 'warning',
};

/**
 * Unsubscribe / preference-center links by href. "preferences" / "subscription" count only as a whole path / query
 * segment (`/preferences`, `/email-preferences`, `?page=preference-center`) or as "manage subscription(s)" /
 * "subscription settings": a product link such as `/subscription-box` is not an unsubscribe link (issue #32).
 */
const UNSUB_HREF = new RegExp(
  [
    'unsub', 'opt-?out', 'optout', 'remove-?me', '\\{\\{\\s*[^}]*unsubscribe', '\\*\\|unsub\\|\\*', '%%?unsubscribe', '\\[unsubscribe\\]',
    '(?:^|[/?&=#.])(?:(?:e-?mail|mail|notification|subscription|communication)[-_]?)?preferences?(?:[-_]?(?:cent(?:er|re)|settings))?(?:$|[/?&=#.])',
    'manage[-_]?subscriptions?', 'subscriptions?[-_/]?(?:preferences?|settings|cent(?:er|re)|manage(?:ment)?)(?:$|[/?&=#.])',
  ].join('|'),
  'i',
);
const UNSUB_TEXT = new RegExp(
  [
    'unsubscribe', 'opt[\\s-]?out', '(?:manage|update|change|edit) (?:your )?(?:email |mail |subscription |notification )?(?:preferences|subscriptions?|settings)',
    'email preferences', 'subscription (?:preferences|settings)',
    '配信(?:を)?停止', '配信(?:を)?解除', '登録(?:を)?解除', '購読(?:を)?解除', '購読(?:を|の)?停止', '配信設定', '受信設定', 'メール(?:の)?設定', '配信(?:を)?希望しない',
  ].join('|'),
  'i',
);
/** Placeholder domains (RFC 2606): the default button link is https://example.com. */
const PLACEHOLDER_HOST = /^(?:https?:)?\/\/(?:[^/?#@]*\.)?example\.(?:com|net|org)(?:[:/?#]|$)/i;
/**
 * Merge-tag syntaxes the exporter does not keep in an href (`[unsubscribe]`, `$x$`, `<%...%>`, `{%...%}`, and `*|X|*` / `%%x%%` /
 * `{{x}}` followed by something other than a path, e.g. `{{x}}javascript:`): removed from href on export.
 */
const FOREIGN_MERGE_TAG = /^(?:\*\||%%|%[a-z_]|\[[a-z_]|\$[a-z_]|<%|\{%|\{\$|\{\{)/i;
/** A merge tag anywhere in a dropped href (`/{{x}}/a`, `https://{{#if a}}…`): reported as `link-unsupported` with the reason. */
const HAS_MERGE_TAG = /\{\{|\*\|[^|]*\|\*|%%[^%]+%%/;
const unsupportedLink = (raw: string) => FOREIGN_MERGE_TAG.test(raw) || HAS_MERGE_TAG.test(raw);
const MAX_PARAM = 200;
const cut = (v: string | number) => (typeof v === 'string' && v.length > MAX_PARAM ? `${v.slice(0, MAX_PARAM - 1)}…` : v);
const GENERIC_LINK_TEXT_RE = /^(?:click here|click|here|read more|more|learn more|link|this link|go|こちら|ここ|こちらをクリック|ここをクリック|詳しくはこちら|詳細はこちら|こちらから|詳しくは|詳しくはこちらから|詳細|詳細を見る|詳細はこちらから|もっと見る|続きを読む|続きはこちら|こちらをご覧ください|こちらをご確認ください|クリック|リンク|ここから)$/i;
/** Link text that does not say where it goes; trailing punctuation / ellipses / arrows ("こちら。", "続きを読む…", "Read more →", "詳細 ▶︎") are ignored. */
const GENERIC_LINK_TEXT = { test: (t: string) => GENERIC_LINK_TEXT_RE.test(t.trim().replace(/(?:[\s。．.、,!！:：>＞›»→▸…]|▶[\uFE0E\uFE0F]?)+$/u, '').replace(/^(?:[\s>＞›»→▸]|▶[\uFE0E\uFE0F]?)+/u, '')) };

const stripTags = (html: string) => decodeAttrEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

interface Anchor { href: string; rawHref: string | null; text: string }
const hrefOf = (attrs: string): string | null => {
  const h = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
  return h ? decodeAttrEntities(h[1] ?? h[2] ?? h[3] ?? '') : null;
};
/**
 * Links of a text / html block: the sanitized href (what is exported) plus the author's original href, so that a link
 * the sanitizer removed (`*|UNSUB|*`, `%%...%%`, `javascript:`) can be reported with what was written.
 */
function anchors(raw: string, sanitized: string): Anchor[] {
  // Raw markup the sanitizer drops together with its content (DROP_WITH_CONTENT in sanitize-html.ts, and comments
  // incl. MSO ones) is skipped so that the raw `<a>` list lines up with the sanitized one (issue #32: `'<a'` inside a
  // <script> of a Custom HTML block). An unclosed element runs to the end, as in the sanitizer; the `|$` also keeps
  // this linear (without it every unclosed `<script>` rescans the rest of the input).
  const visible = raw.replace(/<(script|style|iframe|object|embed|applet|noscript|template|svg|math|title|textarea|xmp|noembed|noframes|frameset|select|datalist)\b[\s\S]*?(?:<\/\1\s*>|$)|<!--[\s\S]*?(?:-->|$)/gi, ' ');
  const rawHrefs = [...visible.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)].map((m) => hrefOf(m[1]));
  const out: Anchor[] = [];
  const list = [...sanitized.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  list.forEach((m, i) => {
    const href = hrefOf(m[1]);
    const original = rawHrefs.length === list.length ? rawHrefs[i] : href;
    out.push({ href: href === null ? '' : safeUrl(href), rawHref: original ?? href, text: stripTags(m[2]) });
  });
  return out;
}

/**
 * Alt text that does not describe the image: a generic word, a file name (`IMG_1234.jpg`, `hero.png`), a camera /
 * screenshot name as the whole text, or the image's own file name when it looks like one (has `-`, `_` or a digit).
 */
const ALT_GENERIC = /^(?:image|img|picture|pic|photo|photograph|graphic|icon|banner|spacer|untitled|alt|alt text|画像|写真|イメージ|図|アイコン|バナー)$/i;
const ALT_FILE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|tiff?|heic)$/i;
/** A camera / screenshot name as the whole alt (`IMG_1234`, `PXL_20231012_123456`, `Screenshot 2024-01-02 at 10.11.12 (2)`), not "Img 2 of our store". */
const ALT_CAMERA = /^(?:(?:img|dsc|dscn|dcim|pxl|mvimg)[\s_-]?\d[\d_-]*|(?:screenshot|screen shot|スクリーンショット)(?:[\s_-]*\d[\d\s_.:-]*(?:at[\s\d_.:-]+(?:[ap]\.?m\.?)?)?)?)(?:\s*\(\d+\))?$/i;
export function altLooksUnhelpful(alt: string, src: string): boolean {
  const a = alt.trim().toLowerCase();
  if (!a) return false;
  if (ALT_GENERIC.test(a) || ALT_FILE.test(a) || ALT_CAMERA.test(a)) return true;
  if (/^data:/i.test(src)) return false;
  const file = (src.split(/[?#]/)[0].split('/').pop() ?? '').toLowerCase();
  const stem = file.replace(/\.[a-z0-9]{1,5}$/, '');
  // the image's own file name, only when it looks like one (`banner-autumn`, `hero_2x`, `photo1`): "Map" on map.png is a fair alt
  return a === stem && /[-_\d]/.test(stem) && stem.length >= 3;
}
const VOID_TAGS = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
/** A `height` attribute / style of at most this many px marks a divider or spacer, not a text background. */
const MAX_DECORATIVE_HEIGHT = 4;
/**
 * Background colors Custom HTML paints itself behind text: `bgcolor="…"` and `background(-color): …` in a `style`
 * attribute, on elements that contain visible text and are taller than a divider (`<td bgcolor height="1"></td>` is skipped).
 * One pass over the (sanitized) tags; text is counted, not sliced, so nesting stays linear.
 */
function paintedColors(html: string): string[] {
  const out: string[] = [];
  const stack: { tag: string; colors: string[]; textAt: number }[] = [];
  let text = 0;
  let last = 0;
  // zero-width characters (ZWSP / ZWNJ / ZWJ / word joiner / BOM) are not visible text
  const countText = (chunk: string) => { text += decodeAttrEntities(chunk).replace(/[\s\u200B-\u200D\u2060\uFEFF]+/g, '').length; };
  const close = (i: number) => {
    for (const e of stack.splice(i)) if (e.colors.length && text > e.textAt) out.push(...e.colors);
  };
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    countText(html.slice(last, m.index));
    last = m.index + m[0].length;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      let i = stack.length - 1;
      while (i >= 0 && stack[i].tag !== tag) i--;
      if (i >= 0) close(i);
      continue;
    }
    if (VOID_TAGS.has(tag) || m[3].trimEnd().endsWith('/')) continue;
    const attrs = m[3];
    const colors: string[] = [];
    /** An attribute's value (double-, single- or unquoted), or undefined. */
    const attr = (name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs)?.slice(1).find((v) => !!v);
    const bg = attr('bgcolor');
    if (bg) colors.push(bg.trim());
    const st = attr('style');
    const style = st ? decodeAttrEntities(st) : '';
    for (const c of style.matchAll(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]{1,200})/gi)) colors.push(...c[1].trim().split(/\s+(?![^(]*\))/));
    const h = attr('height');
    // only px or unitless heights mark a divider: "1%" / "1em" / "auto" are not a few px
    const height = parseFloat((h ? /^\s*([\d.]+)\s*(?:px)?\s*$/i.exec(h)?.[1] : /(?:^|;)\s*(?:height|max-height)\s*:\s*([\d.]+)(?:px)?\s*(?:!important\s*)?(?:;|$)/i.exec(style)?.[1]) ?? 'NaN');
    stack.push({ tag, colors: height <= MAX_DECORATIVE_HEIGHT ? [] : colors, textAt: text });
  }
  countText(html.slice(last));
  close(0);
  return out;
}

type TextKind = 'text' | 'heading' | 'button' | 'html';
/**
 * Placeholder texts of new blocks, current and older versions, en + ja. Kept in core on purpose (core does not depend
 * on the editor's i18n dictionaries, whose defaults change). "Weak" entries are real-world phrases too (a "詳しく見る"
 * button is common): they only count while the block's link is still missing or a placeholder.
 */
const PLACEHOLDERS: Record<TextKind, string[]> = {
  text: ['Write something great here...', 'ここに文章を入力してください…', 'Write something...'],
  heading: ['Your heading', '見出しを入力'],
  button: ['Click me'],
  html: ['Custom HTML'],
};
const WEAK_PLACEHOLDERS: Partial<Record<TextKind, string[]>> = { button: ['詳しく見る'] };
const normText = (s: string) => s.replace(/(?:\.\.\.|…)$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
function placeholderSets(extra: readonly string[] | undefined) {
  const sets = {} as Record<TextKind, Set<string>>;
  for (const k of Object.keys(PLACEHOLDERS) as TextKind[]) {
    const b = createBlock(k) as Block;
    const core = 'text' in b ? b.text : 'html' in b ? stripTags(b.html) : '';
    sets[k] = new Set([...PLACEHOLDERS[k], core, ...(Array.isArray(extra) ? extra.filter((x) => typeof x === 'string') : [])].map(normText).filter(Boolean));
  }
  return sets;
}
/** Lorem ipsum filler at the start of a text block. */
const LOREM = /^lorem ipsum\b/;

const SCHEMES = ['light', 'light dark', 'light only'] as const;
const WHITE: RGBA = { r: 255, g: 255, b: 255, a: 1 };
const round2 = (n: number) => Math.floor(n * 100) / 100;

/** Run every check. Never throws: hostile / partial input is normalized first. */
export function auditDesign(input: Design, opts: AuditOptions = {}): AuditIssue[] {
  const d = normalizeDesign(input);
  const lang: 'en' | 'ja' = typeof opts.locale === 'string' && opts.locale.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  const ro = opts.renderOptions ?? {};
  const unloaded = new Set((Array.isArray(opts.unloadedImages) ? opts.unloadedImages : []).filter((s): s is string => typeof s === 'string').map((s) => safeImgSrc(s)));
  /** `image-not-loaded` for the images in a block's HTML (plugin / custom HTML blocks) that the editor could not load. */
  const notLoaded = (html: string, path: string, ids: Record<string, string>) => {
    for (const m of html.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"/gi)) {
      const src = safeImgSrc(m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
      if (src && unloaded.has(src)) add('image-not-loaded', path, { src: src.length > 80 ? `${src.slice(0, 77)}...` : src }, ids);
    }
  };
  const issues: AuditIssue[] = [];
  const add = (code: AuditCode, path: string, params: Record<string, string | number> = {}, ids: Partial<Pick<AuditIssue, 'rowId' | 'columnId' | 'blockId'>> = {}, severity: AuditSeverity = SEVERITY[code], fix?: AuditFix) => {
    if (opts.disable?.[code]) return;
    const tpl = opts.messages?.[code] ?? AUDIT_MESSAGES[lang][code];
    const p: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(params)) p[k] = k === 'why' ? v : cut(v); // (`why`: our own text, not user data)
    const message = String(tpl).replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(p, k) ? String(p[k]) : m));
    issues.push({ severity, code, message, path, ...ids, params: p, ...(fix ? { fix } : {}) });
  };
  /** `link-unsupported` params: the reason code and its explanation. */
  const why = (raw: string) => { const reason = urlRejection(raw) || 'unsupported'; return { reason, why: LINK_REJECTIONS[lang][reason] }; };
  // merge tags: unknown (only with a list) / unbalanced, per field, with a one-step fix when there is an obvious one
  const syntax = opts.mergeTagSyntax;
  const knownTags = Array.isArray(opts.mergeTags) && opts.mergeTags.every((x) => typeof x === 'string')
    ? (opts.mergeTags as readonly string[])
    : opts.mergeTags ? resolveMergeTags(opts.mergeTags, syntax).map((x) => x.value) : undefined;
  const { open: openD, close: closeD } = mergeTagDelims(syntax);
  let tagIssues = 0; // (at most AUDIT_LIMITS.mergeTagIssues in the whole design: a usable list)
  const tagChecks = (value: unknown, field: AuditFix['field'] | null, path: string, ids: Partial<Pick<AuditIssue, 'rowId' | 'columnId' | 'blockId'>> = {}) => {
    if (typeof value !== 'string' || !value) return;
    for (const pr of findMergeTagProblems(value, { known: knownTags, syntax })) {
      if (++tagIssues > AUDIT_LIMITS.mergeTagIssues) return;
      const fix = field && pr.fix ? { field, find: pr.text, at: pr.index, replace: pr.fix } : undefined;
      if (pr.kind === 'unknown') add('merge-tag-unknown', path, { tag: pr.text, ...(pr.fix ? { suggestion: pr.fix } : {}) }, ids, SEVERITY['merge-tag-unknown'], fix);
      else add('merge-tag-unbalanced', path, { text: pr.text, open: openD, close: closeD, ...(pr.fix ? { suggestion: pr.fix } : {}) }, ids, SEVERITY['merge-tag-unbalanced'], fix);
    }
  };
  const blockName = (t: string) => AUDIT_BLOCK_NAMES[lang][t] ?? t;

  // ---- document level --------------------------------------------------------------------------------------
  const blocks = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
  if (!blocks.length) add('empty-design', '');

  const subject = typeof opts.subject === 'string' ? opts.subject : typeof ro.title === 'string' ? ro.title : undefined;
  if (subject !== undefined) {
    const len = [...subject.trim()].length;
    if (!len) add('subject-missing', 'subject');
    else if (len > AUDIT_LIMITS.subjectLength) add('subject-long', 'subject', { length: len, max: AUDIT_LIMITS.subjectLength });
  }

  if (subject !== undefined) tagChecks(subject, null, 'subject');
  tagChecks(d.body.preheader, 'preheader', 'body.preheader');
  const preheader = (typeof ro.preheader === 'string' ? ro.preheader : d.body.preheader).trim();
  if (!preheader) add('preheader-missing', 'body.preheader');
  else if ([...preheader].length > AUDIT_LIMITS.preheaderLength) add('preheader-long', 'body.preheader', { length: [...preheader].length, max: AUDIT_LIMITS.preheaderLength });

  if (blocks.length) {
    // the size of what is exported: loaded plugin blocks render too (issue #135); unloaded ones are left out, as on export
    const { bytes } = renderHtmlWithReport(d, opts.blocks && !ro.blocks ? { ...ro, blocks: opts.blocks } : ro);
    const kb = Math.ceil(bytes / 1024);
    if (bytes > GMAIL_CLIP_BYTES) add('size-gmail-clip', '', { kb, bytes });
    else if (bytes > AUDIT_LIMITS.nearClipBytes) add('size-near-clip', '', { kb, bytes });
  }

  // sanitize each text / html block once (what the export would contain)
  const clean = new Map<Block, { html: string; text: string; links: Anchor[] }>();
  for (const b of blocks) {
    if (b.type !== 'text' && b.type !== 'html') continue;
    const html = sanitizeHtml(b.html, b.type === 'text' ? 'rich' : 'html');
    clean.set(b, { html, text: stripTags(html), links: anchors(b.html, html) });
  }

  // collect links / text for the document-level checks
  let visibleText = 0;
  let images = 0;
  let unsubscribe = false;
  const hrefs = new Set<string>(); // every link target (`specialLinkKey`), for the special links
  const href = (u: string) => hrefs.add(specialLinkKey(u));
  for (const b of blocks) {
    const c = clean.get(b);
    if (b.type.includes('/')) {
      // plugin block: only its `url` attributes (also inside list items) are links, and only when the plugin is registered
      // here (an unregistered block is not exported). Free text such as a label '{{prefs}}' is not a link.
      const def = opts.blocks?.get(b.type);
      if (!def) continue;
      const attrs = def.attrs(b as CustomBlock);
      const url = (v: unknown) => {
        if (typeof v !== 'string' || v.length > 2000) return;
        href(v);
        if (UNSUB_HREF.test(v)) unsubscribe = true;
      };
      for (const [k, spec] of Object.entries(def.attributes)) {
        const v = attrs[k];
        if (spec.type === 'url') url(v);
        else if (spec.type === 'list' && Array.isArray(v)) {
          const keys = Object.entries(spec.item).filter(([, s]) => s.type === 'url').map(([ik]) => ik);
          for (const it of v.slice(0, 100)) for (const ik of keys) url((it as Record<string, unknown>)[ik]); // (normalized: items are objects)
        }
      }
    } else if (c) {
      visibleText += c.text.length;
      for (const a of c.links) {
        href(a.rawHref ?? '');
        if (UNSUB_HREF.test(a.rawHref ?? '') || UNSUB_TEXT.test(a.text)) unsubscribe = true;
      }
    } else if (b.type === 'heading') visibleText += b.text.trim().length;
    else if (b.type === 'button') {
      visibleText += b.text.trim().length;
      href(b.href);
      if (UNSUB_HREF.test(b.href) || UNSUB_TEXT.test(b.text)) unsubscribe = true;
    } else if (b.type === 'image' && safeImgSrc(b.src)) {
      images++;
      href(b.href);
      if (UNSUB_HREF.test(b.href) || UNSUB_TEXT.test(b.alt)) unsubscribe = true;
    }
  }
  const special = normalizeSpecialLinks(opts.specialLinks);
  // a plugin may write a special link in its own markup (a footer block with a fixed {{unsubscribe_url}}): when one is
  // still missing and the design has loaded plugin blocks, look at the links of their rendered output too
  const unmatched = () => special.some((l) => (l.required === true || (l.unsubscribe === true && !unsubscribe)) && !hrefs.has(specialLinkKey(l.url)));
  if (opts.blocks && unmatched() && blocks.some((b) => b.type.includes('/') && opts.blocks?.get(b.type))) {
    const html = renderHtmlWithReport({ ...d, rows: d.rows.filter((r) => r.columns.some((c) => c.blocks.some((b) => b.type.includes('/')))) }, { ...ro, blocks: opts.blocks }).html;
    for (const m of html.matchAll(/\shref="([^"]*)"/gi)) href(decodeAttrEntities(m[1]));
  }
  if (special.some((l) => l.unsubscribe && hrefs.has(specialLinkKey(l.url)))) unsubscribe = true;
  if (blocks.length && !unsubscribe) add('unsubscribe-missing', '');
  if (blocks.length) for (const l of special) if (l.required && !hrefs.has(specialLinkKey(l.url))) add('link-required-missing', '', { label: specialLinkLabel(l, lang), url: l.url });
  if (images > 0 && visibleText < AUDIT_LIMITS.minTextWithImages) add('all-images', '', { images, characters: visibleText });

  // ---- dark mode ------------------------------------------------------------------------------------------------
  const bodyDark = !!(d.body.dark?.backgroundColor || d.body.dark?.contentBackgroundColor);
  const scheme = (SCHEMES as readonly unknown[]).includes(ro.colorScheme) ? (ro.colorScheme as string) : bodyDark ? 'light dark' : 'light';
  const darkOn = scheme === 'light dark';
  // plugin blocks keep unknown top-level keys as data (PR #62): only built-in blocks' `dark` means dark-mode colors
  const builtInDark = (b: Block) => !b.type.includes('/') && 'dark' in b && !!b.dark;
  const hasBlockDark = d.rows.some((r) => r.dark || r.columns.some((c) => c.blocks.some((b) => builtInDark(b))));
  if (!darkOn && (hasBlockDark || bodyDark)) {
    const r = d.rows.findIndex((row) => row.dark || row.columns.some((c) => c.blocks.some((b) => builtInDark(b))));
    add('dark-ignored', bodyDark || r < 0 ? 'body' : `rows[${r}]`, { scheme }, r >= 0 && !bodyDark ? { rowId: d.rows[r].id } : {});
  }

  // ---- colors ---------------------------------------------------------------------------------------------------
  const col = (c: string | undefined) => (c ? parseColorAlpha(c) : null);
  // Painted backgrounds, computed exactly as renderHtml does (render/dark.ts).
  const { contentLight, contentDark } = backdrops(d.body);
  const rowBg = (row: Row, dark: boolean): RGBA => rowBackdrop(row, dark ? contentDark : contentLight, dark);
  /** A plugin color on the row's dark backdrop (null: no dark mode, or dark mode keeps the light backdrop). */
  const customDarkContrast = (row: Row, color: string): number | null => {
    const fg = col(color);
    const bgD = rowBg(row, true);
    if (!darkOn || !fg || toHex(bgD) === toHex(rowBg(row, false))) return null;
    // unrounded: a hook compares it with 4.5 (rounding first would let 4.495 pass), and rounds only for display
    return contrastRatio(over(fg, bgD), bgD);
  };
  /** A plugin color on the row's light backdrop. */
  const customLightContrast = (row: Row, color: string): number | null => {
    const fg = col(color);
    if (!fg) return null;
    const bg = rowBg(row, false);
    return contrastRatio(over(fg, bg), bg);
  };

  const checkContrast = (code: 'contrast-low' | 'dark-contrast-low', fg: RGBA | null, bg: RGBA, large: boolean, path: string, ids: Record<string, string>) => {
    if (!fg) return;
    const f = over(fg, bg);
    const ratio = contrastRatio(f, bg);
    const min = large ? 3 : 4.5;
    if (ratio < min) {
      const p = { fg: toHex(f), bg: toHex(bg), ratio: round2(ratio), min };
      add(code, path, p, ids, code === 'contrast-low' && ratio < 2 ? 'error' : SEVERITY[code]);
    }
  };

  // ---- blocks ---------------------------------------------------------------------------------------------------
  const ph = placeholderSets(opts.placeholders);
  const isPlaceholder = (kind: TextKind, text: string, linkUnset = false) => {
    const n = normText(text);
    return ph[kind].has(n) || (kind === 'text' && LOREM.test(n)) || (linkUnset && (WEAK_PLACEHOLDERS[kind] ?? []).some((w) => normText(w) === n));
  };
  const conds = conditionsById(ro.displayConditions);
  let lastHeading = 0; // level of the previous heading block in reading order (heading-skip)
  d.rows.forEach((row, ri) => {
    // a condition the host does not offer (renderOptions.displayConditions): the export leaves it out, so everyone gets the row
    if (row.condition && !conds.has(row.condition.id)) add('condition-unknown', `rows[${ri}]`, { id: row.condition.id, label: row.condition.label ?? row.condition.id }, { rowId: row.id });
    row.columns.forEach((c, ci) => {
      c.blocks.forEach((b, bi) => {
        const path = `rows[${ri}].columns[${ci}].blocks[${bi}]`;
        const ids = { rowId: row.id, columnId: c.id, blockId: b.id };
        if (b.type.includes('/')) { // plugin block (Phase 3): its own hook, or "not loaded"
          const def = opts.blocks?.get(b.type);
          if (!def) add('block-unknown', path, { type: b.type }, ids);
          else {
            for (const f of def.audit(b as CustomBlock, lang, { darkContrast: (c) => customDarkContrast(row, c), lightContrast: (c) => customLightContrast(row, c) })) add('block-custom', path, { name: pickText(def.title, lang), message: f.message }, ids, f.severity);
            if (unloaded.size) notLoaded(def.html(b as CustomBlock, undefined), path, ids);
          }
          return;
        }
        const bgL = rowBg(row, false);
        const bgD = rowBg(row, true);
        const dark = 'dark' in b ? (b.dark as { color?: string; backgroundColor?: string } | undefined) : undefined;
        const small = (size: number) => {
          if (size < AUDIT_LIMITS.minFontWarning) add('font-small', path, { size, min: AUDIT_LIMITS.minFontInfo }, ids, 'warning');
          else if (size < AUDIT_LIMITS.minFontInfo) add('font-small', path, { size, min: AUDIT_LIMITS.minFontInfo }, ids);
        };
        const darkCheck = (fgLight: string, large: boolean, bgDarkOverride?: RGBA) => {
          if (!darkOn) return;
          const bg = bgDarkOverride ?? bgD;
          // what the export uses: the block's dark color, else the derived one (autoDarkText), else the light color
          const fg = col(dark?.color) ?? col((bgDarkOverride ? undefined : autoDarkText(d.body, fgLight, bgL, bgD, large)) ?? fgLight);
          // only report what dark mode changes (light-mode problems are reported once, as contrast-low)
          if (toHex(bg) === toHex(bgL) && !dark?.color) return;
          checkContrast('dark-contrast-low', fg, bg, large, path, ids);
        };
        const linkChecks = (list: Anchor[]) => {
          for (const a of list) {
            const raw = (a.rawHref ?? '').trim();
            if (!a.href && unsupportedLink(raw)) add('link-unsupported', path, { href: raw, text: a.text, ...why(raw) }, ids);
            else if (!a.href || a.href === '#') add('link-empty', path, { href: raw || '—', text: a.text }, ids);
            else if (PLACEHOLDER_HOST.test(a.href)) add('link-placeholder', path, { href: a.href, text: a.text }, ids);
            else if (/^http:/i.test(a.href)) add('link-insecure', path, { href: a.href }, ids);
            if (GENERIC_LINK_TEXT.test(a.text)) add('link-text-generic', path, { text: a.text }, ids);
          }
        };

        const bb = b as unknown as Record<string, unknown>;
        for (const field of ['html', 'text', 'href', 'alt', 'src'] as const) if (field in bb) tagChecks(bb[field], field, path, ids);

        switch (b.type) {
          case 'text': {
            const { text, links } = clean.get(b)!;
            if (!text) add('text-empty', path, { block: blockName('text') }, ids);
            else if (isPlaceholder('text', text)) add('default-text', path, { block: blockName('text'), text }, ids);
            linkChecks(links);
            small(b.fontSize);
            checkContrast('contrast-low', col(b.color), bgL, b.fontSize >= 24, path, ids);
            darkCheck(b.color, b.fontSize >= 24);
            break;
          }
          case 'heading': {
            const text = b.text.trim();
            if (!text) add('text-empty', path, { block: blockName('heading') }, ids);
            else if (isPlaceholder('heading', text)) add('default-text', path, { block: blockName('heading'), text }, ids);
            // a level may go down by any amount but up by one at a time (H2 → H4 skips H3); the first heading may be any level
            if (text && lastHeading && b.level > lastHeading + 1) add('heading-skip', path, { from: lastHeading, to: b.level, next: lastHeading + 1 }, ids);
            if (text) lastHeading = b.level;
            small(b.fontSize);
            const large = b.fontSize >= 19; // bold >= 14pt (18.66px) counts as large text (WCAG)
            checkContrast('contrast-low', col(b.color), bgL, large, path, ids);
            darkCheck(b.color, large);
            break;
          }
          case 'button': {
            const text = b.text.trim();
            const href = safeUrl(b.href);
            const raw = b.href.trim();
            const linkUnset = !href || href === '#' || PLACEHOLDER_HOST.test(href);
            if (!text) add('text-empty', path, { block: blockName('button') }, ids);
            else if (isPlaceholder('button', text, linkUnset)) add('default-text', path, { block: blockName('button'), text }, ids);
            else if (GENERIC_LINK_TEXT.test(text)) add('link-text-generic', path, { text }, ids);
            if (!href && unsupportedLink(raw)) add('link-unsupported', path, { href: raw, text, ...why(raw) }, ids, 'error'); // the exported button has no link
            else if (!href || href === '#') add('button-link-missing', path, { href: raw || '—' }, ids);
            else if (PLACEHOLDER_HOST.test(href)) add('link-placeholder', path, { href, text }, ids);
            else if (/^http:/i.test(href)) add('link-insecure', path, { href }, ids);
            small(b.fontSize);
            const height = buttonHeight(b);
            if (text && height < AUDIT_LIMITS.minTapTarget) add('tap-target-small', path, { height, min: AUDIT_LIMITS.recommendedTapTarget }, ids);
            const btnBgL = over(col(b.backgroundColor) ?? WHITE, bgL);
            // buttons are exported at font-weight:600, which WCAG does not count as bold: large text = 24px (18pt)
            const large = b.fontSize >= 24;
            checkContrast('contrast-low', col(b.color), btnBgL, large, path, ids);
            if (darkOn) {
              const btnBgD = over(col(dark?.backgroundColor) ?? col(b.backgroundColor) ?? WHITE, bgD);
              if (dark?.color || dark?.backgroundColor) checkContrast('dark-contrast-low', col(dark?.color) ?? col(b.color), btnBgD, large, path, ids);
            }
            break;
          }
          case 'image': {
            const src = safeImgSrc(b.src);
            if (!src) {
              add('image-src-missing', path, { src: b.src }, ids);
              break;
            }
            const href = safeUrl(b.href);
            const linked = !!href && href !== '#';
            if (!b.alt.trim()) add(linked ? 'image-link-alt-missing' : 'image-alt-missing', path, {}, ids);
            else if (altLooksUnhelpful(b.alt, b.src)) add('image-alt-filename', path, { alt: b.alt.trim() }, ids);
            if (/^data:/i.test(src)) {
              add('image-data-url', path, {}, ids);
              const bytes = Math.floor(((src.length - src.indexOf(',') - 1) * 3) / 4);
              if (bytes > AUDIT_LIMITS.dataImageBytes) add('image-too-large', path, { kb: Math.ceil(bytes / 1024), bytes }, ids);
            } else if (/^http:/i.test(src)) add('image-insecure', path, { src }, ids);
            if (unloaded.has(src)) add('image-not-loaded', path, { src: src.length > 80 ? `${src.slice(0, 77)}...` : src }, ids);
            if (b.href.trim() === '#') add('link-empty', path, { href: '#', text: b.alt }, ids);
            else if (!href && unsupportedLink(b.href.trim())) add('link-unsupported', path, { href: b.href.trim(), text: b.alt.trim() || blockName('image'), ...why(b.href) }, ids);
            else if (linked && PLACEHOLDER_HOST.test(href)) add('link-placeholder', path, { href, text: b.alt }, ids);
            else if (linked && /^http:/i.test(href)) add('link-insecure', path, { href }, ids);
            break;
          }
          case 'html': {
            const { html, text, links } = clean.get(b)!;
            if (unloaded.size) notLoaded(html, path, ids);
            if (isPlaceholder('html', text)) add('default-text', path, { block: blockName('html'), text }, ids);
            linkChecks(links);
            // Uncolored text inherits the dark-mode default of its row / content area (darkDefaults, as renderHtml).
            if (darkOn && text && !/(?:^|[;"\s])color\s*:/i.test(html)) {
              const fg = over(col(darkDefaults(d.body, bgD).text)!, bgD);
              const ratio = contrastRatio(fg, bgD);
              if (ratio < 4.5) add('dark-html-uncolored', path, { fg: toHex(fg), bg: toHex(bgD), ratio: round2(ratio) }, ids);
              // the same text on a background the HTML paints itself (a light card in a dark email): the worst one
              let worst: { bg: RGBA; ratio: number } | undefined;
              for (const c of paintedColors(html)) {
                const painted = col(c);
                if (!painted || painted.a === 0) continue;
                const pbg = over(painted, bgD);
                const r = contrastRatio(fg, pbg);
                if (r < 4.5 && (!worst || r < worst.ratio)) worst = { bg: pbg, ratio: r };
              }
              if (worst) add('dark-html-own-bg', path, { fg: toHex(fg), bg: toHex(worst.bg), ratio: round2(worst.ratio) }, ids);
            }
            break;
          }
          case 'divider':
          case 'spacer':
            break;
        }
      });
    });
  });
  return issues;
}

/** Counts per severity (e.g. for a badge). */
export function countAuditIssues(issues: readonly AuditIssue[]): Record<AuditSeverity, number> {
  const c: Record<AuditSeverity, number> = { error: 0, warning: 0, info: 0 };
  for (const i of issues) c[i.severity]++;
  return c;
}

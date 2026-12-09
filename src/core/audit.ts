/**
 * Pre-send checklist ("audit") for a design. DOM-free: runs in Node, workers and the browser.
 *
 *   auditDesign(design, { locale: 'ja', subject }) → AuditIssue[]
 *
 * Each issue has a stable `code`, a `severity`, the `path` / ids of the element (for "click to select" in a UI), the
 * values used in the message (`params`) and a localized `message`. Issues are in document order (document-level
 * issues first). Paths refer to `normalizeDesign(design)`, which is the design itself for any design the editor produced.
 */
import { AUDIT_BLOCK_NAMES, AUDIT_MESSAGES, type AuditCode } from './audit-messages.js';
import { contrastRatio, luminance, over, parseCssColor, toHex, type Rgba } from './contrast.js';
import { createBlock } from './defaults.js';
import { renderHtmlWithReport, GMAIL_CLIP_BYTES } from './render/report.js';
import type { RenderOptions } from './render/shared.js';
import { safeImgSrc, safeUrl } from './safe.js';
import { decodeAttrEntities, sanitizeHtml } from './sanitize-html.js';
import type { Block, Design, Row } from './types.js';
import { normalizeDesign } from './validate.js';
import { locales } from '../i18n/index.js';

export type { AuditCode } from './audit-messages.js';
export { AUDIT_CODES } from './audit-messages.js';

export type AuditSeverity = 'error' | 'warning' | 'info';

export interface AuditIssue {
  severity: AuditSeverity;
  code: AuditCode;
  /** Localized, human-readable message. */
  message: string;
  /** `''` (whole email), `'subject'`, `'body.preheader'`, `'rows[0]'` or `'rows[0].columns[1].blocks[2]'`. */
  path: string;
  rowId?: string;
  columnId?: string;
  blockId?: string;
  /** Values interpolated into the message (for custom wording / UI). */
  params: Record<string, string | number>;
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
  /** Turn individual checks off, e.g. `{ 'unsubscribe-missing': false }` for transactional email. */
  disable?: Partial<Record<AuditCode, boolean>>;
}

/** Thresholds used by the checks (exported for documentation / UI). */
export const AUDIT_LIMITS = {
  subjectLength: 60,
  preheaderLength: 140,
  nearClipBytes: 80 * 1024,
  dataImageBytes: 50 * 1024,
  minFontWarning: 12,
  minFontInfo: 14,
  /** Visible characters below which an email with images counts as "all images". */
  minTextWithImages: 50,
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
  'all-images': 'warning',
  'image-src-missing': 'error',
  'image-alt-missing': 'warning',
  'image-link-alt-missing': 'error',
  'image-data-url': 'warning',
  'image-too-large': 'warning',
  'image-insecure': 'warning',
  'link-empty': 'warning',
  'link-insecure': 'info',
  'link-text-generic': 'info',
  'button-link-missing': 'error',
  'text-empty': 'warning',
  'default-text': 'warning',
  'contrast-low': 'warning',
  'font-small': 'info',
  'dark-contrast-low': 'warning',
  'dark-html-uncolored': 'warning',
  'dark-ignored': 'info',
};

const UNSUB_HREF = /unsub|opt-?out|optout|remove-?me|\{\{\s*[^}]*unsubscribe|\*\|unsub\|\*|%%?unsubscribe|\[unsubscribe\]/i;
const UNSUB_TEXT = /unsubscribe|opt[\s-]?out|manage (?:your )?(?:preferences|subscription)|配信停止|配信解除|登録解除|購読解除|購読の停止|メール配信の停止/i;
const GENERIC_LINK_TEXT = /^(?:click here|click|here|read more|more|learn more|link|this link|go|こちら|ここ|こちらをクリック|ここをクリック|詳しくはこちら|詳細はこちら|こちらから)$/i;

const stripTags = (html: string) => decodeAttrEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

interface Anchor { href: string; rawHref: string | null; text: string }
function anchors(sanitized: string): Anchor[] {
  const out: Anchor[] = [];
  for (const m of sanitized.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const h = /\shref="([^"]*)"/i.exec(m[1]);
    const raw = h ? decodeAttrEntities(h[1]) : null;
    out.push({ href: raw === null ? '' : safeUrl(raw), rawHref: raw, text: stripTags(m[2]) });
  }
  return out;
}

/** Placeholder texts of new blocks (core defaults + every built-in locale). */
function placeholders(): Record<'text' | 'heading' | 'button' | 'html', Set<string>> {
  const norm = (s: string) => s.replace(/(?:\.\.\.|…)$/, '').trim().toLowerCase();
  const sets = { text: new Set<string>(), heading: new Set<string>(), button: new Set<string>(), html: new Set<string>() };
  const t = createBlock('text') as Extract<Block, { type: 'text' }>;
  sets.text.add(norm(stripTags(t.html)));
  sets.heading.add(norm((createBlock('heading') as Extract<Block, { type: 'heading' }>).text));
  sets.button.add(norm((createBlock('button') as Extract<Block, { type: 'button' }>).text));
  sets.html.add(norm(stripTags((createBlock('html') as Extract<Block, { type: 'html' }>).html)));
  for (const m of Object.values(locales)) {
    if (m.defaultText) sets.text.add(norm(m.defaultText));
    if (m.defaultHeading) sets.heading.add(norm(m.defaultHeading));
    if (m.defaultButton) sets.button.add(norm(m.defaultButton));
  }
  return sets;
}
const isPlaceholder = (set: Set<string>, text: string) => set.has(text.replace(/(?:\.\.\.|…)$/, '').trim().toLowerCase());

const SCHEMES = ['light', 'light dark', 'light only'] as const;
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const round2 = (n: number) => Math.floor(n * 100) / 100;

/** Run every check. Never throws: hostile / partial input is normalized first. */
export function auditDesign(input: Design, opts: AuditOptions = {}): AuditIssue[] {
  const d = normalizeDesign(input);
  const lang: 'en' | 'ja' = typeof opts.locale === 'string' && opts.locale.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  const ro = opts.renderOptions ?? {};
  const issues: AuditIssue[] = [];
  const add = (code: AuditCode, path: string, params: Record<string, string | number> = {}, ids: Partial<Pick<AuditIssue, 'rowId' | 'columnId' | 'blockId'>> = {}, severity: AuditSeverity = SEVERITY[code]) => {
    if (opts.disable?.[code]) return;
    const tpl = opts.messages?.[code] ?? AUDIT_MESSAGES[lang][code];
    const message = tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
    issues.push({ severity, code, message, path, ...ids, params });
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

  const preheader = (typeof ro.preheader === 'string' ? ro.preheader : d.body.preheader).trim();
  if (!preheader) add('preheader-missing', 'body.preheader');
  else if ([...preheader].length > AUDIT_LIMITS.preheaderLength) add('preheader-long', 'body.preheader', { length: [...preheader].length, max: AUDIT_LIMITS.preheaderLength });

  if (blocks.length) {
    const { bytes } = renderHtmlWithReport(d, ro);
    const kb = Math.ceil(bytes / 1024);
    if (bytes > GMAIL_CLIP_BYTES) add('size-gmail-clip', '', { kb, bytes });
    else if (bytes > AUDIT_LIMITS.nearClipBytes) add('size-near-clip', '', { kb, bytes });
  }

  // collect links / text for the document-level checks
  let visibleText = 0;
  let images = 0;
  let unsubscribe = false;
  for (const b of blocks) {
    if (b.type === 'text' || b.type === 'html') {
      const html = sanitizeHtml(b.html, b.type === 'text' ? 'rich' : 'html');
      visibleText += stripTags(html).length;
      for (const a of anchors(html)) if (UNSUB_HREF.test(a.rawHref ?? '') || UNSUB_TEXT.test(a.text)) unsubscribe = true;
    } else if (b.type === 'heading') visibleText += b.text.trim().length;
    else if (b.type === 'button') {
      visibleText += b.text.trim().length;
      if (UNSUB_HREF.test(b.href) || UNSUB_TEXT.test(b.text)) unsubscribe = true;
    } else if (b.type === 'image' && safeImgSrc(b.src)) {
      images++;
      if (UNSUB_HREF.test(b.href) || UNSUB_TEXT.test(b.alt)) unsubscribe = true;
    }
  }
  if (blocks.length && !unsubscribe) add('unsubscribe-missing', '');
  if (images > 0 && visibleText < AUDIT_LIMITS.minTextWithImages) add('all-images', '', { images, characters: visibleText });

  // ---- dark mode ------------------------------------------------------------------------------------------------
  const bodyDark = !!(d.body.dark?.backgroundColor || d.body.dark?.contentBackgroundColor);
  const scheme = (SCHEMES as readonly unknown[]).includes(ro.colorScheme) ? (ro.colorScheme as string) : bodyDark ? 'light dark' : 'light';
  const darkOn = scheme === 'light dark';
  const hasBlockDark = d.rows.some((r) => r.dark || r.columns.some((c) => c.blocks.some((b) => 'dark' in b && b.dark)));
  if (!darkOn && (hasBlockDark || bodyDark)) {
    const r = d.rows.findIndex((row) => row.dark || row.columns.some((c) => c.blocks.some((b) => 'dark' in b && b.dark)));
    add('dark-ignored', bodyDark || r < 0 ? 'body' : `rows[${r}]`, { scheme }, r >= 0 && !bodyDark ? { rowId: d.rows[r].id } : {});
  }

  // ---- colors ---------------------------------------------------------------------------------------------------
  const col = (c: string | undefined) => (c ? parseCssColor(c) : null);
  const pageLight = over(col(d.body.backgroundColor) ?? WHITE, WHITE);
  const contentLight = over(col(d.body.contentBackgroundColor) ?? WHITE, pageLight);
  const pageDark = over(col(d.body.dark?.backgroundColor) ?? pageLight, WHITE);
  const contentDark = d.body.dark?.contentBackgroundColor ? over(col(d.body.dark.contentBackgroundColor)!, pageDark) : contentLight;
  const rowBg = (row: Row, dark: boolean): Rgba => {
    const base = dark ? contentDark : contentLight;
    const c = dark ? col(row.dark?.backgroundColor) ?? col(row.backgroundColor) : col(row.backgroundColor);
    return c ? over(c, base) : base;
  };

  const checkContrast = (code: 'contrast-low' | 'dark-contrast-low', fg: Rgba | null, bg: Rgba, large: boolean, path: string, ids: Record<string, string>) => {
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
  const ph = placeholders();
  d.rows.forEach((row, ri) => {
    row.columns.forEach((c, ci) => {
      c.blocks.forEach((b, bi) => {
        const path = `rows[${ri}].columns[${ci}].blocks[${bi}]`;
        const ids = { rowId: row.id, columnId: c.id, blockId: b.id };
        const bgL = rowBg(row, false);
        const bgD = rowBg(row, true);
        const dark = 'dark' in b ? (b.dark as { color?: string; backgroundColor?: string } | undefined) : undefined;
        const small = (size: number) => {
          if (size < AUDIT_LIMITS.minFontWarning) add('font-small', path, { size, min: AUDIT_LIMITS.minFontInfo }, ids, 'warning');
          else if (size < AUDIT_LIMITS.minFontInfo) add('font-small', path, { size, min: AUDIT_LIMITS.minFontInfo }, ids);
        };
        const darkCheck = (fgLight: string, large: boolean, bgDarkOverride?: Rgba) => {
          if (!darkOn) return;
          const fg = col(dark?.color) ?? col(fgLight);
          const bg = bgDarkOverride ?? bgD;
          // only report what dark mode changes (light-mode problems are reported once, as contrast-low)
          if (toHex(bg) === toHex(bgL) && !dark?.color) return;
          checkContrast('dark-contrast-low', fg, bg, large, path, ids);
        };
        const linkChecks = (list: Anchor[]) => {
          for (const a of list) {
            if (!a.href || a.href === '#') add('link-empty', path, { href: a.rawHref || '—', text: a.text }, ids);
            else if (/^http:/i.test(a.href)) add('link-insecure', path, { href: a.href }, ids);
            if (GENERIC_LINK_TEXT.test(a.text)) add('link-text-generic', path, { text: a.text }, ids);
          }
        };

        switch (b.type) {
          case 'text': {
            const html = sanitizeHtml(b.html, 'rich');
            const text = stripTags(html);
            if (!text) add('text-empty', path, { block: blockName('text') }, ids);
            else if (isPlaceholder(ph.text, text)) add('default-text', path, { block: blockName('text'), text }, ids);
            linkChecks(anchors(html));
            small(b.fontSize);
            checkContrast('contrast-low', col(b.color), bgL, b.fontSize >= 24, path, ids);
            darkCheck(b.color, b.fontSize >= 24);
            break;
          }
          case 'heading': {
            const text = b.text.trim();
            if (!text) add('text-empty', path, { block: blockName('heading') }, ids);
            else if (isPlaceholder(ph.heading, text)) add('default-text', path, { block: blockName('heading'), text }, ids);
            small(b.fontSize);
            const large = b.fontSize >= 19; // bold >= 14pt (18.66px) counts as large text (WCAG)
            checkContrast('contrast-low', col(b.color), bgL, large, path, ids);
            darkCheck(b.color, large);
            break;
          }
          case 'button': {
            const text = b.text.trim();
            if (!text) add('text-empty', path, { block: blockName('button') }, ids);
            else if (isPlaceholder(ph.button, text)) add('default-text', path, { block: blockName('button'), text }, ids);
            else if (GENERIC_LINK_TEXT.test(text)) add('link-text-generic', path, { text }, ids);
            const href = safeUrl(b.href);
            if (!href || href === '#') add('button-link-missing', path, { href: b.href }, ids);
            else if (/^http:/i.test(href)) add('link-insecure', path, { href }, ids);
            small(b.fontSize);
            const btnBgL = over(col(b.backgroundColor) ?? WHITE, bgL);
            const large = b.fontSize >= 19;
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
            if (/^data:/i.test(src)) {
              add('image-data-url', path, {}, ids);
              const bytes = Math.floor(((src.length - src.indexOf(',') - 1) * 3) / 4);
              if (bytes > AUDIT_LIMITS.dataImageBytes) add('image-too-large', path, { kb: Math.ceil(bytes / 1024), bytes }, ids);
            } else if (/^http:/i.test(src)) add('image-insecure', path, { src }, ids);
            if (b.href.trim() === '#') add('link-empty', path, { href: '#', text: b.alt }, ids);
            else if (linked && /^http:/i.test(href)) add('link-insecure', path, { href }, ids);
            break;
          }
          case 'html': {
            const html = sanitizeHtml(b.html, 'html');
            const text = stripTags(html);
            if (isPlaceholder(ph.html, text)) add('default-text', path, { block: blockName('html'), text }, ids);
            linkChecks(anchors(html));
            // In dark mode the exporter pins uncolored text to black (readable on light backgrounds only).
            if (darkOn && text && !/(?:^|[;"\s])color\s*:/i.test(html) && luminance(bgD) < 0.18) add('dark-html-uncolored', path, { bg: toHex(bgD) }, ids);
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

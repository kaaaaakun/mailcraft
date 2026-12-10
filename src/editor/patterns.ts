import { renderHtml } from '../core/render.js';
import { cloneWithNewIds } from '../core/ops.js';
import type { Row } from '../core/types.js';
import type { EditorCtx } from './context.js';
import { h } from './dom.js';
import { localize, type LocalizedString } from './gallery.js';
import { icon } from './icons.js';
import type { InserterItem } from './inserter.js';
import type { MessageKey } from '../i18n/index.js';
import { buildPreviewDoc } from './preview.js';
import { sanitizeSectionRows } from './sections.js';
import { thumbFrame } from './thumbs.js';

/**
 * Patterns (ROADMAP 4-2 step 2): ready-made groups of rows the host passes per editor (`patterns` option, e.g.
 * `starterPatterns` from `mailcraft/templates`; no global registry, like `templates`). They appear in the inserter's
 * Patterns tab (next to "My sections") and in the slash menu; inserting gives fresh copies with new ids as one undo step.
 *
 *   options.patterns ─ cleanPatterns ─▶ rowsOf(pattern, locale): create({locale}) | rows ─▶ sanitizeSectionRows (cached)
 *                                       └▶ inserterItems(): group 'patterns', hint = category, rows() = fresh copies
 */
export interface EditorPattern {
  id: string;
  name: LocalizedString;
  description?: LocalizedString;
  /** Built-in categories are translated (header, content, promotion, commerce, layout, footer); others are shown as given. */
  category?: string;
  tags?: readonly string[];
  /** The rows (copied with fresh ids on use)... */
  rows?: Row[];
  /** ...or a function building them for the editor's language. */
  create?(options: { locale?: string }): Row[];
}

export const MAX_PATTERNS = 200;
/** Live thumbnails in the inserter at most (the popover has no scroll observer). */
const MAX_PATTERN_THUMBS = 24;
const THUMB_W = 640;
const MAX_THUMB_DOC = 600_000;
const CATEGORY_KEYS: Record<string, MessageKey> = {
  header: 'patCatHeader', content: 'patCatContent', promotion: 'patCatPromotion', commerce: 'patCatCommerce', layout: 'patCatLayout', footer: 'patCatFooter',
};
const KEYWORDS = ['pattern', 'patterns', 'block pattern', 'パターン', 'ぱたーん', '部品'];

/** Entries that can produce rows (bad host data is skipped, never thrown). Ids are unique; at most MAX_PATTERNS. */
export function cleanPatterns(list: unknown): EditorPattern[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.filter((p): p is EditorPattern => {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id || seen.has(p.id)) return false;
    if (typeof p.create !== 'function' && !Array.isArray(p.rows)) return false;
    if (typeof p.name !== 'string' && (!p.name || typeof p.name !== 'object')) return false;
    seen.add(p.id);
    return true;
  }).slice(0, MAX_PATTERNS);
}

export function createPatterns(ctx: EditorCtx) {
  const { t, store } = ctx;
  const list = cleanPatterns(ctx.options.patterns);
  const cache = new Map<string, Row[] | null>();
  const docs = new Map<string, string | null>();
  const locale = () => ctx.i18n.locale;
  const nameOf = (p: EditorPattern) => localize(p.name, locale()) || p.id;
  const catLabel = (c: string) => (CATEGORY_KEYS[c] ? t(CATEGORY_KEYS[c]) : c);

  /** Validated, sanitized rows of a pattern for the current language (null: unusable, the pattern is hidden). */
  function rowsOf(p: EditorPattern): Row[] | null {
    const key = `${p.id}\u0000${locale()}`;
    if (cache.has(key)) return cache.get(key)!;
    let rows: Row[] | null = null;
    try { rows = sanitizeSectionRows(p.create ? p.create({ locale: locale() }) : p.rows); } catch { rows = null; }
    cache.set(key, rows);
    return rows;
  }
  function docOf(p: EditorPattern, rows: Row[]): string | null {
    // depends on the rows (per language) and the email's body settings (width, colors, dark, font)
    const key = `${p.id}\u0000${locale()}\u0000${JSON.stringify(store.design.body)}`;
    if (docs.has(key)) { const v = docs.get(key)!; docs.delete(key); docs.set(key, v); return v; }
    let doc: string | null = null;
    try {
      const html = renderHtml({ ...store.design, rows }, { blocks: ctx.blocks.registry });
      doc = html.length <= MAX_THUMB_DOC ? buildPreviewDoc(html) : null;
    } catch { doc = null; }
    docs.set(key, doc);
    for (const k of docs.keys()) { if (docs.size <= 64) break; docs.delete(k); }
    return doc;
  }
  function thumb(p: EditorPattern, rows: Row[], live: boolean): HTMLElement {
    const box = h('div', { class: 'mc-sec-thumb mc-pat-thumb', 'aria-hidden': 'true', inert: true });
    const doc = live ? docOf(p, rows) : null;
    if (doc === null) { box.append(icon('rows', 22)); return box; }
    const f = thumbFrame(doc, 'mc-sec-thumb-frame');
    const fit = () => { if (box.clientWidth) f.style.transform = `scale(${box.clientWidth / THUMB_W})`; };
    f.addEventListener('load', fit);
    requestAnimationFrame(fit);
    box.append(f);
    return box;
  }

  function inserterItems(): InserterItem[] {
    const out: InserterItem[] = [];
    for (const p of list) {
      const rows = rowsOf(p);
      if (!rows) continue;
      const name = nameOf(p);
      const vals = (v: LocalizedString | undefined) => (v === undefined ? [] : typeof v === 'string' ? [v] : Object.values(v));
      const live = out.length < MAX_PATTERN_THUMBS;
      out.push({
        id: `pattern:${p.id}`, group: 'patterns', label: name, hint: p.category ? catLabel(p.category) : t('patHint'),
        keywords: [...vals(p.name), ...vals(p.description), ...(p.category ? [p.category, catLabel(p.category)] : []), ...(p.tags ?? []), ...KEYWORDS],
        rows: () => rows.map((r) => cloneWithNewIds(r)),
        insertLabel: t('histInsertPattern', { name }),
        visual: () => thumb(p, rows, live),
      });
    }
    return out;
  }

  return {
    enabled: () => list.length > 0,
    inserterItems,
    /** Forget built rows / thumbnails (locale or email body changed). */
    reset() { cache.clear(); docs.clear(); },
  };
}
export type Patterns = ReturnType<typeof createPatterns>;

/**
 * Saved sections (WordPress "patterns" / reusable blocks for email): rows the user saved once and inserts again from the
 * inserter ("My sections"), the left palette (Rows tab) and the slash command. Storage is the host's, through
 * `EditorOptions.sections` (`SectionsAdapter`), following the `MediaAdapter` conventions:
 *
 *   EditorOptions.sections ──▶ SectionsAdapter (host code: your API / localStorage / CMS ...)
 *        │                      list({ query, signal })              -> { items }
 *        │                      save({ name, category, rows })       -> SavedSection
 *        │                      delete?(id) / rename?(id, { name, category })
 *        ▼
 *   sections-ui.ts (save dialog, palette group, inserter items)  ── every section passes sanitizeSection() first
 *
 * Inserted rows are deep clones with fresh ids (`cloneSectionRows`), so a section can be inserted any number of times and
 * later edits never touch the saved copy (unsynced, like Gutenberg's non-synced patterns).
 */
import { cloneWithNewIds } from '../core/ops.js';
import { sanitizeRichText } from '../core/sanitize.js';
import type { Block, Row } from '../core/types.js';
import { validateDesign } from '../core/validate.js';

/** One saved section. Everything in it comes from the host and is treated as untrusted (validated + sanitized). */
export interface SavedSection {
  /** Opaque, adapter-defined id. */
  id: string;
  /** Display name (text only). */
  name: string;
  /** Optional grouping, e.g. "Footers". */
  category?: string;
  /** Design JSON rows (as in `Design.rows`). */
  rows: Row[];
  /** ISO dates. */
  createdAt?: string;
  updatedAt?: string;
}
export interface SectionsListParams {
  /** Search text (may be empty; the editor also filters locally). */
  query?: string;
  signal?: AbortSignal;
}
export interface SectionsListResult { items: SavedSection[] }
export interface SectionDraft { name: string; category?: string; rows: Row[] }

/**
 * Host-pluggable storage for saved sections. `list` and `save` are required; `delete` / `rename` are optional (the UI only
 * offers what exists). Throw `SectionError` with a code to get a localized message; anything else counts as `failed`.
 */
export interface SectionsAdapter {
  list(params: SectionsListParams): Promise<SectionsListResult>;
  save(section: SectionDraft): Promise<SavedSection>;
  delete?(id: string): Promise<void>;
  rename?(id: string, patch: { name: string; category?: string }): Promise<SavedSection | void>;
}

export const SECTION_ERROR_CODES = ['too_large', 'invalid', 'unauthorized', 'forbidden', 'not_found', 'rate_limited', 'network', 'aborted', 'failed'] as const;
export type SectionErrorCode = (typeof SECTION_ERROR_CODES)[number];

export class SectionError extends Error {
  constructor(public code: SectionErrorCode, message: string = code) { super(message); this.name = 'SectionError'; }
}
export function sectionErrorCode(e: unknown): SectionErrorCode {
  const c = (e as { code?: unknown } | null)?.code;
  if (typeof c === 'string' && (SECTION_ERROR_CODES as readonly string[]).includes(c)) return c as SectionErrorCode;
  if ((e as { name?: unknown } | null)?.name === 'AbortError') return 'aborted';
  return 'failed';
}

/** Caps on what an adapter (or a proxied host / frame) may hand us. `bytes`: JSON size of one section's rows. */
export const SECTION_LIMITS = { items: 200, id: 200, name: 120, category: 60, query: 200, rows: 20, bytes: 2_000_000 } as const;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
// eslint-disable-next-line no-control-regex
const cleanText = (s: string) => s.replace(/[\t\n\r\f\v]/g, ' ').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();
/** A user-facing name / category: no control or bidi-override characters, collapsed whitespace, capped. */
export const cleanSectionText = (v: unknown, max: number) => cleanText(str(v, max * 4)).slice(0, max);

/** Sanitize the HTML of a text / HTML block in place (stored designs from outside are cleaned once, on the way in). */
export function hardenBlock(b: Block): void {
  if (b.type === 'text') b.html = sanitizeRichText(b.html, 'rich');
  else if (b.type === 'html') b.html = sanitizeRichText(b.html, 'html');
}

/**
 * Validate rows from outside (adapter, host, frame): normalized like a loaded design, rich text / HTML sanitized, at most
 * `SECTION_LIMITS.rows`, JSON at most `SECTION_LIMITS.bytes`. Returns null when nothing usable is left.
 */
export function sanitizeSectionRows(rows: unknown): Row[] | null {
  if (!Array.isArray(rows) || !rows.length || rows.length > SECTION_LIMITS.rows) return null;
  let json: string;
  try { json = JSON.stringify(rows); } catch { return null; }
  if (json.length > SECTION_LIMITS.bytes) return null;
  try {
    const out = validateDesign({ version: 1, rows: JSON.parse(json) as unknown[] }).design?.rows;
    if (!out?.length) return null;
    out.forEach((r) => r.columns.forEach((c) => c.blocks.forEach(hardenBlock)));
    return out;
  } catch { return null; }
}

/** Validate one section. Returns null without an id, a name or usable rows. */
export function sanitizeSection(v: unknown): SavedSection | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  // eslint-disable-next-line no-control-regex
  const id = str(o.id, SECTION_LIMITS.id).replace(/[\u0000-\u001f\u007f]/g, '');
  const name = cleanSectionText(o.name, SECTION_LIMITS.name);
  const rows = sanitizeSectionRows(o.rows);
  if (!id || !name || !rows) return null;
  const out: SavedSection = { id, name, rows };
  const category = cleanSectionText(o.category, SECTION_LIMITS.category);
  if (category) out.category = category;
  if (typeof o.createdAt === 'string') out.createdAt = o.createdAt.slice(0, 40);
  if (typeof o.updatedAt === 'string') out.updatedAt = o.updatedAt.slice(0, 40);
  return out;
}

/** Validate a list: bad items skipped, duplicate ids dropped, at most `SECTION_LIMITS.items`. */
export function sanitizeSectionList(r: unknown): SectionsListResult {
  const raw = (r as { items?: unknown } | null)?.items;
  const items: SavedSection[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw)) {
    for (const x of raw) {
      if (items.length >= SECTION_LIMITS.items) break;
      const s = sanitizeSection(x);
      if (s && !seen.has(s.id)) { seen.add(s.id); items.push(s); }
    }
  }
  return { items };
}

/** Validate a draft before it goes to an adapter. */
export function sanitizeDraft(v: unknown): SectionDraft | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const name = cleanSectionText(o.name, SECTION_LIMITS.name);
  const rows = sanitizeSectionRows(o.rows);
  if (!name || !rows) return null;
  const category = cleanSectionText(o.category, SECTION_LIMITS.category);
  return category ? { name, category, rows } : { name, rows };
}

/** Fresh deep copies of a section's rows (new row / column / block ids), ready to insert. */
export const cloneSectionRows = (s: Pick<SavedSection, 'rows'>): Row[] => s.rows.map((r) => cloneWithNewIds(r));

/** Case-insensitive local filter on name and category (the adapter may filter too). */
export function filterSections(items: SavedSection[], query: string): SavedSection[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter((s) => s.name.toLowerCase().includes(q) || (s.category ?? '').toLowerCase().includes(q));
}

export interface MemorySectionsOptions {
  initial?: SavedSection[];
  /** Called after every change with the full list (e.g. to persist it). */
  onChange?(items: SavedSection[]): void;
}

/**
 * Reference adapter that keeps sections in memory (newest first). With `onChange` it is also the base of a persistent
 * adapter, e.g. localStorage in the demo (`demo/sections-local.ts`).
 */
export function createMemorySectionsAdapter(opts: MemorySectionsOptions = {}): SectionsAdapter & { items: SavedSection[] } {
  const items: SavedSection[] = (opts.initial ?? []).map((s) => sanitizeSection(s)).filter((s): s is SavedSection => !!s);
  let n = 0;
  const changed = () => opts.onChange?.(items.slice());
  return {
    items,
    async list({ query = '', signal } = {}) {
      if (signal?.aborted) throw new SectionError('aborted');
      return { items: filterSections(items, query).map((s) => structuredClone(s)) };
    },
    async save(draft) {
      const d = sanitizeDraft(draft);
      if (!d) throw new SectionError('invalid');
      const now = new Date().toISOString();
      const s: SavedSection = { id: `s${Date.now().toString(36)}${(++n).toString(36)}`, ...structuredClone(d), createdAt: now, updatedAt: now };
      items.unshift(s);
      changed();
      return structuredClone(s);
    },
    async delete(id) {
      const i = items.findIndex((s) => s.id === id);
      if (i < 0) throw new SectionError('not_found');
      items.splice(i, 1);
      changed();
    },
    async rename(id, patch) {
      const s = items.find((x) => x.id === id);
      if (!s) throw new SectionError('not_found');
      const name = cleanSectionText(patch.name, SECTION_LIMITS.name);
      if (!name) throw new SectionError('invalid');
      s.name = name;
      const category = cleanSectionText(patch.category, SECTION_LIMITS.category);
      if (category) s.category = category; else delete s.category;
      s.updatedAt = new Date().toISOString();
      changed();
      return structuredClone(s);
    },
  };
}

/**
 * The editor side of the SDK: wraps `createEditor` in a table of request handlers. The same table is used directly
 * (isolation 'none') and behind postMessage (isolation 'iframe', see frame.ts), so both modes behave identically.
 */
import { normalizeSpecialLinks } from '../core/special-links.js';
import { normalizeStyleVariations } from '../core/style-variations.js';
import type { BlockRegistry } from '../core/blocks/custom-types.js';
import { isForeignType } from '../core/blocks/registry.js';
import { fontHostsOf } from '../core/styles.js';
import { createEditor, type EditorInstance } from '../editor/editor.js';
import { darkTheme, defaultTheme, type MailcraftTheme } from '../editor/theme.js';
import { renderHtml } from '../core/render.js';
import { sanitizeHtml } from '../core/sanitize-html.js';
import { normalizeDesign, validateDesign, type ValidationError } from '../core/validate.js';
import { AUDIT_CODES, countAuditIssues, type AuditCode, type AuditOptions } from '../core/audit.js';
import type { Design } from '../core/types.js';
import { CONDITION_LIMITS, type DisplayCondition } from '../core/conditions.js';
import type { MergeTagsInput, MergeTagSyntax } from '../core/merge-tags.js';
import type { EditorTemplate, LocalizedString } from '../editor/gallery.js';
import { MAX_PATTERNS, type EditorPattern } from '../editor/patterns.js';
import { sanitizeSectionRows } from '../editor/sections.js';
import type { MediaAdapter } from '../editor/media.js';
import type { SectionsAdapter } from '../editor/sections.js';
import type { SelectImageHook } from '../editor/select-image.js';
import type { AutosaveOptions, RevisionsAdapter, SaveState } from '../editor/revisions.js';
import type { SendTestOptions } from '../editor/send-test.js';
import { debounce } from './emitter.js';
import { assertDesignInput } from './errors.js';
import type { AuditResult, DesignUpdateType, ExportHtmlOptions, ExportHtmlResult, ExportWarning, LoadDesignResult, MailcraftAppearance, MailcraftEventMap, MailcraftSerializableOptions } from './types.js';

export const DEFAULT_UPDATE_DEBOUNCE_MS = 300;
/** Upper bound for `updateDebounceMs` (a larger value only delays saves and widens what an abrupt end can lose). */
export const MAX_UPDATE_DEBOUNCE_MS = 10_000;
/** `statusBar` as it may arrive over postMessage / from untyped config: `false` / `'false'` / `0` hide it, anything else shows it. */
export const statusBarOff = (v: unknown): boolean => v === false || v === 'false' || v === 0;

/** Request methods understood by the editor side. Anything else is rejected (also used to validate postMessage input). */
export const BACKEND_METHODS = ['loadDesign', 'saveDesign', 'exportHtml', 'undo', 'redo', 'setLocale', 'setTheme', 'setAppearance', 'setLayout', 'getLayout', 'getHistory', 'goToHistory', 'audit', 'setOptions', 'setMergeTags', 'openTemplateGallery', 'openRevisions', 'saveNow', 'openSendTest'] as const;
export type BackendMethod = (typeof BACKEND_METHODS)[number];

export interface BackendHooks {
  emit<K extends keyof MailcraftEventMap>(event: K, data: MailcraftEventMap[K]): void;
  uploadImage(file: File): Promise<string>;
  /** Custom blocks registered where the editor runs (inline: the SDK option; iframe: `startFrame({ blocks })`). */
  blocks?: BlockRegistry;
  /** Media Library adapter (the host's own in inline mode, a postMessage proxy in the frame). */
  media?: MediaAdapter;
  /** Saved-sections adapter (the host's own in inline mode, a postMessage proxy in the frame). */
  sections?: SectionsAdapter;
  /** Image picker (the host's own inline, a postMessage proxy in the frame). */
  onSelectImage?: SelectImageHook;
  /** Autosave hooks (the host's own in inline mode, a postMessage proxy in the frame). `onStatus` is replaced by `save:status`. */
  autosave?: AutosaveOptions;
  /** Saved-versions adapter (the host's own in inline mode, a postMessage proxy in the frame). */
  revisions?: RevisionsAdapter;
  /** "Send test" hooks (the host's own in inline mode, a postMessage proxy in the frame). */
  sendTest?: SendTestOptions;
}

export interface Backend {
  handlers: Record<BackendMethod, (params: Record<string, unknown>) => unknown>;
  editor: EditorInstance;
  /** The initial `design` option after validation, to be announced as `design:loaded` once the SDK is ready. */
  initial: { design: Design; warnings: ValidationError[] } | null;
  destroy(): void;
}

/** Unlayer theme names -> mailcraft presets. Objects are partial mailcraft themes. */
export function appearanceToTheme(appearance: MailcraftAppearance | undefined): Partial<MailcraftTheme> | undefined {
  const t = appearance?.theme;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers: checked at runtime
  if (t === undefined || t === null) return undefined;
  if (typeof t === 'object') return t;
  if (typeof t !== 'string') return undefined;
  if (/dark/i.test(t)) return { ...darkTheme };
  if (/light|default/i.test(t)) return { ...defaultTheme };
  return undefined;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Non-fatal things worth telling the host about an export. */
export function collectExportWarnings(design: Design, opts: ExportHtmlOptions = {}, blocks?: BlockRegistry): ExportWarning[] {
  const out: ExportWarning[] = [];
  if (design.rows.length === 0) out.push({ code: 'empty-design', message: 'The design has no rows.' });
  design.rows.forEach((row, r) => row.columns.forEach((col, c) => col.blocks.forEach((b, i) => {
    const path = `rows[${r}].columns[${c}].blocks[${i}]`;
    if (isForeignType(b.type) && !blocks?.get(b.type)) {
      out.push({ code: 'custom-block-missing', path, message: `Block "${b.type}" ${b.type.includes('/') ? 'comes from a plugin that is not registered' : 'was made by a newer version'}; it was left out of the HTML.` });
    }
    if (b.type === 'image' && /^data:/i.test(b.src)) {
      out.push({ code: 'data-image', path: `${path}.src`, message: 'Image is embedded as a base64 data URL; many email clients block these. Register an image callback to upload instead.' });
    }
    if (b.type === 'html' && !opts.trustedHtml && sanitizeHtml(b.html, 'html') !== b.html) {
      out.push({ code: 'html-sanitized', path: `${path}.html`, message: 'Custom HTML was changed by the sanitizer on export.' });
    }
  })));
  return out;
}

const blockIds = (d: Design) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => b.id)));
const blockMap = (d: Design) => new Map(d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => [b.id, JSON.stringify(b)] as const))));

/**
 * Unlayer-style `type` for a (possibly coalesced) change from `prev` to `next`. Several changes inside one debounce
 * window are reported as the most significant one: content:added > content:removed > row:added > row:removed >
 * content:modified > row:modified > body:modified. `design:updated` when nothing structural differs (e.g. undo to the same state).
 */
export function classifyChange(prev: Design, next: Design): DesignUpdateType {
  const pb = new Set(blockIds(prev)), nb = new Set(blockIds(next));
  if ([...nb].some((id) => !pb.has(id))) return 'content:added';
  if ([...pb].some((id) => !nb.has(id))) return 'content:removed';
  const pr = new Set(prev.rows.map((r) => r.id)), nr = new Set(next.rows.map((r) => r.id));
  if ([...nr].some((id) => !pr.has(id))) return 'row:added';
  if ([...pr].some((id) => !nr.has(id))) return 'row:removed';
  const pm = blockMap(prev), nm = blockMap(next);
  for (const [id, json] of nm) if (pm.get(id) !== json) return 'content:modified';
  if (JSON.stringify(prev.rows) !== JSON.stringify(next.rows)) return 'row:modified';
  if (JSON.stringify(prev.body) !== JSON.stringify(next.body)) return 'body:modified';
  return 'design:updated';
}

const MAX_TEMPLATES = 200;
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);
/** A string, or `{ [lang]: string }` with up to 20 short language keys. */
function localized(v: unknown, max: number): LocalizedString | undefined {
  if (typeof v === 'string') return v.slice(0, max);
  if (!isObj(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v).slice(0, 20)) if (typeof x === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(k)) out[k] = x.slice(0, max);
  return Object.keys(out).length ? out : undefined;
}
/**
 * `templates` arrive over postMessage: only typed, capped fields are kept (strings are rendered with textContent anyway) and
 * each design is validated + normalized like `loadDesign`. Anything else (functions cannot arrive; extra keys) is dropped.
 */
export function sanitizeTemplates(list: unknown): EditorTemplate[] {
  if (!Array.isArray(list)) return [];
  const out: EditorTemplate[] = [];
  for (const t of list.slice(0, MAX_TEMPLATES)) {
    if (!isObj(t)) continue;
    const id = text(t.id, 100);
    const name = localized(t.name, 200);
    const d = t.design;
    if (!id || !name || !isObj(d) || !Array.isArray(d.rows)) continue;
    const tpl: EditorTemplate = { id, name, design: validateDesign(d).design ?? normalizeDesign(undefined) };
    const description = localized(t.description, 500);
    if (description) tpl.description = description;
    const category = text(t.category, 40);
    if (category) tpl.category = category;
    if (Array.isArray(t.tags)) tpl.tags = t.tags.slice(0, 30).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 60));
    out.push(tpl);
  }
  return out;
}

/** `patterns` arrive over postMessage: typed, capped fields and validated + sanitized rows (like saved sections). */
export function sanitizePatterns(list: unknown): EditorPattern[] {
  if (!Array.isArray(list)) return [];
  const out: EditorPattern[] = [];
  for (const p of list.slice(0, MAX_PATTERNS)) {
    if (!isObj(p)) continue;
    const id = text(p.id, 100);
    const name = localized(p.name, 200);
    const rows = sanitizeSectionRows(p.rows);
    if (!id || !name || !rows) continue;
    const pat: EditorPattern = { id, name, rows };
    const description = localized(p.description, 500);
    if (description) pat.description = description;
    const category = text(p.category, 40);
    if (category) pat.category = category;
    if (Array.isArray(p.tags)) pat.tags = p.tags.slice(0, 30).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 60));
    out.push(pat);
  }
  return out;
}

/**
 * Display conditions as they arrive over postMessage: plain `{ id, label, before, after, description? }` strings only
 * (at most 200); the renderer still checks each one (core/conditions.ts). `undefined` when not a list.
 */
export function conditionsData(v: unknown): DisplayCondition[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');
  const L = CONDITION_LIMITS;
  return v.slice(0, L.count).filter(isObj).map((c) => ({ id: str(c.id, L.id), label: str(c.label, L.label), before: str(c.before, L.code), after: str(c.after, L.code), ...(typeof c.description === 'string' ? { description: str(c.description, L.description) } : {}) }));
}

export function createBackend(container: HTMLElement, options: MailcraftSerializableOptions, hooks: BackendHooks): Backend {
  /** The display conditions in use (`setOptions` replaces them). */
  let conditions = conditionsData(options.displayConditions);
  let loading = false;
  if (options.design !== undefined) assertDesignInput(options.design);
  const initial = options.design !== undefined ? validateDesign(options.design) : undefined;
  const delay = (v: unknown) => (typeof v === 'number' && v >= 0 ? Math.min(v, MAX_UPDATE_DEBOUNCE_MS) : DEFAULT_UPDATE_DEBOUNCE_MS);
  /** The design as of the last `design:loaded` / `design:updated`, used to classify the next update. */
  let base: Design;
  /** (set once the editor exists; a function so `editor` is not referenced before its declaration) */
  let pendingSaveId: () => string | undefined = () => undefined;
  const emitUpdate = (design: Design) => {
    const type = classifyChange(base, design);
    base = design;
    // with autosave: the save id of this design (see SaveState.id), so the host SDK's unload save can reuse it; the SDK
    // takes it off before the event reaches the host's listeners
    const saveId = pendingSaveId();
    hooks.emit('design:updated', { type, design, ...(saveId ? { saveId } : {}) });
  };
  let updated = debounce(emitUpdate, delay(options.updateDebounceMs));

  const editor = createEditor(container, {
    design: initial?.design,
    locale: options.locale,
    ...(hooks.blocks ? { blocks: hooks.blocks } : {}),
    messages: options.messages,
    theme: { ...(appearanceToTheme(options.appearance) ?? {}), ...(options.theme ?? {}) },
    layout: options.layout,
    ...(statusBarOff(options.statusBar) ? { statusBar: false } : {}),
    ...(typeof options.maxImageBytes === 'number' ? { maxImageBytes: options.maxImageBytes } : {}),
    // over postMessage: only the documented shapes
    ...(options.imageEditor === false ? { imageEditor: false } : typeof options.imageEditor === 'object' ? { imageEditor: { webp: options.imageEditor.webp === true } } : {}),
    ...(options.mergeTags !== undefined ? { mergeTags: options.mergeTags } : {}),
    ...(options.mergeTagSyntax !== undefined ? { mergeTagSyntax: options.mergeTagSyntax } : {}),
    ...(conditions ? { displayConditions: conditions } : {}),
    ...(Array.isArray(options.specialLinks) ? { specialLinks: normalizeSpecialLinks(options.specialLinks) } : {}), // (over postMessage: re-validated)
    ...fontHostsOf(options),
    ...(Array.isArray(options.styleVariations) ? { styleVariations: normalizeStyleVariations(options.styleVariations) } : {}), // (re-validated in the frame)
    ...(options.locking === 'author' ? { locking: 'author' as const } : {}), // anything else: 'enforce'
    ...(Array.isArray(options.templates) ? { templates: sanitizeTemplates(options.templates) } : {}),
    ...(Array.isArray(options.patterns) ? { patterns: sanitizePatterns(options.patterns) } : {}),
    imageUploader: (file) => hooks.uploadImage(file),
    ...(hooks.media ? { media: hooks.media } : {}),
    ...(hooks.sections ? { sections: hooks.sections } : {}),
    ...(hooks.onSelectImage ? { onSelectImage: hooks.onSelectImage } : {}),
    ...(hooks.autosave ? { autosave: { ...hooks.autosave, onStatus: (s: SaveState) => hooks.emit('save:status', s) } } : {}),
    ...(hooks.revisions ? { revisions: hooks.revisions } : {}),
    ...(hooks.sendTest ? { sendTest: hooks.sendTest } : {}),
    onChange: (design) => { if (!loading) updated.call(design); },
    onLayoutChange: (layout) => hooks.emit('layout:changed', { layout }),
    onHistoryChange: (history) => hooks.emit('history:changed', { history }),
  });
  if (hooks.autosave) pendingSaveId = () => editor.getSaveState().id;
  base = editor.getDesign();

  const loadDesign = (design: unknown): LoadDesignResult => {
    assertDesignInput(design); // reject instead of silently replacing the user's work with an empty design
    const res = validateDesign(design);
    loading = true;
    try { editor.loadDesign(res.design ?? normalizeDesign(undefined)); } finally { loading = false; }
    updated.cancel(); // a pending update refers to the replaced design
    base = editor.getDesign();
    hooks.emit('design:loaded', { design: editor.getDesign(), warnings: res.errors });
    return { warnings: res.errors };
  };

  /** The merge-tag syntax in use (the exporter keeps custom-delimited tags whole). */
  let syntax: MergeTagSyntax | undefined = options.mergeTagSyntax;
  const exportHtml = (opts: ExportHtmlOptions): ExportHtmlResult => {
    const design = editor.getDesign();
    const o: ExportHtmlOptions = {};
    if (typeof opts.title === 'string') o.title = opts.title;
    if (opts.trustedHtml === true) o.trustedHtml = true;
    return { html: renderHtml(design, { ...o, blocks: hooks.blocks, mergeTagSyntax: syntax, ...fontHostsOf(options), ...(conditions ? { displayConditions: conditions } : {}) }), design, warnings: collectExportWarnings(design, o, hooks.blocks) };
  };

  /** `audit` params arrive over postMessage: only plain, typed fields are passed on (no functions, no message templates). */
  const audit = (p: Record<string, unknown>): AuditResult => {
    const o: Partial<AuditOptions> = {};
    // (a generous cap only against absurd payloads: any real subject keeps its length, so subject-long reports it correctly)
    if (typeof p.subject === 'string') o.subject = p.subject.slice(0, 100_000);
    if (typeof p.locale === 'string') o.locale = p.locale.slice(0, 35);
    if (Array.isArray(p.placeholders)) o.placeholders = p.placeholders.slice(0, 100).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 200));
    if (isObj(p.disable)) {
      const d: Partial<Record<AuditCode, boolean>> = {};
      for (const code of AUDIT_CODES) if (p.disable[code] === true) d[code] = true;
      o.disable = d;
    }
    const issues = editor.audit(o);
    return { issues, counts: countAuditIssues(issues) };
  };

  /** `setOptions` params arrive over postMessage too: typed fields only; `null` / absent-but-present keys reset to the default. */
  const setOptions = (p: Record<string, unknown>) => {
    const o: Parameters<EditorInstance['setOptions']>[0] = {};
    const has = (k: string) => Object.prototype.hasOwnProperty.call(p, k);
    if (has('statusBar')) o.statusBar = statusBarOff(p.statusBar) ? false : undefined;
    if (has('displayConditions')) o.displayConditions = conditions = conditionsData(p.displayConditions);
    if (has('maxImageBytes')) o.maxImageBytes = typeof p.maxImageBytes === 'number' ? p.maxImageBytes : undefined;
    if (has('messages')) {
      if (p.messages != null && !isObj(p.messages)) throw new TypeError('messages must be an object');
      const m: Record<string, Record<string, string>> = {};
      for (const [loc, dict] of Object.entries(p.messages ?? {})) {
        if (!isObj(dict)) continue;
        m[loc] = Object.fromEntries(Object.entries(dict).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
      }
      o.messages = p.messages == null ? undefined : m;
    }
    editor.setOptions(o);
    if (has('updateDebounceMs')) {
      updated.flush(); // a pending update goes out with the old delay
      updated = debounce(emitUpdate, delay(p.updateDebounceMs));
    }
  };

  const str = (v: unknown, name: string): string => { if (typeof v !== 'string') throw new TypeError(`${name} must be a string`); return v; };
  const obj = (v: unknown, name: string): Record<string, unknown> => { if (!isObj(v)) throw new TypeError(`${name} must be an object`); return v; };

  const handlers: Backend['handlers'] = {
    loadDesign: (p) => loadDesign(p.design),
    saveDesign: () => editor.getDesign(),
    exportHtml: (p) => exportHtml(isObj(p.opts) ? p.opts : {}),
    undo: () => { editor.undo(); },
    redo: () => { editor.redo(); },
    setLocale: (p) => { editor.setLocale(str(p.locale, 'locale')); },
    setTheme: (p) => { editor.setTheme(obj(p.theme, 'theme')); },
    setAppearance: (p) => { const t = appearanceToTheme(obj(p.appearance, 'appearance')); if (t) editor.setTheme(t); },
    setLayout: (p) => { editor.setLayout(obj(p.layout, 'layout')); },
    getLayout: () => ({ layout: editor.getLayout(), resolved: editor.getResolvedLayout() }),
    audit: (p) => audit(isObj(p.opts) ? p.opts : {}),
    getHistory: () => editor.getHistory(),
    // (any shape is accepted: resolveMergeTags keeps only valid string fields, with length / count limits)
    setMergeTags: (p) => { if (p.syntax !== undefined) syntax = p.syntax as MergeTagSyntax; editor.setMergeTags(p.mergeTags as MergeTagsInput, p.syntax as MergeTagSyntax | undefined); },
    setOptions: (p) => { setOptions(p); },
    openTemplateGallery: () => { editor.openTemplateGallery(); },
    openRevisions: () => { editor.openRevisions(); },
    saveNow: async () => { await editor.saveNow(); if (editor.getSaveState().status === 'error') throw new Error('mailcraft: save failed'); },
    openSendTest: () => { editor.openSendTest(); },
    goToHistory: (p) => { if (typeof p.index !== 'number' || !Number.isFinite(p.index)) throw new TypeError('index must be a number'); editor.goToHistory(p.index); },
  };

  return { handlers, editor, initial: initial ? { design: editor.getDesign(), warnings: initial.errors } : null, destroy: () => { updated.cancel(); editor.destroy(); } };
}

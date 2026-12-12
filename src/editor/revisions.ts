/**
 * Autosave, draft recovery and saved versions (ROADMAP 1-9). The editor keeps no storage of its own: everything goes
 * through two optional, host-implemented options (no option = nothing happens, nothing is shown).
 *
 *   EditorOptions.autosave  { save(design, meta), recover?(), discard?(), debounceMs?, warnUnsaved? }
 *     store change ──debounce──▶ save(design, { reason: 'idle' })      (one call in flight; changes made meanwhile
 *     page hidden / pagehide ──▶ save(design, { reason: 'hidden' })     are saved right after it)
 *     editor.saveNow()        ──▶ save(design, { reason: 'manual' })
 *     start ──▶ recover() ──▶ a newer, different draft? ──▶ banner "Restore / Discard"
 *
 *   EditorOptions.revisions  RevisionsAdapter { list, load, save?, delete? }
 *     history popover "Versions…" / editor.openRevisions() ──▶ dialog: list ▸ preview (sandboxed) ▸ restore (one undo step)
 *
 * Everything coming back from the host (drafts, versions) is untrusted: validated like a loaded design, text / HTML blocks
 * sanitized, size-capped, metadata reduced to capped plain text (rendered with textContent).
 */
import type { EditorStore } from '../core/store.js';
import type { Design } from '../core/types.js';
import { validateDesign } from '../core/validate.js';
import { cleanSectionText, hardenBlock } from './sections.js';

// ---------------------------------------------------------------- public types

export type AutosaveReason = 'idle' | 'hidden' | 'manual';
export interface AutosaveMeta {
  reason: AutosaveReason;
  /** When the editor started this save (ms since epoch). */
  time: number;
  /**
   * Unique per saved content: a retry of the same design (after an error or a timeout) carries the same id, so a server
   * can drop the duplicate.
   */
  id: string;
  /**
   * True while a recovered draft (`recover()`) waits for the user's Restore / Discard. Keep that stored draft: store this
   * design without overwriting or deleting it (e.g. in your "saved" slot). Idle saves are held back meanwhile; only page
   * hide, `saveNow()` and the end of the editor save, so no edit is lost.
   */
  draftPending?: boolean;
}
export interface AutosaveDraft {
  design: Design;
  /** When the draft was saved (ISO date or ms since epoch); shown in the recovery banner. */
  savedAt?: string | number;
}

export interface AutosaveOptions {
  /** Store the design (your API, localStorage, IndexedDB …). Throw / reject to show "Not saved" with a Retry button. */
  save(design: Design, meta: AutosaveMeta): void | Promise<void>;
  /**
   * Optional: the last draft you stored, read once at start. When it differs from the design on the canvas (also after a
   * `loadDesign` that comes later, e.g. once the host fetched its copy), a banner offers to restore it (one undo step) or
   * discard it (`discard()`). Until the user decides, see `AutosaveMeta.draftPending`.
   */
  recover?(): AutosaveDraft | null | undefined | Promise<AutosaveDraft | null | undefined>;
  /** Optional: called when the user discards the recovered draft. */
  discard?(): void | Promise<void>;
  /** Quiet time after the last change before saving, ms. Default 1500 (clamped to 200 … 60000). */
  debounceMs?: number;
  /** Ask the browser to confirm leaving the page while a change is not saved yet (`beforeunload`). Default false. */
  warnUnsaved?: boolean;
  /** Save status changes, e.g. to show your own indicator (the editor shows one in its status bar). */
  onStatus?(state: SaveState): void;
}

export interface RevisionMeta {
  /** Opaque, adapter-defined id. */
  id: string;
  /** ISO date (or ms since epoch) of the version. */
  createdAt: string | number;
  /** Optional name ("Before the sale copy"), plain text. */
  label?: string;
  /** Optional author, plain text. */
  author?: string;
}
export interface Revision extends RevisionMeta { design: Design }
export interface RevisionDraft { design: Design; label?: string }

/**
 * Host storage for saved versions. `list` and `load` are required; `save` ("Save version") and `delete` are optional
 * (the UI only offers what exists). Throw `RevisionError` with a code for a specific message; anything else is `failed`.
 */
export interface RevisionsAdapter {
  /** Newest first. */
  list(params: { signal?: AbortSignal }): Promise<{ items: RevisionMeta[] }>;
  load(id: string, params: { signal?: AbortSignal }): Promise<Revision | { design: Design }>;
  save?(draft: RevisionDraft): Promise<RevisionMeta>;
  delete?(id: string): Promise<void>;
}

export const REVISION_ERROR_CODES = ['too_large', 'invalid', 'unauthorized', 'forbidden', 'not_found', 'rate_limited', 'network', 'aborted', 'failed'] as const;
export type RevisionErrorCode = (typeof REVISION_ERROR_CODES)[number];
export class RevisionError extends Error {
  constructor(public code: RevisionErrorCode, message: string = code) { super(message); this.name = 'RevisionError'; }
}
export function revisionErrorCode(e: unknown): RevisionErrorCode {
  const c = (e as { code?: unknown } | null)?.code;
  if (typeof c === 'string' && (REVISION_ERROR_CODES as readonly string[]).includes(c)) return c as RevisionErrorCode;
  if ((e as { name?: unknown } | null)?.name === 'AbortError') return 'aborted';
  return 'failed';
}

/** Caps on what a host (or a proxied frame) may hand us. `bytes`: JSON size of one design. */
export const REVISION_LIMITS = { items: 200, id: 200, label: 120, author: 80, bytes: 5_000_000 } as const;

// ---------------------------------------------------------------- sanitizing

/** A design from outside: size-capped, validated / normalized like `loadDesign`, text / HTML blocks sanitized. */
export function sanitizeStoredDesign(v: unknown): Design | null {
  if (typeof v !== 'object' || v === null) return null;
  let json: string;
  try { json = JSON.stringify(v); } catch { return null; }
  if (json.length > REVISION_LIMITS.bytes) return null;
  try {
    const d = validateDesign(JSON.parse(json)).design;
    if (!d) return null;
    d.rows.forEach((r) => r.columns.forEach((c) => c.blocks.forEach(hardenBlock)));
    return d;
  } catch { return null; }
}

/** A date from outside as ms since epoch (ISO string or number), or null. */
export function timeOf(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.length <= 40 ? Date.parse(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

// eslint-disable-next-line no-control-regex
const cleanId = (v: unknown) => (typeof v === 'string' ? v.slice(0, REVISION_LIMITS.id).replace(/[\u0000-\u001f\u007f]/g, '') : '');

export function sanitizeRevisionMeta(v: unknown): RevisionMeta | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const id = cleanId(o.id);
  const t = timeOf(o.createdAt);
  if (!id || t === null) return null;
  const out: RevisionMeta = { id, createdAt: t };
  const label = cleanSectionText(o.label, REVISION_LIMITS.label);
  if (label) out.label = label;
  const author = cleanSectionText(o.author, REVISION_LIMITS.author);
  if (author) out.author = author;
  return out;
}

/** Bad items skipped, duplicate ids dropped, newest first, at most `REVISION_LIMITS.items`. */
export function sanitizeRevisionList(r: unknown): { items: RevisionMeta[] } {
  const raw = (r as { items?: unknown } | null)?.items;
  const items: RevisionMeta[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw)) {
    for (const x of raw.slice(0, REVISION_LIMITS.items * 2)) {
      const m = sanitizeRevisionMeta(x);
      if (m && !seen.has(m.id)) { seen.add(m.id); items.push(m); }
    }
  }
  items.sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
  return { items: items.slice(0, REVISION_LIMITS.items) };
}

/** A recovered draft: a usable design and an optional time. */
export function sanitizeDraftResult(v: unknown): { design: Design; savedAt: number | null } | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const design = sanitizeStoredDesign(o.design);
  return design ? { design, savedAt: timeOf(o.savedAt) } : null;
}

// ---------------------------------------------------------------- autosave controller (no DOM)

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';
export interface SaveState {
  status: SaveStatus;
  savedAt: number | null;
  /** A recovered draft waits for the user's Restore / Discard (idle saves are held; see `AutosaveMeta.draftPending`). */
  draftPending?: boolean;
  /**
   * Only from `getSaveState()`, while a change is not saved: the `AutosaveMeta.id` the current design is (or will be)
   * saved with. A save of the same content elsewhere (the embed SDK's host-side unload save) can reuse it.
   */
  id?: string;
}

export const AUTOSAVE_DEFAULT_MS = 1500;
const clampMs = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(60_000, Math.max(200, v)) : AUTOSAVE_DEFAULT_MS);

const newSaveId = (): string => {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  return typeof c?.randomUUID === 'function' ? c.randomUUID() : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};

/**
 * Debounced saving of the design. Only real design changes count (selection changes do not); a change made while a save
 * is running is saved right after it; a design equal to the last saved one is not saved again. Window listeners
 * (visibilitychange / pagehide / beforeunload) only while `opts` is given.
 *
 * Nothing is lost at the end: page hide saves at once (even while another save is still running: the page may not live
 * to see it finish), and `destroy()` saves a pending change (fire-and-forget). While `hold(true)` (a recovered draft is
 * undecided) idle saves wait; the others still run, marked `draftPending`.
 */
export function createAutosave(store: EditorStore, opts: AutosaveOptions | undefined, onState: (s: SaveState) => void) {
  let last = opts ? JSON.stringify(store.design) : '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  let again: AutosaveReason | null = null;
  let state: SaveState = { status: 'idle', savedAt: null };
  let destroyed = false;
  let held = false;
  /** Bumped by `markSaved`: a save that finishes afterwards must not move `last` back to its older design. */
  let gen = 0;
  /** The id of the content last attempted (kept until it is saved): a retry of the same design reuses it. */
  let attempt: { json: string; id: string } | null = null;
  /** (a function: TypeScript would otherwise narrow `destroyed` across the awaits below) */
  const alive = () => !destroyed;
  const ms = clampMs(opts?.debounceMs);

  const set = (s: Partial<SaveState>) => { state = { ...state, ...s }; onState(state); };
  const dirty = () => JSON.stringify(store.design) !== last;
  const metaFor = (reason: AutosaveReason, json: string): AutosaveMeta => {
    if (attempt?.json !== json) attempt = { json, id: newSaveId() };
    return { reason, time: Date.now(), id: attempt.id, ...(held ? { draftPending: true } : {}) };
  };

  function run(reason: AutosaveReason): Promise<void> {
    clearTimeout(timer); timer = undefined;
    if (!opts || destroyed) return Promise.resolve();
    if (held && reason === 'idle') { if (dirty()) set({ status: 'pending' }); return Promise.resolve(); }
    if (running) { again = again === 'manual' ? again : reason; return running; }
    const json = JSON.stringify(store.design);
    if (json === last && reason !== 'manual') { if (state.status === 'pending') set({ status: state.savedAt ? 'saved' : 'idle' }); return Promise.resolve(); }
    set({ status: 'saving' });
    const meta = metaFor(reason, json);
    const myGen = gen;
    running = (async () => {
      await Promise.resolve(); // never settle synchronously: `running` must be assigned before the `finally` below clears it
      try {
        await opts.save(JSON.parse(json) as Design, meta);
        if (myGen === gen) last = json;
        if (attempt?.json === json) attempt = null;
        if (alive()) set({ status: dirty() ? 'pending' : 'saved', savedAt: meta.time });
      } catch {
        if (alive()) set({ status: 'error' });
      } finally {
        running = null;
      }
      const next = again;
      again = null;
      if (next && alive() && (state.status !== 'error' || next === 'manual')) await run(next); // a Retry / saveNow during a failing save still runs
      else if (alive() && dirty() && state.status !== 'error') schedule();
    })();
    return running;
  }

  /**
   * Save the current design right away, not queued behind a running save (page hide, destroy): the page or the editor
   * may be gone before that one finishes. Fire-and-forget; the status follows when it settles.
   */
  function flush(reason: AutosaveReason) {
    if (!opts || !dirty()) return;
    clearTimeout(timer); timer = undefined;
    const json = JSON.stringify(store.design);
    const meta = metaFor(reason, json);
    const myGen = gen;
    let r: unknown;
    try { r = opts.save(JSON.parse(json) as Design, meta); } catch { if (alive()) set({ status: 'error' }); return; }
    void Promise.resolve(r).then(() => {
      if (myGen === gen && JSON.stringify(store.design) === json) last = json;
      if (attempt?.json === json) attempt = null;
      if (alive()) set({ status: dirty() ? 'pending' : 'saved', savedAt: meta.time });
    }, () => { if (alive()) set({ status: 'error' }); });
  }

  function schedule() {
    if (!opts || destroyed) return;
    clearTimeout(timer);
    if (!dirty()) { if (state.status === 'pending') set({ status: state.savedAt ? 'saved' : 'idle' }); return; }
    if (state.status !== 'saving') set({ status: 'pending' });
    if (held) return; // idle saves wait for the draft decision
    timer = setTimeout(() => void run('idle'), ms);
  }

  const onHidden = () => { if (document.visibilityState === 'hidden') flush('hidden'); };
  const onPageHide = () => { flush('hidden'); };
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!opts?.warnUnsaved || (!dirty() && !running)) return;
    e.preventDefault();
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- still required by Safari < 17 and older Chromium to show the prompt
    e.returnValue = '';
  };
  const unsubscribe = opts ? store.subscribe((scope) => { if (scope !== 'revert') schedule(); }) : () => undefined;
  if (opts && typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
  }

  return {
    enabled: !!opts,
    state: () => state,
    /** The save id of the current design while it is not saved (see `SaveState.id`); the same id its save will carry. */
    pendingId: (): string | undefined => {
      if (!opts || destroyed) return undefined;
      const json = JSON.stringify(store.design);
      return json === last ? undefined : metaFor('idle', json).id;
    },
    /** Save now (flushes the debounce); resolves when the design is saved or the save failed. */
    saveNow: () => run('manual'),
    /** Retry after an error. */
    retry: () => run('manual'),
    /** The design was replaced from outside (loadDesign / a restored draft that is already stored): treat it as saved. */
    markSaved(d: Design = store.design) {
      gen++;
      last = JSON.stringify(d);
      clearTimeout(timer); timer = undefined;
      if (state.status === 'pending') set({ status: state.savedAt ? 'saved' : 'idle' });
    },
    /** Hold idle saves (a recovered draft is undecided) / release them (a pending change is then scheduled). */
    hold(on: boolean) {
      if (held === on) return;
      held = on;
      set({ draftPending: on });
      if (!on) schedule();
    },
    /** Stop. A change not saved yet is saved once more (fire-and-forget, reason `'hidden'`): an unmount loses nothing. */
    destroy() {
      if (destroyed) return;
      flush('hidden');
      destroyed = true;
      clearTimeout(timer);
      unsubscribe();
      if (opts && typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', onHidden);
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('beforeunload', onBeforeUnload);
      }
    },
  };
}
export type Autosave = ReturnType<typeof createAutosave>;

// ---------------------------------------------------------------- reference adapters

export interface MemoryRevisionsOptions {
  initial?: Revision[];
  /** Called after every change with all versions (e.g. to persist them). */
  onChange?(items: Revision[]): void;
  /** Keep at most this many versions (oldest dropped). Default 50. */
  max?: number;
}

/** Reference `RevisionsAdapter` in memory (newest first); with `onChange` the base of a persistent one (demo: localStorage). */
export function createMemoryRevisionsAdapter(opts: MemoryRevisionsOptions = {}): Required<RevisionsAdapter> & { items: Revision[] } {
  const max = Math.max(1, opts.max ?? 50);
  const items: Revision[] = [];
  for (const r of opts.initial ?? []) {
    const m = sanitizeRevisionMeta(r);
    const d = sanitizeStoredDesign((r as { design?: unknown }).design);
    if (m && d) items.push({ ...m, design: d });
  }
  let n = 0;
  const changed = () => opts.onChange?.(items.map((r) => structuredClone(r)));
  const meta = (r: Revision): RevisionMeta => { const { design: _d, ...m } = r; return { ...m }; };
  return {
    items,
    list({ signal } = {}) {
      if (signal?.aborted) return Promise.reject(new RevisionError('aborted'));
      return Promise.resolve({ items: items.map(meta) });
    },
    load(id, { signal } = {}) {
      if (signal?.aborted) return Promise.reject(new RevisionError('aborted'));
      const r = items.find((x) => x.id === id);
      return r ? Promise.resolve(structuredClone(r)) : Promise.reject(new RevisionError('not_found'));
    },
    save(draft) {
      const design = sanitizeStoredDesign(draft.design);
      if (!design) return Promise.reject(new RevisionError('invalid'));
      const r: Revision = { id: `v${Date.now().toString(36)}${(++n).toString(36)}`, createdAt: new Date().toISOString(), design };
      const label = cleanSectionText(draft.label, REVISION_LIMITS.label);
      if (label) r.label = label;
      items.unshift(r);
      items.splice(max);
      changed();
      return Promise.resolve(meta(r));
    },
    delete(id) {
      const i = items.findIndex((x) => x.id === id);
      if (i < 0) return Promise.reject(new RevisionError('not_found'));
      items.splice(i, 1);
      changed();
      return Promise.resolve();
    },
  };
}

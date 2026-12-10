/**
 * Autosave and saved versions over postMessage (isolation 'iframe'), like sections-proxy.ts: the host's `autosave` hooks
 * and `RevisionsAdapter` (credentials, storage) stay in the host page; the editor frame gets proxies that forward
 * allow-listed requests.
 *
 *   frame (editor)                                   host page
 *   autosave.save(design, meta) ── req autosave:save {design, reason, time, id, draftPending} ─▶ sanitizeStoredDesign ─▶ autosave.save
 *   autosave.recover()          ── req autosave:recover ────────────────────▶ autosave.recover ─▶ sanitizeDraftResult
 *   autosave.discard()          ── req autosave:discard ────────────────────▶ autosave.discard
 *   revisions.list / load       ── req revisions:list {opId} / revisions:load {opId, id} ─▶ adapter (with an AbortSignal)
 *   revisions.save / delete     ── req revisions:save {design, label} / revisions:delete {id} ─▶ adapter (only if present)
 *   signal aborted              ── req revisions:abort {opId} ──────────────▶ AbortController.abort()
 *        ◀── res { ok } | { draft } | { items } | { revision } | { error: code }    (errors cross as a code only)
 *
 * Every design crossing either way passes `sanitizeStoredDesign` (validateDesign + rich-text sanitizer + size cap), every
 * list `sanitizeRevisionList` (REVISION_LIMITS). The save status goes back to the host as the `save:status` event.
 */
import type { Design } from '../core/types.js';
import {
  revisionErrorCode, REVISION_ERROR_CODES, REVISION_LIMITS, RevisionError, sanitizeDraftResult, sanitizeRevisionList,
  sanitizeRevisionMeta, sanitizeStoredDesign, type AutosaveOptions, type AutosaveReason, type RevisionErrorCode, type RevisionsAdapter,
} from '../editor/revisions.js';
import { randomId, type Peer } from './protocol.js';

export const REVISIONS_HOST_METHODS = [
  'autosave:save', 'autosave:recover', 'autosave:discard',
  'revisions:list', 'revisions:load', 'revisions:save', 'revisions:delete', 'revisions:abort',
] as const;
/** What the frame may offer (sent with `init`). Functions stay in the host; only these flags and numbers cross. */
export interface AutosaveCaps { recover: boolean; discard: boolean; debounceMs?: number }
export interface RevisionsCaps { save: boolean; delete: boolean }

const OP_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** `autosave:save` waits this long for the host (10 min) instead of the usual request timeout. */
export const AUTOSAVE_TIMEOUT_MS = 600_000;
const REASONS: readonly AutosaveReason[] = ['idle', 'hidden', 'manual'];
const fail = (e: unknown) => ({ error: revisionErrorCode(e) });
const idOf = (v: unknown) => (typeof v === 'string' && v.length <= REVISION_LIMITS.id && v.trim() ? v : undefined);

export const autosaveCaps = (a: AutosaveOptions | undefined): AutosaveCaps | null => (a
  ? { recover: typeof a.recover === 'function', discard: typeof a.discard === 'function', ...(typeof a.debounceMs === 'number' ? { debounceMs: a.debounceMs } : {}) }
  : null);
export const revisionsCaps = (a: RevisionsAdapter | undefined): RevisionsCaps | null => (a ? { save: typeof a.save === 'function', delete: typeof a.delete === 'function' } : null);

/** Host side: serve the frame's `autosave:*` / `revisions:*` requests with the host's hooks. */
export function createRevisionsHost(autosave: AutosaveOptions | undefined, adapter: RevisionsAdapter | undefined) {
  const ops = new Map<string, AbortController>();
  const withOp = async (opId: unknown, run: (signal: AbortSignal) => Promise<unknown>): Promise<unknown> => {
    if (typeof opId !== 'string' || !OP_RE.test(opId) || ops.has(opId)) throw new TypeError('opId required');
    const ac = new AbortController();
    ops.set(opId, ac);
    try { return await run(ac.signal); } catch (e) { return fail(ac.signal.aborted ? new RevisionError('aborted') : e); } finally { ops.delete(opId); }
  };
  async function handle(method: string, p: Record<string, unknown>): Promise<unknown> {
    if (method.startsWith('autosave:')) {
      if (!autosave) throw new Error('no autosave hooks');
      if (method === 'autosave:save') {
        // defense in depth: the frame's origin could be compromised, so the design is validated / sanitized here again
        const design = sanitizeStoredDesign(p.design);
        if (!design) return { error: 'invalid' };
        const reason = REASONS.find((r) => r === p.reason) ?? 'idle';
        const time = typeof p.time === 'number' && Number.isFinite(p.time) ? p.time : Date.now();
        const id = typeof p.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(p.id) ? p.id : `h-${time.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        try { await autosave.save(design, { reason, time, id, ...(p.draftPending === true ? { draftPending: true } : {}) }); return { ok: true }; } catch (e) { return fail(e); }
      }
      if (method === 'autosave:recover') {
        if (!autosave.recover) return { draft: null };
        try { return { draft: sanitizeDraftResult(await autosave.recover()) }; } catch (e) { return fail(e); }
      }
      if (method === 'autosave:discard') {
        try { await autosave.discard?.(); return { ok: true }; } catch (e) { return fail(e); }
      }
    }
    if (method === 'revisions:abort') { if (typeof p.opId === 'string') ops.get(p.opId)?.abort(); return { ok: true }; }
    if (method.startsWith('revisions:')) {
      if (!adapter) throw new Error('no revisions adapter');
      if (method === 'revisions:list') return withOp(p.opId, async (signal) => sanitizeRevisionList(await adapter.list({ signal })));
      if (method === 'revisions:load') {
        const id = idOf(p.id);
        if (!id) return { error: 'invalid' };
        return withOp(p.opId, async (signal) => {
          const r = await adapter.load(id, { signal });
          const design = sanitizeStoredDesign((r as { design?: unknown } | null)?.design);
          return design ? { revision: { design } } : { error: 'invalid' };
        });
      }
      if (method === 'revisions:save') {
        const design = sanitizeStoredDesign(p.design);
        if (!design || !adapter.save) return { error: 'invalid' };
        const label = typeof p.label === 'string' ? p.label.slice(0, REVISION_LIMITS.label) : undefined;
        try { const m = sanitizeRevisionMeta(await adapter.save({ design, ...(label ? { label } : {}) })); return m ? { meta: m } : { error: 'failed' }; } catch (e) { return fail(e); }
      }
      if (method === 'revisions:delete') {
        const id = idOf(p.id);
        if (!id || !adapter.delete) return { error: 'invalid' };
        try { await adapter.delete(id); return { ok: true }; } catch (e) { return fail(e); }
      }
    }
    throw new Error(`unknown method ${method}`);
  }
  return { handle, destroy: () => { for (const ac of ops.values()) ac.abort(); ops.clear(); } };
}

const codeOf = (v: unknown): RevisionErrorCode => ((REVISION_ERROR_CODES as readonly string[]).includes(v as string) ? (v as RevisionErrorCode) : 'failed');

function caller(peer: Pick<Peer, 'request'>) {
  return async function call(method: string, params: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number): Promise<Record<string, unknown>> {
    if (signal?.aborted) throw new RevisionError('aborted');
    const opId = randomId().slice(0, 32);
    const onAbort = () => { peer.request('revisions:abort', { opId }).catch(() => { /* host gone */ }); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const r = await peer.request<Record<string, unknown> | null>(method, { ...params, opId }, timeoutMs);
      if (signal?.aborted) throw new RevisionError('aborted');
      if (!r || typeof r !== 'object') throw new RevisionError('failed');
      if ('error' in r) throw new RevisionError(codeOf(r.error));
      return r;
    } catch (e) {
      if (signal?.aborted) throw new RevisionError('aborted');
      if (e instanceof RevisionError) throw e;
      throw new RevisionError((e as { code?: string } | null)?.code === 'timeout' ? 'network' : 'failed');
    } finally { signal?.removeEventListener('abort', onAbort); }
  };
}

/** Frame side: autosave hooks whose calls go to the host. */
export function createAutosaveProxy(peer: Pick<Peer, 'request'>, caps: AutosaveCaps, onStatus?: AutosaveOptions['onStatus']): AutosaveOptions {
  const call = caller(peer);
  return {
    // A host save may be slow (a big design, a slow API): not bound by the usual request timeout. A retry after a failure
    // carries the same `id` (AutosaveMeta.id), so the host can drop a duplicate.
    save: async (design: Design, meta) => { await call('autosave:save', { design, reason: meta.reason, time: meta.time, id: meta.id, draftPending: meta.draftPending === true }, undefined, AUTOSAVE_TIMEOUT_MS); },
    ...(caps.recover ? {
      recover: async () => {
        const d = sanitizeDraftResult((await call('autosave:recover', {})).draft);
        return d ? { design: d.design, ...(d.savedAt !== null ? { savedAt: d.savedAt } : {}) } : null;
      },
    } : {}),
    ...(caps.discard ? { discard: async () => { await call('autosave:discard', {}); } } : {}),
    ...(typeof caps.debounceMs === 'number' ? { debounceMs: caps.debounceMs } : {}),
    ...(onStatus ? { onStatus } : {}),
  };
}

/** Frame side: a RevisionsAdapter whose calls go to the host. */
export function createRevisionsProxy(peer: Pick<Peer, 'request'>, caps: RevisionsCaps): RevisionsAdapter {
  const call = caller(peer);
  const adapter: RevisionsAdapter = {
    list: async ({ signal }) => sanitizeRevisionList(await call('revisions:list', {}, signal)),
    load: async (id, { signal }) => {
      const r = (await call('revisions:load', { id }, signal)).revision as { design?: unknown } | undefined;
      const design = sanitizeStoredDesign(r?.design);
      if (!design) throw new RevisionError('invalid');
      return { design };
    },
  };
  if (caps.save) {
    adapter.save = async (draft) => {
      const m = sanitizeRevisionMeta((await call('revisions:save', { design: draft.design, label: draft.label })).meta);
      if (!m) throw new RevisionError('failed');
      return m;
    };
  }
  if (caps.delete) adapter.delete = async (id) => { await call('revisions:delete', { id }); };
  return adapter;
}

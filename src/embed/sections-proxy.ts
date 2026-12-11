/**
 * Saved sections over postMessage (isolation 'iframe'), like media-proxy.ts: the SectionsAdapter (credentials, storage)
 * stays in the host page; the editor frame gets a proxy SectionsAdapter that forwards allow-listed requests.
 *
 *   frame (editor)                                    host page (SectionsAdapter)
 *   proxy.list({query})   ── req sections:list {opId, query} ──▶ caps ─▶ adapter.list({ query, signal })
 *   proxy.save(draft)     ── req sections:save {name, category, rows} ─▶ sanitizeDraft (validate + sanitize + caps) ─▶ adapter.save
 *   proxy.delete / rename ── req sections:delete / sections:rename ──▶ adapter.delete / rename (only if the host has them)
 *   signal aborted        ── req sections:abort {opId} ─────────▶ AbortController.abort()
 *        ◀── res { items } | { section } | { ok } | { error: code }    (errors cross as a code only)
 *
 * Every section crossing either way passes `sanitizeSectionList` / `sanitizeSection` / `sanitizeDraft` (SECTION_LIMITS).
 */
import {
  cleanSectionText, sanitizeDraft, sanitizeSection, sanitizeSectionList, sectionErrorCode, SECTION_ERROR_CODES, SECTION_LIMITS,
  SectionError, type SectionErrorCode, type SectionsAdapter,
} from '../editor/sections.js';
import { randomId, type Peer } from './protocol.js';

export const SECTIONS_HOST_METHODS = ['sections:list', 'sections:save', 'sections:delete', 'sections:rename', 'sections:abort'] as const;
/** What the frame may offer (sent with `init`). */
export interface SectionsCaps { delete: boolean; rename: boolean }

const OP_RE = /^[A-Za-z0-9_-]{1,64}$/;
const s = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);
const fail = (e: unknown) => ({ error: sectionErrorCode(e) });

export const sectionsCaps = (a: SectionsAdapter | undefined): SectionsCaps | null => (a ? { delete: typeof a.delete === 'function', rename: typeof a.rename === 'function' } : null);

/** Host side: serve the frame's `sections:*` requests with the host's adapter. */
export function createSectionsHost(adapter: SectionsAdapter) {
  const ops = new Map<string, AbortController>();
  async function handle(method: string, p: Record<string, unknown>): Promise<unknown> {
    if (method === 'sections:abort') { if (typeof p.opId === 'string') ops.get(p.opId)?.abort(); return { ok: true }; }
    if (method === 'sections:list') {
      if (typeof p.opId !== 'string' || !OP_RE.test(p.opId) || ops.has(p.opId)) throw new TypeError('opId required');
      const ac = new AbortController();
      ops.set(p.opId, ac);
      try { return sanitizeSectionList(await adapter.list({ query: s(p.query, SECTION_LIMITS.query) ?? '', signal: ac.signal })); }
      catch (e) { return fail(ac.signal.aborted ? new SectionError('aborted') : e); }
      finally { ops.delete(p.opId); }
    }
    if (method === 'sections:save') {
      // defense in depth: the frame's origin could be compromised, so the rows are validated / sanitized here again
      const draft = sanitizeDraft({ name: p.name, category: p.category, rows: p.rows });
      if (!draft) return { error: 'invalid' };
      try { const r = sanitizeSection(await adapter.save(draft)); return r ? { section: r } : { error: 'failed' }; } catch (e) { return fail(e); }
    }
    if (method === 'sections:delete') {
      const id = s(p.id, SECTION_LIMITS.id);
      if (!id || !adapter.delete) return { error: 'failed' };
      try { await adapter.delete(id); return { ok: true }; } catch (e) { return fail(e); }
    }
    if (method === 'sections:rename') {
      const id = s(p.id, SECTION_LIMITS.id);
      const name = cleanSectionText(p.name, SECTION_LIMITS.name);
      if (!id || !name || !adapter.rename) return { error: 'invalid' };
      const category = cleanSectionText(p.category, SECTION_LIMITS.category) || undefined;
      try { const r = await adapter.rename(id, { name, category }); return { section: r ? sanitizeSection(r) : null }; } catch (e) { return fail(e); }
    }
    throw new Error(`unknown method ${method}`);
  }
  return { handle, destroy: () => { for (const ac of ops.values()) ac.abort(); ops.clear(); } };
}

const codeOf = (v: unknown): SectionErrorCode => ((SECTION_ERROR_CODES as readonly string[]).includes(v as string) ? (v as SectionErrorCode) : 'failed');

/** Frame side: a SectionsAdapter whose calls go to the host. */
export function createSectionsProxy(peer: Pick<Peer, 'request'>, caps: SectionsCaps): SectionsAdapter {
  async function call(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (signal?.aborted) throw new SectionError('aborted');
    const opId = randomId().slice(0, 32);
    const onAbort = () => { peer.request('sections:abort', { opId }).catch(() => { /* host gone */ }); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const r = await peer.request<Record<string, unknown>>(method, { ...params, opId });
      if (signal?.aborted) throw new SectionError('aborted');
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the other side's answer is untrusted: checked at runtime
      if (!r || typeof r !== 'object') throw new SectionError('failed');
      if ('error' in r) throw new SectionError(codeOf(r.error));
      return r;
    } catch (e) {
      if (signal?.aborted) throw new SectionError('aborted');
      if (e instanceof SectionError) throw e;
      throw new SectionError((e as { code?: string } | null)?.code === 'timeout' ? 'network' : 'failed');
    } finally { signal?.removeEventListener('abort', onAbort); }
  }
  const adapter: SectionsAdapter = {
    async list({ query, signal } = {}) { return sanitizeSectionList(await call('sections:list', { query: query ?? '' }, signal)); },
    async save(draft) {
      const d = sanitizeDraft(draft);
      if (!d) throw new SectionError('invalid');
      const r = sanitizeSection((await call('sections:save', { name: d.name, category: d.category, rows: d.rows })).section);
      if (!r) throw new SectionError('failed');
      return r;
    },
  };
  if (caps.delete) adapter.delete = async (id) => { await call('sections:delete', { id }); };
  if (caps.rename) adapter.rename = async (id, patch) => sanitizeSection((await call('sections:rename', { id, name: patch.name, category: patch.category })).section) ?? undefined;
  return adapter;
}

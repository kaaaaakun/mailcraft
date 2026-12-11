/**
 * Media Library over postMessage (isolation 'iframe'). The adapter (credentials, storage) stays in the host page; the
 * editor frame gets a proxy MediaAdapter that forwards calls as allow-listed requests.
 *
 *   frame (editor)                                   host page (MediaAdapter)
 *   proxy.list({cursor,query,limit}) ── req media:list {opId,…} ──▶ checks + caps ─▶ adapter.list({…, signal})
 *   proxy.upload(file,{onProgress,signal})
 *        ── req media:upload {opId, file} ───────────▶ checkUploadFile (type / size) ─▶ adapter.upload(file, …)
 *        ◀── evt media:progress {opId,loaded,total} ── (throttled)
 *   signal aborted ── req media:abort {opId} ────────▶ AbortController.abort()
 *        ◀── res { asset } | { error: code }          (adapter errors cross as a code only, never as a message)
 *
 * The File is structured-cloned (Blobs are cloneable, not transferable; the browser shares the bytes). Every value
 * crossing either way is validated and capped (`MEDIA_LIMITS`, `sanitizeList` / `sanitizeAsset`).
 */
import { createLimiter, MediaError, MEDIA_ERROR_CODES, MEDIA_HOST_UPLOADS, MEDIA_LIMITS, mediaErrorCode, sanitizeAsset, sanitizeList, type MediaAdapter, type MediaErrorCode } from '../editor/media.js';
import { checkUploadFile } from './host.js';
import { randomId, type Peer } from './protocol.js';

export const MEDIA_HOST_METHODS = ['media:list', 'media:upload', 'media:delete', 'media:update', 'media:abort'] as const;
export const MEDIA_FRAME_EVENTS = ['media:progress'] as const;
/** What the frame may offer (sent with `init`). */
export interface MediaCaps { delete: boolean; update: boolean }

const OP_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PROGRESS_MS = 100;
const s = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);
const fail = (e: unknown) => ({ error: mediaErrorCode(e) });

export const mediaCaps = (a: MediaAdapter | undefined): MediaCaps | null => (a ? { delete: typeof a.delete === 'function', update: typeof a.update === 'function' } : null);

/** Host side: serve the frame's media requests with the host's adapter. Returns the request handler and a cleanup. */
export function createMediaHost(adapter: MediaAdapter, opts: { maxImageBytes: () => number; emit(event: 'media:progress', data: unknown): void }) {
  const ops = new Map<string, AbortController>();
  // The frame is not trusted to pace itself (issue #69): 4 uploads run, 16 wait, more are refused with rate_limited.
  const uploads = createLimiter(MEDIA_HOST_UPLOADS.concurrency, MEDIA_HOST_UPLOADS.queue);
  const begin = (opId: unknown) => {
    if (typeof opId !== 'string' || !OP_RE.test(opId)) throw new TypeError('opId required');
    if (ops.has(opId)) throw new TypeError('duplicate opId');
    const ac = new AbortController();
    ops.set(opId, ac);
    return { opId, ac };
  };
  async function handle(method: string, p: Record<string, unknown>): Promise<unknown> {
    if (method === 'media:abort') { if (typeof p.opId === 'string') ops.get(p.opId)?.abort(); return { ok: true }; }
    if (method === 'media:list') {
      const { opId, ac } = begin(p.opId);
      try {
        const limit = typeof p.limit === 'number' && Number.isFinite(p.limit) ? Math.max(1, Math.min(100, Math.round(p.limit))) : 30;
        const r = await adapter.list({ // an empty cursor means "first page" (not a cursor)
          // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- '' must become undefined too
          cursor: s(p.cursor, MEDIA_LIMITS.cursor) || undefined, query: s(p.query, MEDIA_LIMITS.query) ?? '', type: 'image', limit, signal: ac.signal });
        return sanitizeList(r);
      } catch (e) { return fail(ac.signal.aborted ? new MediaError('aborted') : e); } finally { ops.delete(opId); }
    }
    if (method === 'media:upload') {
      const file = checkUploadFile(p.file, opts.maxImageBytes()); // defense in depth: the frame's origin could be compromised
      const { opId, ac } = begin(p.opId);
      let last = 0;
      try {
        const asset = sanitizeAsset(await uploads.run(() => adapter.upload(file, {
          signal: ac.signal,
          onProgress: (loaded, total) => {
            const now = Date.now();
            if (now - last < PROGRESS_MS && loaded < total) return;
            last = now;
            if (typeof loaded === 'number' && typeof total === 'number' && Number.isFinite(loaded) && Number.isFinite(total)) opts.emit('media:progress', { opId, loaded, total });
          },
        }), ac.signal));
        return asset ? { asset } : { error: 'failed' };
      } catch (e) { return fail(ac.signal.aborted ? new MediaError('aborted') : e); } finally { ops.delete(opId); }
    }
    if (method === 'media:delete') {
      const id = s(p.id, MEDIA_LIMITS.id);
      if (!id || !adapter.delete) return { error: 'failed' };
      try { await adapter.delete(id); return { ok: true }; } catch (e) { return fail(e); }
    }
    if (method === 'media:update') {
      const id = s(p.id, MEDIA_LIMITS.id);
      const alt = s(p.alt, MEDIA_LIMITS.alt);
      if (!id || alt === undefined || !adapter.update) return { error: 'failed' };
      try { const a = await adapter.update(id, { alt }); return { asset: a ? sanitizeAsset(a) : null }; } catch (e) { return fail(e); }
    }
    throw new Error(`unknown method ${method}`);
  }
  return { handle, destroy: () => { for (const ac of ops.values()) ac.abort(); ops.clear(); } };
}

const codeOf = (v: unknown): MediaErrorCode => ((MEDIA_ERROR_CODES as readonly string[]).includes(v as string) ? (v as MediaErrorCode) : 'failed');

/** Frame side: a MediaAdapter whose calls go to the host. `onProgress` gets the host's `media:progress` events. */
export function createMediaProxy(peer: Pick<Peer, 'request'>, caps: MediaCaps) {
  const progress = new Map<string, (loaded: number, total: number) => void>();
  async function call(method: string, params: Record<string, unknown>, signal?: AbortSignal, opId = randomId().slice(0, 32)): Promise<Record<string, unknown>> {
    if (signal?.aborted) throw new MediaError('aborted');
    const onAbort = () => { peer.request('media:abort', { opId }).catch(() => { /* host gone */ }); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const r = await peer.request<Record<string, unknown>>(method, { ...params, opId });
      if (signal?.aborted) throw new MediaError('aborted');
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the other side's answer is untrusted: checked at runtime
      if (!r || typeof r !== 'object') throw new MediaError('failed');
      if ('error' in r) throw new MediaError(codeOf(r.error));
      return r;
    } catch (e) {
      if (signal?.aborted) throw new MediaError('aborted');
      if (e instanceof MediaError) throw e;
      throw new MediaError((e as { code?: string } | null)?.code === 'timeout' ? 'network' : 'failed');
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
  const adapter: MediaAdapter = {
    async list({ cursor, query, limit, signal }) {
      return sanitizeList(await call('media:list', { cursor, query, limit }, signal));
    },
    async upload(file, { onProgress, signal } = {}) {
      const opId = randomId().slice(0, 32);
      if (onProgress) progress.set(opId, onProgress);
      try {
        const r = await call('media:upload', { file }, signal, opId);
        const asset = sanitizeAsset(r.asset);
        if (!asset) throw new MediaError('failed');
        return asset;
      } finally { progress.delete(opId); }
    },
  };
  if (caps.delete) adapter.delete = async (id) => { await call('media:delete', { id }); };
  if (caps.update) adapter.update = async (id, patch) => { const r = await call('media:update', { id, alt: patch.alt }); return sanitizeAsset(r.asset) ?? undefined; };
  return {
    adapter,
    /** Route a `media:progress` event from the host. */
    onProgress(data: unknown) {
      if (typeof data !== 'object' || data === null) return;
      const d = data as Record<string, unknown>;
      if (typeof d.opId !== 'string' || typeof d.loaded !== 'number' || typeof d.total !== 'number') return;
      progress.get(d.opId)?.(d.loaded, d.total);
    },
  };
}

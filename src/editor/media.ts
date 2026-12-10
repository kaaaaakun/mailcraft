/**
 * Media Library (ROADMAP 5-1, docs/requirements/image-storage.md): the host-pluggable storage interface (`MediaAdapter`,
 * `EditorOptions.media`), its typed errors, sanitizing of what an adapter returns, and a reference in-memory adapter.
 *
 *   EditorOptions.media ──▶ MediaAdapter (host code: your API / S3 presigned / CMS ...)
 *        │                    list({ cursor, query, type, limit, signal }) -> { items, nextCursor }
 *        │                    upload(file, { onProgress, signal })         -> MediaAsset
 *        │                    delete?(id) / update?(id, { alt })
 *        ▼
 *   media-library.ts (dialog) / image-upload.ts (panel, canvas drops)  ── every asset passes sanitizeAsset() first
 *
 * Nothing here talks to a server: authentication, quotas and tenant isolation are the host's job (the adapter carries them).
 */
import { safeImgSrc } from '../core/safe.js';

/** One stored image. Everything in it comes from the host / its server and is treated as untrusted. */
export interface MediaAsset {
  /** Opaque, adapter-defined id (used for `delete` / `update`). */
  id: string;
  /** Public, permanent image URL put into the email (`https:` or a PNG/JPEG/GIF/WebP data URL; anything else is dropped). */
  url: string;
  /** Smaller URL for the grid. Default: `url`. */
  thumbUrl?: string;
  /** Display name (shown as text only, never as HTML). */
  name: string;
  /** Natural size in px, if known (used to size the image block). */
  width?: number;
  height?: number;
  /** Bytes. */
  size?: number;
  /** MIME type, e.g. `image/png`. */
  type?: string;
  /** Stored alternative text (pre-fills the alt field). */
  alt?: string;
  /** ISO date. */
  createdAt?: string;
}

export interface MediaListParams {
  /** `nextCursor` of the previous page; absent for the first page. */
  cursor?: string;
  /** Search text typed by the user (already trimmed; may be empty). */
  query?: string;
  /** Only images for now. */
  type?: 'image';
  /** Page size the editor asks for (the adapter may return fewer or more). */
  limit?: number;
  /** Aborted when the user types again / closes the dialog. */
  signal?: AbortSignal;
}
export interface MediaListResult { items: MediaAsset[]; /** absent / null: this was the last page */ nextCursor?: string | null }

export interface MediaUploadOptions {
  /** Report progress (bytes). May be called any number of times; the editor clamps and keeps it monotonic. */
  onProgress?: (loaded: number, total: number) => void;
  /** Aborted when the user cancels, closes the dialog or the editor is destroyed. Reject with a `MediaError('aborted')`. */
  signal?: AbortSignal;
}

/**
 * Host-pluggable image storage. `list` and `upload` are required; `delete` / `update` are optional (the dialog shows
 * the matching controls only when they exist). Throw `MediaError` with a code to get a localized message (any other
 * error counts as `failed`; server messages are never shown as they are).
 */
export interface MediaAdapter {
  list(params: MediaListParams): Promise<MediaListResult>;
  /**
   * Must honor `opts.signal`: stop and reject (ideally with `MediaError('aborted')`) when it aborts. An upload that
   * ignores it keeps one of the 4 concurrent upload slots until it settles, even after the user cancelled it.
   */
  upload(file: File, opts: MediaUploadOptions): Promise<MediaAsset>;
  delete?(id: string): Promise<void>;
  update?(id: string, patch: { alt?: string }): Promise<MediaAsset | void>;
}

export const MEDIA_ERROR_CODES = ['unsupported_type', 'too_large', 'unauthorized', 'forbidden', 'not_found', 'rate_limited', 'network', 'aborted', 'failed'] as const;
export type MediaErrorCode = (typeof MEDIA_ERROR_CODES)[number];

export class MediaError extends Error {
  constructor(public code: MediaErrorCode, message: string = code) { super(message); this.name = 'MediaError'; }
}
/** Any thrown value -> a known code (`AbortError` -> `aborted`, unknown -> `failed`). */
export function mediaErrorCode(e: unknown): MediaErrorCode {
  if (e instanceof MediaError && (MEDIA_ERROR_CODES as readonly string[]).includes(e.code)) return e.code;
  const c = (e as { code?: unknown } | null)?.code;
  if (typeof c === 'string' && (MEDIA_ERROR_CODES as readonly string[]).includes(c)) return c as MediaErrorCode;
  if ((e as { name?: unknown } | null)?.name === 'AbortError') return 'aborted';
  return 'failed';
}

/** Caps on what an adapter (or a proxied host) may hand us. */
export const MEDIA_LIMITS = { items: 200, id: 200, name: 300, alt: 1000, cursor: 2048, query: 200, url: 1_000_000 } as const;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);
/** Control / bidi-override characters are dropped from names (they could disguise a file name). */
// eslint-disable-next-line no-control-regex
const cleanName = (s: string) => s.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim();
/**
 * An adapter / picker id as stored in `ImageBlock.assetId`: control and bidi-override characters removed; `undefined`
 * when nothing is left or it is longer than `MEDIA_LIMITS.id` (a cut id would point at another asset). Matches what
 * the design normalizer and the JSON schema accept, so the in-memory design, the saved JSON and the schema agree.
 */
export const cleanAssetId = (id: unknown): string | undefined => {
  // eslint-disable-next-line no-control-regex
  const s = typeof id === 'string' && id.length <= 4 * MEDIA_LIMITS.id ? id.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '') : '';
  return s && s.length <= MEDIA_LIMITS.id ? s : undefined;
};

/**
 * Merge-tag syntaxes of the common sending systems: `{{tag}}` (Handlebars / Liquid output, most ESPs), `{% … %}`
 * (Liquid tags), `*|TAG|*` (Mailchimp) and `%%tag%%` (Salesforce Marketing Cloud / ExactTarget). Linear checks only.
 */
export function hasMergeTag(s: string): boolean {
  return s.includes('{{') || s.includes('}}') || s.includes('{%') || s.includes('%}') || /\*\|[^|*]*\|\*/.test(s) || /%%[^%\s]+%%/.test(s);
}

/**
 * A stored asset's URL: `safeImgSrc`, and no merge tags (`hasMergeTag`). Image URLs in a design may contain merge tags
 * (filled in per recipient by the sending system), but a library asset is a permanent file: a tag there would be
 * resolved by the ESP into a different, recipient-dependent URL (issue #69).
 */
function assetUrl(raw: string): string {
  return hasMergeTag(raw) ? '' : safeImgSrc(raw);
}

/**
 * Runs async tasks at most `concurrency` at a time; the rest wait in order (`maxQueue`: beyond it, `rate_limited`).
 * A task whose signal aborts while waiting leaves the queue with `aborted`.
 */
export function createLimiter(concurrency: number, maxQueue = Infinity) {
  let active = 0;
  const queue: { start: () => void; signal?: AbortSignal; fail: (e: Error) => void }[] = [];
  const next = () => {
    while (active < concurrency && queue.length) {
      const job = queue.shift()!;
      if (job.signal?.aborted) { job.fail(new MediaError('aborted')); continue; }
      job.start();
    }
  };
  return {
    run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      if (signal?.aborted) return Promise.reject(new MediaError('aborted'));
      const go = (): Promise<T> => {
        active++;
        return task().finally(() => { active--; next(); });
      };
      if (active < concurrency) return go();
      if (queue.length >= maxQueue) return Promise.reject(new MediaError('rate_limited'));
      return new Promise<T>((resolve, reject) => {
        const job = {
          signal,
          fail: reject,
          start: () => { signal?.removeEventListener('abort', onAbort); go().then(resolve, reject); },
        };
        const onAbort = () => {
          const i = queue.indexOf(job);
          if (i >= 0) { queue.splice(i, 1); reject(new MediaError('aborted')); }
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        queue.push(job);
      });
    },
    get active() { return active; },
    get queued() { return queue.length; },
  };
}

/** Uploads the editor runs at once (the rest wait; panel, canvas drops and the library share the limit). */
export const MEDIA_UPLOAD_CONCURRENCY = 4;
/** Host side of iframe mode: uploads the frame may have in flight / waiting; beyond, `rate_limited`. */
export const MEDIA_HOST_UPLOADS = { concurrency: MEDIA_UPLOAD_CONCURRENCY, queue: 16 } as const;

/**
 * Validate one asset from an adapter. Returns null when it has no usable id / safe URL. Only `https:` (and `http:`, as
 * `safeImgSrc` allows it) and PNG/JPEG/GIF/WebP data URLs survive; the thumbnail falls back to the URL.
 */
export function sanitizeAsset(a: unknown): MediaAsset | null {
  if (typeof a !== 'object' || a === null) return null;
  const o = a as Record<string, unknown>;
  const id = str(o.id, MEDIA_LIMITS.id);
  const url = assetUrl(str(o.url, MEDIA_LIMITS.url));
  if (!id || !url) return null;
  const thumb = assetUrl(str(o.thumbUrl, MEDIA_LIMITS.url)) || url;
  const out: MediaAsset = { id, url, thumbUrl: thumb, name: cleanName(str(o.name, MEDIA_LIMITS.name)) || id };
  const w = num(o.width), hh = num(o.height), size = num(o.size);
  if (w) out.width = w;
  if (hh) out.height = hh;
  if (size !== undefined) out.size = size;
  if (typeof o.type === 'string' && /^image\/[a-z0-9.+-]{1,40}$/i.test(o.type)) out.type = o.type.toLowerCase();
  if (typeof o.alt === 'string') out.alt = cleanName(o.alt.slice(0, MEDIA_LIMITS.alt));
  if (typeof o.createdAt === 'string') out.createdAt = o.createdAt.slice(0, 40);
  return out;
}

/** Validate a list page: bad items are skipped, the cursor is a bounded string or nothing. */
export function sanitizeList(r: unknown): MediaListResult {
  const o = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
  const items = Array.isArray(o.items) ? o.items.slice(0, MEDIA_LIMITS.items).map(sanitizeAsset).filter((x): x is MediaAsset => !!x) : [];
  const c = o.nextCursor;
  return { items, nextCursor: typeof c === 'string' && c && c.length <= MEDIA_LIMITS.cursor ? c : null };
}

const readAsDataUrl = (f: Blob) =>
  new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f); });

/** Natural size of an image URL (best effort; `undefined` when it cannot be measured, e.g. in jsdom). */
export function measureImage(src: string, timeoutMs = 3000): Promise<{ width: number; height: number } | undefined> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') { resolve(undefined); return; }
    const img = new Image();
    const done = (v?: { width: number; height: number }) => { clearTimeout(timer); img.onload = img.onerror = null; resolve(v); };
    const timer = setTimeout(() => done(), timeoutMs);
    img.onload = () => done(img.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : undefined);
    img.onerror = () => done();
    img.src = src;
  });
}

export interface MemoryMediaOptions {
  /** Assets to start with (e.g. a demo set). */
  initial?: MediaAsset[];
  /** Simulated upload time in ms (progress is reported in steps). Default 0. */
  latencyMs?: number;
  /** Measure the natural size of uploads (needs a real browser; waits up to 1 s otherwise). Default true. */
  measure?: boolean;
}

/**
 * Reference adapter that keeps images in memory as data URLs (no server; lost on reload). For demos, tests and as an
 * example of the contract: newest first, case-insensitive name search, cursor = offset, `AbortSignal` honoured.
 * For something persistent in the browser see the IndexedDB adapter of the demo (demo/media-idb.ts).
 */
export function createMemoryMediaAdapter(opts: MemoryMediaOptions = {}): MediaAdapter & { readonly assets: MediaAsset[] } {
  const assets: MediaAsset[] = [...(opts.initial ?? [])];
  let seq = 0;
  const aborted = () => new MediaError('aborted');
  const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
    if (signal?.aborted) { rej(aborted()); return; }
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); rej(aborted()); }, { once: true });
  });
  return {
    assets,
    async list({ cursor, query, limit = 30, signal }) {
      if (signal?.aborted) throw aborted();
      const q = (query ?? '').trim().toLowerCase();
      const all = q ? assets.filter((a) => a.name.toLowerCase().includes(q)) : assets;
      const start = Math.max(0, Number(cursor) || 0);
      const end = start + Math.max(1, Math.min(100, limit));
      return { items: all.slice(start, end), nextCursor: end < all.length ? String(end) : null };
    },
    async upload(file, { onProgress, signal } = {}) {
      const steps = opts.latencyMs ? 5 : 1;
      for (let i = 1; i <= steps; i++) {
        if (opts.latencyMs) await wait(opts.latencyMs / steps, signal);
        else if (signal?.aborted) throw aborted();
        onProgress?.(Math.round((file.size * i) / steps), file.size);
      }
      const url = await readAsDataUrl(file);
      if (signal?.aborted) throw aborted();
      const size = opts.measure === false ? undefined : await measureImage(url, 1000);
      const asset: MediaAsset = { id: `mem-${Date.now().toString(36)}-${++seq}`, url, name: file.name, size: file.size, type: file.type || undefined, createdAt: new Date().toISOString(), ...(size ?? {}) };
      assets.unshift(asset);
      return asset;
    },
    async delete(id) {
      const i = assets.findIndex((a) => a.id === id);
      if (i < 0) throw new MediaError('not_found');
      assets.splice(i, 1);
    },
    async update(id, patch) {
      const a = assets.find((x) => x.id === id);
      if (!a) throw new MediaError('not_found');
      if (typeof patch.alt === 'string') a.alt = patch.alt;
      return a;
    },
  };
}

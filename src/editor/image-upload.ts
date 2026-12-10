import { findBlock } from '../core/ops.js';
import { safeImgSrc } from '../core/safe.js';
import type { Block } from '../core/types.js';
import { formatBytes, resolveMaxBytes, validateImageFile, type UploadResult } from './upload.js';
import { cleanAssetId, createLimiter, MEDIA_UPLOAD_CONCURRENCY, mediaErrorCode, sanitizeAsset, type MediaAsset, type MediaUploadOptions } from './media.js';
import type { EditorCtx } from './context.js';

const readAsDataUrl = (f: File) =>
  new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });

/**
 * Image upload flow, shared by the properties panel, OS file drops and the Media Library dialog. One path:
 *   validate (type / size, upload.ts) -> `options.media.upload` (with progress / cancel) | `imageUploader` | data URL
 *   -> the URL must pass `safeImgSrc` (javascript:, SVG data URLs ... count as a failed upload, not an empty image).
 */
export function createImageUpload(ctx: EditorCtx, deps: { rerenderCanvas(): void; showNotice(msgs: string[]): void }) {
  const { store, options, t } = ctx;
  /** Image block ids with an upload in flight (the canvas shows a spinner placeholder for them). */
  const uploading = new Set<string>();
  /** Current limit (`setOptions({ maxImageBytes })` changes it). */
  const maxBytes = () => resolveMaxBytes(options.maxImageBytes);
  /** Every upload in flight (aborted on destroy). */
  const inflight = new Set<AbortController>();
  /** At most MEDIA_UPLOAD_CONCURRENCY `media.upload` calls at once; more wait their turn (issue #69: a 30-file drop). */
  const limiter = createLimiter(MEDIA_UPLOAD_CONCURRENCY);

  /** Validate, upload (errors / rejections are caught) and normalise to a result with a localized message. */
  async function uploadFile(file: File, o: MediaUploadOptions = {}): Promise<UploadResult & { asset?: MediaAsset }> {
    const maxImageBytes = maxBytes();
    const params = { name: file.name, max: formatBytes(maxImageBytes) };
    const bad = validateImageFile(file, maxImageBytes);
    if (bad) return { ok: false, error: bad, message: t(bad, params) };
    const media = options.media;
    if (media) {
      const ac = new AbortController();
      inflight.add(ac);
      const onAbort = () => ac.abort();
      o.signal?.addEventListener('abort', onAbort, { once: true });
      if (o.signal?.aborted) ac.abort();
      try {
        const asset = sanitizeAsset(await limiter.run(() => media.upload(file, { onProgress: o.onProgress, signal: ac.signal }), ac.signal));
        if (asset) return { ok: true, src: asset.url, asset };
      } catch (e) {
        const code = ac.signal.aborted ? 'aborted' : mediaErrorCode(e);
        if (code === 'aborted') return { ok: false, error: 'uploadErrAborted', message: t('uploadErrAborted', params) };
        if (code === 'unsupported_type') return { ok: false, error: 'uploadErrType', message: t('uploadErrType', params) };
        if (code === 'too_large') return { ok: false, error: 'uploadErrSize', message: t('uploadErrSize', params) };
        if (code === 'unauthorized' || code === 'forbidden') return { ok: false, error: 'uploadErrFailed', message: t('mediaErrAuth') };
        if (code === 'network') return { ok: false, error: 'uploadErrFailed', message: t('mediaErrNetwork') };
      } finally {
        inflight.delete(ac);
        o.signal?.removeEventListener('abort', onAbort);
      }
      return { ok: false, error: 'uploadErrFailed', message: t('uploadErrFailed', params) };
    }
    try {
      const src = safeImgSrc(await (options.imageUploader ?? readAsDataUrl)(file));
      if (src) return { ok: true, src };
    } catch { /* fall through to the generic failure */ }
    return { ok: false, error: 'uploadErrFailed', message: t('uploadErrFailed', params) };
  }

  /** Upload `files[i]` into the (already inserted) image block `blocks[i]`. */
  function uploadInto(blocks: Block[], files: File[]) {
    if (!files.length) return;
    blocks.forEach((b) => uploading.add(b.id));
    deps.rerenderCanvas();
    const errors: string[] = [];
    Promise.all(files.map(async (f, i) => {
      const res = await uploadFile(f);
      uploading.delete(blocks[i].id);
      if (res.ok) store.change((d) => {
        const loc = findBlock(d, blocks[i].id);
        if (loc && loc.block.type === 'image') {
          loc.block.src = res.src;
          loc.block.alt = f.name.replace(/\.[^.]+$/, '');
          const aid = cleanAssetId(res.asset?.id);
          if (aid) loc.block.assetId = aid; else delete loc.block.assetId;
        }
      }, { label: { key: 'histUploadImage' } });
      else errors.push(res.message);
    })).then(() => { if (errors.length) { deps.rerenderCanvas(); deps.showNotice(errors); } });
  }

  return { uploading, get maxImageBytes() { return maxBytes(); }, uploadFile, uploadInto, destroy: () => { for (const ac of inflight) ac.abort(); inflight.clear(); } };
}
export type ImageUpload = ReturnType<typeof createImageUpload>;

import { findBlock } from '../core/ops.js';
import { safeImgSrc } from '../core/safe.js';
import type { Block } from '../core/types.js';
import { formatBytes, resolveMaxBytes, validateImageFile, type UploadResult } from './upload.js';
import type { EditorCtx } from './context.js';

const readAsDataUrl = (f: File) =>
  new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });

/** Image upload flow (validation + `imageUploader` / data URL), shared by the properties panel and OS file drops. Pure checks live in upload.ts. */
export function createImageUpload(ctx: EditorCtx, deps: { rerenderCanvas(): void; showNotice(msgs: string[]): void }) {
  const { store, options, t } = ctx;
  /** Image block ids with an upload in flight (the canvas shows a spinner placeholder for them). */
  const uploading = new Set<string>();
  const maxImageBytes = resolveMaxBytes(options.maxImageBytes);

  /** Validate, upload (uploader errors / rejections are caught) and normalise to a result with a localized message. */
  async function uploadFile(file: File): Promise<UploadResult> {
    const params = { name: file.name, max: formatBytes(maxImageBytes) };
    const bad = validateImageFile(file, maxImageBytes);
    if (bad) return { ok: false, error: bad, message: t(bad, params) };
    try {
      // A URL the renderer would drop (javascript:, svg data URL, ...) counts as a failed upload, not an empty image.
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
        if (loc && loc.block.type === 'image') { loc.block.src = res.src; loc.block.alt = f.name.replace(/\.[^.]+$/, ''); }
      }, { label: { key: 'histUploadImage' } });
      else errors.push(res.message);
    })).then(() => { if (errors.length) { deps.rerenderCanvas(); deps.showNotice(errors); } });
  }

  return { uploading, maxImageBytes, uploadFile, uploadInto };
}
export type ImageUpload = ReturnType<typeof createImageUpload>;

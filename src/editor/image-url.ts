import type { CompiledBlock } from '../core/blocks/custom-types.js';
import type { CustomBlock } from '../core/types.js';
// Whether the browser can load an image URL (the editor's part of core/image-url.ts: a typed URL that does not load
// gets a message under the field and a note on the canvas instead of an empty block).

/**
 * 'ok', 'error' (not found, not an image, e.g. a web page, or blocked) or 'timeout'. Uses an `<img>` like the canvas and
 * the mail client (no CORS needed); never throws.
 */
export function probeImage(src: string, timeoutMs = 10_000): Promise<'ok' | 'error' | 'timeout'> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') { resolve('timeout'); return; }
    const img = new Image();
    const done = (r: 'ok' | 'error' | 'timeout') => { clearTimeout(timer); img.onload = img.onerror = null; resolve(r); };
    const timer = setTimeout(() => done('timeout'), timeoutMs);
    img.onload = () => done(img.naturalWidth > 0 ? 'ok' : 'error');
    img.onerror = () => done('error');
    img.referrerPolicy = 'no-referrer';
    img.src = src;
  });
}

/**
 * Top-level `url` attributes of a plugin block whose stored value the definition drops (`javascript:`, not a URL):
 * key -> what was stored. The block then renders without it (an image without `src` is left out), so the canvas and
 * the panel say so instead of showing nothing (PR #140 review M3; fields with `image: true` get the full checks).
 */
export function droppedUrls(def: CompiledBlock, b: CustomBlock): Record<string, string> {
  const raw: Record<string, unknown> = b.attrs;
  const out: Record<string, string> = {};
  let norm: Record<string, unknown> | null = null;
  for (const [key, spec] of Object.entries(def.attributes)) {
    if (spec.type !== 'url') continue;
    const v = raw[key];
    if (typeof v !== 'string' || !v.trim() || v.trim() === (spec.default ?? '')) continue;
    norm ??= def.attrs(b);
    if (norm[key] !== v.trim()) out[key] = v;
  }
  return out;
}

/**
 * URLs typed into a plugin's `url` field that the definition dropped on write (the store only keeps the default):
 * block id -> key -> what was typed. Set by the panel, read by the canvas to show the note until the value changes.
 */
const typedDropped = new WeakMap<object, Map<string, Record<string, string>>>();
export function rememberDropped(store: object, blockId: string, key: string, typed: string | null): void {
  let m = typedDropped.get(store);
  if (!m) { m = new Map(); typedDropped.set(store, m); }
  const rec = Object.fromEntries(Object.entries(m.get(blockId) ?? {}).filter(([k]) => k !== key));
  if (typed) rec[key] = typed;
  if (Object.keys(rec).length) m.set(blockId, rec); else m.delete(blockId);
}
/** `droppedUrls` + what the panel saw dropped on write (while the stored value is still the default). */
export function blockDroppedUrls(store: object, def: CompiledBlock, b: CustomBlock): Record<string, string> {
  const out = droppedUrls(def, b);
  const typed = typedDropped.get(store)?.get(b.id);
  if (typed) {
    const norm = def.attrs(b);
    for (const [k, v] of Object.entries(typed)) {
      const spec = def.attributes[k] as (typeof def.attributes)[string] | undefined;
      if (spec?.type === 'url' && (norm[k] === '' || norm[k] === (spec.default ?? ''))) out[k] ??= v;
    }
  }
  return out;
}
/** What was typed into a plugin `url` field and dropped, if the panel saw it (null otherwise). */
export function typedDroppedOf(store: object, blockId: string, key: string): string | null {
  return typedDropped.get(store)?.get(blockId)?.[key] ?? null;
}

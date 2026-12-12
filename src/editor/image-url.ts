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

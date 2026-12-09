/**
 * Demo-only MediaAdapter backed by IndexedDB: images survive a reload of the GitHub Pages demo (no server). Images are
 * stored as data URLs, so exported emails embed them as base64 (fine for a demo; use a real storage, e.g.
 * examples/media-s3-presigned.js, for sending). Also an example of the MediaAdapter contract: newest first, name
 * search, offset cursor, progress while reading the file, AbortSignal, delete and alt updates.
 */
import { MediaError, type MediaAdapter, type MediaAsset } from '../src';

const DB = 'mailcraft-demo-media';
const STORE = 'assets';

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
const aborted = () => new MediaError('aborted');

function readWithProgress(file: File, onProgress?: (l: number, t: number) => void, signal?: AbortSignal): Promise<string> {
  return new Promise((res, rej) => {
    if (signal?.aborted) { rej(aborted()); return; }
    const r = new FileReader();
    const onAbort = () => { r.abort(); rej(aborted()); };
    signal?.addEventListener('abort', onAbort, { once: true });
    r.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded, e.total); };
    r.onload = () => { signal?.removeEventListener('abort', onAbort); onProgress?.(file.size, file.size); res(String(r.result)); };
    r.onerror = () => { signal?.removeEventListener('abort', onAbort); rej(new MediaError('failed')); };
    r.readAsDataURL(file);
  });
}
function measure(url: string): Promise<{ width?: number; height?: number }> {
  return new Promise((res) => { const i = new Image(); i.onload = () => res({ width: i.naturalWidth, height: i.naturalHeight }); i.onerror = () => res({}); i.src = url; });
}

/** A few generated PNG tiles so the library is not empty on the first visit. */
function seed(): MediaAsset[] {
  const tiles: [string, string, string][] = [['Autumn hero', '#7c2d12', '#f59e0b'], ['Product shot', '#0f766e', '#99f6e4'], ['Team photo', '#1e3a8a', '#93c5fd'], ['Banner — sale', '#9d174d', '#fbcfe8'], ['Logo mark', '#111827', '#e5e7eb'], ['Newsletter header', '#4c1d95', '#c4b5fd']];
  const now = Date.now();
  return tiles.map(([name, a, b], i) => {
    const c = document.createElement('canvas');
    c.width = 600; c.height = i === 4 ? 600 : 360;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, c.width, c.height); grad.addColorStop(0, a); grad.addColorStop(1, b);
    g.fillStyle = grad; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(255,255,255,.92)'; g.font = '600 40px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(name, c.width / 2, c.height / 2 + 14);
    const url = c.toDataURL('image/png');
    return { id: `seed-${i}`, url, name: `${name.toLowerCase().replace(/\W+/g, '-')}.png`, width: c.width, height: c.height, size: Math.round((url.length * 3) / 4), type: 'image/png', alt: '', createdAt: new Date(now - i * 60_000).toISOString() };
  });
}

export function createIndexedDbMediaAdapter(): MediaAdapter {
  const dbp = openDb().then(async (db) => {
    const n = await tx(db, 'readonly', (s) => s.count());
    if (!n) for (const a of seed()) await tx(db, 'readwrite', (s) => s.put(a));
    return db;
  });
  return {
    async list({ cursor, query, limit = 30, signal }) {
      const db = await dbp;
      if (signal?.aborted) throw aborted();
      const all = (await tx<MediaAsset[]>(db, 'readonly', (s) => s.getAll())).sort((x, y) => (y.createdAt ?? '').localeCompare(x.createdAt ?? ''));
      const q = (query ?? '').toLowerCase();
      const hits = q ? all.filter((a) => a.name.toLowerCase().includes(q)) : all;
      const start = Number(cursor) || 0;
      const end = start + limit;
      return { items: hits.slice(start, end), nextCursor: end < hits.length ? String(end) : null };
    },
    async upload(file, { onProgress, signal } = {}) {
      const url = await readWithProgress(file, onProgress, signal);
      const size = await measure(url);
      if (signal?.aborted) throw aborted();
      const asset: MediaAsset = { id: `idb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, url, name: file.name, size: file.size, type: file.type, createdAt: new Date().toISOString(), ...size };
      await tx(await dbp, 'readwrite', (s) => s.put(asset));
      return asset;
    },
    async delete(id) { await tx(await dbp, 'readwrite', (s) => s.delete(id)); },
    async update(id, patch) {
      const db = await dbp;
      const a = await tx<MediaAsset | undefined>(db, 'readonly', (s) => s.get(id));
      if (!a) throw new MediaError('not_found');
      if (typeof patch.alt === 'string') a.alt = patch.alt;
      await tx(db, 'readwrite', (s) => s.put(a));
      return a;
    },
  };
}

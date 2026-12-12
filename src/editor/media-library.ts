/**
 * The Media Library dialog (ROADMAP 5-1). Opened from the image block's properties ("Choose from library") and from the
 * empty image placeholder on the canvas, only when the host passed `EditorOptions.media` (media.ts).
 *
 *  ┌ dialog (role=dialog, aria-modal; a bottom sheet at <= layout.breakpoints.sheet) ──────────────────────┐
 *  │ Media library   [search……………]                                     [Upload]  [×]                  │
 *  │ ┌ grid (role=listbox, roving focus) ───────────────────────┐ ┌ details ───────────────────────┐ │
 *  │ │ (upload tiles: progressbar + cancel)                      │ │ preview, name, size              │ │
 *  │ │ [img][img][img][img]   thumbnails: loading=lazy           │ │ Alt text [……………]                │ │
 *  │ │ …  sentinel -> next page (IntersectionObserver) / [Load more] │ [Use image]  [Delete]            │ │
 *  │ └───────────────────────────────────────────────────────────┘ └──────────────────────────────────┘ │
 *  └ Arrows move · Enter uses the image · Esc closes ──────────────────────────────────────────────────────┘
 *
 * Security: everything from the adapter goes through `sanitizeAsset` (ids / names capped, URLs via `safeImgSrc`);
 * names are rendered with textContent only (`h()` never parses strings as HTML); uploads use the editor's one validated
 * upload path (type / size checks before the adapter runs).
 */
import { keepsField } from './locks.js';
import { findBlock } from '../core/ops.js';
import type { Design } from '../core/types.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { formatBytes } from './upload.js';
import { cleanAssetId, mediaErrorCode, sanitizeList, type MediaAsset, type MediaErrorCode } from './media.js';
import type { ImageUpload } from './image-upload.js';
import type { EditorCtx } from './context.js';

const PAGE = 30;
const SEARCH_DEBOUNCE_MS = 250;
const SHEET_DEFAULT = 600;

export interface MediaLibraryDeps {
  upload: Pick<ImageUpload, 'uploadFile'>;
  announce(msg: string): void;
  /** Visible notice (uploads that finish or fail after the dialog was closed). */
  showNotice?(msgs: string[], kind?: 'error' | 'info'): void;
  /** The host's `layout.breakpoints.sheet` (0 = never a sheet). */
  sheetBreakpoint?(): number;
  /** Opens the image editor on asset `src` for block `id` (the result becomes a new asset). */
  editImage?: (id: string, src: string, name?: string) => void;
  canEditImage?: (src: string) => boolean;
}

/** `widthPercent` that shows an image of `naturalWidth` px at its natural size in a column of `columnPx` (never upscaled). */
export function fitWidthPercent(naturalWidth: number | undefined, columnPx: number): number {
  if (!naturalWidth || !(columnPx > 0) || naturalWidth >= columnPx) return 100;
  return Math.max(5, Math.min(100, Math.round((naturalWidth / columnPx) * 100)));
}

/** Content width (px) of the column holding block `id`. */
export function columnWidthOf(d: Design, id: string): number {
  const loc = findBlock(d, id);
  if (!loc) return d.body.contentWidth;
  const sum = loc.row.ratios.reduce((a, b) => a + b, 0) || 1;
  const i = Math.max(0, loc.row.columns.indexOf(loc.column));
  return (d.body.contentWidth * (loc.row.ratios[i] ?? 1)) / sum;
}

/** Magnifier (not in the shared icon set). */
function searchIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'mc-ico' })) svg.setAttribute(k, v);
  const c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', '11'); c.setAttribute('cy', '11'); c.setAttribute('r', '6.5');
  const l = document.createElementNS(ns, 'path'); l.setAttribute('d', 'M16 16l4.5 4.5');
  svg.append(c, l);
  return svg;
}

const errKey = (c: MediaErrorCode): 'mediaErrAuth' | 'mediaErrNetwork' | 'mediaErrList' => (c === 'unauthorized' || c === 'forbidden' ? 'mediaErrAuth' : c === 'network' ? 'mediaErrNetwork' : 'mediaErrList');

export function createMediaLibrary(ctx: EditorCtx, deps: MediaLibraryDeps) {
  const { store } = ctx;
  const { root } = ctx.dom;
  const t = (k: Parameters<EditorCtx['t']>[0], p?: Record<string, string | number>) => ctx.t(k, p);
  let seq = 0;

  // ---- state (reset on every open) ----
  let el: HTMLElement | null = null;
  let opener: HTMLElement | null = null;
  let inerted: HTMLElement[] = [];
  let blockId = '';
  let items: MediaAsset[] = [];
  let cursor: string | null = null;
  let done = false;
  let loading = false;
  let error: MediaErrorCode | null = null;
  let query = '';
  let selected: string | null = null;
  let confirming = false;
  let listAbort: AbortController | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let io: IntersectionObserver | null = null;
  const uploads = new Map<string, { ac: AbortController; tile: HTMLElement }>();
  /** Failed upload tiles, kept (also across close / reopen) until dismissed. */
  const failed = new Set<HTMLElement>();
  let destroyed = false;
  let uid = '';

  // ---- elements (built on open) ----
  let grid!: HTMLElement;
  let stateEl!: HTMLElement;
  let moreBtn!: HTMLButtonElement;
  let sentinel!: HTMLElement;
  let uploadsEl!: HTMLElement;
  let detail!: HTMLElement;
  let scroller!: HTMLElement;
  let search!: HTMLInputElement;
  let fileInput!: HTMLInputElement;

  const adapter = () => ctx.options.media;
  const isSheet = () => {
    const bp = deps.sheetBreakpoint ? deps.sheetBreakpoint() : SHEET_DEFAULT;
    if (!(bp > 0)) return false;
    const w = root.clientWidth || window.innerWidth || 0;
    return (w > 0 && w <= bp) || (window.innerWidth > 0 && window.innerWidth <= bp);
  };
  /** Image blocks showing asset `a`: by `assetId` (F12), or by URL for blocks from before assetId / typed URLs. */
  const usedCount = (a: MediaAsset) => store.design.rows.reduce((n, r) => n + r.columns.reduce((m, c) => m + c.blocks.filter((b) => b.type === 'image' && ((!!b.assetId && b.assetId === cleanAssetId(a.id)) || b.src === a.url)).length, 0), 0);
  const optId = (i: number) => `${uid}-o${i}`;

  // ---------------------------------------------------------------- loading
  async function load(reset: boolean) {
    const a = adapter();
    if (!a || !el) return;
    if (reset) { items = []; cursor = null; done = false; error = null; selected = null; }
    if (done || (loading && !reset)) return;
    listAbort?.abort();
    const ac = new AbortController();
    listAbort = ac;
    loading = true;
    error = null;
    renderGrid();
    try {
      const page = sanitizeList(await a.list({ cursor: cursor ?? undefined, query, type: 'image', limit: PAGE, signal: ac.signal }));
      if (ac.signal.aborted || listAbort !== ac) return;
      const seen = new Set(items.map((x) => x.id));
      items = items.concat(page.items.filter((x) => !seen.has(x.id)));
      cursor = page.nextCursor ?? null;
      done = !cursor;
      loading = false;
      renderGrid();
      if (reset) deps.announce(items.length ? t('mediaCount', { n: items.length }) : query ? t('mediaNoResults', { q: query }) : t('mediaEmpty'));
    } catch (e) {
      if (ac.signal.aborted || listAbort !== ac) return;
      loading = false;
      error = mediaErrorCode(e);
      renderGrid();
      deps.announce(t(errKey(error)));
    }
  }
  const loadMore = () => { if (!loading && !done && !error) void load(false); };

  // ---------------------------------------------------------------- rendering
  function option(a: MediaAsset, i: number): HTMLElement {
    const on = a.id === selected;
    const img = h('img', { src: a.thumbUrl ?? a.url, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false', referrerpolicy: 'no-referrer' });
    return h('div', {
      class: 'mc-ml-item' + (on ? ' on' : ''), role: 'option', id: optId(i), 'aria-selected': String(on), tabindex: '-1', 'data-media-id': a.id,
      title: a.name,
      'on:click': () => select(a.id, true),
      'on:dblclick': () => use(a.id),
    }, h('span', { class: 'mc-ml-thumb' }, img), h('span', { class: 'mc-ml-name' }, a.name));
  }

  /** Re-render the grid; keyboard focus stays on the same item (or the grid) when it had it. */
  function renderGrid() {
    if (!el) return;
    const focusedId = (document.activeElement as HTMLElement | null)?.closest?.('.mc-ml-item')?.getAttribute('data-media-id') ?? null;
    grid.replaceChildren(...items.map(option));
    const roving = items.findIndex((x) => x.id === (focusedId ?? selected));
    const opts = Array.from(grid.children) as HTMLElement[];
    (opts[roving >= 0 ? roving : 0])?.setAttribute('tabindex', '0');
    if (focusedId) grid.querySelector<HTMLElement>(`.mc-ml-item[tabindex="0"]`)?.focus({ preventScroll: true });
    grid.hidden = items.length === 0;
    // state line: loading / error (+ retry) / empty / no results
    if (loading) stateEl.replaceChildren(h('span', { class: 'mc-spin', 'aria-hidden': 'true' }), h('span', {}, t('mediaLoading')));
    else if (error) stateEl.replaceChildren(icon('warn', 16), h('span', {}, t(errKey(error))), h('button', { type: 'button', class: 'mc-ml-btn', 'data-ml': 'retry', 'on:click': () => void load(items.length === 0) }, t('mediaRetry')));
    // "No images yet" would contradict an upload in progress (the tile above): it waits until the uploads are done
    else if (!items.length && (query || !uploads.size)) stateEl.replaceChildren(h('span', {}, query ? t('mediaNoResults', { q: query }) : t('mediaEmpty')));
    else stateEl.replaceChildren();
    stateEl.hidden = !stateEl.childNodes.length;
    moreBtn.hidden = done || loading || !!error || !items.length;
    renderDetail();
  }

  function renderDetail() {
    if (!el) return;
    const a = items.find((x) => x.id === selected);
    if (!a) { detail.replaceChildren(h('p', { class: 'mc-ml-muted' }, t('mediaNoSelection'))); confirming = false; return; }
    const altId = `${uid}-alt`;
    const hintId = `${uid}-alt-hint`;
    const prevAlt = (detail.querySelector<HTMLInputElement>('[data-ml="alt"]')?.dataset.for === a.id) ? detail.querySelector<HTMLInputElement>('[data-ml="alt"]')!.value : (a.alt ?? '');
    const alt = h('input', { type: 'text', id: altId, class: 'mc-ml-input', 'data-ml': 'alt', 'data-for': a.id, value: prevAlt, 'aria-describedby': hintId, maxlength: '1000' }) as HTMLInputElement;
    alt.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); use(a.id); } });
    const meta = [a.width && a.height ? t('mediaDims', { w: a.width, h: a.height }) : '', a.size ? formatBytes(a.size) : ''].filter(Boolean).join(' · ');
    const actions = h('div', { class: 'mc-ml-actions' },
      h('button', { type: 'button', class: 'mc-ml-btn mc-ml-primary', 'data-ml': 'use', 'on:click': () => use(a.id) }, t('mediaUse')));
    const editImage = deps.editImage;
    if (editImage && deps.canEditImage?.(a.url)) actions.append(h('button', { type: 'button', class: 'mc-ml-btn', 'data-ml': 'edit', 'on:click': () => { const id = blockId; close(false); editImage(id, a.url, a.name); } }, icon('crop', 14), h('span', {}, t('ieEdit'))));
    if (adapter()?.delete) actions.append(h('button', { type: 'button', class: 'mc-ml-btn mc-ml-danger', 'data-ml': 'delete', 'on:click': () => { confirming = true; renderDetail(); detail.querySelector<HTMLElement>('[data-ml="delete-yes"]')?.focus(); } }, t('mediaDelete')));
    const parts: (HTMLElement | null)[] = [
      h('div', { class: 'mc-ml-preview' }, h('img', { src: a.url, alt: '', decoding: 'async', referrerpolicy: 'no-referrer' })),
      h('p', { class: 'mc-ml-dname' }, a.name),
      meta ? h('p', { class: 'mc-ml-muted' }, meta) : null,
      h('label', { class: 'mc-ml-label', for: altId }, t('mediaAlt')), alt,
      h('p', { class: 'mc-ml-muted mc-ml-hint', id: hintId }, t('mediaAltHint')),
      actions,
    ];
    if (confirming) {
      const n = usedCount(a);
      parts.push(h('div', { class: 'mc-ml-confirm', role: 'group', 'aria-label': t('mediaDelete') },
        h('p', {}, t('mediaDeleteConfirm', { name: a.name })),
        n ? h('p', { class: 'mc-ml-muted' }, t('mediaDeleteInUse')) : '',
        h('div', { class: 'mc-ml-actions' },
          h('button', { type: 'button', class: 'mc-ml-btn mc-ml-danger', 'data-ml': 'delete-yes', 'on:click': () => void remove(a.id) }, t('mediaDelete')),
          h('button', { type: 'button', class: 'mc-ml-btn', 'data-ml': 'delete-no', 'on:click': () => { confirming = false; renderDetail(); detail.querySelector<HTMLElement>('[data-ml="delete"]')?.focus(); } }, t('mediaDeleteKeep')))));
    }
    detail.replaceChildren(...parts.filter((n): n is HTMLElement => !!n));
  }

  // ---------------------------------------------------------------- selection / use / delete
  function select(id: string, focus: boolean) {
    if (selected !== id) confirming = false;
    selected = id;
    const i = items.findIndex((x) => x.id === id);
    for (const o of Array.from(grid.children) as HTMLElement[]) {
      const on = o.dataset.mediaId === id;
      o.classList.toggle('on', on);
      o.setAttribute('aria-selected', String(on));
      o.setAttribute('tabindex', on ? '0' : '-1');
    }
    const o = grid.children[i] as HTMLElement | undefined;
    if (focus && o) { o.focus({ preventScroll: true }); keepVisible(o); }
    renderDetail();
  }

  function keepVisible(o: HTMLElement) {
    const r = o.getBoundingClientRect(), s = scroller.getBoundingClientRect();
    if (r.top < s.top) scroller.scrollTop -= s.top - r.top + 8;
    else if (r.bottom > s.bottom) scroller.scrollTop += r.bottom - s.bottom + 8;
  }

  /** Put the asset into the image block (src, alt, a natural width when smaller than the column), one undo step. */
  function use(id: string) {
    const a = items.find((x) => x.id === id);
    if (!a) return;
    const altInput = detail.querySelector<HTMLInputElement>('[data-ml="alt"]');
    const alt = (altInput && altInput.dataset.for === a.id ? altInput.value : a.alt ?? '').trim();
    const target = blockId;
    if (!findBlock(store.design, target)) { close(); return; }
    const width = fitWidthPercent(a.width, columnWidthOf(store.design, target));
    const keepWidth = keepsField(ctx, target, 'widthPercent'); // a content lock keeps the layout
    const ok = store.change((d) => {
      const loc = findBlock(d, target);
      if (!loc || loc.block.type !== 'image') return;
      loc.block.src = a.url;
      loc.block.alt = alt;
      const aid = cleanAssetId(a.id);
      if (aid) loc.block.assetId = aid; else delete loc.block.assetId;
      if (a.width && !keepWidth) loc.block.widthPercent = width;
    }, { label: { key: 'histChooseImage' } });
    if (!ok) { close(); return; } // a lock refused it (the store told why): no alt written to the host, no "inserted"
    const up = adapter()?.update;
    if (up && alt !== (a.alt ?? '')) { a.alt = alt; up.call(adapter(), a.id, { alt }).catch(() => { /* best effort: the block already has the alt */ }); }
    deps.announce(t('mediaInserted', { name: a.name }));
    close();
  }

  async function remove(id: string) {
    const a = items.find((x) => x.id === id);
    const del = adapter()?.delete;
    if (!a || !del) return;
    try {
      await del.call(adapter(), id);
    } catch (e) {
      const c = mediaErrorCode(e);
      deps.announce(c === 'unauthorized' || c === 'forbidden' ? t('mediaErrAuth') : t('mediaErrDelete'));
      confirming = false;
      renderDetail();
      detail.querySelector<HTMLElement>('[data-ml="delete"]')?.focus();
      return;
    }
    if (!el) return;
    const i = items.findIndex((x) => x.id === id);
    items.splice(i, 1);
    confirming = false;
    selected = items[Math.min(i, items.length - 1)]?.id ?? null;
    renderGrid();
    deps.announce(t('mediaDeleted', { name: a.name }));
    const next = grid.querySelector<HTMLElement>('.mc-ml-item[aria-selected="true"]') ?? search;
    next.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- uploads
  function startUploads(files: File[]) {
    for (const f of files) void uploadOne(f);
  }
  async function uploadOne(file: File) {
    const key = `${uid}-u${++seq}`;
    const ac = new AbortController();
    const bar = h('span', { class: 'mc-ml-bar' });
    const prog = h('span', { class: 'mc-ml-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-label': t('mediaUploadingName', { name: file.name }) }, bar);
    const cancel = h('button', { type: 'button', class: 'mc-ml-x', 'data-ml': 'cancel-upload', 'aria-label': t('mediaCancelUpload', { name: file.name }), title: t('mediaCancelUpload', { name: file.name }), 'on:click': () => ac.abort() }, '×');
    const tile = h('div', { class: 'mc-ml-up', role: 'listitem', 'data-upload': key }, h('span', { class: 'mc-ml-up-name' }, file.name), prog, cancel);
    uploads.set(key, { ac, tile });
    uploadsEl.append(tile);
    uploadsEl.hidden = false;
    renderGrid(); // hides the empty-library message while this uploads
    let pct = 0;
    const res = await deps.upload.uploadFile(file, {
      signal: ac.signal,
      onProgress: (loaded, total) => {
        const p = total > 0 ? Math.max(pct, Math.min(100, Math.round((loaded / total) * 100))) : pct;
        if (p === pct) return;
        pct = p;
        bar.style.width = `${p}%`;
        prog.setAttribute('aria-valuenow', String(p));
      },
    });
    uploads.delete(key);
    if (destroyed) return; // an adapter that ignored the abort, finishing after destroy()
    const hadFocus = tile.contains(document.activeElement);
    if (!el || !tile.isConnected) {
      // Finished after the dialog was closed (uploads keep running, see close()): tell the user, quietly for a cancel.
      tile.remove();
      if (res.ok && res.asset) background(t('mediaUploadedBackground', { name: res.asset.name }), false);
      else if (!res.ok && res.error !== 'uploadErrAborted') {
        markFailed(tile, res.message); // shown again when the library is reopened, until dismissed
        background(res.message, true);
      }
      return;
    }
    if (res.ok && res.asset) {
      tile.remove();
      uploadsEl.hidden = !uploadsEl.children.length;
      if (!items.some((x) => x.id === res.asset!.id)) items.unshift(res.asset);
      selected = res.asset.id;
      error = null;
      renderGrid();
      deps.announce(t('mediaUploaded', { name: res.asset.name }));
      const o = grid.querySelector<HTMLElement>('.mc-ml-item[aria-selected="true"]');
      if (o && (hadFocus || !el.contains(document.activeElement))) o.focus({ preventScroll: true });
      return;
    }
    if (!res.ok && res.error === 'uploadErrAborted') {
      tile.remove();
      uploadsEl.hidden = !uploadsEl.children.length;
      renderGrid();
      deps.announce(res.message);
      if (hadFocus) fileBtn().focus({ preventScroll: true });
      return;
    }
    // failed: keep the tile with the message (dismissable)
    const msg = res.ok ? t('uploadErrFailed', { name: file.name }) : res.message;
    markFailed(tile, msg);
    renderGrid();
    deps.announce(msg);
    if (hadFocus) tile.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }
  /** Turn an upload tile into a dismissable error tile, kept across close / reopen until dismissed. */
  function markFailed(tile: HTMLElement, msg: string) {
    failed.add(tile);
    tile.classList.add('mc-ml-up-err');
    tile.replaceChildren(icon('warn', 14), h('span', { class: 'mc-ml-up-name' }, msg),
      h('button', { type: 'button', class: 'mc-ml-x', 'data-ml': 'dismiss', 'aria-label': t('mediaClose'), title: t('mediaClose'), 'on:click': () => {
        failed.delete(tile);
        tile.remove();
        if (!el) return;
        uploadsEl.hidden = !uploadsEl.children.length;
        renderGrid();
        fileBtn().focus({ preventScroll: true });
      } }, '×'));
  }
  /** Results of background uploads that finish close together share one notice (it would replace itself otherwise). */
  const bgMsgs: string[] = [];
  let bgError = false;
  let bgTimer: ReturnType<typeof setTimeout> | undefined;
  function background(msg: string, isError: boolean) {
    bgMsgs.push(msg);
    bgError ||= isError; // any failure in the batch: shown as an error notice (successes listed with it)
    // One channel for screen readers: the notice is itself a live region (status / alert); announce only without it.
    if (!deps.showNotice) deps.announce(msg);
    clearTimeout(bgTimer);
    bgTimer = setTimeout(() => { deps.showNotice?.(bgMsgs.splice(0), bgError ? 'error' : 'info'); bgError = false; }, 300);
  }
  const fileBtn = () => el!.querySelector<HTMLElement>('[data-ml="upload"]')!;

  // ---------------------------------------------------------------- keyboard
  /** Options per grid row, from the layout (jsdom has none: 4). */
  function columns(): number {
    const opts = Array.from(grid.children) as HTMLElement[];
    if (!opts.length) return 1;
    const r0 = opts[0].getBoundingClientRect();
    if (!r0.height) return 4;
    const n = opts.findIndex((o) => o.getBoundingClientRect().top > r0.top + 1);
    return n > 0 ? n : opts.length;
  }
  function onGridKey(e: KeyboardEvent) {
    const cur = (e.target as HTMLElement).closest<HTMLElement>('.mc-ml-item');
    if (!cur) return;
    const i = items.findIndex((x) => x.id === cur.dataset.mediaId);
    const cols = columns();
    let j = -1;
    switch (e.key) {
      case 'ArrowRight': j = i + 1; break;
      case 'ArrowLeft': j = i - 1; break;
      case 'ArrowDown': j = i + cols; break;
      case 'ArrowUp': j = i - cols; break;
      case 'Home': j = 0; break;
      case 'End': j = items.length - 1; break;
      case 'Enter': e.preventDefault(); use(items[i].id); return;
      case ' ': e.preventDefault(); select(items[i].id, true); return;
      default: return;
    }
    e.preventDefault();
    if (e.key === 'ArrowDown' && j >= items.length && !done) { loadMore(); j = items.length - 1; }
    j = Math.max(0, Math.min(items.length - 1, j));
    if (items[j]) select(items[j].id, true);
  }

  const FOCUSABLE = 'button:not(:disabled):not([hidden]), input:not(:disabled), [tabindex="0"]';
  function onKeydown(e: KeyboardEvent) {
    e.stopPropagation(); // the editor's shortcuts never act behind the dialog
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      if (confirming) { confirming = false; renderDetail(); detail.querySelector<HTMLElement>('[data-ml="delete"]')?.focus(); return; }
      close();
      return;
    }
    if (e.key === 'Tab' && el) {
      const list = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => !n.closest('[hidden]'));
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0].focus(); }
    }
  }
  const onFocusIn = (e: FocusEvent) => {
    if (!el) return;
    const tgt = e.target as Node;
    if (root.contains(tgt) && !el.contains(tgt)) search.focus({ preventScroll: true });
  };
  const onResize = () => { el?.classList.toggle('mc-ml-sheet', isSheet()); };

  // ---------------------------------------------------------------- open / close
  function build(): HTMLElement {
    uid = `mc-ml-${++seq}`;
    const titleId = `${uid}-title`;
    const hintId = `${uid}-keys`;
    search = h('input', { type: 'search', class: 'mc-ml-input mc-ml-search', placeholder: t('mediaSearch'), 'aria-label': t('mediaSearch'), 'data-ml': 'search', autocomplete: 'off', spellcheck: 'false', maxlength: '200', enterkeyhint: 'search' }) as HTMLInputElement;
    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { query = search.value.trim().slice(0, 200); void load(true); }, SEARCH_DEBOUNCE_MS);
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); select(selected ?? items[0].id, true); }
    });
    fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' }) as HTMLInputElement;
    fileInput.addEventListener('change', () => { const fs = Array.from(fileInput.files ?? []); fileInput.value = ''; startUploads(fs); });
    grid = h('div', { class: 'mc-ml-grid', role: 'listbox', 'aria-label': t('mediaGrid'), 'aria-describedby': hintId, 'on:keydown': onGridKey });
    stateEl = h('div', { class: 'mc-ml-state' });
    moreBtn = h('button', { type: 'button', class: 'mc-ml-btn mc-ml-more', 'data-ml': 'more', 'on:click': loadMore }, t('mediaLoadMore')) as HTMLButtonElement;
    sentinel = h('div', { class: 'mc-ml-sentinel', 'aria-hidden': 'true' });
    uploadsEl = h('div', { class: 'mc-ml-uploads', role: 'list', 'aria-label': t('mediaUpload'), hidden: true });
    // uploads still running from an earlier opening (they continue in the background, see close())
    for (const u of uploads.values()) uploadsEl.append(u.tile);
    for (const tile of failed) uploadsEl.append(tile); // failures (also from while closed) stay until dismissed
    uploadsEl.hidden = !uploadsEl.children.length;
    const dropHint = h('div', { class: 'mc-ml-drop', 'aria-hidden': 'true' }, icon('image', 28), h('span', {}, t('mediaDropHint')));
    scroller = h('div', { class: 'mc-ml-scroll' }, uploadsEl, grid, stateEl, moreBtn, sentinel, dropHint);
    detail = h('aside', { class: 'mc-ml-detail', 'aria-label': t('mediaDetails') });
    const dialog = h('div', { class: 'mc-ml', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, 'on:keydown': onKeydown },
      h('div', { class: 'mc-ml-head' },
        h('h2', { class: 'mc-ml-title', id: titleId }, t('mediaLibrary')),
        h('label', { class: 'mc-ml-searchwrap' }, searchIcon(), search),
        h('button', { type: 'button', class: 'mc-ml-btn mc-ml-primary', 'data-ml': 'upload', 'on:click': () => fileInput.click() }, icon('plus', 16), h('span', {}, t('mediaUpload'))),
        fileInput,
        h('button', { type: 'button', class: 'mc-ml-x mc-ml-close', 'data-ml': 'close', 'aria-label': t('mediaClose'), title: t('mediaClose'), 'on:click': () => close() }, '×')),
      h('div', { class: 'mc-ml-body' }, scroller, detail),
      h('p', { class: 'mc-ml-foot', id: hintId }, t('mediaKeysHint')));
    // drag & drop upload anywhere on the dialog (never reaches the canvas drop handling behind it)
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    dialog.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); depth++; dialog.classList.add('mc-ml-dragging'); });
    dialog.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
    dialog.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) dialog.classList.remove('mc-ml-dragging'); });
    dialog.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.stopPropagation();
      depth = 0; dialog.classList.remove('mc-ml-dragging');
      startUploads(Array.from(e.dataTransfer?.files ?? []));
    });
    const backdrop = h('div', { class: 'mc-ml-backdrop', 'on:click': () => close() });
    return h('div', { class: 'mc-ml-layer' + (isSheet() ? ' mc-ml-sheet' : '') }, backdrop, dialog);
  }

  /** Open the library for image block `id` (no-op without `options.media`). */
  function open(id: string) {
    if (!adapter()) return;
    if (el) close(false, false, true);
    const a = document.activeElement as HTMLElement | null;
    opener = a && a !== document.body ? a : null;
    blockId = id;
    query = '';
    items = []; cursor = null; done = false; error = null; selected = null; confirming = false;
    el = build();
    inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('mc-live') && !c.inert);
    for (const c of inerted) c.inert = true;
    root.append(el);
    root.classList.add('mc-ml-open');
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('resize', onResize);
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) loadMore(); }, { root: scroller, rootMargin: '200px' });
      io.observe(sentinel);
    }
    renderGrid();
    search.focus({ preventScroll: true });
    void load(true);
  }

  /**
   * Closing does not cancel uploads (issue #69): they continue in the background, reappear as tiles when the library is
   * opened again, and report through a notice when they finish while it is closed. Cancel is the × on each tile;
   * `destroy` (the editor goes away) aborts them.
   */
  function close(restoreFocus = true, abortUploads = false, reopening = false) {
    if (!el) return;
    clearTimeout(searchTimer);
    listAbort?.abort(); listAbort = null;
    if (abortUploads) { for (const { ac } of uploads.values()) ac.abort(); uploads.clear(); }
    else if (uploads.size && !reopening) {
      const msg = t('mediaUploadsContinue', { n: uploads.size });
      if (deps.showNotice) deps.showNotice([msg], 'info'); // role=status: announced by itself
      else deps.announce(msg);
    }
    io?.disconnect(); io = null;
    document.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('resize', onResize);
    for (const c of inerted) c.inert = false;
    inerted = [];
    el.remove();
    el = null;
    root.classList.remove('mc-ml-open');
    if (!restoreFocus) { opener = null; return; }
    // the panel / canvas re-render after a change, so the opener may be gone: fall back to the image block itself
    const back = opener?.isConnected ? opener : Array.from(ctx.dom.canvas.querySelectorAll<HTMLElement>('.mc-block')).find((b) => b.dataset.id === blockId) ?? root;
    opener = null;
    back.focus({ preventScroll: true });
  }

  return {
    open,
    close: () => close(),
    isOpen: () => !!el,
    /** Available only when the host passed `media`. */
    enabled: () => !!adapter(),
    destroy: () => {
      destroyed = true;
      failed.clear();
      close(false, true);
      clearTimeout(bgTimer);
      for (const { ac } of uploads.values()) ac.abort();
      uploads.clear();
    },
  };
}
export type MediaLibrary = ReturnType<typeof createMediaLibrary>;

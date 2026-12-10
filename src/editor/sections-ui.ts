import { renderHtml } from '../core/render.js';
import { findRow } from '../core/ops.js';
import type { Row } from '../core/types.js';
import type { Actions } from './actions.js';
import type { EditorCtx } from './context.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import type { InserterItem } from './inserter.js';
import { buildPreviewDoc } from './preview.js';
import {
  cleanSectionText, cloneSectionRows, sanitizeDraft, sanitizeSection, sanitizeSectionList, sectionErrorCode,
  SECTION_LIMITS, SectionError, type SavedSection, type SectionErrorCode, type SectionsAdapter,
} from './sections.js';
import { createThumbPool, thumbFrame } from './thumbs.js';

/**
 * Saved sections UI (WordPress patterns for email). Only when the host passed `sections` (a SectionsAdapter).
 *
 *   row properties ── "Save as section…" ──▶ save dialog (name, category, which rows) ──▶ adapter.save ──▶ list
 *   list ──▶ inserter "My sections" (Patterns tab, search) / slash `/name` (inserter items with `rows()`)
 *        └─▶ palette Rows tab "My sections" (insert after the selection, rename, delete)
 *   insert = fresh deep copies (new ids) as ONE undo step "Insert section: X" (actions.insertRowsAt / slash.ts)
 *
 * Thumbnails are the exported HTML of the section (with the email's body settings) in `sandbox=""` iframes (thumbs.ts):
 * inert, never focusable, filled near the viewport and capped (MAX_LIVE_THUMBS; a very large section shows an icon).
 */

export const MAX_SECTION_THUMBS = 24;
/** A rendered section larger than this gets an icon instead of a live thumbnail. */
const MAX_THUMB_DOC = 600_000;
const THUMB_W = 640;
const FOCUSABLE = 'button:not(:disabled):not([hidden]), input:not(:disabled), [tabindex="0"]';
let seq = 0;

const ERR_KEY: Record<SectionErrorCode, 'secErrTooLarge' | 'secErrInvalid' | 'secErrAuth' | 'secErrNetwork' | 'secErrFailed'> = {
  too_large: 'secErrTooLarge', invalid: 'secErrInvalid', unauthorized: 'secErrAuth', forbidden: 'secErrAuth', not_found: 'secErrFailed',
  rate_limited: 'secErrNetwork', network: 'secErrNetwork', aborted: 'secErrFailed', failed: 'secErrFailed',
};
/** Thumbnail documents kept at most (least recently used dropped first). */
const MAX_DOCS = 64;
/** FNV-1a: a short key for the content + settings a thumbnail depends on (not security relevant). */
function hash(s: string): string {
  let x = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193); }
  return (x >>> 0).toString(36) + s.length.toString(36);
}
const KEYWORDS = ['section', 'sections', 'my sections', 'saved', 'pattern', 'reusable', 'セクション', 'マイセクション', '保存', 'パターン', '部品', 'ぶひん'];

/** @internal tests: the number of local edits kept for a load in flight, per editor root. */
export const sectionsPendingEdits = new WeakMap<HTMLElement, () => number>();

export function createSections(ctx: EditorCtx, deps: {
  adapter: () => SectionsAdapter | undefined;
  actions: Pick<Actions, 'insertRowsAt' | 'clickAt'>;
  announce(msg: string): void;
  sheetBreakpoint(): number;
  /** The list changed (loaded / saved / renamed / deleted): re-render what shows it. */
  onChange(): void;
}) {
  const { t, store } = ctx;
  const { root } = ctx.dom;
  let items: SavedSection[] = [];
  let status: 'idle' | 'loading' | 'error' | 'ready' = 'idle';
  let listAbort: AbortController | null = null;
  /** Bumped by every load: an answer from an older load is dropped (a newer one is on its way). */
  let gen = 0;
  /**
   * Local changes (successful save / rename / delete) as list edits. A list answer that arrives later replays the ones
   * made after its request started, so a slow (re)load never brings back a deleted section or hides a just-saved one,
   * and a save during the very first load is merged into the loaded list instead of replacing it.
   */
  const edits: ((list: SavedSection[]) => SavedSection[])[] = [];
  const mutate = (fn: (list: SavedSection[]) => SavedSection[]) => { if (listAbort) edits.push(fn); items = fn(items); };
  /** Fingerprint of each item's rows, computed once per item (thumbnail cache key). */
  const prints = new WeakMap<SavedSection, string>();
  const printOf = (s: SavedSection) => { let v = prints.get(s); if (v === undefined) { v = hash(JSON.stringify(s.rows)); prints.set(s, v); } return v; };
  let palMsg: { text: string; alert: boolean } | null = null;
  let confirmId: string | null = null;
  let renameId: string | null = null;
  let lastGroup: HTMLElement | null = null;
  const docs = new Map<string, string | null>();
  sectionsPendingEdits.set(root, () => edits.length);
  const pool = createThumbPool({ max: MAX_SECTION_THUMBS, frameClass: 'mc-sec-thumb-frame', doc: (th) => docFor(th.dataset.sec ?? '') });

  const enabled = () => !!deps.adapter();
  const errText = (e: unknown) => t(ERR_KEY[sectionErrorCode(e)]);
  const byId = (id: string) => items.find((s) => s.id === id);

  // ---------------------------------------------------------------- list
  /**
   * (Re)load the list. `quiet`: a refresh while a list is shown (My sections opened again): the current items stay until
   * the answer arrives, and a failed refresh keeps them.
   */
  async function load(quiet = false) {
    const a = deps.adapter();
    if (!a) return;
    listAbort?.abort();
    const ac = new AbortController();
    listAbort = ac;
    const my = ++gen;
    const from = edits.length;
    quiet = quiet && status === 'ready';
    if (!quiet) { status = 'loading'; deps.onChange(); }
    try {
      const r = sanitizeSectionList(await a.list({ query: '', signal: ac.signal }));
      if (ac.signal.aborted || my !== gen) return;
      items = edits.slice(from).reduce((list, fn) => fn(list), r.items);
      if (!listAbort || listAbort === ac) edits.length = 0; // no load in flight needs them any more
      status = 'ready';
    } catch {
      if (ac.signal.aborted || my !== gen) return;
      edits.length = 0; // the last load in flight failed: no answer will replay them (the next load starts after them)
      if (quiet) return;
      status = 'error';
    } finally { if (listAbort === ac) listAbort = null; }
    deps.onChange();
  }

  // ---------------------------------------------------------------- thumbnails
  function docFor(id: string): string | null {
    const s = byId(id);
    if (!s) return null;
    // the thumbnail depends on the rows and on the email's body settings (width, colors, dark, font): key on both
    const key = `${id}\u0000${printOf(s)}\u0000${hash(JSON.stringify(store.design.body))}`;
    if (docs.has(key)) { const v = docs.get(key)!; docs.delete(key); docs.set(key, v); return v; }
    let doc: string | null = null;
    try {
      const html = renderHtml({ ...store.design, rows: s.rows }, { blocks: ctx.blocks.registry });
      doc = html.length <= MAX_THUMB_DOC ? buildPreviewDoc(html) : null;
    } catch { doc = null; }
    docs.set(key, doc);
    for (const k of docs.keys()) { if (docs.size <= MAX_DOCS) break; docs.delete(k); }
    return doc;
  }
  /** Scale the email (laid out at THUMB_W) to the box once it has a size. */
  function fit(frame: HTMLElement) {
    const box = frame.parentElement;
    if (box?.clientWidth) frame.style.transform = `scale(${box.clientWidth / THUMB_W})`;
  }
  /** An inert thumbnail box; `live`: build the frame now (inserter tiles), else the pool fills it near the viewport. */
  function thumbBox(s: SavedSection, live: boolean): HTMLElement {
    const box = h('div', { class: 'mc-sec-thumb', 'aria-hidden': 'true', inert: true, 'data-sec': s.id });
    if (live) {
      const doc = docFor(s.id);
      if (doc === null) box.append(icon('rows', 22));
      else {
        const f = thumbFrame(doc, 'mc-sec-thumb-frame');
        f.addEventListener('load', () => fit(f));
        requestAnimationFrame(() => fit(f));
        box.append(f);
      }
    }
    return box;
  }

  // ---------------------------------------------------------------- inserter / slash items
  function inserterItems(): InserterItem[] {
    if (!enabled()) return [];
    return items.map((s, i) => ({
      id: `section:${s.id}`, group: 'sections' as const, label: s.name, hint: s.category ?? t('secHint'),
      keywords: [s.name, ...(s.category ? [s.category] : []), ...KEYWORDS],
      rows: () => cloneSectionRows(s),
      // live thumbnails for the first MAX_SECTION_THUMBS tiles; the rest an icon (the popover has no scroll observer)
      visual: () => (i < MAX_SECTION_THUMBS ? thumbBox(s, true) : h('div', { class: 'mc-sec-thumb', 'aria-hidden': 'true' }, icon('rows', 22))),
    }));
  }

  function insert(s: SavedSection) {
    deps.actions.insertRowsAt(cloneSectionRows(s), deps.actions.clickAt(), { name: s.name, label: t('histInsertSection', { name: s.name }) });
  }

  // ---------------------------------------------------------------- palette group (Rows tab)
  function renderPaletteGroup(): HTMLElement | null {
    const a = deps.adapter();
    if (!a) return null;
    pool.disconnect();
    // shown again (tab switched back, sidebar reopened): fetch the list again, e.g. the adapter now points at other data
    const opening = !lastGroup?.isConnected;
    if (opening && status === 'ready') queueMicrotask(() => void load(true));
    const head = h('h3', { class: 'mc-sec-head' }, t('secMy'));
    const msg = palMsg ? h('p', { class: 'mc-sec-msg', role: palMsg.alert ? 'alert' : 'status' }, palMsg.text) : null;
    let body: HTMLElement;
    if (status === 'loading' || status === 'idle') body = h('p', { class: 'mc-hint', role: 'status' }, t('secLoading'));
    else if (status === 'error') body = h('div', { class: 'mc-sec-msg', role: 'alert' }, h('span', {}, t('secErrList')), h('button', { type: 'button', class: 'mc-sec-btn', 'data-sec-action': 'retry', 'on:click': () => void load() }, t('secRetry')));
    else if (!items.length) body = h('p', { class: 'mc-hint mc-sec-empty' }, t('secEmpty'));
    else body = h('ul', { class: 'mc-sec-list', 'aria-label': t('secMy') }, ...items.map((s) => tile(s, a)));
    const group = h('section', { class: 'mc-sec-group', 'aria-label': t('secMy') }, head, items.length ? h('p', { class: 'mc-hint' }, t('secPaletteHint')) : null, msg, body);
    lastGroup = group;
    requestAnimationFrame(() => {
      if (!group.isConnected) return;
      pool.observe(Array.from(group.querySelectorAll<HTMLElement>('.mc-sec-thumb[data-sec]')), group.closest<HTMLElement>('.mc-panel-scroll'));
      group.querySelectorAll<HTMLElement>('.mc-sec-thumb-frame').forEach(fit);
    });
    return group;
  }

  function tile(s: SavedSection, a: SectionsAdapter): HTMLElement {
    const thumb = thumbBox(s, false);
    // thumbs.ts fills the box later: fit each frame as it loads
    new MutationObserver(() => { const f = thumb.querySelector<HTMLElement>('iframe'); if (f) { fit(f); f.addEventListener('load', () => fit(f)); } }).observe(thumb, { childList: true });
    const main = h('button', {
      type: 'button', class: 'mc-sec-insert', 'data-sec-insert': s.id, title: t('secInsert', { name: s.name }), 'aria-label': t('secInsert', { name: s.name }),
      'on:click': () => insert(s),
    }, thumb, h('span', { class: 'mc-sec-name' }, s.name), s.category ? h('span', { class: 'mc-sec-cat' }, s.category) : null);
    const tools: HTMLElement[] = [];
    if (renameId === s.id && a.rename) return h('li', { class: 'mc-sec-item' }, renameForm(s, a));
    if (confirmId === s.id && a.delete) {
      const yes = h('button', { type: 'button', class: 'mc-sec-btn mc-sec-danger', 'data-sec-action': 'delete-yes', 'on:click': () => void remove(s, a) }, t('secDeleteYes'));
      const keep = h('button', { type: 'button', class: 'mc-sec-btn', 'data-sec-action': 'delete-keep', 'on:click': () => { confirmId = null; deps.onChange(); focusTool(s.id, 'delete'); } }, t('secKeep'));
      return h('li', { class: 'mc-sec-item' }, h('div', { class: 'mc-sec-confirm', role: 'group', 'aria-label': t('secDelete', { name: s.name }) },
        h('p', {}, t('secDeleteConfirm', { name: s.name })), h('div', { class: 'mc-sec-actions' }, keep, yes)));
    }
    if (a.rename) tools.push(h('button', { type: 'button', class: 'mc-sec-tool', 'data-sec-action': 'rename', 'data-sec': s.id, title: t('secRename', { name: s.name }), 'aria-label': t('secRename', { name: s.name }), 'on:click': () => { renameId = s.id; confirmId = null; deps.onChange(); requestAnimationFrame(() => root.querySelector<HTMLInputElement>('.mc-sec-rename input')?.focus()); } }, icon('settings', 14)));
    if (a.delete) tools.push(h('button', { type: 'button', class: 'mc-sec-tool', 'data-sec-action': 'delete', 'data-sec': s.id, title: t('secDelete', { name: s.name }), 'aria-label': t('secDelete', { name: s.name }), 'on:click': () => { confirmId = s.id; renameId = null; deps.onChange(); requestAnimationFrame(() => root.querySelector<HTMLElement>('[data-sec-action="delete-keep"]')?.focus()); } }, icon('trash', 14)));
    return h('li', { class: 'mc-sec-item' }, main, tools.length ? h('div', { class: 'mc-sec-tools' }, ...tools) : null);
  }
  const focusTool = (id: string, action: string) => requestAnimationFrame(() => Array.from(root.querySelectorAll<HTMLElement>(`[data-sec-action="${action}"]`)).find((b) => b.dataset.sec === id)?.focus());

  function renameForm(s: SavedSection, a: SectionsAdapter): HTMLElement {
    const name = h('input', { type: 'text', class: 'mc-sec-input', value: s.name, maxlength: String(SECTION_LIMITS.name), 'aria-label': t('secName'), required: true }) as HTMLInputElement;
    const cat = h('input', { type: 'text', class: 'mc-sec-input', value: s.category ?? '', maxlength: String(SECTION_LIMITS.category), 'aria-label': t('secCategory'), placeholder: t('secCategory') }) as HTMLInputElement;
    const cancel = () => { renameId = null; deps.onChange(); focusTool(s.id, 'rename'); };
    const form = h('form', {
      class: 'mc-sec-rename', 'aria-label': t('secRename', { name: s.name }),
      'on:submit': async (e: Event) => {
        e.preventDefault();
        const n = cleanSectionText(name.value, SECTION_LIMITS.name);
        if (!n) { name.setAttribute('aria-invalid', 'true'); name.focus(); return; }
        try {
          const r = await a.rename!(s.id, { name: n, category: cleanSectionText(cat.value, SECTION_LIMITS.category) || undefined });
          // The section keeps its id: a different id in the adapter's answer is ignored (it could duplicate another item).
          const got = r ? sanitizeSection(r) : null;
          const upd = got && got.id === s.id ? got : { ...s, name: got?.name ?? n, category: got ? got.category : cleanSectionText(cat.value, SECTION_LIMITS.category) || undefined };
          if (!upd.category) delete upd.category;
          mutate((list) => list.map((x) => (x.id === s.id ? upd : x)));
          renameId = null;
          palMsg = null;
          deps.announce(t('secRenamed', { name: upd.name }));
          deps.onChange();
          focusTool(s.id, 'rename');
        } catch (err) { palMsg = { text: errText(err), alert: true }; deps.onChange(); }
      },
      'on:keydown': (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); cancel(); } },
    }, name, cat, h('div', { class: 'mc-sec-actions' },
      h('button', { type: 'button', class: 'mc-sec-btn', 'on:click': cancel }, t('secCancel')),
      h('button', { type: 'submit', class: 'mc-sec-btn mc-sec-primary' }, t('secRenameSave'))));
    return form;
  }

  async function remove(s: SavedSection, a: SectionsAdapter) {
    try {
      await a.delete!(s.id);
      mutate((list) => list.filter((x) => x.id !== s.id));
      for (const k of [...docs.keys()]) if (k.startsWith(`${s.id}\u0000`)) docs.delete(k);
      confirmId = null;
      palMsg = null;
      deps.announce(t('secDeleted', { name: s.name }));
      deps.onChange();
      requestAnimationFrame(() => (root.querySelector<HTMLElement>('.mc-sec-insert') ?? root.querySelector<HTMLElement>('[data-tab="rows"]'))?.focus());
    } catch (err) { confirmId = null; palMsg = { text: errText(err), alert: true }; deps.onChange(); }
  }

  // ---------------------------------------------------------------- save dialog
  let dlg: HTMLElement | null = null;
  let opener: HTMLElement | null = null;
  let inerted: HTMLElement[] = [];
  let saving = false;

  const isSheet = () => { const bp = deps.sheetBreakpoint(); const w = root.clientWidth || window.innerWidth || 0; return bp > 0 && w > 0 && (w <= bp || window.innerWidth <= bp); };
  const onResize = () => dlg?.classList.toggle('mc-sec-sheet', isSheet());
  const onFocusIn = (e: FocusEvent) => {
    if (!dlg) return;
    const tgt = e.target as Node;
    if (root.contains(tgt) && !dlg.contains(tgt)) dlg.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
  };

  function summary(r: Row): string {
    const types = r.columns.flatMap((c) => c.blocks.map((b) => ctx.blocks.name(b.type))); // plugin types by their title
    if (!types.length) return t('secEmptyBlocks');
    return types.slice(0, 4).join(', ') + (types.length > 4 ? ', …' : '');
  }

  /** Open the save dialog with `rowId` checked (any other rows of the email can be added). */
  function openSave(rowId: string) {
    const a = deps.adapter();
    if (!a || !findRow(store.design, rowId)) return;
    if (dlg) closeSave(false);
    const act = document.activeElement as HTMLElement | null;
    opener = act && act !== document.body ? act : null;
    const uid = `mc-sec-${++seq}`;
    const name = h('input', { type: 'text', id: `${uid}-name`, class: 'mc-sec-input', maxlength: String(SECTION_LIMITS.name), placeholder: t('secNamePh'), autocomplete: 'off', required: true, 'aria-describedby': `${uid}-err` }) as HTMLInputElement;
    const cats = [...new Set(items.map((s) => s.category).filter((c): c is string => !!c))];
    const cat = h('input', { type: 'text', id: `${uid}-cat`, class: 'mc-sec-input', maxlength: String(SECTION_LIMITS.category), autocomplete: 'off', list: `${uid}-cats` }) as HTMLInputElement;
    const rows = store.design.rows.map((r, i) => {
      const cb = h('input', { type: 'checkbox', value: r.id, checked: r.id === rowId }) as HTMLInputElement;
      return h('label', { class: 'mc-sec-row' }, cb, h('span', {}, t('secRowItem', { n: i + 1, summary: summary(r) }) + (r.id === rowId ? ` ${t('secRowSelected')}` : '')));
    });
    const err = h('p', { class: 'mc-sec-err', id: `${uid}-err`, role: 'alert' });
    const saveBtn = h('button', { type: 'submit', class: 'mc-sec-btn mc-sec-primary', 'data-sec-action': 'save' }, t('secSaveBtn')) as HTMLButtonElement;
    const form = h('form', {
      class: 'mc-sec-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`, novalidate: true,
      'on:submit': (e: Event) => { e.preventDefault(); void submit(); },
      'on:keydown': (e: KeyboardEvent) => {
        e.stopPropagation(); // editor shortcuts never act behind the dialog
        if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); if (!saving) closeSave(); return; }
        if (e.key === 'Tab' && dlg) {
          const list = Array.from(dlg.querySelectorAll<HTMLElement>(FOCUSABLE + ', input[type=checkbox]:not(:disabled)'));
          const i = list.indexOf(document.activeElement as HTMLElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1]?.focus(); } else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0]?.focus(); }
        }
      },
    },
    h('div', { class: 'mc-sec-dhead' }, h('h2', { class: 'mc-sec-title', id: `${uid}-title` }, t('secSaveTitle')),
      h('button', { type: 'button', class: 'mc-sec-x', 'aria-label': t('secClose'), title: t('secClose'), 'data-sec-action': 'close', 'on:click': () => { if (!saving) closeSave(); } }, '×')),
    h('div', { class: 'mc-sec-dbody' },
      h('label', { class: 'mc-sec-label', for: `${uid}-name` }, t('secName')), name,
      h('label', { class: 'mc-sec-label', for: `${uid}-cat` }, t('secCategory')), cat,
      h('datalist', { id: `${uid}-cats` }, ...cats.map((c) => h('option', { value: c }))),
      h('fieldset', { class: 'mc-sec-rows' }, h('legend', { class: 'mc-sec-label' }, t('secRows')), ...rows),
      err),
    h('div', { class: 'mc-sec-dfoot' },
      h('button', { type: 'button', class: 'mc-sec-btn', 'data-sec-action': 'cancel', 'on:click': () => { if (!saving) closeSave(); } }, t('secCancel')), saveBtn));

    async function submit() {
      if (saving) return;
      const n = cleanSectionText(name.value, SECTION_LIMITS.name);
      const picked = new Set(Array.from(form.querySelectorAll<HTMLInputElement>('.mc-sec-row input:checked')).map((c) => c.value));
      const chosen = store.design.rows.filter((r) => picked.has(r.id));
      name.toggleAttribute('aria-invalid', !n);
      if (!n) { err.textContent = t('secNameRequired'); name.focus(); return; }
      if (!chosen.length) { err.textContent = t('secRowsNone'); form.querySelector<HTMLElement>('.mc-sec-row input')?.focus(); return; }
      const category = cleanSectionText(cat.value, SECTION_LIMITS.category);
      const tooBig = chosen.length > SECTION_LIMITS.rows || JSON.stringify(chosen).length > SECTION_LIMITS.bytes;
      const draft = tooBig ? null : sanitizeDraft({ name: n, category, rows: structuredClone(chosen) });
      if (!draft) { err.textContent = t(tooBig ? 'secErrTooLarge' : 'secErrInvalid'); return; }
      saving = true;
      saveBtn.disabled = true;
      saveBtn.textContent = t('secSaving');
      err.textContent = '';
      try {
        const saved = sanitizeSection(await a!.save(draft));
        if (!saved) throw new SectionError('failed');
        mutate((list) => [saved, ...list.filter((x) => x.id !== saved.id)]);
        status = 'ready';
        saving = false;
        closeSave();
        deps.announce(t('secSaved', { name: saved.name }));
        deps.onChange();
      } catch (e2) {
        saving = false;
        if (!dlg) return;
        saveBtn.disabled = false;
        saveBtn.textContent = t('secSaveBtn');
        err.textContent = errText(e2);
      }
    }

    dlg = h('div', { class: 'mc-sec-layer' + (isSheet() ? ' mc-sec-sheet' : '') }, h('div', { class: 'mc-sec-backdrop', 'on:click': () => { if (!saving) closeSave(); } }), form);
    inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('mc-live') && !c.inert);
    for (const c of inerted) c.inert = true;
    root.append(dlg);
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('resize', onResize);
    name.focus({ preventScroll: true });
  }

  function closeSave(restoreFocus = true) {
    if (!dlg) return;
    document.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('resize', onResize);
    for (const c of inerted) c.inert = false;
    inerted = [];
    dlg.remove();
    dlg = null;
    saving = false;
    const back = opener?.isConnected ? opener : root.querySelector<HTMLElement>('.mc-panel [data-sec-save]') ?? root;
    opener = null;
    if (restoreFocus) back.focus({ preventScroll: true });
  }

  return {
    enabled,
    load: () => load(),
    /** My sections is shown again (inserter opened): refresh the list in the background. */
    refresh: () => load(true),
    inserterItems,
    renderPaletteGroup,
    openSave,
    closeSave: () => closeSave(),
    isSaveOpen: () => !!dlg,
    /** Current (sanitized) list. */
    list: () => items.slice(),
    destroy() { listAbort?.abort(); pool.disconnect(); closeSave(false); docs.clear(); },
  };
}
export type Sections = ReturnType<typeof createSections>;

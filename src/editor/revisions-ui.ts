/**
 * UI for autosave / draft recovery / saved versions (ROADMAP 1-9; storage is the host's, see revisions.ts).
 *
 *   status bar   [● Saving… | ✓ Saved 10:42 | ⚠ Not saved (Retry)]        only with `autosave`
 *   canvas top   [An unsaved draft from 10:40 was found.  Restore | Discard]  only when `autosave.recover()` returns one
 *   dialog       Versions: list (newest first) ▸ sandboxed preview ▸ Restore (one undo step) / Delete; "Save version"
 *                (the gallery's dialog shell and bottom sheet; opened from the History popover or `openRevisions()`)
 */
import { renderHtml } from '../core/render.js';
import type { Design } from '../core/types.js';
import type { EditorCtx } from './context.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { buildPreviewDoc } from './preview.js';
import { isMacLike } from './shortcuts-help.js';
import { thumbFrame } from './thumbs.js';
import {
  revisionErrorCode, sanitizeDraftResult, sanitizeRevisionList, sanitizeRevisionMeta, sanitizeStoredDesign,
  RevisionError, REVISION_LIMITS, type Autosave, type RevisionErrorCode, type RevisionMeta, type RevisionsAdapter, type SaveState,
} from './revisions.js';
import type { MessageKey } from '../i18n/index.js';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), [tabindex="0"]';
const ERR_KEY: Record<RevisionErrorCode, MessageKey> = {
  too_large: 'rvErrTooLarge', invalid: 'rvErrInvalid', unauthorized: 'rvErrAuth', forbidden: 'rvErrAuth', not_found: 'rvErrNotFound',
  rate_limited: 'rvErrRate', network: 'rvErrNetwork', aborted: 'rvErrFailed', failed: 'rvErrFailed',
};
const PREVIEW_W = 640;

export function createRevisionsUi(ctx: EditorCtx, deps: {
  autosave: Autosave;
  announce(msg: string): void;
  sheetBreakpoint(): number;
}) {
  const store = ctx.store;
  const t: EditorCtx['t'] = (k, p) => ctx.t(k, p);
  const { root } = ctx.dom;
  const adapter = (): RevisionsAdapter | undefined => ctx.options.revisions;
  const uid = `mc-rv-${Math.random().toString(36).slice(2, 8)}`;

  const fmt = (ms: number, withDate: boolean) => {
    const o: Intl.DateTimeFormatOptions = withDate ? { dateStyle: 'medium', timeStyle: 'short' } : { hour: '2-digit', minute: '2-digit' };
    try { return new Intl.DateTimeFormat(ctx.i18n.locale, o).format(ms); } catch { return new Date(ms).toLocaleString(); }
  };
  const sameDay = (ms: number) => new Date(ms).toDateString() === new Date().toDateString();
  const when = (ms: number) => fmt(ms, !sameDay(ms));
  const errText = (e: unknown) => t(ERR_KEY[revisionErrorCode(e)]);

  /** Replace the whole design as one labeled undo step (like applying a template). */
  function replaceDesign(next: Design, label: string): boolean {
    store.selection = { kind: 'body' };
    // trusted: a saved version keeps its locks; refused (and told) when it would break a lock of the current design
    return store.change((cur) => {
      for (const k of Object.keys(cur)) Reflect.deleteProperty(cur, k);
      Object.assign(cur, structuredClone(next));
    }, { label, trusted: true });
  }

  // ---------------------------------------------------------------- save status (status bar)
  let statusEl: HTMLElement | null = null;
  let saveState: SaveState = deps.autosave.state();
  function renderStatus() {
    if (!statusEl) return;
    const s = saveState;
    const parts: (Node | null)[] = [];
    let text = '';
    let ico: Parameters<typeof icon>[0] | null = null;
    if (s.status === 'saving') text = t('rvSaving');
    else if (s.status === 'pending') text = t('rvUnsaved');
    else if (s.status === 'error') { text = t('rvSaveFailed'); ico = 'warn'; }
    else if (s.status === 'saved' && s.savedAt) { text = t('rvSavedAt', { time: fmt(s.savedAt, false) }); ico = 'check'; }
    statusEl.dataset.state = s.status;
    if (ico) parts.push(icon(ico, 14));
    parts.push(h('span', { class: 'mc-save-text' }, text));
    if (s.status === 'error') parts.push(h('button', { type: 'button', class: 'mc-save-retry', 'data-action': 'save-retry', 'on:click': () => void deps.autosave.retry() }, t('rvRetry')));
    statusEl.replaceChildren(...parts.filter((x): x is Node => !!x));
    statusEl.hidden = s.status === 'idle';
  }
  function status(): HTMLElement | null {
    if (!deps.autosave.enabled) return null;
    // No live role: "Saving… / Saved" after every pause would be chatty for screen readers. Failures and the recovery
    // from one are announced (setState). The element is kept across status bar re-renders.
    statusEl ??= h('div', { class: 'mc-save' });
    renderStatus();
    return statusEl;
  }
  function setState(s: SaveState) {
    const was = saveState.status;
    saveState = s;
    renderStatus();
    if (s.status === 'error' && was !== 'error') deps.announce(t('rvSaveFailed'));
    else if (s.status === 'saved' && was === 'error' && s.savedAt) deps.announce(t('rvSavedAt', { time: fmt(s.savedAt, false) }));
  }

  // ---------------------------------------------------------------- draft recovery (banner)
  let banner: HTMLElement | null = null;
  let recoverGen = 0;
  /** The recovered draft while the user has not decided (Restore / Discard). Idle autosaves are held meanwhile. */
  let pending: { design: Design; savedAt: number | null } | null = null;
  /**
   * Ask the host for its stored draft (once, at start). Idle autosaves wait until it answered and, if there is a draft
   * that differs from the canvas, until the user chose Restore or Discard: the next autosave would overwrite it. Page
   * hide, `saveNow()` and destroy still save (marked `draftPending`), so no edit is lost meanwhile.
   */
  async function recover(opts = ctx.options.autosave) {
    if (!opts?.recover) return;
    const my = ++recoverGen;
    deps.autosave.hold(true);
    let got: ReturnType<typeof sanitizeDraftResult> = null;
    try { got = sanitizeDraftResult(await opts.recover()); } catch { /* no draft */ }
    if (my !== recoverGen) return;
    pending = got;
    evaluate();
  }
  /**
   * Offer the pending draft if it differs from the canvas (after the same cleaning, so sanitizer normalization alone never
   * looks like a difference); a draft equal to the canvas needs no decision. Also after `loadDesign` (hosts that load
   * their copy once the editor is ready), and whether or not the user already edited (Restore is one undo step).
   */
  function evaluate() {
    if (!pending) { deps.autosave.hold(false); return; }
    if (JSON.stringify(pending.design) === JSON.stringify(sanitizeStoredDesign(store.design))) {
      pending = null;
      removeBanner();
      deps.autosave.hold(false);
      return;
    }
    if (!banner) showBanner(pending.design, pending.savedAt);
  }
  function showBanner(design: Design, savedAt: number | null) {
    removeBanner();
    const msg = savedAt ? t('rvDraftFoundAt', { time: when(savedAt) }) : t('rvDraftFound');
    banner = h('div', { class: 'mc-draft', role: 'region', 'aria-label': t('rvDraftTitle') },
      icon('history', 18),
      h('p', { class: 'mc-draft-msg' }, msg),
      h('div', { class: 'mc-draft-actions' },
        h('button', { type: 'button', class: 'mc-draft-btn', 'data-action': 'draft-discard', 'on:click': () => void discard() }, t('rvDiscard')),
        h('button', { type: 'button', class: 'mc-draft-btn mc-draft-primary', 'data-action': 'draft-restore', 'on:click': () => restoreDraft(design) }, t('rvRestore'))));
    ctx.dom.canvasWrap.before(banner); // above the canvas, in the centre column (not scrolled away with the email)
    deps.announce(msg);
  }
  function removeBanner() {
    const had = !!banner && banner.contains(document.activeElement);
    banner?.remove();
    banner = null;
    if (had) root.focus({ preventScroll: true });
  }
  function restoreDraft(design: Design) {
    if (!replaceDesign(design, t('histRestoreDraft'))) return; // (a lock refused it: told, the banner stays)
    deps.autosave.markSaved(); // it is the stored draft
    pending = null;
    deps.autosave.hold(false);
    removeBanner();
    deps.announce(t('rvDraftRestored', { undo: isMacLike() ? '⌘Z' : 'Ctrl+Z' }));
  }
  async function discard() {
    pending = null;
    removeBanner();
    deps.announce(t('rvDraftDiscarded'));
    // first let the host drop its draft, then release the held autosave (it may write the draft slot again)
    try { await ctx.options.autosave?.discard?.(); } catch { /* host problem: nothing to undo */ }
    deps.autosave.hold(false);
  }

  // ---------------------------------------------------------------- versions dialog
  let el: HTMLElement | null = null;
  let backdrop: HTMLElement | null = null;
  let opener: HTMLElement | null = null;
  let inerted: HTMLElement[] = [];
  let items: RevisionMeta[] = [];
  let listStatus: 'loading' | 'error' | 'ready' = 'loading';
  let listErr = '';
  let selected = '';
  let detail = false;
  let confirming: 'restore' | 'delete' | null = null;
  let naming = false;
  let busy = false;
  let msg: { text: string; alert: boolean } | null = null;
  let listAbort: AbortController | null = null;
  let loadAbort: AbortController | null = null;
  let gen = 0;
  const designs = new Map<string, Design | 'loading' | { error: string }>();
  /** Keep at most this many loaded versions (whole designs, up to 5 MB each); the least recently shown go first. */
  const MAX_CACHED = 10;
  function cacheDesign(id: string, d: Design) {
    designs.delete(id);
    designs.set(id, d); // (Map order = recency)
    let n = 0;
    for (const v of designs.values()) if (typeof v === 'object' && !('error' in v)) n++;
    for (const [k, v] of designs) {
      if (n <= MAX_CACHED) break;
      if (k !== selected && typeof v === 'object' && !('error' in v)) { designs.delete(k); n--; }
    }
  }
  let listEl!: HTMLElement, paneEl!: HTMLElement, toolsEl!: HTMLElement;
  let ro: ResizeObserver | null = null;

  /** (a function: TypeScript would otherwise narrow `el` across awaits) */
  const isOpen = () => el !== null;
  const sheet = () => { const bp = deps.sheetBreakpoint(); const w = root.clientWidth || window.innerWidth || 0; return bp > 0 && w > 0 && w <= bp; };
  const nameOf = (m: RevisionMeta) => m.label ?? when(Number(m.createdAt));

  async function loadList() {
    const a = adapter();
    if (!a) return;
    listAbort?.abort();
    const ac = new AbortController();
    listAbort = ac;
    const my = ++gen;
    listStatus = 'loading';
    renderList();
    try {
      const r = sanitizeRevisionList(await a.list({ signal: ac.signal }));
      if (ac.signal.aborted || my !== gen) return;
      items = r.items;
      listStatus = 'ready';
      if (!items.some((x) => x.id === selected)) selected = items[0]?.id ?? '';
    } catch (e) {
      if (ac.signal.aborted || my !== gen) return;
      listStatus = 'error';
      listErr = errText(e);
    } finally { if (listAbort === ac) listAbort = null; }
    if (!el) return;
    renderList();
    if (!sheet()) void select(selected, false);
  }

  async function designFor(id: string): Promise<Design | null> {
    const have = designs.get(id);
    if (have && have !== 'loading' && !('error' in have)) { cacheDesign(id, have); return have; }
    const a = adapter();
    if (!a) return null;
    loadAbort?.abort();
    const ac = new AbortController();
    loadAbort = ac;
    designs.set(id, 'loading');
    try {
      const r = await a.load(id, { signal: ac.signal });
      const d = sanitizeStoredDesign((r as { design?: unknown } | null)?.design);
      if (!d) throw new RevisionError('invalid');
      cacheDesign(id, d);
      return d;
    } catch (e) {
      if (ac.signal.aborted) { designs.delete(id); return null; }
      designs.set(id, { error: errText(e) });
      return null;
    } finally { if (loadAbort === ac) loadAbort = null; }
  }

  function renderList(focusSelected = false) {
    if (!el) return;
    if (listStatus === 'loading') { listEl.replaceChildren(h('p', { class: 'mc-gl-msg', role: 'status' }, t('rvLoading'))); return; }
    if (listStatus === 'error') {
      listEl.replaceChildren(h('div', { class: 'mc-gl-msg', role: 'alert' }, h('p', {}, listErr),
        h('button', { type: 'button', class: 'mc-gl-btn', 'data-action': 'retry', 'on:click': () => void loadList() }, t('rvRetry'))));
      return;
    }
    if (!items.length) { listEl.replaceChildren(h('p', { class: 'mc-gl-msg' }, adapter()?.save ? t('rvEmptySave') : t('rvEmpty'))); return; }
    const opts = items.map((m) => {
      const on = m.id === selected;
      const ms = Number(m.createdAt);
      return h('li', {
        class: 'mc-rv-item', role: 'option', id: `${uid}-${items.indexOf(m)}`, 'data-rev': m.id, 'aria-selected': String(on), tabindex: on ? '0' : '-1',
        'on:click': () => void select(m.id, true),
        'on:keydown': (e: KeyboardEvent) => onItemKey(e, m.id),
      },
      h('span', { class: 'mc-rv-name' }, nameOf(m)),
      h('span', { class: 'mc-rv-meta' }, [m.label ? when(ms) : '', m.author ?? ''].filter(Boolean).join(' · ')));
    });
    listEl.replaceChildren(h('ul', { class: 'mc-rv-list', role: 'listbox', 'aria-label': t('rvTitle') }, ...opts));
    if (focusSelected) listEl.querySelector<HTMLElement>('.mc-rv-item[tabindex="0"]')?.focus();
  }

  function renderTools() {
    if (!el) return;
    const a = adapter();
    if (!a?.save) { toolsEl.replaceChildren(); toolsEl.hidden = true; return; }
    toolsEl.hidden = false;
    if (!naming) {
      toolsEl.replaceChildren(h('button', { type: 'button', class: 'mc-gl-btn mc-rv-save', 'data-action': 'save-version', disabled: busy, 'on:click': () => { naming = true; renderTools(); toolsEl.querySelector('input')?.focus(); } }, t('rvSaveVersion')));
      return;
    }
    const input = h('input', { type: 'text', class: 'mc-gl-search mc-rv-input', maxlength: String(REVISION_LIMITS.label), placeholder: t('rvLabelPh'), 'aria-label': t('rvLabel'), autocomplete: 'off' });
    const form = h('form', {
      class: 'mc-rv-form',
      'on:submit': (e: Event) => { e.preventDefault(); void saveVersion(input.value); },
      'on:keydown': (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); naming = false; renderTools(); toolsEl.querySelector<HTMLElement>('button')?.focus(); } },
    }, input,
    h('button', { type: 'submit', class: 'mc-gl-btn mc-gl-primary', 'data-action': 'save-version-ok', disabled: busy }, t('rvSave')));
    toolsEl.replaceChildren(form);
  }

  async function saveVersion(label: string) {
    const a = adapter();
    if (!a?.save || busy) return;
    busy = true;
    renderTools();
    try {
      const m = sanitizeRevisionMeta(await a.save({ design: structuredClone(store.design), ...(label.trim() ? { label: label.trim().slice(0, REVISION_LIMITS.label) } : {}) }));
      if (!m) throw new RevisionError('failed');
      gen++; listAbort?.abort(); // a list answer started before this save is outdated
      items = [m, ...items.filter((x) => x.id !== m.id)];
      cacheDesign(m.id, structuredClone(store.design));
      selected = m.id;
      listStatus = 'ready';
      naming = false;
      msg = { text: t('rvSaved', { name: nameOf(m) }), alert: false };
      deps.announce(msg.text);
    } catch (e) {
      msg = { text: errText(e), alert: true };
    } finally { busy = false; }
    if (!el) return;
    renderTools();
    renderList();
    if (!sheet()) void select(selected, false);
    toolsEl.querySelector<HTMLElement>('button')?.focus();
  }

  async function select(id: string, viaUser: boolean) {
    if (!el) return;
    if (selected !== id) { confirming = null; msg = null; }
    selected = id;
    listEl.querySelectorAll<HTMLElement>('.mc-rv-item').forEach((o) => {
      const on = o.dataset.rev === id;
      o.setAttribute('aria-selected', String(on));
      o.tabIndex = on ? 0 : -1;
    });
    if (sheet()) { if (!viaUser) return; detail = true; el.classList.add('mc-gl-detail'); }
    else if (viaUser) listEl.querySelector<HTMLElement>(`.mc-rv-item[tabindex="0"]`)?.focus({ preventScroll: true });
    renderPane();
    if (!designs.has(id) || typeof designs.get(id) === 'object' && 'error' in (designs.get(id) as object)) {
      await designFor(id);
      if (isOpen() && selected === id) renderPane(sheet() ? '[data-action="restore"]' : undefined);
    } else if (sheet()) paneEl.querySelector<HTMLElement>('[data-action="restore"], [data-action="back"]')?.focus();
  }

  function renderPane(focusSel?: string) {
    if (!el) return;
    const m = items.find((x) => x.id === selected);
    if (!m) { paneEl.replaceChildren(); return; }
    const d = designs.get(m.id);
    const ms = Number(m.createdAt);
    const name = nameOf(m);
    let body: HTMLElement;
    if (!d || d === 'loading') body = h('div', { class: 'mc-gl-frame-wrap' }, h('p', { class: 'mc-gl-msg', role: 'status' }, t('rvLoading')));
    else if ('error' in d) body = h('div', { class: 'mc-gl-frame-wrap' }, h('div', { class: 'mc-gl-msg', role: 'alert' }, h('p', {}, d.error),
      h('button', { type: 'button', class: 'mc-gl-btn', 'data-action': 'retry-load', 'on:click': () => { designs.delete(m.id); void select(m.id, false); } }, t('rvRetry'))));
    else {
      const f = thumbFrame(buildPreviewDoc(renderHtml(d)), 'mc-gl-frame', t('rvPreviewOf', { name }));
      body = h('div', { class: 'mc-gl-frame-wrap' }, f);
      fit(body);
    }
    const ready = !!d && d !== 'loading' && !('error' in d);
    const a = adapter();
    let actions: HTMLElement;
    if (confirming === 'delete') {
      actions = h('div', { class: 'mc-gl-confirm', role: 'alert' }, h('p', {}, t('rvConfirmDelete', { name })),
        h('div', { class: 'mc-gl-actions' },
          h('button', { type: 'button', class: 'mc-gl-btn', 'data-action': 'cancel', 'on:click': () => { confirming = null; renderPane('[data-action="delete"]'); } }, t('rvCancel')),
          h('button', { type: 'button', class: 'mc-gl-btn mc-rv-danger', 'data-action': 'delete-yes', disabled: busy, 'on:click': () => void remove(m) }, t('rvDelete'))));
    } else {
      actions = h('div', { class: 'mc-gl-actions' },
        a?.delete ? h('button', { type: 'button', class: 'mc-gl-btn', 'data-action': 'delete', disabled: busy, 'on:click': () => { confirming = 'delete'; renderPane('[data-action="delete-yes"]'); } }, t('rvDelete')) : null,
        h('button', { type: 'button', class: 'mc-gl-btn mc-gl-primary', 'data-action': 'restore', disabled: !ready || busy, 'on:click': () => ready && restore(m, d) }, t('rvRestoreVersion')));
    }
    paneEl.replaceChildren(...[
      sheet() ? h('button', { type: 'button', class: 'mc-gl-back', 'data-action': 'back', 'on:click': () => back() }, icon('chevron', 16), t('rvBack')) : null,
      h('div', { class: 'mc-gl-pane-head' }, h('div', {},
        h('h3', { class: 'mc-gl-pane-title', id: `${uid}-pane-title` }, name),
        h('p', { class: 'mc-gl-pane-desc' }, [fmt(ms, true), m.author ?? ''].filter(Boolean).join(' · ')))),
      body,
      msg ? h('p', { class: 'mc-rv-msg' + (msg.alert ? ' mc-rv-err' : ''), role: msg.alert ? 'alert' : 'status' }, msg.text) : null,
      actions,
    ].filter((x): x is HTMLElement => !!x));
    if (focusSel) paneEl.querySelector<HTMLElement>(focusSel)?.focus({ preventScroll: true });
  }

  function fit(wrap: HTMLElement) {
    requestAnimationFrame(() => {
      const f = wrap.firstElementChild as HTMLElement | null;
      if (f?.tagName !== 'IFRAME') return;
      const box = wrap.clientWidth;
      const s = box ? Math.min(1, box / PREVIEW_W) : 1;
      f.style.width = `${PREVIEW_W}px`;
      f.style.height = `${Math.max(200, Math.round((wrap.clientHeight || 600) / s))}px`;
      f.style.transform = `scale(${s})`;
    });
  }

  function restore(m: RevisionMeta, d: Design) {
    const name = nameOf(m);
    const ok = replaceDesign(d, t('histRestoreVersion', { name }));
    close(false);
    root.focus({ preventScroll: true });
    if (!ok) return; // (a lock refused it: told)
    deps.announce(t('rvRestored', { name, undo: isMacLike() ? '⌘Z' : 'Ctrl+Z' }));
  }

  async function remove(m: RevisionMeta) {
    const a = adapter();
    if (!a?.delete || busy) return;
    busy = true;
    renderPane();
    try {
      await a.delete(m.id);
      gen++; listAbort?.abort();
      const i = items.findIndex((x) => x.id === m.id);
      items = items.filter((x) => x.id !== m.id);
      designs.delete(m.id);
      selected = items[Math.min(i, items.length - 1)]?.id ?? '';
      confirming = null;
      msg = null;
      deps.announce(t('rvDeleted', { name: nameOf(m) }));
      busy = false;
      if (!el) return;
      renderList(true);
      if (sheet()) back();
      else if (selected) void select(selected, false);
      else paneEl.replaceChildren();
    } catch (e) {
      busy = false;
      confirming = null;
      msg = { text: errText(e), alert: true };
      renderPane('[data-action="delete"]');
    }
  }

  function back() {
    detail = false;
    confirming = null;
    el?.classList.remove('mc-gl-detail');
    paneEl.replaceChildren();
    listEl.querySelector<HTMLElement>('.mc-rv-item[tabindex="0"]')?.focus();
  }

  function onItemKey(e: KeyboardEvent, id: string) {
    const i = items.findIndex((x) => x.id === id);
    let to: number;
    if (e.key === 'ArrowDown') to = i + 1;
    else if (e.key === 'ArrowUp') to = i - 1;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = items.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (sheet()) void select(id, true);
      else paneEl.querySelector<HTMLElement>('[data-action="restore"]')?.focus();
      return;
    } else return;
    e.preventDefault();
    to = Math.max(0, Math.min(items.length - 1, to));
    void select(items[to].id, false);
    listEl.querySelector<HTMLElement>('.mc-rv-item[tabindex="0"]')?.focus();
  }

  function focusables(): HTMLElement[] {
    if (!el) return [];
    return Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => (!n.closest('[hidden]') && n.offsetParent !== null) || n === document.activeElement);
  }
  function onKeydown(e: KeyboardEvent) {
    e.stopPropagation(); // never reaches the editor shortcuts behind the dialog
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      if (confirming) { confirming = null; renderPane('[data-action="delete"]'); }
      else if (detail && sheet()) back();
      else close();
      return;
    }
    if (e.key === 'Tab') {
      const list = focusables();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && (i === list.length - 1 || i === -1)) { e.preventDefault(); list[0].focus(); }
    }
  }
  const onFocusIn = (e: FocusEvent) => {
    if (el && root.contains(e.target as Node) && !el.contains(e.target as Node)) (focusables()[0] ?? el).focus();
  };
  /** A click in the (script-less) preview frame moves focus into it: take it back to the dialog. */
  const onWindowBlur = () => setTimeout(() => {
    const a = document.activeElement;
    if (el && a instanceof HTMLIFrameElement && el.contains(a)) (paneEl.querySelector<HTMLElement>('[data-action="restore"]') ?? focusables()[0]).focus({ preventScroll: true });
  }, 0);

  function build(): HTMLElement {
    listEl = h('div', { class: 'mc-gl-grid mc-rv-grid' });
    toolsEl = h('div', { class: 'mc-gl-tools mc-rv-tools' });
    paneEl = h('section', { class: 'mc-gl-pane', 'aria-labelledby': `${uid}-pane-title` });
    return h('div', {
      class: 'mc-gl mc-rv' + (sheet() ? ' mc-gl-sheet' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`, 'on:keydown': onKeydown,
    },
    h('div', { class: 'mc-gl-head' }, h('h2', { class: 'mc-gl-title', id: `${uid}-title` }, t('rvTitle')),
      h('button', { type: 'button', class: 'mc-gl-x', 'data-action': 'close', title: t('rvClose'), 'aria-label': t('rvClose'), 'on:click': () => close() }, '×')),
    h('div', { class: 'mc-gl-body' }, h('div', { class: 'mc-gl-list' }, toolsEl, listEl), paneEl));
  }

  function open() {
    if (!adapter()) return;
    if (el) { (focusables()[0] ?? el).focus(); return; }
    const a = document.activeElement as HTMLElement | null;
    opener = a && a !== document.body ? a : null;
    detail = false; confirming = null; naming = false; msg = null;
    el = build();
    backdrop = h('div', { class: 'mc-gl-backdrop', 'on:click': () => close() });
    inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('mc-live') && !c.hasAttribute('inert'));
    for (const c of inerted) c.setAttribute('inert', '');
    root.append(backdrop, el);
    root.classList.add('mc-gl-open');
    if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => { const w = paneEl.querySelector<HTMLElement>('.mc-gl-frame-wrap'); if (w) fit(w); }); ro.observe(el); }
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('blur', onWindowBlur);
    renderTools();
    renderList();
    (el.querySelector<HTMLElement>('[data-action="save-version"]') ?? el.querySelector<HTMLElement>('[data-action="close"]'))?.focus({ preventScroll: true });
    void loadList();
  }

  function close(restoreFocus = true) {
    if (!el) return;
    listAbort?.abort(); loadAbort?.abort();
    designs.clear(); // whole designs: not kept while the dialog is closed (re-fetched on the next open)
    ro?.disconnect(); ro = null;
    document.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('blur', onWindowBlur);
    for (const c of inerted) c.removeAttribute('inert');
    inerted = [];
    el.remove(); backdrop?.remove();
    el = backdrop = null;
    root.classList.remove('mc-gl-open');
    const back = opener?.isConnected ? opener : null;
    opener = null;
    if (restoreFocus) (back ?? root).focus({ preventScroll: true });
  }

  return {
    /** Whether the host gave a `revisions` adapter (the "Versions…" entry is shown only then). */
    available: () => !!adapter(),
    open,
    close: () => close(),
    get isOpen() { return el !== null; },
    status,
    setState,
    recover,
    /** `loadDesign` replaced the design: a pending draft is compared again (and offered if it differs). */
    onLoaded: () => { if (pending) evaluate(); },
    /** Locale change: re-render the status, banner text stays (it names a time), rebuild an open dialog. */
    refresh() {
      renderStatus();
      if (!el) return;
      const next = build();
      el.replaceWith(next);
      el = next;
      el.classList.toggle('mc-gl-detail', detail && sheet());
      renderTools(); renderList(); if (!sheet() || detail) renderPane();
    },
    destroy() { close(false); removeBanner(); recoverGen++; },
  };
}
export type RevisionsUi = ReturnType<typeof createRevisionsUi>;

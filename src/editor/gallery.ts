import { cloneWithNewIds } from '../core/ops.js';
import { renderHtml } from '../core/render.js';
import type { Design } from '../core/types.js';
import { normalizeDesign } from '../core/validate.js';
import type { MessageKey } from '../i18n/index.js';
import type { EditorCtx } from './context.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { foldSearch } from './inserter.js';
import { buildPreviewDoc } from './preview.js';
import { isMacLike } from './shortcuts-help.js';

/*
 * Template gallery (ROADMAP 4-4, U10): a modal dialog to start an email from a template ("theme"). The editor ships no
 * templates itself: the host passes them (`templates` option: an array, or a loader such as
 * `() => import('mailcraft/templates').then((m) => m.starterTemplates)`), so apps that never show the gallery do not
 * bundle any template copy (tests/bundle.test.ts).
 *
 * - Desktop: list (search, category filter, cards with live thumbnails) + a large preview of the selected template
 *   (desktop / mobile width) and "Use this template". Narrow editors (<= layout.breakpoints.sheet): a bottom sheet with the
 *   list, and the preview as a second view with a back button.
 * - Thumbnails and the preview are the exported HTML (`renderHtml`) in `sandbox=""` iframes via the preview module's
 *   `buildPreviewDoc` (CSP: images only, no scripts / forms / navigation). Thumbnails are built when their card scrolls into
 *   view (IntersectionObserver) and removed again when it scrolls away (at most MAX_LIVE_THUMBS live frames); the srcdoc
 *   strings are cached per template and locale, so rebuilding one is cheap. Neither thumbnails nor the preview take
 *   keyboard focus (`inert` / tabindex -1): focus inside a frame would never reach the dialog's key handling.
 * - Applying replaces the design as ONE undo step labeled "Apply template: X"; a non-empty email asks first.
 * - WAI-ARIA dialog: aria-modal, the rest of the editor is `inert`, Tab is trapped, Esc steps back (confirm -> preview ->
 *   close), every keydown is kept from the editor shortcuts. The card list is a listbox with a roving tabindex.
 */

/** A string, or one per language (`{ en, ja }`); a missing language falls back to English, then to any value. */
export type LocalizedString = string | Readonly<Record<string, string>>;

/** A template the gallery can show. `starterTemplates` from `mailcraft/templates` fit as they are. */
export interface EditorTemplate {
  id: string;
  name: LocalizedString;
  description?: LocalizedString;
  /** Built-in categories are translated (onboarding, newsletter, promotion, event, transactional, retention); others are shown as given. */
  category?: string;
  tags?: readonly string[];
  /** The design (copied with fresh ids on use)... */
  design?: Design;
  /** ...or a function building it for the editor's language. */
  create?(options: { locale?: string }): Design;
}

/** `templates` editor option: the list, or a (possibly async) loader called the first time the gallery opens. */
export type EditorTemplatesOption = readonly EditorTemplate[] | (() => readonly EditorTemplate[] | Promise<readonly EditorTemplate[]>);

const CATEGORY_KEYS: Record<string, MessageKey> = {
  onboarding: 'glCatOnboarding', newsletter: 'glCatNewsletter', promotion: 'glCatPromotion',
  event: 'glCatEvent', transactional: 'glCatTransactional', retention: 'glCatRetention',
};
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), [tabindex="0"]';
/** Width the email is laid out at in thumbnails (its usual content width + the page margin). */
const THUMB_W = 640;
/** Live thumbnail iframes at most (a host may pass hundreds of templates). */
export const MAX_LIVE_THUMBS = 24;

export function localize(v: LocalizedString | undefined, locale: string): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  const lang = locale.toLowerCase().split('-')[0];
  return v[locale] ?? v[lang] ?? v.en ?? Object.values(v).find((x) => typeof x === 'string') ?? '';
}

/** Accept only entries that can produce a design (bad host data is skipped, never thrown). Ids are unique. */
export function cleanTemplates(list: unknown): EditorTemplate[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.filter((t): t is EditorTemplate => {
    if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !t.id || seen.has(t.id)) return false;
    if (typeof t.create !== 'function' && (!t.design || typeof t.design !== 'object')) return false;
    if (typeof t.name !== 'string' && (!t.name || typeof t.name !== 'object')) return false;
    seen.add(t.id);
    return true;
  });
}

/** Templates matching a category ('' = all) and a search text (name, description, tags, category; any language; kana / width folded). */
export function filterTemplates(list: readonly EditorTemplate[], cat: string, query: string, label: (t: EditorTemplate) => string): EditorTemplate[] {
  const words = query.trim().split(/\s+/).map(foldSearch).filter(Boolean);
  return list.filter((t) => {
    if (cat && t.category !== cat) return false;
    if (!words.length) return true;
    const vals = (v: LocalizedString | undefined) => (v === undefined ? [] : typeof v === 'string' ? [v] : Object.values(v));
    const hay = foldSearch([label(t), ...vals(t.name), ...vals(t.description), ...(t.tags ?? []), t.category ?? ''].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

export function createGallery(ctx: EditorCtx, deps: {
  /** The host's `layout.breakpoints.sheet` (0 = never a sheet). */
  sheetBreakpoint(): number;
  announce(msg: string): void;
}) {
  const { store, t } = ctx;
  const { root } = ctx.dom;
  const uid = `mc-gl-${Math.random().toString(36).slice(2, 8)}`;
  const option = ctx.options.templates;

  let list: EditorTemplate[] | null = Array.isArray(option) ? cleanTemplates(option) : null;
  let status: 'idle' | 'loading' | 'error' | 'ready' = list ? 'ready' : 'idle';
  let el: HTMLElement | null = null;
  let backdrop: HTMLElement | null = null;
  let opener: HTMLElement | null = null;
  let inerted: HTMLElement[] = [];
  let io: IntersectionObserver | null = null;
  let ro: ResizeObserver | null = null;
  let query = '';
  let cat = '';
  let selected = '';
  let device: 'desktop' | 'mobile' = 'desktop';
  let detail = false; // sheet: the preview view is shown instead of the list
  let confirming = false;
  const designs = new Map<string, Design>();
  const thumbs = new Map<string, string>();

  const locale = () => ctx.i18n.locale;
  const nameOf = (tpl: EditorTemplate) => localize(tpl.name, locale()) || tpl.id;
  const sheet = () => { const bp = deps.sheetBreakpoint(); const w = root.clientWidth || window.innerWidth || 0; return bp > 0 && w > 0 && w <= bp; };
  const byId = (id: string) => list?.find((x) => x.id === id);
  const catLabel = (c: string) => (CATEGORY_KEYS[c] ? t(CATEGORY_KEYS[c]) : c);

  function designOf(tpl: EditorTemplate): Design | null {
    const key = `${tpl.id}\u0000${locale()}`;
    if (designs.has(key)) return designs.get(key)!;
    try {
      const d = normalizeDesign(tpl.create ? tpl.create({ locale: locale() }) : tpl.design);
      designs.set(key, d);
      return d;
    } catch { return null; }
  }
  function docOf(tpl: EditorTemplate): string {
    const key = `${tpl.id}\u0000${locale()}`;
    let doc = thumbs.get(key);
    if (doc === undefined) {
      const d = designOf(tpl);
      doc = d ? buildPreviewDoc(renderHtml(d, { blocks: ctx.blocks?.registry })) : '';
      thumbs.set(key, doc);
    }
    return doc;
  }
  const frame = (doc: string, title: string, cls: string) => {
    return h('iframe', { class: cls, sandbox: '', title, srcdoc: doc, loading: 'lazy', referrerpolicy: 'no-referrer', tabindex: '-1' });
  };
  /**
   * A click inside the (script-less) preview frame moves focus into it, where keydowns never reach the dialog (Esc, Tab
   * trap, shortcut guard). The parent window then loses focus: take it back to the dialog's main button.
   */
  const onWindowBlur = () => setTimeout(() => {
    const a = document.activeElement;
    if (el && a instanceof HTMLIFrameElement && el.contains(a)) (paneEl.querySelector<HTMLElement>('[data-action="replace"], [data-action="use"]') ?? searchEl).focus({ preventScroll: true });
  }, 0);
  /** Thumbnails with a live iframe, oldest first. */
  const live = new Set<HTMLElement>();

  // ---------- parts ----------
  let gridEl: HTMLElement, countEl: HTMLElement, paneEl: HTMLElement, listView: HTMLElement, chipsEl: HTMLElement, searchEl: HTMLInputElement;

  function visible(): EditorTemplate[] {
    return list ? filterTemplates(list, cat, query, nameOf) : [];
  }

  function renderChips() {
    const cats = [...new Set((list ?? []).map((x) => x.category).filter((c): c is string => !!c))];
    chipsEl.hidden = cats.length < 2;
    chipsEl.replaceChildren(...['', ...cats].map((c) => h('button', {
      type: 'button', class: 'mc-gl-chip', 'aria-pressed': String(cat === c), 'data-cat': c,
      'on:click': () => { cat = c; renderChips(); renderGrid(); },
    }, c ? catLabel(c) : t('glAll'))));
  }

  function renderGrid(focusSelected = false) {
    io?.disconnect();
    if (status === 'loading' || status === 'idle') { gridEl.replaceChildren(h('p', { class: 'mc-gl-msg', role: 'status' }, t('glLoading'))); countEl.textContent = ''; return; }
    if (status === 'error') {
      gridEl.replaceChildren(h('div', { class: 'mc-gl-msg', role: 'alert' }, h('p', {}, t('glError')),
        h('button', { type: 'button', class: 'mc-gl-btn', 'data-action': 'retry', 'on:click': () => void load(true) }, t('glRetry'))));
      countEl.textContent = '';
      return;
    }
    const items = visible();
    countEl.textContent = list!.length ? (items.length ? t(items.length === 1 ? 'glCountOne' : 'glCount', { n: items.length }) : t('glNoMatch', { q: query.trim() })) : t('glNone');
    if (!items.length) { gridEl.replaceChildren(h('p', { class: 'mc-gl-msg' }, list!.length ? t('glNoMatch', { q: query.trim() }) : t('glNone'))); return; }
    if (!items.some((x) => x.id === selected)) selected = items[0].id;
    const cards = items.map((tpl) => {
      const on = tpl.id === selected;
      const thumb = h('div', { class: 'mc-gl-thumb', 'aria-hidden': 'true', inert: true, 'data-tpl': tpl.id });
      const desc = localize(tpl.description, locale());
      return h('div', {
        class: 'mc-gl-card', role: 'option', id: `${uid}-${tpl.id}`, 'data-tpl': tpl.id, 'aria-selected': String(on), tabindex: on ? '0' : '-1',
        'on:click': () => choose(tpl.id, true),
        'on:keydown': (e: KeyboardEvent) => onCardKey(e, tpl.id),
      }, thumb, h('span', { class: 'mc-gl-name' }, nameOf(tpl)), desc ? h('span', { class: 'mc-gl-desc' }, desc) : null,
      tpl.category ? h('span', { class: 'mc-gl-tag' }, catLabel(tpl.category)) : null);
    });
    gridEl.replaceChildren(h('div', { class: 'mc-gl-cards', role: 'listbox', 'aria-label': t('glTitle'), 'aria-describedby': `${uid}-count` }, ...cards));
    // thumbnails: built when the card is about to scroll into view (all at once without IntersectionObserver)
    // and released again when they scroll away; never more than MAX_LIVE_THUMBS frames at once (oldest dropped first)
    live.clear();
    const release = (th: HTMLElement) => { th.replaceChildren(); live.delete(th); };
    const fill = (th: HTMLElement) => {
      if (th.firstChild) return;
      const tpl = byId(th.dataset.tpl!);
      if (!tpl) return;
      th.append(frame(docOf(tpl), '', 'mc-gl-thumb-frame'));
      live.add(th);
      for (const old of live) { if (live.size <= MAX_LIVE_THUMBS) break; if (old !== th) release(old); }
    };
    const thumbs = Array.from(gridEl.querySelectorAll<HTMLElement>('.mc-gl-thumb'));
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver((entries) => entries.forEach((en) => (en.isIntersecting ? fill : release)(en.target as HTMLElement)), { root: gridEl, rootMargin: '200px 0px' });
      thumbs.forEach((th) => io!.observe(th));
    } else thumbs.slice(0, MAX_LIVE_THUMBS).forEach(fill);
    fitThumbs();
    if (focusSelected) gridEl.querySelector<HTMLElement>('.mc-gl-card[tabindex="0"]')?.focus({ preventScroll: false });
    if (!sheet()) renderPane();
  }

  function renderPane(focusSel?: string) {
    const tpl = byId(selected);
    if (!tpl || status !== 'ready') { paneEl.replaceChildren(); return; }
    const name = nameOf(tpl);
    const desc = localize(tpl.description, locale());
    const dev = (d: 'desktop' | 'mobile') => h('button', {
      type: 'button', class: 'mc-gl-dev', 'aria-pressed': String(device === d), 'data-device': d, title: t(d), 'aria-label': t(d),
      'on:click': () => { device = d; renderPane(`[data-device="${d}"]`); },
    }, icon(d, 18));
    const wrap = h('div', { class: 'mc-gl-frame-wrap', 'data-device': device }, frame(docOf(tpl), t('glPreviewOf', { name }), 'mc-gl-frame'));
    const actions = confirming
      ? h('div', { class: 'mc-gl-confirm', role: 'alert' }, h('p', {}, t('glConfirm', { name })),
        h('div', { class: 'mc-gl-actions' },
          h('button', { type: 'button', class: 'mc-gl-btn', 'data-action': 'cancel', 'on:click': () => { confirming = false; renderPane('[data-action="use"]'); } }, t('glCancel')),
          h('button', { type: 'button', class: 'mc-gl-btn mc-gl-primary', 'data-action': 'replace', 'on:click': () => apply(tpl) }, t('glReplace'))))
      : h('div', { class: 'mc-gl-actions' }, h('button', { type: 'button', class: 'mc-gl-btn mc-gl-primary', 'data-action': 'use', 'on:click': () => use(tpl) }, t('glUse')));
    paneEl.replaceChildren(...[
      sheet() ? h('button', { type: 'button', class: 'mc-gl-back', 'data-action': 'back', 'on:click': () => back() }, icon('chevron', 16), t('glBack')) : null,
      h('div', { class: 'mc-gl-pane-head' },
        h('div', {}, h('h3', { class: 'mc-gl-pane-title', id: `${uid}-pane-title` }, name), desc ? h('p', { class: 'mc-gl-pane-desc' }, desc) : null),
        h('div', { class: 'mc-gl-devs', role: 'group', 'aria-label': t('pvDevice') }, dev('desktop'), dev('mobile'))),
      wrap, actions].filter((x): x is NonNullable<typeof x> => !!x));
    fitFrame(wrap);
    if (focusSel) paneEl.querySelector<HTMLElement>(focusSel)?.focus({ preventScroll: true });
  }

  /** Thumbnails show the email laid out at THUMB_W px, scaled to the card width (`--mc-gl-ts`, kept up to date on resize). */
  function fitThumbs() {
    const th = gridEl.querySelector<HTMLElement>('.mc-gl-thumb');
    if (th && th.clientWidth) gridEl.style.setProperty('--mc-gl-ts', String(th.clientWidth / THUMB_W));
  }

  /** Scale the email (laid out at its real width) down to the preview box. */
  function fitFrame(wrap: HTMLElement) {
    const f = wrap.firstElementChild as HTMLElement;
    const w = device === 'mobile' ? 375 : THUMB_W;
    requestAnimationFrame(() => {
      const box = wrap.clientWidth;
      const s = box ? Math.min(1, box / w) : 1;
      f.style.width = `${w}px`;
      f.style.height = `${Math.max(200, Math.round((wrap.clientHeight || 600) / s))}px`;
      f.style.transform = `scale(${s})`;
      wrap.style.setProperty('--mc-gl-s', String(s));
    });
  }

  function choose(id: string, viaPointerOrEnter: boolean) {
    selected = id;
    confirming = false;
    gridEl.querySelectorAll<HTMLElement>('.mc-gl-card').forEach((c) => {
      const on = c.dataset.tpl === id;
      c.setAttribute('aria-selected', String(on));
      c.tabIndex = on ? 0 : -1;
    });
    if (sheet()) {
      if (viaPointerOrEnter) showDetail();
    } else {
      renderPane();
      if (viaPointerOrEnter) gridEl.querySelector<HTMLElement>(`.mc-gl-card[data-tpl="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    }
  }

  function onCardKey(e: KeyboardEvent, id: string) {
    const cards = Array.from(gridEl.querySelectorAll<HTMLElement>('.mc-gl-card'));
    const i = cards.findIndex((c) => c.dataset.tpl === id);
    // columns of the grid as laid out (cards on the first row share its top)
    const cols = Math.max(1, cards.filter((c) => c.offsetTop === cards[0].offsetTop).length);
    let to = -1;
    if (e.key === 'ArrowRight') to = i + 1;
    else if (e.key === 'ArrowLeft') to = i - 1;
    else if (e.key === 'ArrowDown') to = i + cols;
    else if (e.key === 'ArrowUp') to = i - cols;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = cards.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (sheet()) choose(id, true);
      else paneEl.querySelector<HTMLElement>('[data-action="use"]')?.focus();
      return;
    } else return;
    e.preventDefault();
    to = Math.max(0, Math.min(cards.length - 1, to));
    const next = cards[to];
    choose(next.dataset.tpl!, false);
    next.focus();
  }

  function showDetail() {
    detail = true;
    el?.classList.add('mc-gl-detail');
    renderPane('[data-action="use"]');
  }
  function back() {
    detail = false;
    confirming = false;
    el?.classList.remove('mc-gl-detail');
    paneEl.replaceChildren();
    gridEl.querySelector<HTMLElement>('.mc-gl-card[tabindex="0"]')?.focus();
  }

  const isEmpty = () => store.design.rows.length === 0;
  function use(tpl: EditorTemplate) {
    if (isEmpty()) { apply(tpl); return; }
    confirming = true;
    renderPane('[data-action="replace"]');
  }

  /** Replace the design with the template as one labeled undo step, close and announce. */
  function apply(tpl: EditorTemplate) {
    const d = designOf(tpl);
    if (!d) return;
    const name = nameOf(tpl);
    const next = structuredClone(d);
    next.rows = next.rows.map((r) => cloneWithNewIds(r));
    store.selection = { kind: 'body' }; // the selected item is about to disappear
    store.change((cur) => {
      for (const k of Object.keys(cur)) delete (cur as unknown as Record<string, unknown>)[k];
      Object.assign(cur, next);
    }, { label: t('histApplyTemplate', { name }) });
    close(false);
    root.focus({ preventScroll: true });
    deps.announce(t('glApplied', { name, undo: isMacLike() ? '⌘Z' : 'Ctrl+Z' }));
  }

  async function load(force = false) {
    if (status === 'ready' && !force && list) return;
    if (typeof option !== 'function') { list = cleanTemplates(option ?? []); status = 'ready'; return; }
    status = 'loading';
    if (el) renderGrid();
    try {
      list = cleanTemplates(await option());
      status = 'ready';
    } catch {
      status = 'error';
    }
    if (el) { renderChips(); renderGrid(force); }
  }

  // ---------- dialog ----------
  function focusables(): HTMLElement[] {
    if (!el) return [];
    return Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => !n.closest('[hidden]') && n.offsetParent !== null || n === document.activeElement);
  }
  function onKeydown(e: KeyboardEvent) {
    e.stopPropagation(); // never reaches the editor shortcuts behind the dialog
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      if (confirming) { confirming = false; renderPane('[data-action="use"]'); }
      else if (detail && sheet()) back();
      else close();
      return;
    }
    if (e.key === 'ArrowDown' && e.target === searchEl) { e.preventDefault(); gridEl.querySelector<HTMLElement>('.mc-gl-card[tabindex="0"]')?.focus(); return; }
    if (e.key === 'Tab') {
      const list = focusables();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && (i === list.length - 1 || i === -1)) { e.preventDefault(); list[0].focus(); }
    }
  }
  const onFocusIn = (e: FocusEvent) => {
    if (el && root.contains(e.target as Node) && !el.contains(e.target as Node)) searchEl.focus();
  };

  function build(): HTMLElement {
    searchEl = h('input', {
      type: 'search', class: 'mc-gl-search', placeholder: t('glSearch'), 'aria-label': t('glSearch'), autocomplete: 'off', spellcheck: 'false', value: query,
      'aria-controls': `${uid}-grid`,
      'on:input': () => { query = searchEl.value; renderGrid(); },
    });
    chipsEl = h('div', { class: 'mc-gl-chips', role: 'group', 'aria-label': t('glCategories') });
    countEl = h('p', { class: 'mc-gl-count', id: `${uid}-count`, role: 'status', 'aria-live': 'polite' });
    gridEl = h('div', { class: 'mc-gl-grid', id: `${uid}-grid` });
    paneEl = h('section', { class: 'mc-gl-pane', 'aria-labelledby': `${uid}-pane-title` });
    listView = h('div', { class: 'mc-gl-list' }, h('div', { class: 'mc-gl-tools' }, h('label', { class: 'mc-gl-searchbox' }, searchEl), chipsEl), countEl, gridEl);
    const d = h('div', {
      class: 'mc-gl' + (sheet() ? ' mc-gl-sheet' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`, 'on:keydown': onKeydown,
    },
    h('div', { class: 'mc-gl-head' }, h('h2', { class: 'mc-gl-title', id: `${uid}-title` }, t('glTitle')),
      h('button', { type: 'button', class: 'mc-gl-x', 'data-action': 'close', title: t('glClose'), 'aria-label': t('glClose'), 'on:click': () => close() }, '×')),
    h('div', { class: 'mc-gl-body' }, listView, paneEl));
    return d;
  }

  function open() {
    if (el) { searchEl.focus(); return; }
    const a = document.activeElement as HTMLElement | null;
    opener = a && a !== document.body ? a : null;
    detail = false;
    confirming = false;
    el = build();
    backdrop = h('div', { class: 'mc-gl-backdrop', 'on:click': () => close() });
    // the rest of the editor (live regions stay, so announcements still reach screen readers); only what we set is restored
    inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('mc-live') && !c.hasAttribute('inert'));
    for (const c of inerted) c.setAttribute('inert', '');
    root.append(backdrop, el);
    if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => { fitThumbs(); const w = paneEl.querySelector<HTMLElement>('.mc-gl-frame-wrap'); if (w) fitFrame(w); }); ro.observe(el); }
    root.classList.add('mc-gl-open');
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('blur', onWindowBlur);
    renderChips();
    renderGrid();
    searchEl.focus({ preventScroll: true });
    if (status !== 'ready') void load();
  }

  function close(restoreFocus = true) {
    if (!el) return;
    io?.disconnect(); io = null;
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
    /** Whether the host gave templates (the gallery's entry points are shown only then). */
    available: option !== undefined && option !== null,
    open,
    close: () => close(),
    get isOpen() { return el !== null; },
    /** Locale change: rebuild an open dialog in the new language (thumbnails are cached per language). */
    refresh: () => {
      if (!el) return;
      const next = build();
      el.replaceWith(next);
      el = next;
      el.classList.toggle('mc-gl-detail', detail && sheet());
      renderChips();
      renderGrid();
      if (detail && sheet()) renderPane();
      searchEl.focus({ preventScroll: true });
    },
    destroy: () => close(false),
  };
}
export type Gallery = ReturnType<typeof createGallery>;

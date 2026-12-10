import type { HistoryLabel, Selection } from '../core/store.js';
import type { Block, Design, Row } from '../core/types.js';
import type { MessageKey } from '../i18n/index.js';
import { h } from './dom.js';
import { BLOCK_LABEL } from './panel.js';
import type { EditorCtx } from './context.js';

// ---------- labels: inferred centrally from the change (no call site has to pass one) ----------

const L = (key: MessageKey, name?: string): HistoryLabel => (name ? { key, name } : { key });

interface Loc { block: Block; col: string; index: number }
function indexBlocks(d: Design): Map<string, Loc> {
  const m = new Map<string, Loc>();
  for (const r of d.rows) for (const c of r.columns) c.blocks.forEach((block, index) => m.set(block.id, { block, col: c.id, index }));
  return m;
}
/** Equal content, ids ignored (a duplicate gets fresh ids). */
const sameContent = (a: unknown, b: unknown) => {
  const strip = (_k: string, v: unknown) => (_k === 'id' ? undefined : v);
  return JSON.stringify(a, strip) === JSON.stringify(b, strip);
};

/** Property name -> label of a change to it (blocks, rows and body share the names). */
function propLabel(prop: string, name: string): HistoryLabel {
  switch (prop) {
    case 'color': case 'backgroundColor': case 'contentBackgroundColor': return L('histChangeColor');
    case 'text': return L('histEditText');
    case 'src': return L('histChangeImage');
    case 'href': return L('histChangeLink');
    case 'padding': case 'innerPaddingX': case 'innerPaddingY': case 'height': return L('histChangeSpacing');
    case 'align': return L('histChangeAlign');
    case 'fontSize': case 'lineHeight': case 'fontFamily': case 'level': return L('histChangeTextStyle');
    case 'widthPercent': case 'thickness': case 'borderRadius': case 'contentWidth': return L('histChangeSize');
    default: return L('histEditName', name);
  }
}
const firstDiff = (a: object, b: object) => Object.keys({ ...a, ...b }).find((k) => !sameContent((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));

/**
 * Name an undo step from the design before and after it: add / delete / duplicate / move of rows and blocks, column layout,
 * then the first changed property ("Change color", "Edit text" ...). `selection` disambiguates swaps (moves act on the selection).
 * Pure; used as `store.labeler`, so every existing `store.change` call is labeled without touching its call site.
 */
/** Label name of a block type: the built-in's i18n key, a plugin type itself (resolved by `formatLabel`), else "block". */
const labelName = (type: string): string => (BLOCK_LABEL as Record<string, MessageKey | undefined>)[type] ?? (type.includes('/') ? type : 'histBlock');

export function inferLabel(before: Design, after: Design, selection: Selection = { kind: 'body' }): HistoryLabel {
  const bRowIds = new Set(before.rows.map((r) => r.id));
  const aRowIds = new Set(after.rows.map((r) => r.id));
  const addedRows = after.rows.filter((r) => !bRowIds.has(r.id));
  const removedRows = before.rows.filter((r) => !aRowIds.has(r.id));
  const bB = indexBlocks(before);
  const aB = indexBlocks(after);
  const addedBlocks = [...aB.values()].filter((l) => !bB.has(l.block.id));
  const removedBlocks = [...bB.values()].filter((l) => !aB.has(l.block.id));
  const blockName = (b: Block) => labelName(b.type);

  if (addedRows.length && !removedRows.length) {
    const row = addedRows[0];
    const inside = row.columns.flatMap((c) => c.blocks);
    if (inside.length && inside.every((b) => bB.has(b.id))) return L('histMove', blockName(inside[0])); // a block dropped between rows
    const i = after.rows.indexOf(row);
    if (inside.length && i > 0 && sameContent(after.rows[i - 1], row)) return L('histDuplicate', 'rowName');
    if (inside.length && row.columns.length === 1 && inside.every((b) => !bB.has(b.id)) && addedRows.length === 1 && inside.length === 1) return L('histAdd', blockName(inside[0]));
    return L('histAdd', 'rowName');
  }
  if (removedRows.length && !addedRows.length) return L('histDelete', 'rowName');
  if (addedBlocks.length && !removedBlocks.length) {
    const first = addedBlocks[0];
    const col = after.rows.flatMap((r) => r.columns).find((c) => c.id === first.col);
    const prev = col?.blocks[first.index - 1];
    if (addedBlocks.length === 1 && prev && bB.has(prev.id) && sameContent(prev, first.block)) return L('histDuplicate', blockName(first.block));
    return L('histAdd', blockName(first.block));
  }
  if (removedBlocks.length && !addedBlocks.length) return L('histDelete', blockName(removedBlocks[0].block));
  if (addedRows.length || removedRows.length || addedBlocks.length || removedBlocks.length) return L('histEdit'); // e.g. replaced content

  // same rows and blocks: layout, order, then properties
  const bRows = new Map(before.rows.map((r) => [r.id, r] as [string, Row]));
  for (const r of after.rows) if (!sameContent(r.ratios, bRows.get(r.id)!.ratios)) return L('histChangeLayout');
  if (after.rows.map((r) => r.id).join() !== before.rows.map((r) => r.id).join()) return L('histMove', 'rowName');
  const moved = [...aB.values()].filter((l) => {
    const b = bB.get(l.block.id)!;
    return b.col !== l.col || b.index !== l.index;
  });
  if (moved.length) {
    const pick = moved.find((l) => selection.kind === 'block' && l.block.id === selection.id) ?? moved.find((l) => bB.get(l.block.id)!.col !== l.col) ?? moved[0];
    return L('histMove', blockName(pick.block));
  }
  const k = firstDiff(before.body, after.body);
  if (k) return k === 'backgroundColor' || k === 'contentBackgroundColor' ? L('histChangeColor') : L('histEditSettings');
  for (const r of after.rows) {
    const b = bRows.get(r.id)!;
    const { columns: _c, ...ra } = r;
    const { columns: _d, ...rb } = b;
    const p = firstDiff(rb, ra);
    if (p) return propLabel(p, 'rowName');
  }
  for (const l of aB.values()) {
    const b = bB.get(l.block.id)!.block;
    const p = firstDiff(b, l.block);
    if (!p) continue;
    if (p === 'html') return l.block.type === 'text' ? L('histEditText') : L('histEditName', blockName(l.block));
    return propLabel(p, blockName(l.block));
  }
  return L('histEdit');
}

/**
 * An explicit undo label for an operation on a row or block, e.g. `itemLabel('histPaste', 'block', 'button')` -> "Paste button".
 * Callers pass it as `store.change(fn, { label })` where the difference alone would be misread (paste looks like an add,
 * cut like a delete, a swap names either block, an upload looks like an image change, a repeated default block like a duplicate).
 */
export function itemLabel(key: MessageKey, kind: 'row' | 'block', type?: string): HistoryLabel {
  return { key, name: kind === 'row' || !type ? 'rowName' : labelName(type) };
}

/** A label as display text in the current language (`null` -> the generic "Edit"). */
export function formatLabel(t: EditorCtx['t'], label: HistoryLabel | null, locale?: string, blockName?: (type: string) => string): string {
  if (label === null) return t('histEdit');
  if (typeof label === 'string') return label;
  // a custom block's label stores its type ("acme/card"); translated through the editor's block types
  let name = label.name ? (label.name.includes('/') ? (blockName?.(label.name) ?? label.name) : t(label.name as MessageKey)) : undefined;
  // English reads "Add button" / "Delete row": lower-case a capitalized noun (not acronyms such as "HTML") mid-sentence
  if (name && /^en\b/i.test(locale ?? '') && name.length > 1 && name !== name.toUpperCase()) name = name[0].toLowerCase() + name.slice(1);
  return t(label.key as MessageKey, name !== undefined ? { name } : undefined);
}

/** The public history (`editor.getHistory()` / `onHistoryChange`): translated labels, oldest step first. */
export interface EditorHistory {
  entries: { label: string; time: number }[];
  /** How many entries are applied (0 = the design as loaded). `entries.slice(index)` are undone steps that redo would re-apply. */
  index: number;
}

// ---------- the history popover (toolbar button) ----------

const CLOCK = '<svg class="mc-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 4.5V9H8"/><path d="M12 8v4.5l3 2"/></svg>';

/**
 * Toolbar "History" button + popover listing every undo step (newest first) with its time; choosing one jumps there
 * (`store.goTo`: repeated undo / redo, one notification). Keyboard: the list is a listbox (Up / Down / Home / End move,
 * Enter / Space jump, Escape closes and returns focus to the button). The popover lives on the editor root, so toolbar
 * re-renders (every canvas render) never destroy it.
 */
export function createHistory(ctx: EditorCtx, deps: { announce(msg: string): void; /** "Versions…" at the foot of the popover (with a `revisions` adapter). */ openVersions?: () => void }) {
  const { store, t } = ctx;
  const { root } = ctx.dom;
  let pop: HTMLElement | null = null;
  let focusIndex = 0;

  const history = (): EditorHistory => {
    const s = store.getHistory();
    return { entries: s.entries.map((e) => ({ label: formatLabel(t, e.label, ctx.i18n.locale, (ty) => ctx.blocks.name(ty)), time: e.time })), index: s.index };
  };
  const fmtTime = (ms: number) => {
    try { return new Intl.DateTimeFormat(ctx.i18n.locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(ms); } catch { return new Date(ms).toLocaleTimeString(); }
  };
  /** Something to show: undo steps, or (with a `revisions` adapter) the Versions entry. */
  const canOpen = () => store.getHistory().entries.length > 0 || !!deps.openVersions;
  const btnEl = () => ctx.dom.toolbar.querySelector<HTMLElement>('[data-action=history]');

  function button(): HTMLElement {
    const label = t('historyTitle');
    const b = h('button', {
      type: 'button', class: 'mc-tb-btn', title: label, 'aria-label': label, 'data-action': 'history', 'aria-haspopup': 'dialog', 'aria-expanded': String(!!pop),
      'on:click': () => (pop ? close(false) : open()),
    });
    b.innerHTML = CLOCK; // static, trusted markup
    b.disabled = !canOpen();
    return b;
  }

  function open() {
    if (pop) return;
    pop = h('div', {
      class: 'mc-history', role: 'dialog', 'aria-label': t('historyTitle'),
      'on:keydown': (e: KeyboardEvent) => {
        if (e.isComposing) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
        // Tab / Shift+Tab: close and continue the tab order from the History button (never out of the editor);
        // with "Versions…" Tab first moves between the list and that button
        else if (e.key === 'Tab') {
          const vb = pop?.querySelector<HTMLElement>('[data-action=versions]');
          const inList = !!(e.target as HTMLElement).closest('.mc-history-list');
          if (vb && inList && !e.shiftKey) { e.preventDefault(); vb.focus(); }
          else if (vb && e.target === vb && e.shiftKey) { e.preventDefault(); focusOption(focusIndex); }
          else close();
        }
        // `?` opens the shortcuts help (keyboard.ts, on the document): hand focus to the button first so the help returns there,
        // and close after this event has been dispatched. Not a microtask: browsers run those between listeners, which would
        // detach the event target before the document listener sees it (and the help would not open).
        else if (e.key === '?') {
          btnEl()?.focus();
          const mine = pop; // close only this popover: it may have been closed and reopened before the timer fires
          setTimeout(() => { if (pop === mine) close(false); }, 0);
        }
      },
    });
    root.append(pop);
    focusIndex = store.getHistory().index;
    renderList();
    place();
    btnEl()?.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    focusOption(focusIndex);
  }

  function close(returnFocus = true) {
    if (!pop) return;
    pop.remove();
    pop = null;
    document.removeEventListener('pointerdown', onOutside, true);
    const b = btnEl();
    b?.setAttribute('aria-expanded', 'false');
    if (returnFocus) b?.focus();
  }

  const onOutside = (e: Event) => {
    const n = e.target as Node;
    if (pop && !pop.contains(n) && !btnEl()?.contains(n)) close(false);
  };

  function place() {
    const b = btnEl();
    if (!pop || !b) return;
    const r = b.getBoundingClientRect();
    const rr = root.getBoundingClientRect();
    const w = Math.min(320, Math.max(200, rr.width - 16));
    const left = Math.max(8, Math.min(r.left - rr.left, rr.width - w - 8));
    pop.style.cssText = `left:${left}px;top:${r.bottom - rr.top + 6}px;width:${w}px`;
  }

  function renderList() {
    if (!pop) return;
    const hs = history();
    const title = h('div', { class: 'mc-history-head' });
    title.textContent = t('historyTitle');
    // newest first; position 0 = the design as loaded
    const rows: HTMLElement[] = [];
    for (let i = hs.entries.length; i >= 0; i--) {
      const current = i === hs.index;
      const undone = i > hs.index;
      const label = h('span', { class: 'mc-history-label' });
      label.textContent = i === 0 ? t('historyStart') : hs.entries[i - 1].label;
      const time = h('span', { class: 'mc-history-time' });
      time.textContent = i === 0 ? '' : fmtTime(hs.entries[i - 1].time);
      const state = h('span', { class: 'mc-vh' });
      state.textContent = undone ? ` (${t('historyUndone')})` : ''; // the current step is conveyed by aria-current
      rows.push(h('li', {
        role: 'option', class: 'mc-history-item' + (current ? ' current' : '') + (undone ? ' undone' : ''), 'aria-selected': 'false', ...(current ? { 'aria-current': 'step' } : {}),
        tabindex: '-1', 'data-index': String(i), 'on:click': () => jump(i),
      }, label, state, time));
    }
    const list = h('ul', { class: 'mc-history-list', role: 'listbox', 'aria-label': t('historyTitle'), 'on:keydown': onKeydown }, ...rows);
    const hint = h('p', { class: 'mc-history-hint' });
    hint.textContent = hs.entries.length ? t('historyHint') : t('historyEmpty');
    const openVersions = deps.openVersions;
    const versions = openVersions
      ? h('button', { type: 'button', class: 'mc-history-versions', 'data-action': 'versions', 'on:click': () => { close(false); openVersions(); } }, t('rvOpen'))
      : null;
    pop.replaceChildren(...([title, list, hint, versions] as (HTMLElement | null)[]).filter((x): x is HTMLElement => !!x));
    const opt = list.querySelector<HTMLElement>(`[data-index="${focusIndex}"]`) ?? list.querySelector<HTMLElement>('[aria-current=step]');
    if (opt) { opt.tabIndex = 0; opt.setAttribute('aria-selected', 'true'); }
  }

  function focusOption(i: number) {
    const list = pop?.querySelector('.mc-history-list');
    const opt = list?.querySelector<HTMLElement>(`[data-index="${i}"]`);
    if (!list || !opt) return;
    // listbox selection follows focus (the focused step is what Enter jumps to); the current position is aria-current="step"
    list.querySelectorAll<HTMLElement>('[role=option]').forEach((o) => { o.tabIndex = o === opt ? 0 : -1; o.setAttribute('aria-selected', String(o === opt)); });
    focusIndex = i;
    opt.focus({ preventScroll: true });
    opt.scrollIntoView?.({ block: 'nearest' });
  }

  function jump(i: number) {
    focusIndex = i;
    store.goTo(i); // -> history listener re-renders the list
    const hs = history();
    deps.announce(t('annHistoryJump', { label: i === 0 ? t('historyStart') : hs.entries[i - 1].label }));
    focusOption(i);
  }

  function onKeydown(e: KeyboardEvent) {
    const opt = (e.target as HTMLElement).closest<HTMLElement>('[role=option]');
    if (!opt || e.isComposing) return;
    const i = Number(opt.dataset.index);
    const max = store.getHistory().entries.length;
    const go = (to: number) => { e.preventDefault(); e.stopPropagation(); focusOption(Math.max(0, Math.min(max, to))); };
    if (e.key === 'ArrowDown') go(i - 1); // the list is newest first
    else if (e.key === 'ArrowUp') go(i + 1);
    else if (e.key === 'Home') go(max);
    else if (e.key === 'End') go(0);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); jump(i); }
  }

  /** Keep an open popover in sync (undo / redo / new steps while it is open). */
  const unsubscribe = store.subscribeHistory(() => {
    if (!pop) return;
    const had = pop.contains(document.activeElement);
    if (focusIndex > store.getHistory().entries.length) focusIndex = store.getHistory().index;
    renderList();
    place();
    if (had) focusOption(focusIndex);
  });

  /** Re-render an open popover (after `setLocale`: labels and times are formatted in the UI language). */
  function refresh() {
    if (!pop) return;
    const had = pop.contains(document.activeElement);
    pop.setAttribute('aria-label', t('historyTitle'));
    renderList();
    place();
    if (had) focusOption(focusIndex);
  }

  return { button, canOpen, open, close, refresh, history, isOpen: () => !!pop, destroy: () => { close(false); unsubscribe(); } };
}
export type History = ReturnType<typeof createHistory>;

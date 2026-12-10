import type { BlockType, Row } from '../core/types.js';
import { locales, type MessageKey } from '../i18n/index.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { BLOCK_ICON, BLOCK_LABEL, LAYOUTS, layoutPreview } from './panel.js';
import { scrollWithinEditor, type Actions, type InsertAt } from './actions.js';
import { createEditorBlocks, type EditorBlocks } from './blocks.js';
import type { EditorCtx } from './context.js';
import { SHEET_BREAKPOINT } from './layout.js';

/**
 * Block inserter (ROADMAP 1-1): the searchable "add" popover opened by the canvas `+` buttons, the empty-column / empty-canvas
 * buttons and the end-of-email appender. Also the entry point for the `/` slash command (1-2): `open(at, { query, focusSearch: false })`,
 * then `setQuery()` while the user types and `handleKey()` from the editable's keydown.
 *
 *   + button ──open(at)──▶ popover ── search ─▶ searchItems() ─▶ options ──Enter/click──▶ actions.insertBlockAt / insertRowAt
 *                                                                                          └─▶ select + scroll into view + announce
 */

export type InserterTab = 'blocks' | 'rows' | 'patterns';
export type InserterGroup = 'blocks' | 'rows' | 'patterns' | 'sections';

/** One insertable thing. `keywords` are matched in every language regardless of the UI locale (EN + JA incl. kana readings). */
export interface InserterItem {
  id: string;
  group: InserterGroup;
  label: string;
  keywords: string[];
  /** A built-in type or a custom (plugin) type such as "acme/card". */
  blockType?: string;
  /** Short description in the inline (slash) list: custom blocks' description, a saved section's category (built-ins use the HINTS dictionary). */
  hint?: string;
  ratios?: number[];
  /** Saved section (group `sections`): fresh copies of its rows for each insertion (sections-ui.ts). */
  rows?: () => Row[];
  /** Undo label of the insertion (rows items); default "Insert section: {label}". */
  insertLabel?: string;
  /** Visual for the grid tile (a thumbnail); default the block icon / layout preview. */
  visual?(): Node;
}

export interface InserterOpenOptions {
  /** Initial search text (slash command: the text after `/`). */
  query?: string;
  /** Initial tab when the query is empty. Default `blocks`. */
  tab?: InserterTab;
  /** Element (or viewport rect, e.g. the caret; a function is re-read on scroll / resize) the popover is placed next to. Default: the canvas centre. */
  anchor?: HTMLElement | DOMRect | (() => DOMRect | null);
  /**
   * Inline mode (slash command): a compact list next to the anchor that is driven from outside (`setQuery` / `handleKey`): no search
   * box or tabs, never a bottom sheet, focus never moves, an empty query lists everything and the first option is active.
   */
  inline?: boolean;
  /** Called with the id of the active option (or null) whenever it changes, for `aria-activedescendant` on an outside combobox. */
  onActive?(optionId: string | null): void;
  /** Do the insertion yourself instead of the default `insertBlockAt` / `insertRowAt` at the target (the popover is already closed). */
  insert?(item: InserterItem): void;
  /** Move focus into the search box (default true). The slash command keeps focus in the text and forwards keys via `handleKey`. */
  focusSearch?: boolean;
  /** With `focusSearch: false`: move focus to the dialog itself instead (touch: screen readers land in the dialog, no virtual keyboard pops up). */
  focusDialog?: boolean;
  /** Where focus goes when the popover is dismissed (Esc / close). Default: the anchor element. */
  returnFocus?: HTMLElement | null;
  /** Called after an item was inserted (the popover is already closed). */
  onInsert?(item: InserterItem): void;
  /** Called when the popover is dismissed without inserting. */
  onCancel?(): void;
}

// ---------- search (pure; exported for tests and the slash command) ----------

/** Aliases per block type. Japanese entries are matched after katakana -> hiragana folding, so one spelling covers both. */
const BLOCK_KEYWORDS: Record<BlockType, string[]> = {
  text: ['text', 'paragraph', 'body', 'copy', 'words', 'テキスト', '本文', 'ほんぶん', '文章', 'ぶんしょう', '段落', 'だんらく', '文字', 'もじ'],
  heading: ['heading', 'title', 'headline', 'header', 'h1', 'h2', '見出し', 'みだし', 'タイトル', '表題', 'ひょうだい', '題名', 'だいめい'],
  image: ['image', 'picture', 'photo', 'img', 'graphic', 'banner', 'logo', '画像', 'がぞう', '写真', 'しゃしん', 'イメージ', 'バナー', 'ロゴ'],
  button: ['button', 'cta', 'call to action', 'link', 'ボタン', 'リンク', '申し込み', 'もうしこみ'],
  divider: ['divider', 'separator', 'line', 'hr', 'rule', '区切り線', 'くぎりせん', '区切り', 'くぎり', '線', 'せん', '罫線', 'けいせん', 'ライン', 'セパレーター'],
  spacer: ['spacer', 'space', 'gap', 'blank', 'margin', '余白', 'よはく', 'スペース', '空白', 'くうはく', '間隔', 'かんかく', 'スペーサー'],
  html: ['html', 'code', 'custom', 'embed', 'raw', 'source', 'コード', 'カスタム', '埋め込み', 'うめこみ', 'ソース'],
};
const ROW_KEYWORDS = ['row', 'rows', 'layout', 'column', 'columns', 'grid', 'section', '行', 'ぎょう', 'レイアウト', '列', 'れつ', 'カラム', '段', 'だん', 'セクション'];

const BLOCK_TYPES = Object.keys(BLOCK_ICON) as BlockType[];

/** NFKC (full-width -> ASCII, half-width kana -> full), lower case, katakana -> hiragana, no whitespace. */
export function foldSearch(s: string): string {
  return s.normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, '');
}

/** Characters of `q` appear in `s` in order (ASCII fuzzy match, e.g. `imge` -> image). Returns a 0..1 tightness or 0. */
function subsequence(s: string, q: string): number {
  let i = 0;
  let first = -1;
  for (let j = 0; j < s.length && i < q.length; j++) if (s[j] === q[i]) { if (first < 0) first = j; i++; }
  if (i < q.length) return 0;
  return q.length / (s.length - first);
}

function scoreOne(hay: string, q: string, isLabel: boolean): number {
  if (!hay || !q) return 0;
  if (hay === q) return isLabel ? 100 : 90;
  if (hay.startsWith(q)) return isLabel ? 80 : 70;
  if (hay.includes(q)) return isLabel ? 55 : 50;
  // Typos / omissions: only for 2+ ASCII characters (CJK subsequences match far too much).
  if (q.length >= 2 && /^[\x20-\x7e]+$/.test(q)) { const f = subsequence(hay, q); if (f >= 0.5) return Math.round(20 + 20 * f); }
  return 0;
}

/** Best score of an item for an already folded query (0 = no match). */
export function scoreItem(item: InserterItem, q: string): number {
  const label = foldSearch(item.label);
  let best = scoreOne(label, q, true);
  for (const k of item.keywords) best = Math.max(best, scoreOne(foldSearch(k), q, false));
  return best;
}

/** Display order of the groups (the user's own sections before the built-in patterns, issue #84). */
export const GROUP_ORDER: readonly InserterGroup[] = ['blocks', 'rows', 'sections', 'patterns'];
/**
 * Group an item is shown in. While searching, saved sections and built-in patterns share one group ranked by score (a
 * section that only partly matches does not jump ahead of an exact pattern; on equal scores the section comes first).
 */
const shownGroup = (g: InserterGroup, searching: boolean): InserterGroup => (searching && g === 'sections' ? 'patterns' : g);

/**
 * Filter + rank items for a free-text query. A leading `/` is ignored (slash command). Multi-word queries ("2 columns", "画像 写真")
 * also match when every word matches on its own. Equal scores: saved sections before built-in patterns, then list order.
 */
export function searchItems(items: InserterItem[], query: string): InserterItem[] {
  const raw = query.trim().replace(/^\/+/, '');
  const q = foldSearch(raw);
  if (!q) return items.slice();
  const words = raw.split(/\s+/).map(foldSearch).filter(Boolean);
  const scored = items.map((item, i) => {
    let s = scoreItem(item, q);
    if (!s && words.length > 1) {
      const per = words.map((w) => scoreItem(item, w));
      if (per.every((x) => x > 0)) s = Math.min(...per) * 0.8;
    }
    return { item, s, i };
  }).filter((x) => x.s > 0);
  // equal scores: the user's saved sections before the built-in patterns (someone typing their own section's name means
  // it, issue #84), otherwise list order
  const tie = (x: InserterItem) => (x.group === 'patterns' ? 1 : 0);
  scored.sort((a, b) => b.s - a.s || tie(a.item) - tie(b.item) || a.i - b.i);
  return scored.map((x) => x.item);
}

/** Every label a key has in the built-in dictionaries (so "画像" finds Image in an English UI, and "image" in a Japanese one). */
const allLabels = (k: MessageKey, params?: Record<string, string | number>) =>
  Object.values(locales).map((m) => m[k].replace(/\{(\w+)\}/g, (_, p: string) => String(params?.[p] ?? '')));

/** The insertable items with labels in the current UI language. Read from the existing block metadata (no registry yet, 0-7). */
export function inserterItems(t: EditorCtx['t'], custom?: Pick<EditorBlocks, 'types' | 'isCustom' | 'name' | 'names' | 'keywords' | 'description'>): InserterItem[] {
  const blocks: InserterItem[] = BLOCK_TYPES.map((type) => ({
    id: `block:${type}`, group: 'blocks', label: t(BLOCK_LABEL[type]), blockType: type,
    keywords: [type, ...allLabels(BLOCK_LABEL[type]), ...BLOCK_KEYWORDS[type]],
  }));
  // this editor's custom blocks (EditorOptions.blocks), after the built-ins: title in every language, keywords, type id
  for (const type of custom?.types() ?? []) {
    if (!custom?.isCustom(type)) continue;
    blocks.push({ id: `block:${type}`, group: 'blocks', label: custom.name(type), blockType: type, hint: custom.description(type) || undefined,
      keywords: [type, type.split('/')[1], ...custom.names(type), ...custom.keywords(type)] });
  }
  const rows: InserterItem[] = LAYOUTS.map(({ ratios }) => {
    const n = ratios.length;
    const ratio = ratios.join(':');
    const count = n === 1 ? t('columnCount1') : t('columnsCount', { n });
    const equal = ratios.every((r) => r === ratios[0]);
    return {
      id: `row:${ratio}`, group: 'rows', label: equal ? count : `${count} (${ratios.join(' : ')})`, ratios,
      keywords: [ratio, ratios.join('-'), ratios.join('/'), `${n}col`, `${n}cols`, `${n}column`, `${n}columns`, `${n}列`, `${n}カラム`, `${n}段`,
        ...allLabels(n === 1 ? 'columnCount1' : 'columnsCount', { n }), ...ROW_KEYWORDS],
    };
  });
  return [...blocks, ...rows];
}

// ---------- popover ----------

const NARROW = SHEET_BREAKPOINT; // default sheet breakpoint when the editor does not pass the host's `layout.breakpoints.sheet`
const COLS: Record<InserterGroup, number> = { blocks: 3, rows: 2, patterns: 2, sections: 2 }; // grid columns (must match inserter.css)
/** One-line hints shown in the inline (slash) list. Block types without one (e.g. registered later) show the label only. */
const HINTS: Partial<Record<BlockType, MessageKey>> = {
  text: 'slashHintText', heading: 'slashHintHeading', image: 'slashHintImage', button: 'slashHintButton',
  divider: 'slashHintDivider', spacer: 'slashHintSpacer', html: 'slashHintHtml',
};
let seq = 0;

function searchIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'mc-ico' })) svg.setAttribute(k, v);
  const c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', '11'); c.setAttribute('cy', '11'); c.setAttribute('r', '6.5');
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', 'm16 16 4.5 4.5');
  svg.append(c, p);
  return svg;
}

/**
 * The insert popover. One instance per editor; `open()` while open re-targets it. Listeners on the document are added while open
 * and removed on close / `destroy()`.
 */
/**
 * The part of the page the user can see, in client (layout-viewport) coordinates. On phones the soft keyboard (and pinch zoom)
 * shrinks only `window.visualViewport`, not `innerHeight`, so a list placed against `innerHeight` can end up under the keyboard.
 */
export function visibleViewport(): { top: number; bottom: number; left: number; right: number; layoutH: number } {
  const layoutH = window.innerHeight || document.documentElement.clientHeight || 0;
  const layoutW = window.innerWidth || document.documentElement.clientWidth || 0;
  const vv = window.visualViewport;
  if (vv && vv.height > 0 && vv.width > 0) {
    return { top: vv.offsetTop, bottom: vv.offsetTop + vv.height, left: vv.offsetLeft, right: vv.offsetLeft + vv.width, layoutH };
  }
  return { top: 0, bottom: layoutH, left: 0, right: layoutW, layoutH };
}

export function createInserter(ctx: EditorCtx, deps: {
  actions: Pick<Actions, 'insertBlockAt' | 'insertRowAt' | 'insertRowsAt'>;
  /** More items (saved sections, group `sections`): searchable everywhere, listed in the Patterns tab. Undefined: the tab says "soon". */
  extraItems?(): InserterItem[];
  /** Label of the `sections` group / the Patterns tab when there are extra items. */
  extraLabel?(): string;
  /** Shown in the Patterns tab when `extraItems` returns nothing (a hint how to save one). */
  extraEmpty?(): string;
  /** The host's `layout.breakpoints.sheet` (0 = never a sheet). Default: `SHEET_BREAKPOINT`. */
  sheetBreakpoint?(): number;
  /** Called on each `open()` (saved sections refresh their list). */
  onOpen?(): void;
}) {
  // (unit tests build a partial ctx: the built-in block types then)
  const blocks = (ctx.blocks as EditorBlocks | undefined) ?? createEditorBlocks(undefined, () => ctx.i18n); // hand-built test contexts have none
  const { t } = ctx;
  const { root, canvasWrap } = ctx.dom;
  const uid = `mc-ins-${++seq}`;

  let pop: HTMLElement | null = null;
  let backdrop: HTMLElement | null = null;
  let input: HTMLInputElement | null = null;
  let body: HTMLElement | null = null;
  let tabsEl: HTMLElement | null = null;
  let countEl: HTMLElement | null = null;
  let srEl: HTMLElement | null = null; // persistent visually-hidden live region (result counts / no results)
  let locked: { el: HTMLElement; overflow: string } | null = null;
  let at: InsertAt = { kind: 'row', index: 0 };
  let opts: InserterOpenOptions = {};
  let tab: InserterTab = 'blocks';
  let query = '';
  let results: InserterItem[] = [];
  let active = -1;
  let navigating = false; // arrows were used since the last keystroke in the search box: Left/Right move options, not the caret
  let anchorEl: HTMLElement | null = null;
  let raf = 0;

  const isOpen = () => !!pop;
  /** Bottom sheet at the same widths as the properties sheet (`layout.breakpoints.sheet`, inclusive; 0 = never). Inline lists never are. */
  const sheet = () => {
    if (opts.inline) return false;
    const bp = deps.sheetBreakpoint ? deps.sheetBreakpoint() : NARROW;
    if (!(bp > 0)) return false;
    const w = root.clientWidth || window.innerWidth || 0;
    return (w > 0 && w <= bp) || (window.innerWidth > 0 && window.innerWidth <= bp);
  };

  function visibleItems(): InserterItem[] {
    const all = [...inserterItems(t, blocks), ...(deps.extraItems?.() ?? [])];
    if (query.trim().replace(/^\/+/, '')) return searchItems(all, query);
    if (opts.inline) return all;
    if (tab === 'patterns') return all.filter((i) => i.group === 'patterns' || i.group === 'sections');
    return all.filter((i) => i.group === tab);
  }

  /** Grid columns of a group: the `+` popover is a grid, the inline (slash) list one column. */
  const colsOf = (g: InserterGroup) => (opts.inline ? 1 : COLS[g]);

  function optionEl(item: InserterItem, i: number): HTMLElement {
    if (opts.inline) {
      // one row per option: icon (or the row layout's preview), label and a short hint, like a completion list
      const hintKey = item.blockType ? (HINTS as Record<string, MessageKey | undefined>)[item.blockType] : undefined;
      const hint = item.hint ?? (hintKey ? t(hintKey) : '');
      return h('div', {
        class: 'mc-ins-opt mc-ins-opt-row' + (i === active ? ' on' : ''), role: 'option', id: `${uid}-o${i}`, 'aria-selected': String(i === active), 'data-ins-item': item.id,
        'on:mousedown': (e: Event) => e.preventDefault(),
        'on:click': () => choose(item),
        'on:mousemove': () => { if (active !== i) setActive(i, false); },
      }, h('span', { class: 'mc-ins-opt-ico' }, item.blockType ? blocks.icon(item.blockType, 18) : item.rows ? icon('rows', 18) : layoutPreview(item.ratios ?? [1])),
      h('span', { class: 'mc-ins-opt-text' }, h('span', { class: 'mc-ins-opt-label' }, item.label), hint ? h('span', { class: 'mc-ins-opt-hint' }, hint) : null));
    }
    const visual = item.visual ? item.visual() : item.blockType ? blocks.icon(item.blockType, 24) : layoutPreview(item.ratios ?? [1]);
    return h('div', {
      class: 'mc-ins-opt' + (i === active ? ' on' : ''), role: 'option', id: `${uid}-o${i}`, 'aria-selected': String(i === active), 'data-ins-item': item.id,
      // keep focus in the search box (the option is chosen on click)
      'on:mousedown': (e: Event) => e.preventDefault(),
      'on:click': () => choose(item),
      'on:mousemove': () => { if (active !== i) setActive(i, false); },
    }, visual, h('span', { class: 'mc-ins-opt-label' }, item.label));
  }

  /** Sections and patterns shown as one group (a query is typed): set by renderBody, used by move. */
  let merged = false;

  function renderBody() {
    if (!pop || !body || !input || !tabsEl || !countEl || !srEl) return;
    const hasQuery = !!query.trim().replace(/^\/+/, '');
    const searching = hasQuery || !!opts.inline;
    // with a query, sections and patterns form one group in score order (a bare "/" keeps them apart, with headings);
    // results are in display order so the active index, the option ids, the arrow keys (move) and Enter all agree
    merged = hasQuery;
    const vis = visibleItems();
    results = GROUP_ORDER.flatMap((g) => vis.filter((r) => shownGroup(r.group, merged) === g));
    if (active >= results.length) active = results.length - 1;
    tabsEl.hidden = searching;
    for (const b of Array.from(tabsEl.children) as HTMLElement[]) {
      const on = b.dataset.insTab === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    const list = h('div', { class: 'mc-ins-list', role: 'listbox', id: `${uid}-list`, 'aria-label': searching ? t('insResults', { n: results.length }) : t(tab === 'rows' ? 'insTabRows' : 'insTabBlocks') });
    if (!searching && tab === 'patterns' && !results.length) {
      body.replaceChildren(h('div', { class: 'mc-ins-empty' }, icon('sparkle', 22), h('p', {}, deps.extraEmpty ? deps.extraEmpty() : t('insPatternsSoon'))), list);
    } else if (!results.length) {
      // the query is user text: always via a text node (h() never parses strings as HTML)
      // (the empty listbox stays: `aria-controls` of the combobox always points at it)
      body.replaceChildren(h('div', { class: 'mc-ins-empty' }, h('p', {}, t('insNoResults', { q: query.trim() }))), list);
    } else {
      let i = 0;
      const mixed = merged && results.some((r) => r.group === 'sections') && results.some((r) => r.group === 'patterns');
      const groupLabel = (g: InserterGroup) => (mixed && g === 'patterns' ? t('insPatternsSections') : g === 'sections' ? deps.extraLabel?.() ?? t('insTabPatterns') : g === 'patterns' ? t('insTabPatterns') : t(g === 'rows' ? 'insTabRows' : 'insTabBlocks'));
      // the Patterns tab shows its two groups (My sections, built-in patterns) with headings when both are there
      const both = tab === 'patterns' && results.some((r) => r.group === 'patterns') && results.some((r) => r.group === 'sections');
      for (const g of GROUP_ORDER) {
        const items = results.filter((r) => shownGroup(r.group, merged) === g);
        if (!items.length) continue;
        const grid = h('div', { class: opts.inline ? 'mc-ins-list1' : `mc-ins-grid mc-ins-grid-${g}`, role: 'group', 'aria-label': groupLabel(g) });
        if (searching || both) list.append(h('div', { class: 'mc-ins-group', 'aria-hidden': 'true' }, groupLabel(g)));
        for (const item of items) grid.append(optionEl(item, i++));
        list.append(grid);
      }
      body.replaceChildren(list);
    }
    body.setAttribute('aria-label', searching ? t('insResults', { n: results.length }) : tab === 'patterns' ? t('insTabPatterns') : t(tab === 'rows' ? 'insTabRows' : 'insTabBlocks'));
    countEl.textContent = searching ? t('insResults', { n: results.length }) : '';
    srEl.textContent = !searching ? '' : results.length ? t('insResults', { n: results.length }) : t('insNoResults', { q: query.trim() });
    input.setAttribute('aria-expanded', String(results.length > 0));
    syncActive();
  }

  function syncActive() {
    if (!pop || !input) return;
    pop.querySelectorAll<HTMLElement>('.mc-ins-opt').forEach((o, i) => { o.classList.toggle('on', i === active); o.setAttribute('aria-selected', String(i === active)); });
    if (active >= 0 && results[active]) input.setAttribute('aria-activedescendant', `${uid}-o${active}`);
    else input.removeAttribute('aria-activedescendant');
    opts.onActive?.(active >= 0 && results[active] ? `${uid}-o${active}` : null);
  }

  function setActive(i: number, scroll = true) {
    active = results.length ? Math.max(0, Math.min(i, results.length - 1)) : -1;
    syncActive();
    const o = scroll && active >= 0 && body ? body.querySelector<HTMLElement>(`#${uid}-o${active}`) : null;
    if (o && body) { // keep the active option visible inside the list only (never scroll the page)
      const r = o.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      if (r.top < b.top) body.scrollTop -= b.top - r.top + 4;
      else if (r.bottom > b.bottom) body.scrollTop += r.bottom - b.bottom + 4;
    }
  }

  /** Arrow movement in the grid: Left/Right step, Up/Down move by a grid row and cross into the next / previous group. */
  function move(key: string) {
    if (!results.length) return;
    if (active < 0) { setActive(key === 'ArrowUp' || key === 'ArrowLeft' ? results.length - 1 : 0); return; }
    if (key === 'ArrowLeft') return setActive(active - 1);
    if (key === 'ArrowRight') return setActive(active + 1);
    // the groups as shown (renderBody): with a query, sections and patterns are one grid
    const grp = (r: InserterItem) => shownGroup(r.group, merged);
    const g = grp(results[active]);
    const groupIdx = results.map((r, i) => (grp(r) === g ? i : -1)).filter((i) => i >= 0);
    const pos = groupIdx.indexOf(active);
    const cols = colsOf(g);
    const col = pos % cols;
    if (key === 'ArrowDown') {
      if (pos + cols < groupIdx.length) return setActive(groupIdx[pos + cols]);
      if (Math.floor(pos / cols) < Math.floor((groupIdx.length - 1) / cols)) return setActive(groupIdx[groupIdx.length - 1]); // short last row
      const next = groupIdx[groupIdx.length - 1] + 1;
      if (next < results.length) { const ng = grp(results[next]); const n = results.filter((r) => grp(r) === ng).length; return setActive(next + Math.min(col, n - 1)); }
      return setActive(active); // stay
    }
    if (key === 'ArrowUp') {
      if (pos - cols >= 0) return setActive(groupIdx[pos - cols]);
      const prev = groupIdx[0] - 1;
      if (prev >= 0) {
        const pg = grp(results[prev]);
        const pIdx = results.map((r, i) => (grp(r) === pg ? i : -1)).filter((i) => i >= 0);
        const lastRow = Math.floor((pIdx.length - 1) / colsOf(pg)) * colsOf(pg);
        return setActive(pIdx[Math.min(lastRow + col, pIdx.length - 1)]);
      }
      return setActive(active);
    }
  }

  function setTab(next: InserterTab, focusTab = false) {
    tab = next;
    active = -1;
    renderBody();
    if (focusTab) tabsEl?.querySelector<HTMLElement>(`[data-ins-tab="${next}"]`)?.focus();
  }

  /**
   * Keys for the popover. Called by its own keydown handler, and by the slash command (1-2) with the editable's keydown.
   * Returns true when the key was used (the caller should then not act on it).
   */
  function handleKey(e: KeyboardEvent): boolean {
    if (!pop || e.isComposing) return false;
    const k = e.key;
    const inSearch = opts.focusSearch === false || e.target === input;
    if (k === 'Escape') { close({ cancelled: true }); return true; }
    if (k === 'ArrowDown' || k === 'ArrowUp') { navigating = true; move(k); return true; }
    // (inline list: Left / Right always move the caret in the text)
    if ((k === 'ArrowLeft' || k === 'ArrowRight') && !opts.inline && (navigating || !query) && inSearch && active >= 0) { move(k); return true; }
    if ((k === 'Home' || k === 'End') && navigating) { setActive(k === 'Home' ? 0 : results.length - 1); return true; }
    if (k === 'Enter' && inSearch) {
      const item = results[active >= 0 ? active : 0];
      if (item) { choose(item); return true; }
      return false;
    }
    return false;
  }

  function onPopKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (e.key === 'Tab') { // focus stays in the dialog: search -> close (bottom sheet only) -> tab list -> search
      const stops = Array.from(pop!.querySelectorAll<HTMLElement>('input, [role=tab][tabindex="0"], .mc-ins-x')).filter((el) => !el.closest('[hidden]') && getComputedStyle(el).display !== 'none');
      const i = stops.indexOf(target);
      const to = stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
      e.preventDefault();
      to?.focus();
    } else if (target.getAttribute('role') === 'tab' && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      const order: InserterTab[] = ['blocks', 'rows', 'patterns'];
      const i = order.indexOf(tab);
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (i + (e.key === 'ArrowRight' ? 1 : 2)) % 3;
      setTab(order[to], true);
    } else if (target.getAttribute('role') === 'tab' && e.key === 'ArrowDown') {
      input?.focus();
      navigating = true;
      setActive(0);
    } else if (e.key === 'Escape' || target === input || target === pop) {
      if (!handleKey(e)) return;
    } else return;
    e.preventDefault();
  }
  /** No key pressed inside the popover ever reaches the editor shortcuts (Esc, Delete, `?`, Ctrl+Z ...). Native defaults are kept. */
  const onPopKeydownOuter = (e: KeyboardEvent) => { onPopKeydown(e); e.stopPropagation(); };

  function choose(item: InserterItem) {
    const where = at;
    const done = opts.onInsert;
    close({ silent: true }); // focus moves to the new item (actions), not back to the opener
    if (opts.insert) opts.insert(item);
    else if (item.blockType) deps.actions.insertBlockAt(item.blockType, where, { focus: true });
    else if (item.ratios) deps.actions.insertRowAt(item.ratios, where, { focus: true });
    else if (item.rows) deps.actions.insertRowsAt(item.rows(), where, { focus: true, name: item.label, label: item.insertLabel ?? t('histInsertSection', { name: item.label }) });
    done?.(item);
  }

  function place() {
    if (!pop) return;
    const rr = root.getBoundingClientRect();
    if (sheet()) {
      // the sheet spans the editor (not the whole page when embedded in a narrow container) and sits at the visible bottom of it
      // (fixed position: `bottom` counts from the layout viewport, so a soft keyboard that only shrinks the visual one is added)
      const vp = visibleViewport();
      const vw = vp.right || rr.right;
      const vh = vp.layoutH || rr.bottom;
      const left = Math.max(vp.left, rr.left);
      const right = Math.min(vw, rr.right || vw);
      const bottom = Math.max(0, vh - Math.min(vp.bottom || vh, rr.bottom || vh));
      const box = `left:${Math.round(left)}px;width:${Math.round(Math.max(0, right - left)) || vw}px;bottom:${Math.round(bottom)}px`;
      pop.classList.add('mc-ins-sheet');
      pop.style.cssText = box;
      if (backdrop) backdrop.style.cssText = `${box};top:${Math.round(Math.max(0, rr.top))}px`;
      return;
    }
    pop.classList.remove('mc-ins-sheet');
    const a = anchorEl ? anchorEl.getBoundingClientRect() : anchorRect() ?? canvasWrap.getBoundingClientRect();
    const w = Math.min(opts.inline ? 300 : 360, Math.max(240, rr.width - 16));
    const vp = visibleViewport(); // above a phone's soft keyboard, not just inside the layout viewport
    const visTop = Math.max(rr.top, vp.top) + 8;
    const visBottom = Math.min(rr.bottom, vp.bottom || rr.bottom) - 8;
    const below = visBottom - a.bottom - 6;
    const above = a.top - visTop - 6;
    const maxH = Math.max(200, Math.min(440, Math.max(below, above)));
    const h0 = Math.min(maxH, pop.offsetHeight || maxH);
    let top = below >= h0 || below >= above ? a.bottom + 6 : a.top - 6 - h0;
    top = Math.min(top, visBottom - Math.min(h0, maxH)); // never under the bottom of what is visible (e.g. the soft keyboard)
    const cx = a.left + a.width / 2;
    // inline (caret) lists start at the caret, like a text-editor completion list; others are centred on their anchor
    const left = Math.max(rr.left + 8, Math.min(opts.inline ? a.left - 12 : cx - w / 2, rr.right - w - 8));
    pop.style.cssText = `left:${Math.round(left - rr.left)}px;top:${Math.round(Math.max(visTop, top) - rr.top)}px;width:${Math.round(w)}px;max-height:${Math.round(maxH)}px`;
  }
  function anchorRect(): DOMRect | null {
    const a = opts.anchor;
    if (typeof a === 'function') return a();
    return a instanceof DOMRect ? a : null;
  }
  const schedulePlace = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; place(); }); };

  const onDocPointer = (e: Event) => {
    const target = e.target as Node;
    if (!pop || pop.contains(target)) return;
    if (anchorEl && anchorEl.contains(target)) return; // the opener toggles itself
    close({ cancelled: true, restoreFocus: false });
  };
  const onFocusOut = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (pop && to && !pop.contains(to) && (opts.focusSearch !== false || opts.focusDialog)) close({ cancelled: true, restoreFocus: false });
  };

  /** Open (or re-target) the popover for an insertion at `at`. */
  function open(target: InsertAt, o: InserterOpenOptions = {}) {
    if (pop) close({ cancelled: true, restoreFocus: false }); // re-targeting cancels the previous request (its onCancel runs)
    deps.onOpen?.();
    at = target;
    opts = { focusSearch: true, ...o };
    tab = o.tab ?? 'blocks';
    query = o.query ?? '';
    active = query.trim() || o.inline ? 0 : -1;
    navigating = false;
    anchorEl = o.anchor instanceof HTMLElement ? o.anchor : null;
    anchorEl?.closest<HTMLElement>('.mc-ins')?.classList.add('mc-ins-on');

    input = h('input', {
      type: 'search', class: 'mc-ins-input', placeholder: t('insSearch'), 'aria-label': t('insSearch'), role: 'combobox', 'aria-autocomplete': 'list',
      'aria-controls': `${uid}-list`, 'aria-expanded': 'true', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go', value: query,
      'on:input': () => { query = input!.value; navigating = false; active = query.trim() ? 0 : -1; renderBody(); },
    });
    const tabs: [InserterTab, MessageKey][] = [['blocks', 'insTabBlocks'], ['rows', 'insTabRows'], ['patterns', 'insTabPatterns']];
    tabsEl = h('div', { class: 'mc-ins-tabs', role: 'tablist', 'aria-label': t('insDialog') }, ...tabs.map(([k, key]) =>
      h('button', { type: 'button', role: 'tab', class: 'mc-ins-tab', 'data-ins-tab': k, 'aria-controls': `${uid}-body`, 'on:click': () => setTab(k) }, t(key))));
    body = h('div', { class: 'mc-ins-body', id: `${uid}-body`, ...(opts.inline ? {} : { role: 'tabpanel' }) });
    countEl = h('span', { class: 'mc-ins-count' });
    srEl = h('span', { class: 'mc-ins-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
    const asSheet = sheet();
    // inline (slash) mode is a plain listbox popup of the editable (the combobox), not a dialog: focus never leaves the text
    const popRole = opts.inline ? {} : { role: 'dialog', 'aria-label': t('insDialog'), ...(asSheet ? { 'aria-modal': 'true' } : {}) };
    pop = h('div', { class: 'mc-ins-pop' + (opts.inline ? ' mc-ins-inline' : ''), ...popRole, tabindex: '-1', 'on:keydown': onPopKeydownOuter, 'on:focusout': onFocusOut },
      srEl,
      h('div', { class: 'mc-ins-head' },
        h('label', { class: 'mc-ins-search' }, searchIcon(), input),
        h('button', { type: 'button', class: 'mc-ins-x', title: t('insClose'), 'aria-label': t('insClose'), 'on:click': () => close({ cancelled: true }) }, '×')),
      tabsEl, body,
      h('div', { class: 'mc-ins-foot', 'aria-hidden': 'true' }, h('span', {}, t('insKeysHint')), countEl));
    if (asSheet) {
      backdrop = h('div', { class: 'mc-ins-backdrop', 'on:click': () => close({ cancelled: true, restoreFocus: false }) });
      root.append(backdrop);
    }
    root.append(pop);
    renderBody();
    place();
    if (asSheet) { bringIntoView(); lockScroll(); place(); } // re-measure: bringing the anchor into view may have scrolled the page
    if (opts.focusSearch !== false) {
      input.focus({ preventScroll: true });
      if (query) input.setSelectionRange(query.length, query.length);
    } else if (opts.focusDialog) pop.focus({ preventScroll: true });
    document.addEventListener('pointerdown', onDocPointer, true);
    document.addEventListener('scroll', schedulePlace, { passive: true, capture: true }); // any scroller (canvas, stacked main, page)
    window.addEventListener('resize', schedulePlace);
    // the soft keyboard opening / closing and pinch zoom change only the visual viewport
    window.visualViewport?.addEventListener('resize', schedulePlace);
    window.visualViewport?.addEventListener('scroll', schedulePlace);
  }

  /** Bottom sheet: the page / editor behind it does not scroll (restored on close). */
  function lockScroll() {
    root.classList.add('mc-ins-locked');
    locked = { el: document.documentElement, overflow: document.documentElement.style.overflow };
    document.documentElement.style.overflow = 'hidden';
  }
  function unlockScroll() {
    root.classList.remove('mc-ins-locked');
    if (locked) { locked.el.style.overflow = locked.overflow; locked = null; }
  }

  /** Bottom sheet: make sure the insertion point is visible above the sheet. */
  function bringIntoView() {
    if (!pop || !anchorEl) return;
    const a = anchorEl.getBoundingClientRect();
    const sheetTop = pop.getBoundingClientRect().top;
    if (a.bottom > sheetTop - 8 || a.top < 0) scrollWithinEditor(anchorEl, root, 'start');
  }

  function close(o: { cancelled?: boolean; restoreFocus?: boolean; silent?: boolean } = {}) {
    if (!pop) return;
    const hadFocus = pop.contains(document.activeElement);
    const cb = opts;
    pop.remove();
    backdrop?.remove();
    pop = backdrop = input = body = tabsEl = countEl = srEl = null;
    unlockScroll();
    cancelAnimationFrame(raf); raf = 0;
    document.removeEventListener('pointerdown', onDocPointer, true);
    document.removeEventListener('scroll', schedulePlace, { capture: true });
    window.removeEventListener('resize', schedulePlace);
    window.visualViewport?.removeEventListener('resize', schedulePlace);
    window.visualViewport?.removeEventListener('scroll', schedulePlace);
    root.querySelectorAll('.mc-ins-on').forEach((el) => el.classList.remove('mc-ins-on'));
    const back = cb.returnFocus !== undefined ? cb.returnFocus : anchorEl;
    anchorEl = null;
    if (o.silent) return;
    if (o.restoreFocus !== false && (hadFocus || !root.contains(document.activeElement))) {
      if (back?.isConnected) back.focus({ preventScroll: true });
      else root.focus({ preventScroll: true });
    }
    if (o.cancelled) cb.onCancel?.();
  }

  /** Slash command: update the search text while the user keeps typing in the editable. */
  function setQuery(q: string) {
    if (!pop || !input) return;
    query = q;
    input.value = q;
    navigating = false;
    active = q.trim().replace(/^\/+/, '') || opts.inline ? 0 : -1;
    renderBody();
    place(); // the list's height changes with the results
  }

  // While anything is dragged the `+` controls are inert so drop targets are exactly as before, and an open popover closes.
  // Internal drags (palette tile, block / row handle, list item; mouse HTML5 and touch / pen alike) come from dnd.ts as
  // `mc:dragstart` / `mc:dragend`. A file dragged in from the OS only shows up as HTML5 `dragenter` and ends with `drop` / `dragend`
  // (or, if it leaves the window, with the next `pointermove`, which never fires during a native drag).
  let internal = false;
  const dragOn = () => { if (!root.classList.contains('mc-ins-dragging')) { root.classList.add('mc-ins-dragging'); close({ cancelled: true, restoreFocus: false }); } };
  const dragOff = () => root.classList.remove('mc-ins-dragging');
  const onMcDragStart = () => { internal = true; dragOn(); };
  const onMcDragEnd = () => { internal = false; dragOff(); };
  const onOsDragEnter = () => { if (!internal) dragOn(); };
  const onOsDragEnd = () => { if (!internal) dragOff(); };
  root.addEventListener('mc:dragstart', onMcDragStart);
  root.addEventListener('mc:dragend', onMcDragEnd);
  root.addEventListener('dragenter', onOsDragEnter, true);
  document.addEventListener('dragend', onOsDragEnd, true);
  document.addEventListener('drop', onOsDragEnd, true);
  root.addEventListener('pointermove', onOsDragEnd, { passive: true });

  return {
    open, close: () => close({ cancelled: true }), isOpen, setQuery, handleKey,
    /** Re-list the options (extra items changed while open); keeps the query and the active option. */
    refresh: () => { if (pop) renderBody(); },
    /** Id of the element holding the options (for `aria-controls` on an outside combobox). */
    controlsId: `${uid}-list`,
    /** The current insertion target (undefined when closed). */
    target: (): InsertAt | undefined => (pop ? at : undefined),
    destroy: () => {
      close({ silent: true, restoreFocus: false });
      root.removeEventListener('mc:dragstart', onMcDragStart);
      root.removeEventListener('mc:dragend', onMcDragEnd);
      root.removeEventListener('dragenter', onOsDragEnter, true);
      root.removeEventListener('pointermove', onOsDragEnd);
      document.removeEventListener('dragend', onOsDragEnd, true);
      document.removeEventListener('drop', onOsDragEnd, true);
    },
  };
}
export type Inserter = ReturnType<typeof createInserter>;

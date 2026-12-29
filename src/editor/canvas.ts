import { renderBlockContent, paddingCss } from '../core/render.js';
import { itemLock, lockIndex, rowTakesBlocks, type ItemLock } from '../core/lock.js';
import { safeImgSrc } from '../core/safe.js';
import { tagSpans } from '../core/merge-tag-scan.js';
import type { RenderOptions } from '../core/render/shared.js';
import type { Block, CustomBlock, Row } from '../core/types.js';
import { blockDroppedUrls } from './image-url.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { conditionsById, type DisplayCondition } from '../core/conditions.js';
import type { Actions } from './actions.js';
import type { Chrome } from './chrome.js';
import type { Dnd } from './dnd.js';
import type { TextEditing } from './text-edit.js';
import type { Inserter, InserterTab } from './inserter.js';
import type { EditorCtx } from './context.js';
import type { InsertAt } from './actions.js';

/** The email canvas: rows, columns and blocks (rendered with the same code as the export), roving tab stop, link guards. */
export function createCanvas(ctx: EditorCtx, deps: {
  actions: Pick<Actions, 'selectBlock'>;
  chrome: Pick<Chrome, 'actionBtns' | 'placeChrome'>;
  dnd: Pick<Dnd, 'handle'>;
  text: Pick<TextEditing, 'attachEditable'>;
  inserter: Pick<Inserter, 'open'>;
  /** Opens the template gallery; the empty canvas then offers "Start from a template" (only when the host gave templates). */
  openGallery?: () => void;
  /** Image block ids with an upload in flight. */
  uploading: ReadonlySet<string>;
  /** Media Library for an empty image block (only when the host passed `media`). */
  openMedia?: (blockId: string) => void;
  /** Merge tag chips for blocks that are not edited in place (the button label); text / heading go through `attachEditable`. */
  decorateStatic?: (content: HTMLElement) => void;
  /** The editor's merge-tag syntax (a plugin attribute over its maxLength is cut keeping custom-delimiter tags whole, #127). */
  mergeTagSyntax?: () => RenderOptions['mergeTagSyntax'];
  renderToolbar(): void;
  /** An image of the design failed to load (or loaded after failing): the checks re-run. */
  imagesChanged?: () => void;
}) {
  const { store, state, t } = ctx;
  const { root, canvas, canvasWrap, page } = ctx.dom;
  const { selectBlock } = deps.actions;
  const { actionBtns, placeChrome } = deps.chrome;
  const { handle } = deps.dnd;
  const { attachEditable } = deps.text;
  const { uploading } = deps;

  // ---------- inserter entry points (`+` buttons). Absolutely positioned: they never change the canvas layout (= the email). ----------
  let lastPointer = ''; // pointerType of the last press: a touch opens the popover without focusing search (no virtual keyboard over it)
  canvasWrap.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);
  canvasWrap.addEventListener('keydown', () => { lastPointer = ''; }, true);
  // content locking (core/lock.ts): what the UI offers on a locked item ('author': everything, badges only)
  const enforce = ctx.options.locking !== 'author';
  let locks = new Map<string, ItemLock>(); // (built once per render: O(n))
  const lockOf = (kind: 'row' | 'block', id: string): ItemLock => locks.get(id) ?? itemLock(store.design, kind, id);
  const lockBadge = (): HTMLElement => h('span', { class: 'mc-lock-badge', title: t('lockLocked'), 'aria-hidden': 'true' }, icon('lock', 12));
  const ownSel = (ids: string[]) => store.selection.kind !== 'body' && ids.includes(store.selection.id);

  function openAt(btn: HTMLElement, at: InsertAt, tab: InserterTab) {
    // An edge strip is mouse-only (never a tab stop): on Esc focus goes back to its block, not to the strip (a focused strip would draw
    // its round `+` over the block content).
    const edge = btn.classList.contains('mc-ins-btn') ? btn.closest<HTMLElement>('.mc-block') : null;
    deps.inserter.open(at, { anchor: btn, tab, focusSearch: lastPointer !== 'touch', focusDialog: true, ...(edge ? { returnFocus: edge } : {}) });
  }
  /** A `+` that opens the inserter. `focusable`: in the tab order (only around the selection, so Tab is not flooded). */
  function insButton(cls: string, label: string, at: InsertAt, tab: InserterTab, focusable: boolean, key: string, ...kids: (Node | string)[]) {
    return h('button', {
      type: 'button', class: cls, title: label, 'aria-label': label, tabindex: focusable ? undefined : '-1', 'data-ins': key, // (buttons are tab stops by default; no tabindex="0" so the item roving stays the only explicit stop)
      'on:click': (e: Event) => { e.stopPropagation(); openAt(e.currentTarget as HTMLElement, at, tab); },
    }, ...(kids.length ? kids : [icon('plus', 14)]));
  }
  /**
   * Between blocks (mouse): a hit strip just inside each block edge, `clamp(0, 50% - 2px, 4px)` of the block's height (every block
   * has one at its top and one at its bottom, so the gap between two blocks is a 4px + 4px strip, and the middle 4px of even a thin
   * spacer / divider stay clickable; see inserter.css). Hovering the strip reveals the round `+` and a guide line. Not a tab stop: keyboard and touch use the `+` in the
   * selected block's toolbar.
   */
  const blockIns = (pos: 'before' | 'after', b: Block, colId: string, index: number) => {
    const label = t(pos === 'after' ? 'insAddBlockAfter' : 'insAddBlockBefore', { name: ctx.blocks.name(b.type) });
    return h('div', { class: `mc-ins mc-ins-blk mc-ins-${pos}` }, h('span', { class: 'mc-ins-line', 'aria-hidden': 'true' }),
      insButton('mc-ins-btn', label, { kind: 'col', colId, index: pos === 'after' ? index + 1 : index }, 'blocks', false, `${pos}|${b.id}`, h('span', { class: 'mc-ins-dot', 'aria-hidden': 'true' }, icon('plus', 14))));
  };
  /** Between rows (mouse): a small `+` in the left page margin at the row edge, outside the email content. */
  const rowIns = (pos: 'before' | 'after', row: Row, index: number, shown: boolean) => {
    const label = t(pos === 'after' ? 'insAddRowAfter' : 'insAddRowBefore', { n: index + 1 });
    return h('div', { class: `mc-ins mc-ins-row mc-ins-${pos}` + (shown ? ' mc-ins-near' : '') }, h('span', { class: 'mc-ins-line', 'aria-hidden': 'true' }),
      insButton('mc-ins-rbtn', label, { kind: 'row', index: pos === 'after' ? index + 1 : index }, 'rows', false, `row-${pos}|${row.id}`, icon('plus', 12)));
  };
  /** The `+` at the end of the selected block's / row's floating toolbar (the right end stays on screen in narrow columns): the keyboard and touch entry point. */
  const chromeIns = (label: string, at: InsertAt, tab: InserterTab, id: string) => {
    const btn = insButton('mc-chrome-ins', label, at, tab, true, `chrome|${id}`, icon('plus', 15));
    btn.dataset.act = 'insert'; // focus.ts restores focus to it across re-renders
    return btn;
  };

  /**
   * The note shown on the canvas instead of an image that cannot be shown (en / ja; details in the properties panel).
   * `role="note"`, not an alert: the canvas re-renders on every edit, and the panel already announces the reason once.
   */
  function imageNote(src: string, why: 'bad' | 'load' | 'merge' | 'url'): HTMLElement {
    const text = t(why === 'bad' ? 'imgBadUrl' : why === 'load' ? 'imgLoadError' : why === 'url' ? 'urlBadNote' : 'imgMergeTagPreview');
    return h('div', { class: `mc-img-ph mc-img-note mc-img-${why}`, role: 'note', 'data-img-note': why },
      icon(why === 'merge' ? 'braces' : 'warn', 28), h('span', { class: 'mc-img-note-text' }, text), h('span', { class: 'mc-img-note-url' }, src.length > 120 ? `${src.slice(0, 117)}...` : src));
  }
  /**
   * Images of a block (image block, plugin blocks' `ctx.image`, custom HTML) that cannot be shown:
   * - a src `ctx.image` rejected (canvas-only marker `data-mc-img-bad`): the "bad URL" note;
   * - an image that fails to load (404, a web page, blocked, nothing to show): the "could not load" note, remembered for
   *   the checks (`image-not-loaded`). A URL already known to fail gets the note right away (no flash of an empty block
   *   on every re-render) while it is tried again in the background; one that loads is shown and forgotten.
   */
  function watchImages(content: HTMLElement) {
    for (const m of Array.from(content.querySelectorAll<HTMLElement>('[data-mc-img-bad]'))) m.replaceWith(imageNote(m.dataset.mcImgBad ?? '', 'bad'));
    for (const img of Array.from(content.querySelectorAll('img'))) {
      const key = safeImgSrc(img.getAttribute('src') ?? '');
      if (!key || /^data:/i.test(key)) continue;
      let note: HTMLElement | null = null;
      const failed = () => {
        if (!note) { if (!img.isConnected) return; note = imageNote(key, 'load'); img.replaceWith(note); }
        if (!state.unloadedImages.has(key)) { state.unloadedImages.add(key); deps.imagesChanged?.(); }
      };
      if (state.unloadedImages.has(key)) { note = imageNote(key, 'load'); img.replaceWith(note); }
      img.addEventListener('error', failed, { once: true });
      img.addEventListener('load', () => {
        if (img.naturalWidth === 0) { failed(); return; }
        if (note?.isConnected) note.replaceWith(img);
        if (state.unloadedImages.delete(key)) deps.imagesChanged?.();
      }, { once: true });
    }
  }

  function renderBlock(b: Block, colId: string, index: number, takesBlocks = true): HTMLElement {
    const selected = store.selection.kind === 'block' && store.selection.id === b.id;
    const lock = lockOf('block', b.id);
    const content = h('div', { class: 'mc-block-content' });
    if (b.type === 'image' && !b.src) {
      const pending = uploading.has(b.id);
      const ph = h('div', { class: 'mc-img-ph', ...(pending ? { 'aria-busy': 'true' } : {}) }, pending ? h('span', { class: 'mc-spin', 'aria-hidden': 'true' }) : icon('image', 28), h('span', {}, pending ? t('uploading') : t('imagePlaceholder')));
      // mouse / touch entry point (tabindex -1 like the `+` buttons: keyboard users get the same button in the properties panel)
      if (!pending && deps.openMedia) ph.append(h('button', { type: 'button', class: 'mc-img-ph-lib', tabindex: '-1', 'data-media-open': b.id, 'on:click': () => queueMicrotask(() => deps.openMedia!(b.id)) }, t('mediaChoose')));
      content.append(ph);
    } else if (ctx.blocks.missing(b.type)) {
      // a plugin block whose plugin is not loaded, or a block of a newer version: kept in the design, shown as a placeholder, never exported
      const newer = ctx.blocks.missing(b.type) === 'newer';
      content.append(h('div', { class: 'mc-cb-missing', role: 'note' }, h('strong', {}, icon('warn', 16), t(newer ? 'cbNewer' : 'cbMissing', { type: b.type })), h('span', {}, t(newer ? 'cbNewerHint' : 'cbMissingHint'))));
    } else if (b.type === 'image' && (!safeImgSrc(b.src) || (tagSpans(b.src).length && !/^data:/i.test(b.src)))) {
      // a URL the export drops, or one the sending system fills in: say so instead of an empty block (never silent)
      content.append(imageNote(b.src, safeImgSrc(b.src) ? 'merge' : 'bad'));
    } else content.innerHTML = renderBlockContent(b, { blocks: ctx.blocks.registry, mergeTagSyntax: deps.mergeTagSyntax?.() }); // coerces fields + sanitizes text/html / plugin output (same code as the export)
    watchImages(content);
    // a plugin `url` attribute the definition drops: the block renders without it, so say so (PR #140 review M3)
    const cdef = b.type.includes('/') ? ctx.blocks.custom(b.type) : undefined;
    if (cdef) for (const raw of Object.values(blockDroppedUrls(store, cdef, b as CustomBlock))) content.append(imageNote(raw, 'url'));
    // Links never navigate and never take part in keyboard navigation inside the canvas.
    content.querySelectorAll('a').forEach((a) => { a.tabIndex = -1; });
    if (b.type === 'button') deps.decorateStatic?.(content);

    // a frozen block (edit: 'none') is not edited in place
    attachEditable(b, content.firstElementChild as HTMLElement | null, selected && !state.preview && !(enforce && lock.edit === 'none')); // text / heading (text-edit.ts)
    const name = ctx.blocks.name(b.type);
    const el: HTMLElement = h('div', {
      class: 'mc-block' + (selected ? ' selected' : '') + (lock.own ? ' mc-locked' : ''), 'data-id': b.id, style: `padding:${paddingCss(b.padding)}`,
      tabindex: '-1', role: 'group', 'aria-label': lock.own ? `${name} (${t('lockLocked')})` : name, ...(selected ? { 'aria-current': 'true' } : {}),
      'on:click': (e: Event) => {
        e.stopPropagation();
        if (state.preview || (store.selection.kind === 'block' && store.selection.id === b.id)) return;
        selectBlock(b);
      },
    },
      state.preview ? null : h('div', { class: 'mc-chrome' }, handle({ kind: 'move-block', id: b.id }, () => el, enforce && lock.move), h('span', { class: 'mc-tag' }, lock.own ? lockBadge() : null, name),
        ...actionBtns('block', b.id, enforce ? lock : undefined), selected && takesBlocks ? chromeIns(t('insAddBlockAfter', { name }), { kind: 'col', colId, index: index + 1 }, 'blocks', b.id) : null),
      content,
      lock.own && !state.preview ? lockBadge() : null,
      state.preview || !takesBlocks ? null : blockIns('before', b, colId, index),
      state.preview || !takesBlocks ? null : blockIns('after', b, colId, index));
    return el;
  }

  /** The host's display conditions by id (refreshed at each render). */
  let conds = new Map<string, DisplayCondition>();
  function renderRowEl(row: Row, index: number): HTMLElement {
    const selected = store.selection.kind === 'row' && store.selection.id === row.id;
    // keyboard reach: the `+` controls of a row are tab stops while the row or one of its blocks is selected
    const near = ownSel([row.id, ...row.columns.flatMap((c) => c.blocks.map((b) => b.id))]);
    const lock = lockOf('row', row.id);
    const takesBlocks = !enforce || rowTakesBlocks(store.design, row.id); // a content-only / frozen row gets no `+` inside
    const cols = row.columns.map((col, i) => {
      const empty = state.preview ? h('div', { class: 'mc-empty-col' }, h('span', {}, t('dropBlockHere')))
        : !takesBlocks ? h('div', { class: 'mc-empty-col' }) // (a locked row takes no blocks: no "Drop a block here")
        : insButton('mc-empty-col', t('insAddToColumn'), { kind: 'col', colId: col.id, index: 0 }, 'blocks', near, `col|${col.id}`, icon('plus', 16), h('span', {}, t('insAddToColumn')));
      const colEl = h('div', { class: 'mc-col', 'data-col': col.id, ...(takesBlocks ? {} : { 'data-no-blocks': '' }), style: `flex:${row.ratios[i]} 1 0` },
        ...(col.blocks.length ? col.blocks.map((b, j) => renderBlock(b, col.id, j, takesBlocks)) : [empty]));
      return colEl;
    });
    // display condition (ROADMAP 6-3): a badge on the row, and in the row's name for screen readers
    const cond = row.condition ? { id: row.condition.id, label: conds.get(row.condition.id)?.label ?? row.condition.label ?? row.condition.id, unknown: !conds.has(row.condition.id) } : null;
    const condText = cond ? t(cond.unknown ? 'condBadgeUnavailable' : 'condBadge', { label: cond.label }) : '';
    const el: HTMLElement = h('div', {
      class: 'mc-row' + (selected ? ' selected' : '') + (cond ? ' mc-row-cond' : '') + (lock.own ? ' mc-locked' : ''), 'data-id': row.id, tabindex: '-1', role: 'group', 'aria-label': `${t('rowName')} ${index + 1}${cond ? ` (${condText})` : ''}` + (lock.own ? ` (${t('lockLocked')})` : ''), ...(selected ? { 'aria-current': 'true' } : {}),
      'on:click': () => { if (!state.preview) store.select({ kind: 'row', id: row.id }); },
    },
      // A strip in the left margin selects the row even when its columns are filled edge to edge (row padding 0).
      state.preview ? null : h('div', { class: 'mc-row-gutter', title: t('selectRow'), 'aria-hidden': 'true' }),
      state.preview ? null : h('div', { class: 'mc-chrome mc-chrome-row' }, handle({ kind: 'move-row', id: row.id }, () => el, enforce && lock.move), h('span', { class: 'mc-tag' }, lock.own ? lockBadge() : null, t('rowName')),
        ...actionBtns('row', row.id, enforce ? lock : undefined), selected ? chromeIns(t('insAddRowAfter', { n: index + 1 }), { kind: 'row', index: index + 1 }, 'rows', row.id) : null),
      lock.own && !state.preview ? h('span', { class: 'mc-lock-badge mc-lock-badge-row', title: t('lockLocked'), 'aria-hidden': 'true' }, icon('lock', 12)) : null,
      cond ? h('span', { class: 'mc-cond-badge' + (cond.unknown ? ' mc-cond-unknown' : ''), 'data-cond': cond.id, title: condText, 'aria-hidden': 'true' }, icon(cond.unknown ? 'warn' : 'target', 12), h('span', {}, cond.label)) : null,
      h('div', { class: 'mc-row-inner' + (row.stackOnMobile ? ' stack' : ''), style: `background:${row.backgroundColor || 'transparent'};padding:${paddingCss(row.padding)}` }, ...cols),
      state.preview || index > 0 ? null : rowIns('before', row, index, near),
      state.preview ? null : rowIns('after', row, index, near));
    return el;
  }

  /** One tab stop for the whole canvas (the selected item, else the first); arrows move between items. */
  function applyRoving() {
    const items = Array.from(canvas.querySelectorAll<HTMLElement>('.mc-row, .mc-block'));
    if (state.preview) { items.forEach((i) => i.removeAttribute('tabindex')); return; }
    const stop = canvas.querySelector<HTMLElement>('.mc-block.selected, .mc-row.selected') ?? items[0];
    items.forEach((i) => { i.tabIndex = i === stop ? 0 : -1; });
  }

  function render() {
    const d = store.design;
    conds = conditionsById(ctx.options.displayConditions);
    locks = lockIndex(d);
    page.style.background = d.body.backgroundColor;
    canvas.className = 'mc-canvas' + (state.device === 'mobile' ? ' mc-mobile' : '') + (state.preview ? ' mc-preview' : '');
    canvas.style.cssText = `width:${state.device === 'mobile' ? 375 : d.body.contentWidth}px;background:${d.body.contentBackgroundColor};font-family:${d.body.fontFamily}`;
    canvas.setAttribute('role', 'group');
    canvas.setAttribute('aria-label', t('canvasLabel'));
    canvas.replaceChildren(...(d.rows.length ? d.rows.map(renderRowEl) : [h('div', { class: 'mc-empty-canvas' }, h('span', { class: 'mc-empty-ico' }, icon('sparkle', 28)), h('strong', {}, t('emptyCanvasTitle')), h('span', {}, t('emptyCanvasHint')),
      state.preview ? null : insButton('mc-ins-cta', t('insFirstBlock'), { kind: 'row', index: 0 }, 'blocks', true, 'first', icon('plus', 16), h('span', {}, t('insFirstBlock'))),
      state.preview || !deps.openGallery ? null : h('button', { type: 'button', class: 'mc-gl-cta', 'data-action': 'templates', 'on:click': () => deps.openGallery!() }, icon('rows', 16), h('span', {}, t('glOpen'))))]));
    // End-of-email appender: outside the email canvas (in the page), so it is never part of the email's look.
    appender.hidden = state.preview || !d.rows.length;
    appender.style.width = canvas.style.width;
    appenderLabel.textContent = t('insAppend');
    appender.title = t('insAppend');
    root.classList.toggle('mc-previewing', state.preview);
    applyRoving();
    deps.renderToolbar();
    placeChrome();
  }

  const appenderLabel = h('span', {}, '');
  const appender = h('button', {
    type: 'button', class: 'mc-ins-append', 'data-ins': 'append',
    'on:click': (e: Event) => { e.stopPropagation(); openAt(appender, { kind: 'row', index: store.design.rows.length }, 'blocks'); },
  }, icon('plus', 16), appenderLabel);
  page.append(appender);

  // Anchors must never navigate inside the editor (edit or preview, any button or modifier). Capture phase: the block click
  // handler stops propagation, so a bubbling listener on the canvas would never see the event.
  const noNavigate = (e: Event) => { if ((e.target as HTMLElement).closest?.('a')) e.preventDefault(); };
  canvas.addEventListener('click', noNavigate, true);
  canvas.addEventListener('auxclick', noNavigate, true);
  canvas.addEventListener('mousedown', (e) => {
    const a = (e.target as HTMLElement).closest?.('a');
    if (!a || a.closest('[contenteditable="true"]')) return; // links in text being edited keep normal caret behaviour
    e.preventDefault(); // no focus on the anchor (it is destroyed by the re-render), no middle-click autoscroll
    a.closest<HTMLElement>('.mc-block, .mc-row')?.focus({ preventScroll: true });
  }, true);
  canvasWrap.addEventListener('click', (e) => { if (e.target === canvasWrap || e.target === page || e.target === canvas) store.select({ kind: 'body' }); });

  return { render };
}
export type Canvas = ReturnType<typeof createCanvas>;

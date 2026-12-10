import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import { locales, type MessageKey } from '../i18n/index.js';
import { foldSearch } from './inserter.js';
import { BLOCK_ICON, BLOCK_LABEL, LAYOUTS, layoutPreview } from './panel.js';
import { isImeKeydown, isMacLike, keyLabels, getShortcut } from './shortcuts.js';
import type { BlockType } from '../core/types.js';
import type { EditorCtx } from './context.js';
import type { EditorBlocks } from './blocks.js';

export interface PaletteCommand {
  id: string;
  group: 'insert' | 'actions';
  label: string;
  /** Extra search words (any language). */
  keywords: string[];
  icon?: IconName | (() => Node);
  /** A registry shortcut (shortcuts.ts) shown next to the command. */
  shortcut?: string;
  run(): void;
}

/** What the editor's commands need (editor.ts wires them). Missing features simply have no command. */
export interface PaletteDeps {
  /** Built-in or custom (plugin) block type. */
  insertBlock: (type: string) => void;
  /** This editor's block types (custom blocks from `EditorOptions.blocks` get insert commands too, #97). */
  blocks?: Pick<EditorBlocks, 'types' | 'isCustom' | 'name' | 'names' | 'keywords' | 'description' | 'icon'>;
  insertRow: (ratios: number[]) => void;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  openHelp: () => void;
  openPreview: () => void;
  openPreviewDark: () => void;
  openChecks?: () => void;
  openHistory?: () => void;
  openGallery?: () => void;
  /** Patterns (`patterns` option) and saved sections (`sections` adapter): inserted like the inserter does. */
  rowItems?: () => { id: string; label: string; keywords: string[]; hint?: string; insert: () => void }[];
  copyHtml: () => Promise<boolean>;
  announce: (msg: string) => void;
  /** The host's `layout.breakpoints.sheet`: a bottom sheet at or below this editor width. */
  sheetBreakpoint: () => number;
}

/** Every label a key has in the built-in dictionaries (an English UI also finds "画像", a Japanese one "image"). */
const allLabels = (k: MessageKey, params?: Record<string, string | number>) =>
  Object.values(locales).map((m) => m[k].replace(/\{(\w+)\}/g, (_, p: string) => String(params?.[p] ?? '')));

/** The editor's commands, built when the palette opens (current language, available features). */
export function editorCommands(t: EditorCtx['t'], d: PaletteDeps): PaletteCommand[] {
  const out: PaletteCommand[] = [];
  for (const type of Object.keys(BLOCK_LABEL) as BlockType[]) {
    const name = t(BLOCK_LABEL[type]);
    out.push({ id: `insert:${type}`, group: 'insert', label: t('cpInsert', { name }), keywords: [type, ...allLabels(BLOCK_LABEL[type]), ...allLabels('cpInsert', { name: '' })], icon: BLOCK_ICON[type], run: () => d.insertBlock(type) });
  }
  // custom (plugin) blocks, after the built-ins: title in every language, keywords, type id and its own icon
  for (const type of d.blocks?.types() ?? []) {
    if (!d.blocks?.isCustom(type)) continue;
    const b = d.blocks;
    const name = b.name(type);
    const desc = b.description(type);
    out.push({
      id: `insert:${type}`, group: 'insert', label: t('cpInsert', { name }),
      keywords: [type, type.split('/')[1] ?? '', ...b.names(type), ...b.keywords(type), ...(desc ? [desc] : []), ...allLabels('cpInsert', { name: '' })],
      icon: () => b.icon(type, 18), run: () => d.insertBlock(type),
    });
  }
  for (const { ratios } of LAYOUTS) {
    const n = ratios.length;
    out.push({ id: `row:${ratios.join(':')}`, group: 'insert', label: `${t('cpInsertRow', { n })}${ratios.every((r) => r === ratios[0]) ? '' : ` (${ratios.join(' : ')})`}`, keywords: [ratios.join(':'), 'row', 'layout', 'columns', '行', 'レイアウト', '列', ...allLabels('cpInsertRow', { n })], icon: () => layoutPreview(ratios), run: () => d.insertRow(ratios) });
  }
  for (const it of d.rowItems?.() ?? []) {
    out.push({ id: `rows:${it.id}`, group: 'insert', label: t('cpInsert', { name: it.label }), keywords: [...it.keywords, ...(it.hint ? [it.hint] : []), 'pattern', 'section', 'パターン', 'セクション'], icon: 'rows', run: it.insert });
  }
  const act = (id: string, label: MessageKey, ic: IconName | undefined, run: () => void, keywords: string[] = [], shortcut?: string) =>
    out.push({ id, group: 'actions', label: t(label), keywords: [...allLabels(label), ...keywords], icon: ic, shortcut, run });
  if (d.openGallery) act('gallery', 'cpGallery', 'sparkle', d.openGallery, ['template', 'gallery', 'テンプレート']);
  act('preview', 'cpPreview', 'eye', d.openPreview, ['preview', 'プレビュー']);
  act('preview-dark', 'cpPreviewDark', 'eye', d.openPreviewDark, ['dark', 'ダーク']);
  if (d.openChecks) act('checks', 'cpChecks', 'warn', d.openChecks, ['audit', 'check', 'チェック', '監査']);
  act('copy-html', 'cpCopyHtml', 'copy', () => { void d.copyHtml().then((ok) => d.announce(t(ok ? 'cpCopied' : 'cpCopyFailed'))); }, ['export', 'html', 'copy', '書き出し', 'エクスポート']);
  if (d.canUndo()) act('undo', 'undo', 'undo', d.undo, [], 'undo');
  if (d.canRedo()) act('redo', 'redo', 'redo', d.redo, [], 'redo');
  if (d.openHistory) act('history', 'cpHistory', 'undo', d.openHistory, ['history', '履歴']);
  act('help', 'scShowHelp', 'keyboard', d.openHelp, ['help', 'keys', 'ヘルプ', 'キー'], 'help');
  return out;
}

/** Rank by the label first (prefix > word start > anywhere), then the keywords. 0 = no match. */
export function scoreCommand(c: PaletteCommand, q: string): number {
  if (!q) return 1;
  const label = foldSearch(c.label);
  if (label.startsWith(q)) return 4;
  // a word starting with the query ("Insert Hero" for "hero") before a match inside a word ("Insert Superhero sale")
  if (c.label.split(/\s+/).some((_w, i, ws) => foldSearch(ws.slice(i).join(' ')).startsWith(q))) return 3.5;
  if (label.includes(q)) return 3;
  return c.keywords.some((k) => foldSearch(k).includes(q)) ? 2 : 0;
}

let seq = 0;

/**
 * The command palette (⌘K / Ctrl+K): a modal dialog with a combobox (search) driving a listbox of commands, grouped into
 * Insert / Actions. ↑↓ choose, Enter runs, Esc closes; a click runs. Focus returns to where it was, then the command runs
 * (so a command that opens a dialog gets focus). A bottom sheet in editors at or below `layout.breakpoints.sheet`.
 */
export function createCommandPalette(ctx: EditorCtx, deps: PaletteDeps) {
  const { root } = ctx.dom;
  let overlay: HTMLElement | null = null;
  let returnTo: HTMLElement | null = null;
  let inerted: HTMLElement[] = [];

  const isOpen = () => !!overlay;

  function close(restore = true) {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    for (const el of inerted) el.removeAttribute('inert');
    inerted = [];
    const back = returnTo?.isConnected ? returnTo : root;
    returnTo = null;
    if (restore) back.focus({ preventScroll: true });
  }

  function open() {
    if (overlay) return;
    const t = ctx.t;
    const mac = isMacLike();
    const uid = `mc-cp${++seq}`;
    const a = document.activeElement as HTMLElement | null;
    returnTo = a && root.contains(a) ? a : null;
    const all = editorCommands(t, deps);
    let shown: PaletteCommand[] = all;
    let active = 0;

    const list = h('div', { class: 'mc-cp-list', role: 'listbox', id: `${uid}-list`, 'aria-label': t('cpOpen') });
    const empty = h('p', { class: 'mc-cp-empty', role: 'status' });
    const input = h('input', {
      type: 'text', class: 'mc-cp-input', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': `${uid}-list`, 'aria-autocomplete': 'list',
      'aria-label': t('cpSearch'), placeholder: t('cpSearch'), autocomplete: 'off', spellcheck: 'false',
      'on:input': () => { filter(); },
      'on:keydown': (e: KeyboardEvent) => {
        if (isImeKeydown(e)) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (shown.length) setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (shown[active]) runCmd(shown[active]);
        }
      },
    });

    const kbd = (id: string) => {
      const s = getShortcut(id);
      return s ? h('span', { class: 'mc-cp-keys', 'aria-hidden': 'true' }, ...keyLabels(s.combos[0], mac).map((k) => h('kbd', {}, k))) : null;
    };
    function render() {
      const groups: [PaletteCommand['group'], MessageKey][] = [['insert', 'cpGroupInsert'], ['actions', 'cpGroupActions']];
      let i = 0;
      list.replaceChildren(...groups.map(([g, title]) => {
        const items = shown.filter((c) => c.group === g);
        if (!items.length) return null;
        const gid = `${uid}-g-${g}`;
        return h('div', { role: 'group', 'aria-labelledby': gid, class: 'mc-cp-group' },
          h('div', { class: 'mc-cp-gtitle', id: gid, role: 'presentation' }, t(title)),
          ...items.map((c) => {
            const n = i++;
            return h('div', {
              class: 'mc-cp-opt' + (n === active ? ' on' : ''), role: 'option', id: `${uid}-o${n}`, 'aria-selected': String(n === active), 'data-cmd': c.id,
              'on:mousedown': (e: Event) => e.preventDefault(), // keep focus in the input
              'on:click': () => runCmd(c),
              'on:mousemove': () => { if (active !== n) setActive(n, false); },
            },
            h('span', { class: 'mc-cp-ico', 'aria-hidden': 'true' }, c.icon ? (typeof c.icon === 'function' ? c.icon() : icon(c.icon, 18)) : null),
            h('span', { class: 'mc-cp-label' }, c.label),
            c.shortcut ? kbd(c.shortcut) : null);
          }));
      }).filter((x): x is HTMLDivElement => !!x));
      empty.textContent = shown.length ? '' : t('cpNoMatch', { q: input.value.trim() });
      empty.hidden = !!shown.length;
      syncActive();
    }
    function syncActive() {
      const cur = shown[active] ? `${uid}-o${active}` : '';
      if (cur) input.setAttribute('aria-activedescendant', cur); else input.removeAttribute('aria-activedescendant');
    }
    function setActive(n: number, scroll = true) {
      list.querySelector('.mc-cp-opt.on')?.classList.remove('on');
      list.querySelector(`[aria-selected="true"]`)?.setAttribute('aria-selected', 'false');
      active = n;
      const el = list.querySelector<HTMLElement>(`#${uid}-o${n}`);
      el?.classList.add('on');
      el?.setAttribute('aria-selected', 'true');
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- scrollIntoView is missing in jsdom (unit tests)
      if (scroll) el?.scrollIntoView?.({ block: 'nearest' });
      syncActive();
    }
    function filter() {
      const q = foldSearch(input.value);
      shown = all.map((c, i) => ({ c, s: scoreCommand(c, q), i })).filter((x) => x.s > 0)
        .sort((x, y) => (q ? y.s - x.s : 0) || x.i - y.i).map((x) => x.c);
      // keep the display grouped: Insert first, then Actions, each in rank order
      shown = [...shown.filter((c) => c.group === 'insert'), ...shown.filter((c) => c.group === 'actions')];
      if (q) { const best = all.map((c) => ({ c, s: scoreCommand(c, q) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s).at(0)?.c; active = best ? shown.indexOf(best) : 0; } else active = 0;
      render();
    }
    function runCmd(c: PaletteCommand) {
      close(true);
      c.run();
    }

    const dialog = h('div', { class: 'mc-cp-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('cpOpen') },
      h('div', { class: 'mc-cp-search' }, icon('command', 16), input),
      list, empty,
      h('p', { class: 'mc-cp-hint', 'aria-hidden': 'true' }, t('cpHint')));
    const sheet = deps.sheetBreakpoint() > 0 && root.getBoundingClientRect().width <= deps.sheetBreakpoint();
    overlay = h('div', { class: 'mc-cp-overlay' + (sheet ? ' mc-cp-sheet' : ''), 'data-mc-palette': '', 'on:mousedown': (e: Event) => { if (e.target === overlay) close(); } }, dialog);
    overlay.addEventListener('keydown', (e) => {
      if (isImeKeydown(e)) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') { e.preventDefault(); input.focus(); } // one control: focus stays in the search box
    });
    render();
    root.append(overlay);
    inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c !== overlay && !c.hasAttribute('inert') && !c.classList.contains('mc-live'));
    for (const el of inerted) el.setAttribute('inert', '');
    input.focus();
  }

  return { open, close: () => close(), isOpen, destroy: () => close(false) };
}

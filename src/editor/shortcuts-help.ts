import { h } from './dom.js';
import type { MessageKey } from '../i18n/index.js';
import type { EditorCtx } from './context.js';
import { locales } from '../i18n/index.js';
import { foldSearch } from './inserter.js';
import { isMacLike, keyLabels, shortcutGroups, type KeyToken } from './shortcuts.js';

export { isMacLike, keyLabels } from './shortcuts.js';

/** The help dialog's groups, built from the shortcut registry (shortcuts.ts): what the handlers match is what is listed. */
export const SHORTCUT_GROUPS: { title: MessageKey; items: { label: MessageKey; combos: KeyToken[][] }[] }[] = shortcutGroups()
  .map((g) => ({ title: g.title, items: g.items.map((s) => ({ label: s.label, combos: s.combos })) }));

let seq = 0; // unique ids when several editors share a page
const TABBABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The keyboard shortcuts dialog (`?`, ⌘/ / Ctrl+/), generated from the shortcut registry, with a search box. A modal `role="dialog"` inside the editor root (so it inherits the theme), with a focus
 * trap, Esc / backdrop / close button to dismiss, and focus returned to where it was.
 */
export function createShortcutsHelp(ctx: EditorCtx, opts: { mac?: boolean } = {}) {
  const { root } = ctx.dom;
  let overlay: HTMLElement | null = null;
  let returnTo: HTMLElement | null = null;
  /** Editor regions made `inert` while the dialog is open (only those that were not inert already), restored on close. */
  let inerted: HTMLElement[] = [];

  const isOpen = () => !!overlay;

  function setBackgroundInert(on: boolean) {
    if (on) {
      inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c !== overlay && !c.hasAttribute('inert'));
      for (const el of inerted) el.setAttribute('inert', '');
    } else {
      for (const el of inerted) el.removeAttribute('inert');
      inerted = [];
    }
  }

  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    setBackgroundInert(false);
    const back = returnTo && returnTo.isConnected ? returnTo : root;
    returnTo = null;
    back.focus({ preventScroll: true });
  }

  function open() {
    if (overlay) return;
    const t = ctx.t;
    const mac = opts.mac ?? isMacLike();
    const uid = `mc-sc${++seq}`;
    const active = document.activeElement as HTMLElement | null;
    returnTo = active && root.contains(active) ? active : null;
    const kbd = (combo: KeyToken[]) => h('span', { class: 'mc-sc-combo' }, ...keyLabels(combo, mac).flatMap((k, i) => [i && !mac ? h('span', { class: 'mc-sc-plus', 'aria-hidden': 'true' }, '+') : null, h('kbd', {}, k)]));
    // one row (dt + dd in a div, valid in <dl>) per shortcut; searchable by its name in every language and by its keys
    const groups = SHORTCUT_GROUPS.map((g, gi) => h('section', { class: 'mc-sc-group', 'aria-labelledby': `${uid}-g${gi}` },
      h('h3', { id: `${uid}-g${gi}` }, t(g.title)),
      h('dl', {}, ...g.items.map((s) => h('div', {
        class: 'mc-sc-row',
        'data-search': foldSearch([...Object.values(locales).map((m) => m[s.label]), t(s.label), ...s.combos.flatMap((c) => [...keyLabels(c, mac), ...keyLabels(c, !mac)])].join(' ')),
      },
        h('dt', {}, t(s.label)),
        h('dd', {}, ...s.combos.flatMap((c, i) => [i ? h('span', { class: 'mc-sc-or' }, '/') : null, kbd(c)])),
      )))));
    const empty = h('p', { class: 'mc-sc-empty', hidden: true });
    const status = h('p', { class: 'mc-vh', role: 'status', 'aria-live': 'polite' });
    const search = h('input', {
      type: 'search', class: 'mc-sc-search', placeholder: t('scSearch'), 'aria-label': t('scSearch'), autocomplete: 'off', spellcheck: 'false',
      'on:input': () => {
        const q = foldSearch(search.value);
        let n = 0;
        for (const sec of groups) {
          let any = false;
          for (const row of Array.from(sec.querySelectorAll<HTMLElement>('.mc-sc-row'))) {
            const on = !q || row.dataset.search!.includes(q);
            row.hidden = !on;
            if (on) { any = true; n++; }
          }
          sec.hidden = !any;
        }
        empty.hidden = n > 0;
        empty.textContent = n ? '' : t('scNoMatch', { q: search.value.trim() });
        status.textContent = q ? (n ? String(n) : empty.textContent) : '';
      },
    }) as HTMLInputElement;
    const closeBtn = h('button', { type: 'button', class: 'mc-sc-close', title: t('dismiss'), 'aria-label': t('dismiss'), 'on:click': close }, '×');
    const dialog = h('div', { class: 'mc-sc-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`, 'aria-describedby': `${uid}-note`, tabindex: '-1' },
      h('header', { class: 'mc-sc-head' }, h('h2', { id: `${uid}-title`, class: 'mc-sc-title' }, t('scTitle')), closeBtn),
      h('div', { class: 'mc-sc-searchbar' }, search),
      h('div', { class: 'mc-sc-body' }, ...groups, empty),
      status,
      h('p', { id: `${uid}-note`, class: 'mc-sc-note' }, t('scTextNote')));
    overlay = h('div', { class: 'mc-sc-overlay', 'data-mc-shortcuts': '', 'on:mousedown': (e: Event) => { if (e.target === overlay) close(); } }, dialog);
    overlay.addEventListener('keydown', (e) => {
      // IME composing in the search box: Esc / Enter belong to the IME (Safari: keyCode 229 with isComposing false)
      if (e.isComposing || e.keyCode === 229) { e.stopPropagation(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'Tab') { // focus trap
        const list = Array.from(dialog.querySelectorAll<HTMLElement>(TABBABLE));
        if (!list.length) { e.preventDefault(); return; }
        const first = list[0];
        const last = list[list.length - 1];
        const a = document.activeElement;
        if (e.shiftKey && (a === first || a === dialog)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
        else if (!dialog.contains(a)) { e.preventDefault(); first.focus(); }
      }
    });
    root.append(overlay);
    setBackgroundInert(true); // the rest of the editor is unreachable by pointer, Tab and assistive tech
    search.focus();
  }

  return { open, close, isOpen, destroy: () => { overlay?.remove(); overlay = null; setBackgroundInert(false); returnTo = null; } };
}
export type ShortcutsHelp = ReturnType<typeof createShortcutsHelp>;

/**
 * Style variations picker (ROADMAP 4-5) at the top of the Styles section: one button per variation, with a strip of its
 * colors. A click switches the design to it and restyles the blocks as one undo step (Ctrl+Z goes back).
 */
import type { LockMode } from '../core/lock.js';
import type { RestyleResult } from '../core/restyle.js';
import { applyStyleVariation, isStyleVariationActive, styleVariationTitle, type StyleVariation } from '../core/style-variations.js';
import type { EditorStore } from '../core/store.js';
import type { I18n } from '../i18n/index.js';
import { h } from './dom.js';

/** The colors a variation shows on its button: button fill, heading, text, then the palette (at most 5, no repeats). */
function swatchesOf(v: StyleVariation): string[] {
  const s = v.styles;
  const all = [s.button?.backgroundColor, s.heading?.color, s.text?.color, ...(s.palette ?? []).map((p) => p.color)];
  const out: string[] = [];
  for (const c of all) if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
  return out.slice(0, 5);
}

let uid = 0;

export function styleVariationsPicker(deps: { store: EditorStore; i18n: I18n; list: readonly StyleVariation[]; announce?: (m: string) => void; locking?: LockMode }): HTMLElement | null {
  const { store, i18n, list } = deps;
  if (!list.length) return null;
  const t = i18n.t.bind(i18n);
  const buttons = list.map((v) => {
    const name = styleVariationTitle(v, i18n.locale);
    const strip = h('span', { class: 'mc-sv-strip', 'aria-hidden': 'true' },
      // (colors validated by normalizeStyles: isSafeColor)
      ...swatchesOf(v).map((c) => h('span', { class: 'mc-sv-dot', style: `background:${c}` })));
    return h('button', {
      type: 'button', class: 'mc-sv', 'data-style-variation': v.id, 'aria-pressed': String(isStyleVariationActive(store.design, v)),
      'on:click': (e: Event) => {
        // the panel is re-rendered (new swatches above shift the focus index): keep focus on this variation's new button
        const panel = (e.currentTarget as HTMLElement).closest('.mc-panel') ?? undefined;
        let res: RestyleResult = { changed: 0, kept: 0 };
        // one undo step; in 'enforce' mode blocks with a content lock keep their styles (counted), the rest switch
        const keepLocked = deps.locking !== 'author';
        if (!store.change((d) => { res = applyStyleVariation(d, v, { keepLocked }); }, { label: { key: 'histStyleVariation', name }, render: 'all' })) return;
        if (!isStyleVariationActive(store.design, v)) return; // (belt and braces: the design really is the variation's)
        panel?.querySelector<HTMLElement>(`.mc-sv[data-style-variation="${v.id}"]`)?.focus({ preventScroll: true });
        deps.announce?.((res.kept ? t('svAppliedKept', { name, n: res.changed, kept: res.kept }) : t('svApplied', { name, n: res.changed })) + (res.locked ? ` ${t('stylesLockedKept', { n: res.locked })}` : ''));
      },
    }, strip, h('span', { class: 'mc-sv-name' }, name));
  });
  const labelId = `mc-sv-label-${++uid}`;
  return h('div', { class: 'mc-field mc-sv-field' },
    h('span', { class: 'mc-field-label', id: labelId }, t('svTitle')),
    h('div', { class: 'mc-sv-list', role: 'group', 'aria-labelledby': labelId }, ...buttons),
    h('p', { class: 'mc-hint' }, t('svHint')));
}

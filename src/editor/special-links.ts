/**
 * Special links (ROADMAP 6-2) in the UI: one row of suggestion buttons ("Unsubscribe", "View in browser", ...) under a
 * link field. A click puts the host's URL (often a merge tag) into the field as is.
 */
import { specialLinkLabel, type SpecialLink } from '../core/special-links.js';
import type { I18n } from '../i18n/index.js';
import { h } from './dom.js';

/**
 * The suggestion row for a link field, or null when the host defined none. `current` marks the entry in use
 * (aria-pressed); `onPick` gets the chosen entry and its label in the editor's language.
 */
export function specialLinkChips(i18n: I18n, list: readonly SpecialLink[], current: string, onPick: (l: SpecialLink, label: string) => void): HTMLElement | null {
  if (!list.length) return null;
  const cur = current.trim();
  const buttons = list.map((l) => {
    const label = specialLinkLabel(l, i18n.locale);
    return h('button', {
      type: 'button', class: 'mc-sl-chip', title: l.url, 'data-special-link': l.url, 'aria-pressed': String(l.url === cur),
      'on:click': (e: Event) => {
        e.preventDefault();
        for (const b of buttons) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        onPick(l, label);
      },
    }, label);
  });
  return h('div', { class: 'mc-sl', role: 'group', 'aria-label': i18n.t('specialLinks') }, h('span', { class: 'mc-sl-title', 'aria-hidden': 'true' }, i18n.t('specialLinks')), ...buttons);
}

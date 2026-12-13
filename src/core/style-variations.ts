/**
 * Style variations (ROADMAP 4-5, WordPress "style variations"): named `body.styles` presets the host offers. Switching
 * replaces the design's styles (palette, defaults for text / headings / buttons, web fonts) and restyles the existing
 * blocks the way "Apply to existing blocks" does (core/restyle.ts: never harder to read), as one undo step.
 * Editor only: renderHtml never reads this module.
 */
import { newCtx } from './blocks/fields.js';
import { pickText, type LocalizedText } from './localize.js';
import { restyleDesign, type RestyleResult } from './restyle.js';
import { normalizeStyles } from './styles.js';
import type { Design, DesignStyles } from './types.js';

export interface StyleVariation {
  /** Stable id (letters, digits, `-`, `_`; at most 40). */
  id: string;
  /** Shown on the picker, e.g. `{ en: 'Forest', ja: 'フォレスト' }`. */
  title: LocalizedText;
  /** The styles it sets (validated like `body.styles`: invalid entries are dropped). */
  styles: DesignStyles;
}

export const STYLE_VARIATION_LIMITS = { count: 12, inspected: 50, title: 40 } as const;

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const titleOk = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0 && s.length <= STYLE_VARIATION_LIMITS.title;

/**
 * The usable variations of untyped input (host options, postMessage): an id (unique), a title (string or per-language
 * strings) and styles that keep something after validation. At most 12, from the first 50 looked at; an entry whose
 * getters throw is skipped. The styles are copied (later changes to the host's objects do not leak into designs).
 */
export function normalizeStyleVariations(v: unknown): StyleVariation[] {
  if (!Array.isArray(v)) return [];
  const out: StyleVariation[] = [];
  const ids = new Set<string>();
  const add = (x: unknown) => {
    if (!x || typeof x !== 'object') return;
    const o = x as Record<string, unknown>;
    const [id, rawTitle, rawStyles] = [o.id, o.title, o.styles]; // (each getter read once)
    if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) return;
    let title: LocalizedText;
    if (titleOk(rawTitle)) title = rawTitle.trim();
    else if (rawTitle && typeof rawTitle === 'object' && !Array.isArray(rawTitle)) {
      const per = Object.fromEntries(Object.entries(rawTitle as Record<string, unknown>).filter((e): e is [string, string] => titleOk(e[1])).map(([k, t]) => [k, t.trim()]));
      if (!Object.keys(per).length) return;
      title = per;
    } else return;
    const styles = normalizeStyles(structuredClone(rawStyles), newCtx());
    if (!styles) return;
    ids.add(id);
    out.push({ id, title, styles });
  };
  const n = Math.min(v.length, STYLE_VARIATION_LIMITS.inspected);
  for (let i = 0; i < n && out.length < STYLE_VARIATION_LIMITS.count; i++) {
    try { add(v[i]); } catch { /* skipped */ }
  }
  return out;
}

export const styleVariationTitle = (v: StyleVariation, locale: string): string => pickText(v.title, locale);

/** True when the design's styles are exactly the variation's (the picker marks it as current). */
export function isStyleVariationActive(d: Design, v: StyleVariation): boolean {
  return stable(d.body.styles ?? null) === stable(v.styles);
}
/** JSON with the object keys sorted (a saved design may list the groups in another order). */
const stable = (x: unknown): string => JSON.stringify(x, (_k, val: unknown) => (val && typeof val === 'object' && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : 1))) : val));

/**
 * Switch `d` to the variation, in place: `body.styles` becomes a copy of its styles, then every text / heading / button
 * is restyled with them (`restyleDesign`: a block whose colors would read worse in light or dark mode keeps them).
 * Returns what `restyleDesign` returns. `keepLocked`: blocks with a content lock keep their styles (counted as `locked`).
 */
export function applyStyleVariation(d: Design, v: StyleVariation, opts: { keepLocked?: boolean } = {}): RestyleResult {
  d.body.styles = structuredClone(v.styles);
  return restyleDesign(d, { resetDark: true, keepLocked: opts.keepLocked }); // (the result does not depend on the variation applied before)
}

/**
 * "Apply to existing blocks" (global styles, ROADMAP 4-1): restyle every text / heading / button with the design's
 * defaults, without making anything harder to read. Kept out of core/styles.ts because it runs the audit (editor only,
 * never in a render-only bundle).
 */
import { auditDesign } from './audit.js';
import { applyStyles } from './styles.js';
import { effectiveEdit } from './lock.js';
import type { Block, Design } from './types.js';

/** `keepLocked`: leave blocks with a content lock (`edit: 'content' | 'none'`, theirs or their row's) as they are — their
 * styles are not content — and count them as `locked` (the editor's 'enforce' mode; content locking, ROADMAP 4-6). */
export interface RestyleOptions { resetDark?: boolean; keepLocked?: boolean }
export interface RestyleResult { changed: number; kept: number; /** with `keepLocked`: locked blocks the styles would have changed */ locked?: number }

const CONTRAST_CODES = new Set(['contrast-low', 'dark-contrast-low']);

/** Contrast findings per block id, light and dark mode, exactly as the pre-send checks compute them (same backdrops). */
function contrastFindings(d: Design): Map<string, number> {
  const out = new Map<string, number>();
  for (const i of auditDesign(d)) if (CONTRAST_CODES.has(i.code) && i.blockId) out.set(i.blockId, (out.get(i.blockId) ?? 0) + 1);
  return out;
}

/**
 * `b` with the defaults applied (`colors: false`: only the non-color ones). `dropDark`: a dark-mode override of a color
 * that changes is dropped (it was chosen for the old color); otherwise it stays and the audit judges the pair it makes.
 * `resetDark` (style variations): also when the defaults set that color to the value it already has, so the result
 * does not depend on the colors the block had before (Classic → Navy → Classic gives the first Classic again).
 */
function restyled(b: Block, d: Design, colors: boolean, dropDark: boolean, resetDark = false): Block {
  const styles = d.body.styles;
  const next = applyStyles(structuredClone(b), colors ? styles : styles && { ...styles, text: styles.text && { ...styles.text, color: undefined }, heading: undefined, button: styles.button && { borderRadius: styles.button.borderRadius } });
  const was = b as unknown as Record<string, unknown>;
  const now = next as unknown as Record<string, unknown>;
  const dark = now.dark as { color?: unknown; backgroundColor?: unknown } | undefined;
  if (dark && dropDark) {
    // (a probe with sentinel colors tells which colors the defaults set on this block)
    const set = resetDark ? applyStyles({ ...structuredClone(b), color: '\0', backgroundColor: '\0' } as Block, d.body.styles) as unknown as Record<string, unknown> : null;
    const reset = (k: 'color' | 'backgroundColor') => now[k] !== was[k] || (!!set && k in was && set[k] !== '\0');
    if (reset('color')) delete dark.color;
    if (reset('backgroundColor')) delete dark.backgroundColor;
    if (!Object.keys(dark).length) delete now.dark;
  }
  return next;
}

/**
 * Restyle every text / heading / button with the defaults, in place, without making any block harder to read: each
 * block takes the first of these that adds no `contrast-low` / `dark-contrast-low` finding for it (the pre-send checks:
 * text 4.5:1, large text 3:1, a button label against its fill, light AND dark mode):
 * 1. the defaults, with its dark-mode overrides of changed colors dropped (the dark pair follows the new colors);
 * 2. the defaults, keeping its dark-mode overrides (a navy heading keeps its light dark-mode color on a dark background);
 * 3. only the non-color defaults (sizes, radius); 4. the block as it was.
 * So a white heading on a dark hero stays white. `resetDark`: see `restyled` (style variations). Returns how many blocks changed and how many kept their colors.
 */
export function restyleDesign(d: Design, opts: RestyleOptions = {}): RestyleResult {
  if (!d.body.styles) return { changed: 0, kept: 0, ...(opts.keepLocked ? { locked: 0 } : {}) };
  let locked = 0;
  const before = contrastFindings(d);
  const steps: ((b: Block) => Block)[] = [(b) => restyled(b, d, true, true, opts.resetDark), (b) => restyled(b, d, true, false), (b) => restyled(b, d, false, false), (b) => b];
  const original = new Map<string, Block>();
  const step = new Map<string, number>();
  const each = (fn: (b: Block, o: Block) => Block) => {
    for (const row of d.rows) for (const col of row.columns) col.blocks = col.blocks.map((b) => { const o = original.get(b.id); return o ? fn(b, o) : b; });
  };
  for (const row of d.rows) for (const col of row.columns) col.blocks = col.blocks.map((b) => {
    const next = steps[0](b);
    if (JSON.stringify(next) === JSON.stringify(b)) return b;
    if (opts.keepLocked && effectiveEdit(b, row)) { locked++; return b; }
    original.set(b.id, b); step.set(b.id, 0);
    return next;
  });
  for (let i = 1; i < steps.length; i++) {
    const after = contrastFindings(d);
    each((b, o) => {
      if ((after.get(b.id) ?? 0) <= (before.get(b.id) ?? 0)) return b;
      step.set(b.id, i);
      return steps[i](o);
    });
  }
  let changed = 0;
  let kept = 0;
  each((b, o) => { if (JSON.stringify(b) !== JSON.stringify(o)) changed++; if ((step.get(b.id) ?? 0) >= 2) kept++; return b; });
  return { changed, kept, ...(opts.keepLocked ? { locked } : {}) };
}

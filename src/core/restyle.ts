/**
 * "Apply to existing blocks" (global styles, ROADMAP 4-1): restyle every text / heading / button with the design's
 * defaults, without making anything harder to read. Kept out of core/styles.ts because it runs the audit (editor only,
 * never in a render-only bundle).
 */
import { auditDesign } from './audit.js';
import { applyStyles } from './styles.js';
import type { Block, Design } from './types.js';

const CONTRAST_CODES = new Set(['contrast-low', 'dark-contrast-low']);
const COLOR_KEYS = ['color', 'backgroundColor'] as const;

/** Contrast findings per block id, light and dark mode, exactly as the pre-send checks compute them (same backdrops). */
function contrastFindings(d: Design): Map<string, number> {
  const out = new Map<string, number>();
  for (const i of auditDesign(d)) if (CONTRAST_CODES.has(i.code) && i.blockId) out.set(i.blockId, (out.get(i.blockId) ?? 0) + 1);
  return out;
}

/** `b` with the defaults applied. A dark-mode override of a color that changes is dropped: it was chosen for the old color. */
function restyled(b: Block, d: Design, colors: boolean): Block {
  const styles = d.body.styles;
  const next = applyStyles(structuredClone(b), colors ? styles : styles && { ...styles, text: styles.text && { ...styles.text, color: undefined }, heading: undefined, button: styles.button && { borderRadius: styles.button.borderRadius } });
  const was = b as unknown as Record<string, unknown>;
  const now = next as unknown as Record<string, unknown>;
  const dark = now.dark as Record<string, unknown> | undefined;
  if (dark) {
    for (const k of COLOR_KEYS) if (k in dark && now[k] !== was[k]) delete dark[k];
    if (!Object.keys(dark).length) delete now.dark;
  }
  return next;
}

/**
 * Restyle every text / heading / button with the defaults, in place. A block whose colors would read worse than before
 * (a new `contrast-low` or `dark-contrast-low` finding: text 4.5:1 / large text 3:1 against where it sits, a button label
 * against its fill, in light AND dark mode, with stale dark overrides dropped) keeps its colors; its other defaults
 * (sizes, radius) still apply when they do not make it worse either. So a white heading on a dark hero stays white and
 * a dark-mode-ready button keeps a readable dark pair. Returns how many blocks changed and how many kept their colors.
 */
export function restyleDesign(d: Design): { changed: number; kept: number } {
  if (!d.body.styles) return { changed: 0, kept: 0 };
  const before = contrastFindings(d);
  const original = new Map<string, Block>();
  const pass = (pick: (b: Block, orig: Block) => Block) => {
    for (const row of d.rows) for (const col of row.columns) col.blocks = col.blocks.map((b) => { const o = original.get(b.id); return o ? pick(b, o) : b; });
  };
  const worse = (after: Map<string, number>, id: string) => (after.get(id) ?? 0) > (before.get(id) ?? 0);
  // 1. everything
  for (const row of d.rows) for (const col of row.columns) col.blocks = col.blocks.map((b) => {
    const next = restyled(b, d, true);
    if (JSON.stringify(next) === JSON.stringify(b)) return b;
    original.set(b.id, b);
    return next;
  });
  // 2. blocks that read worse: only the non-color defaults; 3. still worse: as they were
  const kept = new Set<string>();
  let after = contrastFindings(d);
  pass((b, o) => (worse(after, b.id) ? (kept.add(b.id), restyled(o, d, false)) : b));
  after = contrastFindings(d);
  pass((b, o) => (kept.has(b.id) && worse(after, b.id) ? o : b));
  let changed = 0;
  pass((b, o) => { if (JSON.stringify(b) !== JSON.stringify(o)) changed++; return b; });
  return { changed, kept: kept.size };
}

import type { Design } from './types.js';

export type Selection = { kind: 'body' } | { kind: 'row'; id: string } | { kind: 'block'; id: string };
/**
 * What the UI should refresh after a change. `'revert'`: a refused change was put back (ChangeGuard) — the design is as it
 * was, only the canvas / panel are redrawn (they may show what was typed or dropped); not a change for hosts or autosave.
 */
export type RenderScope = 'all' | 'canvas' | 'none' | 'revert';

/**
 * What an undo step did. A plain string is shown as is (host-supplied labels); `{ key, name }` is a message key of the editor's
 * dictionary (+ an optional message key for the `{name}` placeholder, e.g. a block type), translated when it is displayed, so
 * a locale switch relabels the whole history. The store never interprets labels.
 */
export type HistoryLabel = string | { key: string; name?: string };

/** One undo step: the design *before* it (`snap`), what it did and when it started. */
interface HistoryEntry { snap: string; label: HistoryLabel | null; time: number }

/** Public view of the undo history (no snapshots). `entries[i]` is step i+1; `index` steps are applied (0 = the loaded design). */
export interface HistorySnapshot {
  entries: { label: HistoryLabel | null; time: number }[];
  index: number;
}

export interface ChangeOptions {
  render?: RenderScope;
  /** Consecutive changes with the same key within 800ms share one undo step (typing, dragging sliders). The step keeps its first label. */
  coalesceKey?: string;
  /** What this step does, for undo / redo tooltips and the history list. Default: `labeler` (if set), else none. */
  label?: HistoryLabel;
  /**
   * The new content comes from the host, not from the person editing (a template from the gallery): the guard keeps what
   * it would drop from other content (content locking: the template's locks).
   */
  trusted?: boolean;
}

/**
 * Checks every change (content locking, core/lock.ts). `watch(design)` is asked before the change: when false, `check`
 * gets `before: null` (nothing to protect; it may still adjust `after`). `check` returns why the change is refused
 * (non-empty: the design is put back, no undo step, `subscribeRefused` listeners are told) and may adjust `after`.
 * Undo / redo / goTo / replace are never checked: they only move through states that were accepted or loaded.
 */
export interface ChangeGuard {
  watch(design: Design): boolean;
  check(before: Design | null, after: Design, opts: ChangeOptions): readonly unknown[];
}

const COALESCE_MS = 800;
const HISTORY_LIMIT = 100;

export class EditorStore {
  design: Design;
  selection: Selection = { kind: 'body' };
  /**
   * Names a change that came without `label`: called with the design before and after the change (new steps only, not for
   * coalesced ones). The editor sets this to infer labels centrally from the difference (editor/history.ts).
   */
  labeler: ((before: Design, after: Design) => HistoryLabel | null) | null = null;
  /** See `ChangeGuard` (set by the editor for content locking). */
  guard: ChangeGuard | null = null;
  private refusedListeners = new Set<(reasons: readonly unknown[]) => void>();
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private lastKey = '';
  private lastTime = 0;
  private listeners = new Set<(scope: RenderScope) => void>();
  private historyListeners = new Set<() => void>();

  constructor(design: Design) {
    this.design = structuredClone(design);
  }

  subscribe(fn: (scope: RenderScope) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Called when the list of undo steps or the position in it changes (new step, undo, redo, jump, replace). Not for coalesced edits. */
  subscribeHistory(fn: () => void): () => void {
    this.historyListeners.add(fn);
    return () => this.historyListeners.delete(fn);
  }

  /** Called when the guard refused a change, with its reasons. */
  subscribeRefused(fn: (reasons: readonly unknown[]) => void): () => void {
    this.refusedListeners.add(fn);
    return () => this.refusedListeners.delete(fn);
  }

  private emit(scope: RenderScope) {
    for (const fn of this.listeners) fn(scope);
  }
  private emitHistory() {
    for (const fn of this.historyListeners) fn();
  }

  /** Apply `mutator` to the design as one undo step. False when the guard refused it (the design is unchanged). */
  change(mutator: (d: Design) => void, opts: ChangeOptions = {}): boolean {
    const now = Date.now();
    const coalesce = !!opts.coalesceKey && opts.coalesceKey === this.lastKey && now - this.lastTime < COALESCE_MS && this.past.length > 0;
    const guard = this.guard;
    const watched = !!guard?.watch(this.design);
    const before = coalesce && !watched ? null : JSON.stringify(this.design);
    mutator(this.design);
    if (guard) {
      const prev = watched && before !== null ? JSON.parse(before) as Design : null;
      const reasons = guard.check(prev, this.design, opts);
      if (reasons.length && prev) {
        // put back in place: `store.design` keeps its identity (image-edit.ts compares it to detect a loadDesign)
        for (const k of Object.keys(this.design)) Reflect.deleteProperty(this.design, k);
        Object.assign(this.design, prev);
        this.emit('revert'); // (the canvas may show what was typed / dropped: redraw it)
        for (const fn of this.refusedListeners) fn(reasons);
        return false;
      }
    }
    // A change that changes nothing (Alt+Up on the first block, a drop back in place, ...) records no empty undo step,
    // keeps the redo steps and notifies nobody. (A coalesced change always continues its step.)
    if (!coalesce && JSON.stringify(this.design) === before) return true;
    let entry: HistoryEntry | null = null;
    if (!coalesce && before !== null) {
      entry = { snap: before, label: opts.label ?? null, time: now };
      this.past.push(entry);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
    }
    this.lastKey = opts.coalesceKey ?? '';
    this.lastTime = now;
    const hadFuture = this.future.length > 0;
    this.future = [];
    if (entry?.label === null && this.labeler) {
      try { entry.label = this.labeler(JSON.parse(entry.snap) as Design, this.design); } catch { entry.label = null; }
    }
    this.emit(opts.render ?? 'all');
    if (entry || hadFuture) this.emitHistory();
    return true;
  }

  /**
   * Would the guard accept `mutator` now? A dry run on copies (the design is not touched). When it would not, the refused
   * listeners are told why, as for a real change, so a caller can stop before a side effect (an upload) and return.
   */
  allows(mutator: (d: Design) => void, opts: ChangeOptions = {}): boolean {
    const guard = this.guard;
    if (!guard?.watch(this.design)) return true;
    const after = structuredClone(this.design);
    mutator(after);
    const reasons = guard.check(structuredClone(this.design), after, opts);
    if (reasons.length) for (const fn of this.refusedListeners) fn(reasons);
    return !reasons.length;
  }

  select(sel: Selection): void {
    this.selection = sel;
    this.emit('all');
  }

  replace(design: Design): void {
    this.design = structuredClone(design);
    this.past = [];
    this.future = [];
    this.lastKey = '';
    this.selection = { kind: 'body' };
    this.emit('all');
    this.emitHistory();
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  /** Label of the step `undo()` would revert / `redo()` would re-apply (null when there is none or it is unlabeled). */
  get undoLabel(): HistoryLabel | null { return this.past[this.past.length - 1]?.label ?? null; }
  get redoLabel(): HistoryLabel | null { return this.future[this.future.length - 1]?.label ?? null; }

  /** Steps oldest -> newest, applied ones first; `index` = how many are applied. */
  getHistory(): HistorySnapshot {
    const strip = (e: HistoryEntry) => ({ label: e.label, time: e.time });
    return { entries: [...this.past.map(strip), ...this.future.slice().reverse().map(strip)], index: this.past.length };
  }

  /**
   * Move `to` steps applied, any distance, with one stringify (the current design) and one parse (the target): the states in
   * between are already snapshots in the entries and are only moved between `past` and `future`. Returns false if nothing moved.
   */
  private moveTo(to: number): boolean {
    if (to === this.past.length) return false;
    let snap = JSON.stringify(this.design);
    while (this.past.length > to) { // undo: each popped entry's snapshot is the state before it; the state after it goes to redo
      const e = this.past.pop();
      if (!e) break; // not reached: the loop runs while past is longer than `to`
      this.future.push({ snap, label: e.label, time: e.time });
      snap = e.snap;
    }
    while (this.past.length < to) { // redo: the reverse
      const e = this.future.pop();
      if (!e) break; // not reached: `to` <= past + future (callers clamp)
      this.past.push({ snap, label: e.label, time: e.time });
      snap = e.snap;
    }
    this.design = JSON.parse(snap) as Design;
    return true;
  }
  private settle() {
    this.lastKey = '';
    this.fixSelection();
    this.emit('all');
    this.emitHistory();
  }

  undo(): void {
    if (this.past.length && this.moveTo(this.past.length - 1)) this.settle();
  }

  redo(): void {
    if (this.future.length && this.moveTo(this.past.length + 1)) this.settle();
  }

  /**
   * Go to history position `index` (0 = before every step, `getHistory().entries.length` = after the last) by repeated
   * undo / redo, with a single change notification. Out-of-range values (incl. ±Infinity) are clamped and fractions truncated;
   * NaN and the current position are a no-op.
   */
  goTo(index: number): void {
    if (typeof index !== 'number' || Number.isNaN(index)) return;
    const total = this.past.length + this.future.length;
    const to = Math.max(0, Math.min(total, Math.trunc(index)));
    if (this.moveTo(to)) this.settle();
  }

  private fixSelection() {
    const s = this.selection;
    if (s.kind === 'body') return;
    const exists = JSON.stringify(this.design).includes(`"id":"${s.id}"`);
    if (!exists) this.selection = { kind: 'body' };
  }
}

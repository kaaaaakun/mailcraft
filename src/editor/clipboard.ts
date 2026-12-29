import { createRow } from '../core/defaults.js';
import { cloneBlock, cloneWithNewIds, findBlock } from '../core/ops.js';
import { sanitizeRichText } from '../core/sanitize.js';
import type { HistoryLabel, Selection } from '../core/store.js';
import type { Block, Design, Row } from '../core/types.js';
import { validateDesign } from '../core/validate.js';
import { itemKey } from './focus.js';
import { itemLabel } from './history.js';
import type { EditorCtx, ItemKind } from './context.js';

/**
 * Block / row copy, cut and paste (ROADMAP 1-7).
 *
 * Wire format: the system clipboard's `text/plain` holds a versioned JSON envelope
 *   `{"mailcraft":1,"kind":"block"|"row","data":<Block | Row>}`
 * so a copy in one editor (tab, window, host page) can be pasted into another. Everything read back is untrusted:
 * it goes through `validateDesign` (the same normalizer as `loadDesign`), text / custom-HTML markup is sanitized
 * once more at paste time, and the item gets fresh ids. Anything else is rejected with a reason, never thrown.
 *
 * When the Clipboard API is unavailable or denied, an in-memory clipboard (shared by every editor on the page) is used.
 */

export const CLIPBOARD_VERSION = 1;
/** Larger clipboard texts are rejected before parsing (a row with a few embedded base64 images fits easily). */
export const MAX_CLIPBOARD_CHARS = 16 * 1024 * 1024;

export type ClipItem = { kind: 'block'; item: Block } | { kind: 'row'; item: Row };
/** `empty`: no text. `foreign`: some other text (not ours). The others are mailcraft-looking data we refuse. */
export type ClipRejectReason = 'empty' | 'foreign' | 'tooLarge' | 'invalid' | 'version';
export type ClipParseResult = { ok: true; clip: ClipItem } | { ok: false; reason: ClipRejectReason };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** The clipboard text for a block or row. */
export function serializeClip(kind: ItemKind, data: Block | Row): string {
  return JSON.stringify({ mailcraft: CLIPBOARD_VERSION, kind, data });
}

/** Defense in depth: markup that came from someone else's clipboard is sanitized now, not only on export / canvas render. */
function harden(b: Block): void {
  if (b.type === 'text') b.html = sanitizeRichText(b.html, 'rich');
  else if (b.type === 'html') b.html = sanitizeRichText(b.html, 'html'); // so `exportHtml({ trustedHtml: true })` never ships pasted script
}

/** Parse untrusted clipboard text. Never throws. A successful result is normalized, sanitized and has fresh ids. */
export function parseClip(text: unknown): ClipParseResult {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' };
  if (text.length > MAX_CLIPBOARD_CHARS) return { ok: false, reason: 'tooLarge' };
  const s = text.trim();
  if (s[0] !== '{' || !s.includes('"mailcraft"')) return { ok: false, reason: 'foreign' };
  let env: unknown;
  try { env = JSON.parse(s); } catch { return { ok: false, reason: 'invalid' }; }
  if (!isObj(env) || !has(env, 'mailcraft')) return { ok: false, reason: 'foreign' };
  const v = env.mailcraft;
  if (v !== CLIPBOARD_VERSION) return { ok: false, reason: typeof v === 'number' && Number.isInteger(v) && v > CLIPBOARD_VERSION ? 'version' : 'invalid' };
  const { kind, data } = env;
  if ((kind !== 'block' && kind !== 'row') || !isObj(data)) return { ok: false, reason: 'invalid' };
  try {
    if (kind === 'block') {
      const b = validateDesign({ version: 1, rows: [{ columns: [{ blocks: [data] }] }] }).design?.rows[0]?.columns[0]?.blocks[0];
      if (!b) return { ok: false, reason: 'invalid' };
      harden(b);
      return { ok: true, clip: { kind: 'block', item: cloneBlock(b) } };
    }
    const r = validateDesign({ version: 1, rows: [data] }).design?.rows[0];
    if (!r) return { ok: false, reason: 'invalid' };
    r.columns.forEach((c) => c.blocks.forEach(harden));
    return { ok: true, clip: { kind: 'row', item: cloneWithNewIds(r) } };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

/**
 * Insert a parsed item relative to the selection (mutates `d`). Blocks go after the selected block, at the end of a selected
 * row's first column, or (nothing selected) at the end of the last row, like a click on a palette tool. Rows go after the
 * selected row / the selected block's row, or at the end.
 */
export function insertClip(d: Design, sel: Selection, clip: ClipItem): void {
  if (clip.kind === 'block') {
    if (sel.kind === 'block') {
      const loc = findBlock(d, sel.id);
      if (loc) { loc.column.blocks.splice(loc.index + 1, 0, clip.item); return; }
    }
    if (sel.kind === 'row') {
      const r = d.rows.find((x) => x.id === sel.id);
      if (r?.columns[0]) { r.columns[0].blocks.push(clip.item); return; }
    }
    if (!d.rows.length) d.rows.push(createRow([1]));
    d.rows[d.rows.length - 1].columns[0].blocks.push(clip.item);
    return;
  }
  let at = d.rows.length;
  if (sel.kind === 'row') { const i = d.rows.findIndex((r) => r.id === sel.id); if (i >= 0) at = i + 1; }
  else if (sel.kind === 'block') { const loc = findBlock(d, sel.id); if (loc) at = loc.rowIndex + 1; }
  d.rows.splice(at, 0, clip.item);
}

// ---------- in-memory fallback (module scope: shared by every editor instance on the page) ----------

/** `system`: whether the same text also reached the system clipboard (then a newer, foreign system text wins over it). */
let memory: { text: string; system: boolean } | null = null;
/** @internal tests */
export const clipboardMemory = { get: () => memory, clear: () => { memory = null; } };

/** The editor-side controller: copy / cut / paste the selection with announcements and error notices. */
export function createClipboard(ctx: EditorCtx, deps: {
  announce(msg: string): void;
  showNotice(msgs: string[]): void;
  itemName(kind: ItemKind, id: string): string;
  /** False when a lock refused the delete. */
  deleteItem(kind: ItemKind, id: string, opts?: { label?: HistoryLabel }): boolean;
}) {
  const { store, state, t } = ctx;

  /** The clipboard text for an item, or null if it no longer exists. */
  function textFor(kind: ItemKind, id: string): string | null {
    const item = kind === 'block' ? findBlock(store.design, id)?.block : store.design.rows.find((r) => r.id === id);
    return item ? serializeClip(kind, item) : null;
  }

  /**
   * Copy (or cut) an item. `write` puts the text on the system clipboard synchronously (a `copy` / `cut` event's
   * `clipboardData`) and returns whether it worked; without it, the async Clipboard API is tried. Memory is always updated.
   */
  function copy(kind: ItemKind, id: string, cut: boolean, write?: (text: string) => boolean): boolean {
    const text = textFor(kind, id);
    if (text === null) return false;
    const name = deps.itemName(kind, id);
    const sync = !!write && write(text);
    memory = { text, system: sync };
    if (!sync) {
      const api = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
      if (api?.writeText) {
        api.writeText(text).then(() => { if (memory?.text === text) memory.system = true; }, () => { /* denied: memory only */ });
      }
    }
    // (the delete announces itself; the "cut" announcement below replaces it). A lock that refuses the delete is told by
    // the store: the text stays copied, but nothing is announced as cut
    if (cut && !deps.deleteItem(kind, id, { label: itemLabel('histCut', kind, kind === 'block' ? findBlock(store.design, id)?.block.type : undefined) })) return true;
    deps.announce(t(cut ? 'annCut' : 'annCopied', { name }));
    return true;
  }

  /**
   * Paste clipboard text (null = the system clipboard could not be read). Falls back to the in-memory clipboard when the
   * system one is empty / unreadable, or holds foreign text while our last copy never reached it.
   */
  function paste(text: string | null): boolean {
    let r = parseClip(text);
    if (!r.ok && memory && (r.reason === 'empty' || (r.reason === 'foreign' && !memory.system))) r = parseClip(memory.text);
    if (!r.ok) {
      if (r.reason === 'empty' || r.reason === 'foreign') deps.announce(t('annNothingToPaste'));
      else deps.showNotice([t(r.reason === 'tooLarge' ? 'pasteErrTooLarge' : r.reason === 'version' ? 'pasteErrVersion' : 'pasteErrInvalid')]);
      return false;
    }
    const clip = r.clip;
    const sel = store.selection;
    // refused by a lock (pasting into a content-locked row): the store told why; the selection / focus stay
    if (!store.change((d) => insertClip(d, sel, clip), { label: itemLabel('histPaste', clip.kind, clip.kind === 'block' ? clip.item.type : undefined) })) return true;
    state.focusOverride = itemKey(clip.item.id); // focus the item itself (not a text editable) so Ctrl+V can be repeated
    store.select({ kind: clip.kind, id: clip.item.id });
    deps.announce(t('annPasted', { name: deps.itemName(clip.kind, clip.item.id) }));
    return true;
  }

  /** Paste from the async Clipboard API (needs permission), else from memory. */
  function pasteFromApi(): void {
    const api = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!api?.readText) { paste(null); return; }
    api.readText().then((s) => paste(s), () => paste(null));
  }

  return { copy, paste, pasteFromApi, textFor };
}
export type Clipboard = ReturnType<typeof createClipboard>;

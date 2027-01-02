import { cleanAssetId, type MediaAsset } from './media.js';
import { CONTENT_KEYS, effectiveEdit, type Lock, type LockMode } from '../core/lock.js';
import type { StyleVariation } from '../core/style-variations.js';
import { styleVariationsPicker } from './style-variations.js';
import { canEditSrc } from './image-edit.js';
import { blockDefs, isForeignType } from '../core/blocks/registry.js';
import { FONT_FAMILIES } from '../core/defaults.js';
import { restyleDesign, type RestyleResult } from '../core/restyle.js';
import { isSafeFontName, STYLE_LIMITS, stylesOf, webFontUrl } from '../core/styles.js';
import type { DesignStyles } from '../core/types.js';
import { findBlock, findRow, setRowLayout } from '../core/ops.js';
import type { ChangeOptions, EditorStore } from '../core/store.js';
import type { Align, BlockType, BuiltinBlock, CustomBlock, Design, Padding, Row } from '../core/types.js';
import { conditionsById, type DisplayCondition } from '../core/conditions.js';
import { pickText } from '../core/localize.js';
import type { SpecialLink } from '../core/special-links.js';
import { specialLinkChips } from './special-links.js';
import { newCtx, type Ctx } from '../core/blocks/fields.js';
import { keepUnknown } from '../core/keep.js';
import type { Delims } from '../core/merge-tag-scan.js';
import { cutText } from '../core/text-cut.js';
import type { AttributeSpec, Attrs, CustomListField, CustomPanelField, CustomScalarField, CustomTableField, ListItem } from '../core/blocks/custom.js';
import { listBounds, tableBounds } from '../core/blocks/list-bounds.js';
import { listField } from './list-field.js';
import { editTable, setCell, tableField } from './table-field.js';
import { fixImageUrl, imageUrlIssue, type ImageUrlFix, type ImageUrlIssue } from '../core/image-url.js';
import { probeImage, rememberDropped, typedDroppedOf } from './image-url.js';
import { createEditorBlocks, type EditorBlocks } from './blocks.js';
import type { I18n, MessageKey } from '../i18n/index.js';
import { BLOCK_PANELS, type PanelField } from './block-panels.js';
import { h } from './dom.js';
import { icon, type IconName } from './icons.js';
import type { UploadResult } from './upload.js';

export interface PanelContext {
  /** Style variations offered at the top of the Styles section (`EditorOptions.styleVariations`, 4-5). */
  styleVariations?: readonly StyleVariation[];
  store: EditorStore;
  i18n: I18n;
  /** Validates (type / size), uploads and reports a localized error instead of throwing. */
  upload: (file: File) => Promise<UploadResult & { asset?: MediaAsset }>;
  /** Screen-reader announcement (aria-live). */
  announce?: (message: string) => void;
  /** Titles of accordion sections the user collapsed (kept across re-renders). */
  collapsed: Set<string>;
  /** Block types of the editor (names / icons; custom blocks' panel declarations). Default: the built-ins only. */
  blocks?: EditorBlocks;
  /** The editor's custom merge-tag delimiters (`mergeTagSyntax: { open, close }`), so a length cut keeps those tags whole. */
  mergeDelims?: () => Delims | undefined;
  /** Re-render the canvas only (a note that depends on what the panel saw, e.g. a dropped plugin URL). */
  refreshCanvas?: () => void;
  /** The host's display conditions (`EditorOptions.displayConditions`): the row panel's picker (ROADMAP 6-3). */
  displayConditions?: () => readonly DisplayCondition[] | undefined;
  /** `{ }` button that inserts a merge tag into a field (null while the host gave no merge tags). */
  mergeTagButton?: (field: HTMLInputElement | HTMLTextAreaElement) => HTMLElement | null;
  /** The host's special links, offered under link fields (`href`, custom `url` fields). */
  specialLinks?: readonly SpecialLink[];
  /** Hosts web fonts may come from (`EditorOptions.fontHosts`); default fonts.googleapis.com. */
  fontHosts?: readonly string[];
  /** Opens the Media Library for an image block (only when the host passed `media`). */
  openMedia?: (blockId: string) => void;
  /** Opens the image editor for an image block (unless `imageEditor: false`). */
  editImage?: (blockId: string) => void;
  /** Opens the "Save as section" dialog for a row (only when the host passed `sections`). */
  saveSection?: (rowId: string) => void;
  /** Content locking mode (`EditorOptions.locking`): `'enforce'` disables what a lock fixes, `'author'` adds a Lock section. */
  locking?: LockMode;
}

// ---------------------------------------------------------------- content locking (ROADMAP 4-6)

let lockNoteUid = 0;
/** "Locked: …" at the top of the panel; returns the note and its id (fields it fixes point to it with aria-describedby). */
function lockNote(text: string): [HTMLElement, string] {
  const id = `mc-lock-note-${++lockNoteUid}`;
  return [h('p', { class: 'mc-lock-note', id, role: 'note' }, icon('lock', 14), h('span', {}, text)), id];
}
/**
 * `node` as a disabled group (every control in it is disabled natively), described by the lock note. A control that has
 * its own description (the image URL field's `mc-imgurl-<id>` messages) gets the note added to it, not replaced.
 */
function fixedGroup(noteId: string, ...kids: Node[]): HTMLElement {
  const g = h('fieldset', { class: 'mc-lock-fixed', disabled: true, 'aria-describedby': noteId }, ...kids);
  for (const c of Array.from(g.querySelectorAll<HTMLElement>('input[aria-describedby], select[aria-describedby], textarea[aria-describedby]'))) {
    const ids = (c.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    if (!ids.includes(noteId)) c.setAttribute('aria-describedby', [...ids, noteId].join(' '));
  }
  return g;
}
/** Disable everything in the body of a panel section (its summary still opens / closes). */
function fixSection(sec: Node, noteId: string): Node {
  const body = sec instanceof HTMLElement ? sec.querySelector(':scope > .mc-section-body') : null;
  if (body) body.replaceChildren(fixedGroup(noteId, ...Array.from(body.childNodes)));
  return sec;
}

/** The author's Lock section of a row / block: keep in place, prevent deleting, what may be edited. */
function lockSection(ctx: PanelContext, kind: 'row' | 'block', id: string, lock: Lock | undefined): HTMLElement {
  const t = (k: MessageKey) => ctx.i18n.t(k);
  const { store } = ctx;
  const set = (patch: Partial<Record<keyof Lock, unknown>>) => store.change((d) => {
    const item = kind === 'row' ? findRow(d, id) : findBlock(d, id)?.block;
    if (!item) return;
    const next = Object.fromEntries(Object.entries({ ...item.lock, ...patch }).filter(([k, v]) => !(k in patch) || (v !== undefined && v !== false))) as Lock;
    if (Object.keys(next).length) item.lock = next;
    else delete item.lock;
  }, { label: t('secLock') });
  const check = (key: 'move' | 'remove', label: MessageKey) => field(t(label), h('span', { class: 'mc-check' },
    h('input', { type: 'checkbox', checked: !!lock?.[key], 'data-field': `lock.${key}`, 'on:change': (e: Event) => set({ [key]: (e.target as HTMLInputElement).checked || undefined }) })), true);
  const edit = h('select', { 'data-field': 'lock.edit', 'on:change': (e: Event) => { const v = (e.target as HTMLSelectElement).value; set({ edit: v || undefined }); } },
    ...([['', 'lockEditAny'], ['content', 'lockEditContent'], ['none', 'lockEditNone']] as const).map(([v, k]) => h('option', { value: v, ...(v === (lock?.edit ?? '') ? { selected: 'selected' } : {}) }, t(k))));
  edit.value = lock?.edit ?? '';
  return section(ctx, 'lock', t('secLock'), check('move', 'lockMove'), check('remove', 'lockRemove'), field(t('lockEdit'), edit),
    h('p', { class: 'mc-lock-hint' }, t('lockAuthorHint')));
}

export const LAYOUTS: { ratios: number[] }[] = [
  { ratios: [1] },
  { ratios: [1, 1] },
  { ratios: [1, 1, 1] },
  { ratios: [1, 2] },
  { ratios: [2, 1] },
  { ratios: [1, 1, 1, 1] },
  { ratios: [1, 2, 1] },
  { ratios: [3, 1] },
];

/** Icon / i18n label per block type: views derived from the block registry (core/blocks). */
export const BLOCK_ICON = Object.fromEntries(blockDefs().map((d) => [d.type, d.icon])) as Record<BlockType, IconName>;
export const BLOCK_LABEL = Object.fromEntries(blockDefs().map((d) => [d.type, d.label])) as Record<BlockType, MessageKey>;

/** Mini column-layout preview used by the row picker (palette and properties). */
export function layoutPreview(ratios: number[]): HTMLElement {
  return h('span', { class: 'mc-layout-prev' }, ...ratios.map((r) => h('i', { style: `flex:${r}` })));
}

function field(label: string, control: Node, inline = false) {
  return h('label', { class: 'mc-field' + (inline ? ' mc-field-inline' : '') }, h('span', { class: 'mc-field-label' }, label), control);
}

function section(ctx: PanelContext, id: string, title: string, ...kids: (Node | null)[]) {
  const key = id;
  const det = h('details', { class: 'mc-section' },
    h('summary', {}, h('span', {}, title), icon('chevron', 14)),
    h('div', { class: 'mc-section-body' }, ...kids));
  det.open = !ctx.collapsed.has(key);
  det.addEventListener('toggle', () => { if (det.open) ctx.collapsed.delete(key); else ctx.collapsed.add(key); });
  return det;
}

function textField(label: string, value: string, onInput: (v: string) => void, multiline = false, attrs: Record<string, string> = {}, tagButton?: PanelContext['mergeTagButton']) {
  const el = multiline
    ? h('textarea', { rows: 6, value, spellcheck: 'false', ...attrs, 'on:input': (e: Event) => onInput((e.target as HTMLTextAreaElement).value) })
    : h('input', { type: 'text', value, ...attrs, 'on:input': (e: Event) => onInput((e.target as HTMLInputElement).value) });
  const btn = tagButton?.(el);
  return field(label, btn ? h('span', { class: 'mc-input-tag' }, el, btn) : el);
}

/** A link field (`textField`) with the host's special links under it: a click puts the URL into the box and the design. */
function withSpecialLinks(ctx: PanelContext, el: HTMLElement, value: string, onInput: (v: string) => void): HTMLElement {
  const input = el.querySelector<HTMLInputElement>('input, textarea');
  const chips = input && specialLinkChips(ctx.i18n, ctx.specialLinks ?? [], value, (l) => { input.value = l.url; onInput(l.url); });
  if (chips) el.append(chips);
  return el;
}

/**
 * The length limit of a plugin text field (#115), kept by the editor instead of the native `maxlength`: the browser cuts a
 * paste / IME commit / autofill at exactly `max` and would leave half a merge tag (`…{{first_na`). Here the inserted text
 * is cut with `cutText` (never inside a tag or a character), the rest of the value is kept, and the user is told.
 *
 * - "118 / 120" under the field near the limit (the last 10 %, at least 10 characters), and why text was cut or a tag
 *   was not inserted (until the next edit). Screen readers: "up to 120 characters" via `aria-describedby`, and one polite
 *   announcement on reaching the limit or on a cut.
 * - Runs in the capture phase on the field's label, so the store only ever sees the cut value. During IME composition
 *   nothing is cut; the commit (`compositionend`) is.
 */
let limitUid = 0;
function limitText(fieldLabel: HTMLElement, max: number, deps: { t: I18n['t']; delims: () => Delims | undefined; announce?: (m: string) => void }) {
  const input = fieldLabel.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (!input) return;
  const { t } = deps;
  input.dataset.maxlength = String(max); // (read by the merge-tag button: a tag that does not fit is not inserted)
  const hintId = `mc-limit-${++limitUid}`;
  const hint = h('span', { class: 'mc-vh', id: hintId }, t('fMaxChars', { max }));
  input.setAttribute('aria-describedby', hintId);
  const near = Math.max(10, Math.ceil(max / 10));
  const out = h('span', { class: 'mc-count', 'aria-hidden': 'true' });
  let prev = input.value;
  let note = '';
  const update = () => {
    const n = input.value.length;
    out.hidden = !note && n < max - near;
    out.textContent = note || t('fCount', { n, max });
    out.classList.toggle('mc-count-full', !!note || n >= max);
  };
  /** Cut what was just inserted so the value fits; true when something was cut. */
  /**
   * Where the edit goes: the selection just before it (`beforeinput`, or `compositionstart` for an IME commit). A diff of
   * the old and new value alone is ambiguous when the inserted text repeats what follows the caret (`{{a}}` pasted right
   * before `{{b}}`) and would put the cut inside a tag (PR #118 review); it is only the fallback.
   */
  let sel: [number, number] | null = null;
  const mark = () => { sel = [input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length]; };
  fieldLabel.addEventListener('beforeinput', (e) => { if (e.target === input && !e.isComposing) mark(); }, true);
  input.addEventListener('compositionstart', mark);
  /** The inserted part of `v` as [start, chars kept after it], from the selection when it explains `v`, else by diff. */
  const insertedRange = (v: string): [number, number] => {
    if (sel) {
      const [a, b] = sel;
      const len = v.length - prev.length + (b - a);
      if (a <= b && b <= prev.length && len >= 0 && v.startsWith(prev.slice(0, a)) && v.endsWith(prev.slice(b)) && a + len + (prev.length - b) === v.length) return [a, prev.length - b];
    }
    let p = 0;
    while (p < prev.length && p < v.length && prev[p] === v[p]) p++;
    let q = 0;
    while (q < prev.length - p && q < v.length - p && prev[prev.length - 1 - q] === v[v.length - 1 - q]) q++;
    return [p, q];
  };
  /** Cut what was just inserted so the value fits; true when something was cut. */
  const enforce = (): boolean => {
    const v = input.value;
    const range = v.length > max && v.length > prev.length ? insertedRange(v) : null;
    sel = null;
    if (!range) { prev = v; return false; }
    const [p, q] = range;
    const ins = cutText(v.slice(p, v.length - q), Math.max(0, max - p - q), deps.delims());
    input.value = v.slice(0, p) + ins + v.slice(v.length - q);
    input.setSelectionRange(p + ins.length, p + ins.length);
    prev = input.value;
    return true;
  };
  /** Shown under the field each time; said once per streak of cut edits (typing on at the limit is not re-announced). */
  let cutting = false;
  let redispatch = false;
  const cutNote = () => {
    note = t('fCutToMax', { max });
    if (!cutting) deps.announce?.(note);
    cutting = true;
  };
  fieldLabel.addEventListener('input', (e) => {
    if (e.target !== input || e.isComposing) return;
    if (redispatch) return; // (ours, after a cut IME commit: the store gets the value; the note stays)
    const wasFull = prev.length >= max;
    note = '';
    if (enforce()) cutNote();
    else {
      cutting = false;
      if (!wasFull && input.value.length >= max) deps.announce?.(t('fAtMax', { max }));
    }
    update();
  }, true);
  input.addEventListener('compositionend', () => {
    if (!enforce()) return;
    cutNote();
    update();
    redispatch = true;
    try { input.dispatchEvent(new Event('input', { bubbles: true })); } finally { redispatch = false; }
  });
  // a merge tag that did not fit (merge-tags.ts): say why under the field until the next edit
  input.addEventListener('mc-noroom', (e) => {
    note = (e as CustomEvent<string>).detail;
    update();
  });
  update();
  fieldLabel.append(hint, out);
}

const decimalsOf = (step: number) => (String(step).split('.')[1] ?? '').length;

/**
 * A number input (+ optional slider) that is friendly to typing: valid in-range values are applied live, but the text is never
 * rewritten while the user types ("24" must not become "64" on the way). Clamping / restoring happens on change, blur and Enter.
 */
function numberControl(value: number, min: number, max: number, onValue: (n: number) => void, step = 1) {
  const dec = decimalsOf(step);
  const round = (n: number) => Number(n.toFixed(dec));
  const norm = (n: number) => Math.min(max, Math.max(min, round(n)));
  const fmt = (n: number) => String(round(n));
  let last = value;
  let dirty = false;
  const num = h('input', { type: 'number', min, max, step, value: fmt(value), inputmode: dec ? 'decimal' : 'numeric' });
  const range = h('input', { type: 'range', min, max, step, value: String(Math.min(max, Math.max(min, value))) });
  const apply = (n: number) => { if (n !== last) { last = n; onValue(n); } };
  const setBoth = (n: number) => { num.value = fmt(n); range.value = String(n); };
  num.addEventListener('input', () => {
    dirty = true;
    if (num.value.trim() === '') return; // empty / invalid while typing: wait for blur
    const n = round(Number(num.value));
    if (!Number.isFinite(n) || n < min || n > max) return; // out of range mid-typing ("2" on the way to "24"): do not touch the text
    range.value = String(n);
    apply(n);
  });
  const commit = () => {
    if (!dirty) return;
    dirty = false;
    const raw = num.value.trim() === '' ? NaN : Number(num.value);
    const v = Number.isFinite(raw) ? norm(raw) : last; // empty / invalid -> back to the last valid value
    setBoth(v);
    apply(v);
  };
  num.addEventListener('change', commit);
  num.addEventListener('blur', commit);
  num.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); dirty = true; commit(); return; }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.shiftKey) { // Shift+Arrow: 10 steps at a time
      e.preventDefault();
      const cur = num.value.trim() === '' || !Number.isFinite(Number(num.value)) ? last : Number(num.value);
      const v = norm(cur + (e.key === 'ArrowUp' ? 1 : -1) * step * 10);
      dirty = false;
      setBoth(v);
      apply(v);
    }
  });
  range.addEventListener('input', () => { const v = Number(range.value); dirty = false; num.value = fmt(v); apply(v); });
  return { num, range };
}

function numberField(label: string, value: number, min: number, max: number, onInput: (v: number) => void, step = 1) {
  const { num, range } = numberControl(value, min, max, onInput, step);
  return field(label, h('div', { class: 'mc-num' }, range, num));
}

/** `emptyKey`: what an empty value is called ("None", or "Default" for a style default); shown once (the clear button hides). */
function colorField(ctx: PanelContext, label: string, value: string, onInput: (v: string) => void, allowClear = false, swatches = true, emptyKey: MessageKey = 'none') {
  const color = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff' });
  const hex = h('span', { class: 'mc-hex' }, value || ctx.i18n.t(emptyKey));
  // the design's palette (global styles) as one-click swatches under the picker
  const palette = swatches ? stylesOf(ctx.store.design)?.palette ?? [] : [];
  const sw = palette.length ? h('div', { class: 'mc-swatches', role: 'group', 'aria-label': ctx.i18n.t('fPalette') }) : null;
  const mark = (v: string) => sw?.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.color?.toLowerCase() === v.toLowerCase())));
  const clear = allowClear ? h('button', { type: 'button', class: 'mc-mini', 'on:click': (e: Event) => { e.preventDefault(); pick(''); } }, ctx.i18n.t(emptyKey)) : null;
  const pick = (v: string) => { hex.textContent = v || ctx.i18n.t(emptyKey); clear?.toggleAttribute('hidden', !v); if (/^#[0-9a-f]{6}$/i.test(v)) color.value = v; mark(v); onInput(v); };
  clear?.toggleAttribute('hidden', !value);
  for (const p of palette) {
    const name = p.name || p.color;
    sw?.append(h('button', {
      type: 'button', class: 'mc-swatch', 'data-color': p.color, title: `${name} (${p.color})`, 'aria-label': name, 'aria-pressed': String(p.color.toLowerCase() === value.toLowerCase()),
      style: `background:${p.color}`, // (validated color: isSafeColor in normalizeStyles / the color input)
      'on:click': (e: Event) => { e.preventDefault(); pick(p.color); },
    }));
  }
  color.addEventListener('input', () => { hex.textContent = color.value; clear?.removeAttribute('hidden'); mark(color.value); onInput(color.value); });
  const kids: Node[] = [color, hex];
  if (clear) kids.push(clear);
  const row = h('div', { class: 'mc-color' }, ...kids);
  return field(label, sw ? h('div', { class: 'mc-color-wrap' }, row, sw) : row); // (no palette: the markup as before)
}

/** A number that may be unset (a style default): empty shows "Default"; clearing the box unsets it. */
function optionalNumberField(ctx: PanelContext, label: string, value: number | undefined, min: number, max: number, onInput: (v: number | '') => void) {
  const num = h('input', { type: 'number', min, max, step: 1, inputmode: 'numeric', value: value === undefined ? '' : String(value), placeholder: ctx.i18n.t('styleDefault') });
  let last = value === undefined ? '' : String(value);
  const commit = () => {
    const raw = num.value.trim();
    const n = Number(raw);
    const v = raw === '' ? '' : Number.isFinite(n) ? String(Math.min(max, Math.max(min, Math.round(n)))) : last;
    num.value = v;
    if (v !== last) { last = v; onInput(v === '' ? '' : Number(v)); }
  };
  num.addEventListener('change', commit);
  num.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  return field(label, h('div', { class: 'mc-num' }, num));
}

function selectField<T extends string>(label: string, options: [T, string][], value: T, onChange: (v: T) => void) {
  const sel = h('select', {}, ...options.map(([v, l]) => h('option', { value: v, ...(v === value ? { selected: true } : {}) }, l)));
  sel.addEventListener('change', () => onChange(sel.value as T));
  return field(label, sel);
}

function alignField(ctx: PanelContext, value: Align, onChange: (v: Align) => void) {
  const items: [Align, IconName, MessageKey][] = [['left', 'alignLeft', 'alignLeft'], ['center', 'alignCenter', 'alignCenter'], ['right', 'alignRight', 'alignRight']];
  const wrap = h('div', { class: 'mc-seg' });
  for (const [a, ic, label] of items) {
    const btn = h('button', { type: 'button', class: a === value ? 'on' : '', title: ctx.i18n.t(label), 'aria-label': ctx.i18n.t(label) }, icon(ic, 16));
    btn.addEventListener('click', () => {
      onChange(a);
      wrap.querySelectorAll('button').forEach((b) => b.classList.remove('on'));
      btn.classList.add('on');
    });
    wrap.append(btn);
  }
  return field(ctx.i18n.t('fAlign'), wrap);
}

function paddingFields(ctx: PanelContext, p: Padding, onChange: (k: keyof Padding, v: number) => void) {
  const keys: [keyof Padding, MessageKey][] = [['top', 'padTop'], ['right', 'padRight'], ['bottom', 'padBottom'], ['left', 'padLeft']];
  const mk = ([k, label]: [keyof Padding, MessageKey]) => {
    const { num: i } = numberControl(p[k], 0, 200, (n) => onChange(k, n));
    return h('label', { class: 'mc-pad' }, h('span', {}, ctx.i18n.t(label)), i);
  };
  return field(ctx.i18n.t('fPadding'), h('div', { class: 'mc-pads' }, ...keys.map(mk)));
}

function panelTitle(ic: IconName | HTMLElement, title: string, sub?: string) {
  return h('div', { class: 'mc-panel-title' }, h('span', { class: 'mc-panel-title-ico' }, typeof ic === 'string' ? icon(ic, 18) : ic), h('div', {}, h('h3', {}, title), sub ? h('p', {}, sub) : null));
}

export function renderPanel(pctx: PanelContext, view: 'props' | 'body'): HTMLElement {
  const ctx: PanelContext & { blocks: EditorBlocks } = pctx.blocks ? (pctx as PanelContext & { blocks: EditorBlocks }) : { ...pctx, blocks: createEditorBlocks(undefined, () => pctx.i18n) };
  const { store, i18n } = ctx;
  const { t } = i18n;
  const sel = store.selection;
  const root = h('div', { class: 'mc-panel-inner' });

  const setBlock = (id: string, key: string, v: unknown) =>
    store.change((d) => {
      const loc = findBlock(d, id);
      if (!loc) return;
      (loc.block as any)[key] = v;
      // a typed / pasted URL is no longer the library asset (F12)
      if (key === 'src' && loc.block.type === 'image') delete loc.block.assetId;
    }, { render: 'canvas', coalesceKey: `b:${id}:${key}` });
  const setBlockPad = (id: string, k: keyof Padding, v: number) =>
    store.change((d) => { const loc = findBlock(d, id); if (loc) loc.block.padding[k] = v; }, { render: 'canvas', coalesceKey: `bp:${id}:${k}` });

  if (view === 'props' && sel.kind === 'block') {
    const loc = findBlock(store.design, sel.id);
    if (!loc) return root;
    const b = loc.block;
    const id = b.id;
    root.append(panelTitle(ctx.blocks.icon(b.type, 18), ctx.blocks.name(b.type), b.type.includes('/') ? ctx.blocks.description(b.type) || undefined : undefined));
    const author = ctx.locking === 'author';
    const fixed = author ? undefined : effectiveEdit(b, loc.row);
    const [note, noteId] = fixed ? lockNote(t(fixed === 'none' ? 'lockNoteNone' : 'lockNoteContent')) : [null, ''];
    if (note) root.append(note);
    // content-only: the fields that are not content are disabled (a plugin block's attrs are its content); frozen: all
    const custom = isForeignType(b.type);
    const sections = custom ? customBlockFields(ctx, b as CustomBlock) : blockFields(ctx, b as BuiltinBlock, setBlock, fixed === 'content' ? { keys: CONTENT_KEYS[b.type] ?? [], noteId } : undefined);
    root.append(...(fixed === 'none' ? sections.map((n) => fixSection(n, noteId)) : sections));
    const spacing = section(ctx, 'spacing', t('secSpacing'), paddingFields(ctx, b.padding, (k, v) => setBlockPad(id, k, v)));
    root.append(fixed ? fixSection(spacing, noteId) : spacing);
    if (author) root.append(lockSection(ctx, 'block', id, b.lock));
    return root;
  }

  if (view === 'props' && sel.kind === 'row') {
    const row = findRow(store.design, sel.id);
    if (!row) return root;
    const setRow = (key: keyof Row, v: unknown) => store.change((d) => { const r = findRow(d, row.id); if (r) (r as any)[key] = v; }, { render: 'canvas', coalesceKey: `r:${row.id}:${String(key)}` });
    const layouts = h('div', { class: 'mc-layouts' }, ...LAYOUTS.map((l) =>
      h('button', {
        type: 'button', class: 'mc-layout' + (l.ratios.join() === row.ratios.join() ? ' on' : ''), title: l.ratios.join(' : '), 'aria-pressed': String(l.ratios.join() === row.ratios.join()), 'data-layout': l.ratios.join(':'),
        'on:click': () => store.change((d) => { const r = findRow(d, row.id); if (r) setRowLayout(r, l.ratios); }),
      }, layoutPreview(l.ratios))));
    const stack = h('input', { type: 'checkbox', checked: row.stackOnMobile, 'on:change': (e: Event) => setRow('stackOnMobile', (e.target as HTMLInputElement).checked) });
    const author = ctx.locking === 'author';
    const fixed = author ? undefined : row.lock?.edit;
    const [note, noteId] = fixed ? lockNote(t(fixed === 'none' ? 'lockNoteRowNone' : 'lockNoteRow')) : [null, ''];
    const fix = (sec: Node) => (fixed ? fixSection(sec, noteId) : sec);
    root.append(
      panelTitle('rows', t('rowName')),
      ...(note ? [note] : []),
      ...(ctx.saveSection ? [h('button', { type: 'button', class: 'mc-sec-btn mc-sec-save', 'data-sec-save': row.id, 'on:click': () => ctx.saveSection!(row.id) }, icon('plus', 14), h('span', {}, t('secSave')))] : []),
      fix(section(ctx, 'layout', t('secLayout'), field(t('fColumnLayout'), layouts), field(t('fStackOnMobile'), h('span', { class: 'mc-check' }, stack), true))),
      fix(section(ctx, 'style', t('secStyle'), colorField(ctx, t('fBackground'), row.backgroundColor, (v) => setRow('backgroundColor', v), true))),
      // the row's display condition is one of its settings: fixed by a row lock like the others
      ...[conditionSection(ctx, row)].filter((x): x is Node => !!x).map(fix),
      fix(section(ctx, 'spacing', t('secSpacing'),
        paddingFields(ctx, row.padding, (k, v) => store.change((d) => { const r = findRow(d, row.id); if (r) r.padding[k] = v; }, { render: 'canvas', coalesceKey: `rp:${row.id}:${k}` })))),
      ...(author ? [lockSection(ctx, 'row', row.id, row.lock)] : []),
    );
    return root;
  }

  // body
  const setBody = (key: keyof Design['body'], v: unknown) => store.change((d) => { (d.body as any)[key] = v; }, { render: 'canvas', coalesceKey: `body:${key}` });
  const body = store.design.body;
  const fonts = Object.entries(FONT_FAMILIES).map(([l, v]) => [v, fontLabel(i18n, l)] as [string, string]);
  root.append(
    panelTitle('settings', t('panelBodyTitle'), t('panelBodyHint')),
    section(ctx, 'layout', t('secLayout'), numberField(t('fContentWidth'), body.contentWidth, 320, 800, (v) => setBody('contentWidth', v))),
    section(ctx, 'colors', t('secColors'),
      colorField(ctx, t('fPageBackground'), body.backgroundColor, (v) => setBody('backgroundColor', v)),
      colorField(ctx, t('fContentBackground'), body.contentBackgroundColor, (v) => setBody('contentBackgroundColor', v))),
    section(ctx, 'text', t('secText'),
      selectField(t('fFont'), fontOptions(ctx, fonts, body.fontFamily), body.fontFamily, (v) => setBody('fontFamily', v)),
      textField(t('fPreheader'), body.preheader, (v) => setBody('preheader', v), false, { 'data-field': 'body.preheader' }, ctx.mergeTagButton)),
    stylesSection(ctx),
  );
  return root;
}

/**
 * "Display condition" of a row (ROADMAP 6-3): Everyone, or one of the host's conditions. Shown when the host offers
 * conditions or the row has one (a condition the host does not offer here stays listed, marked, until it is changed).
 * One undo step per pick. The design stores only the id and label; the code comes from the host at render time.
 */
function conditionSection(ctx: PanelContext, row: Row): Node | null {
  const t = ctx.i18n.t.bind(ctx.i18n);
  const byId = conditionsById(ctx.displayConditions?.());
  const cur = row.condition;
  if (!byId.size && !cur) return null;
  const unknown = !!cur && !byId.has(cur.id);
  const opts: [string, string][] = [['', t('condEveryone')], ...[...byId.values()].map((c) => [c.id, c.label] as [string, string])];
  if (unknown) opts.push([cur.id, t('condUnavailable', { label: cur.label ?? cur.id })]);
  const hintId = `mc-cond-hint-${row.id}`;
  const hint = h('p', { class: 'mc-hint', id: hintId });
  /** The picked condition's description (or the general hint); a warning while an unavailable one is picked. */
  const showHint = (id: string) => {
    const off = !!id && !byId.has(id);
    hint.classList.toggle('mc-cond-warn', off);
    if (off) hint.setAttribute('role', 'note'); else hint.removeAttribute('role');
    const desc = byId.get(id)?.description?.trim() ?? '';
    hint.replaceChildren(...(off ? [icon('warn', 14), h('span', {}, t('condUnavailableHint'))] : [desc.length > 0 ? desc : t('condHint')]));
  };
  const pick = (id: string) => {
    ctx.store.change((d) => {
      const r = findRow(d, row.id);
      if (!r) return;
      const c = byId.get(id);
      if (c) r.condition = { id: c.id, label: c.label };
      else if (!id) delete r.condition;
    }, { render: 'canvas' }); // (the panel stays: the select keeps focus)
    showHint(id);
  };
  const sel = selectField(t('fCondition'), opts, cur?.id ?? '', pick);
  sel.querySelector('select')?.setAttribute('data-field', 'row.condition');
  sel.querySelector('select')?.setAttribute('aria-describedby', hintId);
  showHint(cur?.id ?? '');
  return section(ctx, 'condition', t('secCondition'), sel, hint);
}

/** Font choices: the built-in stacks, plus each web font of the global styles in front of the sans-serif stack. */
function fontOptions(ctx: PanelContext, fonts: [string, string][], current: string): [string, string][] {
  const web = (stylesOf(ctx.store.design)?.fonts ?? []).map((f) => [`'${f.family}', ${FONT_FAMILIES['Sans-serif']}`, ctx.i18n.t('fontWeb', { name: f.family })] as [string, string]);
  const all = [...web, ...fonts];
  return all.some(([v]) => v === current) ? all : [[current, current], ...all]; // (a stack from the JSON stays selectable)
}

/**
 * Global styles (ROADMAP 4-1): the palette (swatches in every color picker), defaults for new text / heading / button
 * blocks, a web font, and "Apply to existing blocks". Stored in `body.styles`; every change is one undo step.
 */
function stylesSection(ctx: PanelContext): HTMLElement {
  const { store } = ctx;
  const t = ctx.i18n.t.bind(ctx.i18n);
  const st: DesignStyles = stylesOf(store.design) ?? {};
  /** Change the styles; empty groups / lists are removed so a design without styles keeps its JSON. */
  const change = (fn: (s: DesignStyles) => void, opts: { key?: string; all?: boolean } = {}) => store.change((d) => {
    const b = d.body;
    const s: DesignStyles = b.styles ?? {};
    fn(s);
    const known: Record<keyof DesignStyles, true> = { palette: true, text: true, heading: true, button: true, fonts: true };
    // (a setting of a newer version stays, whatever its value: core/keep.ts)
    const kept = Object.fromEntries(Object.entries(s).filter(([k, v]) => !Object.hasOwn(known, k) || (Array.isArray(v) ? v.length > 0 : Object.values(v as object).some((x) => x !== undefined))));
    if (Object.keys(kept).length) b.styles = kept; else delete b.styles;
  }, { render: opts.all ? 'all' : 'canvas', ...(opts.key ? { coalesceKey: `styles:${opts.key}` } : {}) });
  const setIn = (g: 'text' | 'heading' | 'button', key: string, v: string | number) =>
    change((s) => { s[g] = { ...s[g], [key]: v === '' ? undefined : v }; }, { key: `${g}.${key}`, all: v === '' });

  // palette: color + name per entry, remove, add
  const palette = st.palette ?? [];
  const rows = palette.map((p, i) => {
    const color = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#000000', 'aria-label': t('fPaletteColor', { n: i + 1 }) });
    color.addEventListener('input', () => change((s) => { if (s.palette?.[i]) s.palette[i].color = color.value; }, { key: `palette.${i}` }));
    // (live on input; the swatches of the other fields are rebuilt once the pick is committed: a re-render while the
    // native picker is open would close it)
    const refresh = () => { store.select(store.selection); };
    color.addEventListener('change', refresh);
    const name = h('input', { type: 'text', value: p.name, maxlength: STYLE_LIMITS.name, placeholder: t('fPaletteName'), 'aria-label': t('fPaletteNameN', { n: i + 1 }) });
    name.addEventListener('input', () => change((s) => { if (s.palette?.[i]) s.palette[i].name = name.value; }, { key: `palette.name.${i}` }));
    name.addEventListener('change', refresh);
    const del = h('button', { type: 'button', class: 'mc-mini', 'aria-label': t('fPaletteRemove', { n: i + 1 }), 'on:click': () => change((s) => { s.palette?.splice(i, 1); }, { all: true }) }, icon('trash', 14));
    return h('li', { class: 'mc-pal-row', 'data-palette-index': String(i) }, color, name, del);
  });
  const add = palette.length < STYLE_LIMITS.palette
    ? h('button', { type: 'button', class: 'mc-mini mc-pal-add', 'data-palette-add': '', 'on:click': () => change((s) => { (s.palette ??= []).push({ name: '', color: '#2f6fed' }); }, { all: true }) }, icon('plus', 14), h('span', {}, t('fPaletteAdd')))
    : null;

  // one web font (the data allows up to 4): family + stylesheet URL; an unusable URL is explained, not silently kept
  const font = st.fonts?.[0];
  const famIn = h('input', { type: 'text', value: font?.family ?? '', maxlength: STYLE_LIMITS.name, placeholder: 'Inter', 'data-field': 'styles.font.family' });
  const urlIn = h('input', { type: 'url', value: font?.url ?? '', placeholder: 'https://fonts.googleapis.com/css2?family=Inter', 'data-field': 'styles.font.url' });
  const fontMsg = h('p', { class: 'mc-hint mc-font-msg', role: 'status' });
  const checkFont = () => {
    const fam = famIn.value.trim(), url = urlIn.value.trim();
    const hosts = ctx.fontHosts;
    const bad = (fam || url) && (!isSafeFontName(fam) || !webFontUrl(url, hosts));
    fontMsg.textContent = bad ? t('fWebFontInvalid') : '';
    famIn.toggleAttribute('aria-invalid', !!bad && !isSafeFontName(fam));
    urlIn.toggleAttribute('aria-invalid', !!bad && !webFontUrl(url, hosts));
    return !bad;
  };
  const saveFont = () => {
    if (!checkFont()) return;
    const fam = famIn.value.trim(), url = urlIn.value.trim();
    change((s) => { if (fam && url) s.fonts = [{ ...s.fonts?.[0], family: fam, url }, ...(s.fonts ?? []).slice(1)]; else s.fonts = (s.fonts ?? []).slice(1); }, { all: true });
  };
  famIn.addEventListener('change', saveFont);
  urlIn.addEventListener('change', saveFont);
  checkFont();

  const applyAll = h('button', {
    type: 'button', class: 'mc-mini mc-styles-apply', 'data-styles-apply': '',
    disabled: !(st.text ?? st.heading ?? st.button),
    'on:click': () => {
      let res: RestyleResult = { changed: 0, kept: 0 };
      // 'enforce': blocks with a content lock keep their styles (their styles are not content), the rest are restyled
      if (!store.change((d) => { res = restyleDesign(d, { keepLocked: ctx.locking !== 'author' }); }, { label: { key: 'histApplyStyles' } })) return; // refused by a lock (told)
      ctx.announce?.((!res.changed ? t('stylesAppliedNone') : res.kept ? t('stylesAppliedKept', { n: res.changed, kept: res.kept }) : t('stylesApplied', { n: res.changed })) + (res.locked ? ` ${t('stylesLockedKept', { n: res.locked })}` : ''));
    },
  }, t('stylesApplyAll'));

  return section(ctx, 'styles', t('secStyles'),
    styleVariationsPicker({ store, i18n: ctx.i18n, list: ctx.styleVariations ?? [], announce: ctx.announce, locking: ctx.locking }), // (4-5)
    h('p', { class: 'mc-hint' }, t('stylesHint')),
    field(t('fPalette'), h('div', { class: 'mc-pal' }, h('ul', { class: 'mc-pal-list' }, ...rows), add)),
    colorField(ctx, t('fStyleText'), st.text?.color ?? '', (v) => setIn('text', 'color', v), true, true, 'styleDefault'),
    optionalNumberField(ctx, t('fStyleTextSize'), st.text?.fontSize, 10, 40, (v) => setIn('text', 'fontSize', v)),
    colorField(ctx, t('fStyleHeading'), st.heading?.color ?? '', (v) => setIn('heading', 'color', v), true, true, 'styleDefault'),
    colorField(ctx, t('fStyleButtonBg'), st.button?.backgroundColor ?? '', (v) => setIn('button', 'backgroundColor', v), true, true, 'styleDefault'),
    colorField(ctx, t('fStyleButtonText'), st.button?.color ?? '', (v) => setIn('button', 'color', v), true, true, 'styleDefault'),
    optionalNumberField(ctx, t('fStyleButtonRadius'), st.button?.borderRadius, 0, 40, (v) => setIn('button', 'borderRadius', v)),
    field(t('fWebFont'), h('div', { class: 'mc-webfont' }, famIn, urlIn)),
    fontMsg,
    applyAll,
  );
}

function fontLabel(i18n: I18n, name: string): string {
  const map: Record<string, MessageKey> = { 'Sans-serif': 'fontSans', Serif: 'fontSerif', Monospace: 'fontMono', 'Japanese (Gothic)': 'fontJapanese' };
  return map[name] ? i18n.t(map[name]) : name;
}

/** Panel sections of a block, built from its declarative description (block-panels.ts). */
/** `contentOnly`: a content-only lock; the controls of other keys are disabled (described by the lock note). */
function blockFields(ctx: PanelContext, b: BuiltinBlock, set: (id: string, key: string, v: unknown) => unknown, contentOnly?: { keys: readonly string[]; noteId: string }): Node[] {
  const sections = BLOCK_PANELS[b.type];
  if (!sections) return [];
  const { t } = ctx.i18n;
  const values = b as unknown as Record<string, unknown>;
  const control = (f: PanelField): Node => {
    const n = panelControl(ctx, b.id, values, f, set);
    return contentOnly && 'key' in f && !contentOnly.keys.includes(f.key) ? fixedGroup(contentOnly.noteId, n) : n;
  };
  return sections.map((sec) => section(ctx, sec.id, t(sec.title), ...sec.fields.map(control)));
}

function panelControl(ctx: PanelContext, id: string, values: Record<string, unknown>, f: PanelField, set: (id: string, key: string, v: unknown) => unknown): Node {
  const { t } = ctx.i18n;
  const s = (key: string) => (v: unknown) => set(id, key, v);
  switch (f.kind) {
    case 'text': {
      const v = String(values[f.key] ?? '');
      const el = textField(t(f.label), v, s(f.key), !!f.multiline, f.idAttr ? { [f.idAttr]: id } : {}, f.mergeTags ? ctx.mergeTagButton : undefined);
      return f.key === 'href' ? withSpecialLinks(ctx, el, v, s(f.key)) : el;
    }
    case 'number':
      return numberField(t(f.label), values[f.key] as number, f.min, f.max, s(f.key), f.step);
    case 'color':
      return colorField(ctx, t(f.label), values[f.key] as string, s(f.key));
    case 'align':
      return alignField(ctx, values[f.key] as Align, s(f.key));
    case 'select':
      return selectField(t(f.label), f.options, String(values[f.key]), (v) => set(id, f.key, f.numeric ? Number(v) : v));
    case 'upload':
      return uploadField(ctx, id, f.key, set);
    case 'imageUrl':
      return imageUrlField(ctx, id, t(f.label), typeof values[f.key] === 'string' ? values[f.key] as string : '', s(f.key));
    case 'hint':
      return h('p', { class: f.className }, icon(f.icon, 14), h('span', {}, t(f.text)));
  }
}

/**
 * Properties of a custom (plugin) block: its declarative `panel` sections, built with the same controls as the built-ins.
 * Values shown are the normalized attrs; edits write `attrs[key]` (one coalesced undo step per field, like built-ins).
 * A block that cannot be edited here (plugin not loaded, or made by a newer version) only gets an explanation (its data is kept as it is).
 */
/** A panel field may name a key its definition does not declare (plugin code is untyped at runtime). */
const isEmptyOk = (spec: { type: string; allowEmpty?: boolean } | undefined) => spec?.type === 'color' && !!spec.allowEmpty;

function customBlockFields(ctx: PanelContext & { blocks: EditorBlocks }, b: CustomBlock): Node[] {
  const { locale } = ctx.i18n;
  const t = ctx.i18n.t.bind(ctx.i18n);
  const def = ctx.blocks.custom(b.type);
  if (!def) return [h('p', { class: 'mc-hint mc-cb-missing', role: 'note' }, icon('warn', 14), h('span', {}, t(ctx.blocks.missing(b.type) === 'newer' ? 'cbNewerPanel' : 'cbMissingPanel', { type: b.type })))];
  // normalized with the editor's delimiters: an over-long value is cut before a merge tag, whatever its syntax (#115)
  const norm = (blk: CustomBlock, extra?: Partial<Ctx>) => { const md = ctx.mergeDelims?.(); return def.attrs(blk, { ...newCtx(), ...(md ? { mergeDelims: md } : {}), ...extra }); };
  const values = norm(b);
  const txt = (v: Parameters<typeof pickText>[0]) => pickText(v, locale);
  /**
   * The node of each top-level field (set below; `write` runs only after they exist). A field a `derive` filled in is
   * rebuilt from the stored values, alone: its message, counter, chips, probe and widgets then match the new value, and
   * the rest of the panel (the field being typed in, the control the person clicks next) is left as it is (PR #151 review).
   */
  const nodes = new Map<string, [CustomPanelField, Node][]>();
  /** A field's label for the announcement (a list's label too); null for an attribute without a panel field. */
  const labelOf = (k: string): string | null => {
    const f = def.panel.flatMap((sec) => sec.fields).find((x) => 'key' in x && x.key === k);
    return f && 'label' in f && f.label !== undefined ? txt(f.label) : null;
  };
  /**
   * Writes the block's attrs: based on the migrated + normalized attrs and normalized again (list bounds, item defaults).
   * `key`: a panel edit of that top-level attribute, so the plugin's `derive` may fill in others in the same step.
   * What the definition does not know (written by a newer version of the plugin) stays in the block, and the plugin's
   * code never sees it (docs/requirements/non-functional.md NFR-1).
   */
  const write = (fn: (a: Attrs) => void, opts: ChangeOptions, key?: string): boolean => {
    let filled: string[] = [];
    const ok = ctx.store.change((d) => {
      const loc = findBlock(d, b.id);
      if (!loc || !('attrs' in loc.block)) return;
      const blk = loc.block;
      // based on the migrated + normalized attrs: the block is written in the current shape from now on (`v` bumped), so
      // writing into the stored (older) attrs would lose what migrate renames / converts (PR #62 review)
      const a = structuredClone(norm(blk, { keep: keepUnknown }));
      const before = norm(blk);
      fn(a);
      // (a block of a newer version stays one: its own `migrate` must not run again on what it already converted)
      const v = Math.max(def.version, blk.v ?? 1);
      const inShape = (attrs: Attrs): CustomBlock => ({ ...blk, ...(v > 1 ? { v } : {}), attrs });
      const shaped = (attrs: Attrs) => norm(inShape(attrs), { keep: keepUnknown });
      let next = shaped(a);
      const known = norm(inShape(next));
      const patch = key === undefined ? null : def.derive(known, before, key);
      if (patch) {
        // a value the normalizer reports an error for (unsafe URL, wrong type, too long) is dropped: normalizing would put
        // the attribute's default there and wipe what the person entered (PR #151 review)
        // (decided by the normalizer's own errors: trimming, item key order or filling a list to `min` are not errors)
        const kept: Attrs = {};
        for (const [k, val] of Object.entries(patch)) {
          const c = newCtx();
          const as = def.attrs(inShape({ ...next, [k]: val }), c)[k];
          const at = `block.attrs.${k}`;
          if (!c.errors.some((e) => e.path === at || e.path.startsWith(`${at}[`) || e.path.startsWith(`${at}.`))) {
            // (returned as it was: not an edit, and a list's items keep what the plugin does not see)
            if (JSON.stringify(as) !== JSON.stringify(known[k])) kept[k] = val;
          }
          // eslint-disable-next-line no-console -- a plugin bug is reported to the developer
          else console.error(`mailcraft: derive of "${b.type}" returned an invalid value for "${k}"; ignored`);
        }
        const withPatch = shaped({ ...next, ...kept });
        // only what actually changed counts (a derive that returns the current values fills nothing)
        filled = Object.keys(kept).filter((k) => JSON.stringify(withPatch[k]) !== JSON.stringify(next[k]));
        if (filled.length) next = withPatch;
      }
      blk.attrs = next;
      if (v > 1) blk.v = v;
    }, opts);
    if (!ok || !filled.length) return ok; // (a change a lock refused fills nothing)
    const cur = findBlock(ctx.store.design, b.id)?.block;
    const now: Attrs = cur && 'attrs' in cur ? norm(cur) : {};
    for (const k of filled) {
      // a URL typed earlier and dropped (shown again in its field) is no longer what the field holds
      rememberDropped(ctx.store, b.id, k, null);
      // (every field of that key: a panel may show one attribute twice)
      nodes.set(k, (nodes.get(k) ?? []).map(([f, old]): [CustomPanelField, Node] => {
        const fresh = old.parentNode ? fieldOf(f, now) : null;
        if (!fresh || !old.parentNode) return [f, old];
        old.parentNode.replaceChild(fresh, old);
        return [f, fresh];
      }));
    }
    const names = filled.map(labelOf).filter((x): x is string => x !== null);
    if (names.length) ctx.announce?.(t('cbDerived', { fields: names.join(', ') }));
    return ok;
  };
  const set = (key: string) => (v: unknown) => write((a) => { a[key] = v as string; }, { render: 'canvas', coalesceKey: `ba:${b.id}:${key}` }, key);
  /** A control for one value: of the block (`specs` = the attributes) or of a list item (`specs` = the item's values). */
  const storedOf = (key: string) => () => { const cur = findBlock(ctx.store.design, b.id)?.block; return cur && 'attrs' in cur ? norm(cur)[key] : undefined; };
  const control = (f: CustomScalarField, vals: Record<string, unknown>, specs: Readonly<Record<string, AttributeSpec>>, setter: (key: string) => (v: unknown) => unknown): Node | null => {
    if (f.kind === 'hint') return h('p', { class: 'mc-hint' }, txt(f.text));
    if (!(f.key in vals)) return null; // a field for an undeclared attribute: ignored
    const v = vals[f.key];
    if (Array.isArray(v)) return null; // a single-value control for a list attribute: ignored (that needs kind 'list')
    switch (f.kind) {
      case 'text': case 'url': case 'textarea': {
        // the attribute's limit, kept as you type / paste (#115): never by the native maxlength (it splits merge tags)
        // the field's own spec (an attribute, or a list item's value: #128)
        const spec = specs[f.key] as AttributeSpec | undefined;
        const max = spec?.type === 'string' ? spec.maxLength ?? 5000 : undefined;
        // the merge-tag { } button as on the built-in fields (#91), unless the definition opts out per field; special links under url fields
        // an image URL field stores the fixed URL as you type (a Wikipedia page -> its image, #139): the canvas never
        // loads the page; the commit then shows it in the field and says what changed (imageUrlChecks)
        const image = f.kind !== 'textarea' && f.image === true;
        const save = image ? (x: unknown) => setter(f.key)(typeof x === 'string' ? fixImageUrl(x).value : x) : setter(f.key);
        const el = textField(txt(f.label), String(v), save, f.kind === 'textarea', { 'data-attr': f.key, ...(f.placeholder ? { placeholder: txt(f.placeholder) } : {}), ...(f.kind === 'url' ? { inputmode: 'url', spellcheck: 'false' } : {}) }, f.mergeTags === false ? undefined : ctx.mergeTagButton);
        if (max) limitText(el, max, { t, delims: () => ctx.mergeDelims?.(), announce: ctx.announce });
        // an image URL (`image: true`): the same inline reasons as the image block's field
        const input = image ? el.querySelector('input') : null;
        if (input) {
          (input.closest('.mc-input-tag') ?? input).after(imageUrlChecks(ctx, input, save));
          if (f.kind === 'url' && specs === def.attributes) trackDropped(ctx, input, b.id, f.key, storedOf(f.key));
        }
        // any other url field of the block: say it when the definition drops what was typed (never silent, PR #140 review)
        else if (f.kind === 'url' && specs === def.attributes && (specs[f.key] as { type: string } | undefined)?.type === 'url') {
          const inp = el.querySelector('input');
          if (inp) (inp.closest('.mc-input-tag') ?? inp).after(droppedUrlNote(ctx, inp, b.id, f.key, storedOf(f.key), b.attrs[f.key]));
        }
        return f.kind === 'url' ? withSpecialLinks(ctx, el, String(v), setter(f.key)) : el;
      }
      case 'number': {
        const spec = specs[f.key];
        const lim: { min?: number; max?: number } = spec.type === 'number' ? spec : {};
        return numberField(txt(f.label), Number(v), f.min ?? lim.min ?? 0, f.max ?? lim.max ?? 1000, setter(f.key), f.step ?? 1);
      }
      case 'color': return colorField(ctx, txt(f.label), String(v), setter(f.key), isEmptyOk(specs[f.key]));
      case 'toggle': {
        const box = h('input', { type: 'checkbox', checked: v === true, 'data-attr': f.key, 'on:change': (e: Event) => setter(f.key)((e.target as HTMLInputElement).checked) });
        return field(txt(f.label), h('span', { class: 'mc-check' }, box), true);
      }
      case 'select': return selectField(txt(f.label), f.options.map(([val, l]) => [val, txt(l)] as [string, string]), String(v), setter(f.key));
      case 'align': return alignField(ctx, (['left', 'center', 'right'].includes(String(v)) ? v : 'left') as Align, setter(f.key));
    }
  };
  const list = (f: CustomListField, vals: Attrs = values): Node | null => {
    const spec = def.attributes[f.key] as AttributeSpec | undefined;
    if (spec?.type !== 'list' || !Array.isArray(vals[f.key])) return null; // not a declared list attribute: ignored
    const items = vals[f.key] as ListItem[]; // (the spec says so)
    const kind = f.itemLabel ? txt(f.itemLabel) : t('listItem');
    // read from the current design (not this render's snapshot): typing in the title field changes names (PR #128 review)
    const current = (): ListItem[] => {
      const blk = findBlock(ctx.store.design, b.id)?.block;
      const l = blk && 'attrs' in blk ? def.attrs(blk)[f.key] : undefined;
      return Array.isArray(l) ? l as ListItem[] : items;
    };
    const titleSelect = f.fields.find((x): x is Extract<CustomScalarField, { kind: 'select' }> => x.kind === 'select' && x.key === f.titleKey);
    const title = (i: number) => {
      const num = `${kind} ${i + 1}`;
      const v = f.titleKey ? current()[i]?.[f.titleKey] : undefined;
      // a select as the title (e.g. a social link's service): its option's label, not the stored value
      const opt = titleSelect?.options.find(([k]) => k === v);
      const name = (opt ? txt(opt[1]) : typeof v === 'string' ? v : '').trim().slice(0, 40);
      return { label: name ? `${num} · ${name}` : num, name: name || num };
    };
    const { min, max } = listBounds(spec);
    // a value of item i: its own coalescing key (typing in one field is one step; the next field / item starts another)
    const setItem = (i: number) => (key: string) => (v: unknown) => write((a) => {
      const l = a[f.key] as ListItem[];
      if (Array.isArray(l) && l[i]) l[i] = { ...l[i], [key]: v as string };
    }, { render: 'canvas', coalesceKey: `ba:${b.id}:${f.key}:${i}:${key}` });
    return listField({
      i18n: ctx.i18n, name: `${b.id}:${f.key}`, label: txt(f.label), itemKind: kind, count: items.length, min, max, title,
      announce: ctx.announce,
      body: (i) => f.fields.map((sf) => control(sf, items[i], spec.item, setItem(i))).filter((n): n is Node => !!n),
      // structural changes: one undo step each (no coalescing) and the panel re-rendered (the cards change)
      apply: (op) => write((a) => {
        const l = a[f.key] as ListItem[];
        if (!Array.isArray(l)) return;
        if (op.op === 'add') l.push({});
        else if (op.op === 'remove') l.splice(op.index, 1);
        else l.splice(op.to, 0, ...l.splice(op.from, 1));
      }, { render: 'all' }),
    });
  };
  const table = (f: CustomTableField, vals: Attrs): Node | null => {
    const spec = def.attributes[f.key] as AttributeSpec | undefined;
    if (spec?.type !== 'table') return null; // not a declared table attribute: ignored
    return tableField({
      i18n: ctx.i18n, name: `${b.id}:${f.key}`, label: txt(f.label), cells: vals[f.key] as string[][], ...tableBounds(spec),
      announce: ctx.announce, tagButton: ctx.mergeTagButton,
      limit: (cell) => { limitText(cell, spec.maxLength ?? 5000, { t, delims: () => ctx.mergeDelims?.(), announce: ctx.announce }); },
      // typing in one cell is one undo step; the next cell starts another
      set: (row, column, text) => write((a) => { setCell(a[f.key] as string[][], row, column, text); }, { render: 'canvas', coalesceKey: `ba:${b.id}:${f.key}:${row}:${column}` }),
      apply: (op) => write((a) => { editTable(a[f.key] as string[][], op); }, { render: 'all' }),
    });
  };
  const fieldOf = (f: CustomPanelField, vals: Attrs = values): Node | null => (f.kind === 'table' ? table(f, vals) : f.kind === 'list' ? list(f, vals) : control(f, vals, def.attributes, set));
  const keep = (f: CustomPanelField): Node | null => {
    const n = fieldOf(f);
    if (n && 'key' in f) nodes.set(f.key, [...(nodes.get(f.key) ?? []), [f, n]]);
    return n;
  };
  const sections = def.panel.map((sec) => section(ctx, `cb:${sec.id}`, txt(sec.title), ...sec.fields.map(keep)));
  return sections;
}

/**
 * The image URL field (image block `src`). Typing updates the canvas as before; on Enter / leaving the field the URL is
 * fixed where that is safe and whatever still keeps the image from showing is said under the field (`imageUrlChecks`).
 * An uploaded image (data URL) is not shown as text: the field is empty with a placeholder, so typing replaces it
 * instead of being appended to a label (the old "(uploaded image)https://…").
 */
function imageUrlField(ctx: PanelContext, id: string, label: string, value: string, set: (v: unknown) => unknown): HTMLElement {
  const uploaded = /^data:/i.test(value);
  const input = h('input', { type: 'text', value: uploaded ? '' : value, inputmode: 'url', spellcheck: 'false', autocomplete: 'off', 'data-image-url': id, ...(uploaded ? { placeholder: ctx.i18n.t('fImageUrlUploaded') } : {}) });
  // stored a moment after typing stops, and right away on Enter / leaving the field: the canvas does not request every
  // partial URL while it is typed (PR #140 review)
  // A pending value is dropped when the field is gone (the panel was rendered again: undo, loadDesign, another block)
  // or the stored URL changed meanwhile: it never overwrites a later change (PR #140 review).
  let timer: ReturnType<typeof setTimeout> | undefined;
  let base: unknown;
  const alive = fieldAlive(ctx);
  const storedSrc = (): unknown => { const b = findBlock(ctx.store.design, id)?.block; return b && 'src' in b ? b.src : undefined; };
  // What is stored is always the fixed URL (`fixImageUrl`), also after a pause in typing: the canvas never loads what
  // was typed when it is going to change (a Wikipedia page -> its image, #139), and a commit adds no second undo step.
  // The field keeps what was typed until the commit, which shows the fixed URL and says what changed, once.
  // a field fixed by a lock (inside a disabled fieldset: `input.disabled` stays false, `:disabled` matches) takes no
  // input: nothing is stored, converted (#139) or probed, even when a script / assistive tech sets its value (PR #143)
  const fixedByLock = () => input.matches(':disabled');
  const flush = () => {
    if (timer === undefined) return;
    if (fixedByLock()) { clearTimeout(timer); timer = undefined; return; }
    clearTimeout(timer);
    timer = undefined;
    if (alive() && storedSrc() === base) set(fixImageUrl(input.value).value);
  };
  input.addEventListener('input', () => { if (timer === undefined) base = storedSrc(); clearTimeout(timer); timer = setTimeout(flush, 500); });
  input.addEventListener('change', flush);
  input.addEventListener('blur', flush);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) flush(); });
  return field(label, h('div', { class: 'mc-imgurl' }, input, imageUrlChecks(ctx, input, set, `mc-imgurl-${id}`, uploaded)));
}

let imgUrlUid = 0;
/**
 * The checks of an image URL input (the image block's field, and plugin fields declared with `image: true`), returned
 * as the message element to put after the input. On Enter / leaving the field the URL is fixed where that is safe
 * (`fixImageUrl`: full-width, spaces, missing https://; `set` stores it), and whatever still keeps the image from
 * showing is said under the field (en / ja, announced once): rejected by the export (`imageUrlIssue`: unsupported
 * scheme / not a URL), most likely a web page, a merge tag (no preview), or the browser could not load it
 * (`probeImage`: 404, a page instead of an image, blocked, ~10 s timeout). The typed text always stays in the field;
 * typing clears the message until the next commit.
 */
function imageUrlChecks(ctx: PanelContext, input: HTMLInputElement, set: (v: unknown) => unknown, msgId = `mc-imgurl-u${++imgUrlUid}`, uploaded = false): HTMLElement {
  const t = (k: MessageKey) => ctx.i18n.t(k);
  const alive = fieldAlive(ctx);
  const msg = h('div', { class: 'mc-imgurl-msg', id: msgId });
  input.setAttribute('aria-describedby', [input.getAttribute('aria-describedby'), msg.id].filter(Boolean).join(' '));
  let token = 0;
  let spoken = '';
  /**
   * Show the notes (fixed: info) and the problem (error / warning) for `v`. `announce`: say the result once (aria-live).
   * When the browser is still checking whether the image loads, the provisional lines are only shown; the announcement
   * waits for the final reason (the load error), or for the check to pass / time out, at most ~1.5 s: one commit, one
   * announcement (PR #140 review).
   */
  const show = (v: string, notes: string[], announce: boolean) => {
    const my = ++token;
    const issue = imageUrlIssue(v);
    const lines: [string, 'info' | 'warn' | 'error'][] = notes.map((n) => [n, 'info']);
    if (issue) lines.push([t(ISSUE_TEXT[issue]), issue === 'mergeTag' ? 'info' : issue === 'webPage' ? 'warn' : 'error']);
    let said = !announce;
    const say = () => {
      if (said || my !== token || !alive() || !input.isConnected) return; // (a field a derive rebuilt and swapped out: stay quiet; the derive announced it)
      said = true;
      const text = lines.map(([x]) => x).join(' ');
      if (text && text !== spoken) { spoken = text; ctx.announce?.(text); }
    };
    const paint = () => {
      msg.replaceChildren(...lines.map(([text, kind]) => h('p', { class: `mc-imgurl-${kind}` + (kind === 'error' ? ' mc-upload-error' : ''), 'data-kind': kind }, icon(kind === 'info' ? 'check' : 'warn', 14), h('span', {}, text))));
      if (lines.some(([, k]) => k === 'error')) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    };
    paint();
    // can the browser load it? (only a URL the export keeps; merge tags are filled in later)
    if (v.trim() && (!issue || issue === 'webPage') && !/^data:/i.test(v.trim())) {
      const cap = setTimeout(say, 1500);
      void probeImage(v.trim()).then((r) => {
        clearTimeout(cap);
        if (my !== token) return;
        if (r === 'error') {
          // a page / not found / blocked: the more specific "web page" note is replaced by the load error
          const i = lines.findIndex(([, k]) => k === 'warn');
          if (i >= 0) lines.splice(i, 1);
          lines.push([t('imgUrlLoadError'), 'error']);
          paint();
        }
        say();
      });
    } else say();
  };
  const commit = () => {
    // a change refused by a lock (#137) was put back and its reason told by the store; the panel was rendered again,
    // so this (old) field says nothing more: the lock reason, not an image error
    if (!alive() || input.matches(':disabled')) return; // fixed by a lock (PR #143): no write, no probe
    const typed = input.value;
    if (uploaded && !typed.trim()) return; // nothing typed over the uploaded image
    const { value: fixed, fixes } = fixImageUrl(typed);
    if (fixed !== typed) {
      if (set(fixed) === false) return;
      input.value = fixed;
    }
    show(fixed, fixes.map((f) => t(FIX_TEXT[f])), true);
  };
  input.addEventListener('input', () => { msg.replaceChildren(); input.removeAttribute('aria-invalid'); token++; });
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commit(); } });
  if (!uploaded) show(input.value, [], false);
  return msg;
}

/**
 * Under a plugin `url` field (without `image: true`): an error when the definition drops what was typed (the store keeps
 * only the default), checked on Enter / leaving the field and for a stored value the definition drops. Announced once;
 * the canvas shows the same note (`rememberDropped`).
 */
/**
 * Remembers (for the canvas note) a value typed into a plugin `url` field that the definition dropped, on Enter /
 * leaving the field; `onCheck` gets it (null: kept). Used under fields with and without `image: true`.
 */
function trackDropped(ctx: PanelContext, input: HTMLInputElement, blockId: string, key: string, stored: () => unknown, onCheck?: (bad: string | null) => void): () => string | null {
  const alive = fieldAlive(ctx);
  let last: string | null = typedDroppedOf(ctx.store, blockId, key);
  const check = () => {
    if (!alive()) return; // refused by a lock (put back and told by the store, #137) / the panel was rendered again
    const typed = input.value.trim();
    const bad = typed && stored() !== typed ? typed : null;
    rememberDropped(ctx.store, blockId, key, bad);
    onCheck?.(bad);
    if (bad !== last) { last = bad; ctx.refreshCanvas?.(); }
  };
  input.addEventListener('change', check);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) check(); });
  return () => last;
}

function droppedUrlNote(ctx: PanelContext, input: HTMLInputElement, blockId: string, key: string, stored: () => unknown, raw: unknown): HTMLElement {
  const msg = h('div', { class: 'mc-imgurl-msg', id: `mc-urlchk-${blockId}-${key}` });
  input.setAttribute('aria-describedby', [input.getAttribute('aria-describedby'), msg.id].filter(Boolean).join(' '));
  const paint = (bad: string | null, announce: boolean) => {
    const text = ctx.i18n.t('urlDropped');
    msg.replaceChildren(...(bad ? [h('p', { class: 'mc-imgurl-error mc-upload-error', 'data-kind': 'error' }, icon('warn', 14), h('span', {}, text))] : []));
    if (bad) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    // once per commit: Enter and the change after it check the same value
    if (bad && announce && bad !== spoken) ctx.announce?.(text);
    spoken = bad;
  };
  let spoken: string | null = null;
  const last = trackDropped(ctx, input, blockId, key, stored, (bad) => { paint(bad, true); })();
  input.addEventListener('input', () => { msg.replaceChildren(); input.removeAttribute('aria-invalid'); spoken = null; });
  // a value the definition drops: stored that way (e.g. from the design JSON) or typed before this panel was rendered
  // again (the store only kept the default): shown with the reason when the panel opens, not announced again
  const shown = last ?? (typeof raw === 'string' && raw.trim() && stored() !== raw.trim() ? raw : null);
  if (shown) { input.value = shown; paint(shown, false); }
  return msg;
}

/**
 * The panel's render generation per store. The editor bumps it right BEFORE it replaces the panel (`panelRendering`):
 * a field of an older panel then does nothing more. In Chrome, removing the focused input fires change / blur on it
 * while it is still connected (a lock revert, loadDesign, undo re-render the panel), so `isConnected` is not enough
 * (PR #140 review).
 */
const panelGens = new WeakMap<object, number>();
export function panelRendering(store: object): void { panelGens.set(store, (panelGens.get(store) ?? 0) + 1); }
/** True while the panel this field was built in is still the current one. */
function fieldAlive(ctx: PanelContext): () => boolean {
  const gen = panelGens.get(ctx.store) ?? 0;
  return () => (panelGens.get(ctx.store) ?? 0) === gen;
}

const ISSUE_TEXT: Record<ImageUrlIssue, MessageKey> = { scheme: 'imgUrlScheme', invalid: 'imgUrlInvalid', webPage: 'imgUrlWebPage', mergeTag: 'imgUrlMergeTag' };
const FIX_TEXT: Record<ImageUrlFix, MessageKey> = { width: 'imgUrlFixWidth', space: 'imgUrlFixSpace', scheme: 'imgUrlFixScheme', wikimedia: 'imgUrlFixWikimedia' };

/** File picker with validation feedback: a pending state while uploading and an inline error on failure. */
function uploadField(ctx: PanelContext, id: string, key: string, set: (id: string, key: string, v: unknown) => void): HTMLElement {
  const { t } = ctx.i18n;
  const status = h('div', { class: 'mc-upload-status', role: 'status', hidden: true }, h('span', { class: 'mc-spin', 'aria-hidden': 'true' }), h('span', {}, t('uploading')));
  const holder = h('div', { class: 'mc-upload-msg' });
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' });
  const showError = (msg: string) => {
    holder.replaceChildren(h('p', { class: 'mc-upload-error', role: 'alert' }, icon('warn', 14), h('span', {}, msg)));
    input.setAttribute('aria-invalid', 'true');
    ctx.announce?.(msg);
  };
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    // a lock that keeps this field: refuse before uploading (no orphan file on the host; the store tells why)
    if (!ctx.store.allows((d) => { const loc = findBlock(d, id); if (loc) (loc.block as unknown as Record<string, unknown>)[key] = ['(an upload)']; })) { input.value = ''; return; }
    holder.replaceChildren();
    input.removeAttribute('aria-invalid');
    input.disabled = true;
    status.hidden = false;
    input.setAttribute('aria-busy', 'true');
    const res = await ctx.upload(f);
    input.disabled = false;
    status.hidden = true;
    input.removeAttribute('aria-busy');
    input.value = ''; // allow picking the same file again
    if (!res.ok) { showError(res.message); return; }
    const asset = res.asset;
    if (asset && key === 'src') {
      // uploaded to the media library: keep its id with the URL (F12), one undo step
      ctx.store.change((d) => { const loc = findBlock(d, id); if (loc?.block.type === 'image') { loc.block.src = res.src; const aid = cleanAssetId(asset.id); if (aid) loc.block.assetId = aid; else delete loc.block.assetId; } }, { render: 'canvas' });
    } else set(id, key, res.src);
    ctx.store.select(ctx.store.selection); // refresh panel
  });
  const lib = ctx.openMedia ? h('button', { type: 'button', class: 'mc-btn-secondary mc-media-open', 'data-media-open': id, 'on:click': () => ctx.openMedia!(id) }, icon('image', 14), h('span', {}, t('mediaChoose'))) : null;
  const blk = findBlock(ctx.store.design, id)?.block;
  const editImage = ctx.editImage;
  const edit = editImage && key === 'src' && blk?.type === 'image' && canEditSrc(blk.src)
    ? h('button', { type: 'button', class: 'mc-btn-secondary mc-media-open', 'data-image-edit': id, 'on:click': () => editImage(id) }, icon('crop', 14), h('span', {}, t('ieEdit'))) : null;
  return field(t('fUpload'), h('div', { class: 'mc-upload' }, lib || edit ? h('div', { class: 'mc-upload-actions' }, lib, edit) : null, input, status, holder));
}

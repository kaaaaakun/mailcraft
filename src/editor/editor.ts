import { createDesign } from '../core/defaults.js';
import { normalizeSpecialLinks, type SpecialLink } from '../core/special-links.js';
import { normalizeStyleVariations, type StyleVariation } from '../core/style-variations.js';
import { fontHostsOf } from '../core/styles.js';
import { renderHtml } from '../core/render.js';
import type { RenderOptions } from '../core/render/shared.js';
import { EditorStore } from '../core/store.js';
import { normalizeDesign } from '../core/validate.js';
import type { Design } from '../core/types.js';
import { h } from './dom.js';
import { createI18n, type Messages } from '../i18n/index.js';
import { panelRendering, renderPanel } from './panel.js';
import type { MailcraftLayout, MailcraftLayoutInput, ResolvedLayout } from './layout.js';
import { applyTheme, mergeThemeInput, resolveTheme, type BrandPalette, type MailcraftTheme, type ResolvedTheme } from './theme.js';
import type { EditorCtx } from './context.js';
import { createNotices } from './notices.js';
import { createFocus } from './focus.js';
import { createTextEditing } from './text-edit.js';
import { createTextToolbar } from './text-toolbar.js';
import { isSafeColor } from '../core/safe.js';
import { createActions } from './actions.js';
import { createImageUpload } from './image-upload.js';
import { createMediaLibrary } from './media-library.js';
import type { MediaAdapter } from './media.js';
import { createSections } from './sections-ui.js';
import { createPatterns, type EditorPattern } from './patterns.js';
import type { SectionsAdapter } from './sections.js';
import { createImagePicker, type SelectImageHook } from './select-image.js';
import { createImageEditor } from './image-edit.js';
import { createToolbar } from './toolbar.js';
import { createHistory, inferLabel, type EditorHistory } from './history.js';
import { createPreview } from './preview.js';
import { createChecks, type EditorAuditOptions } from './checks.js';
import type { DisplayCondition } from '../core/conditions.js';
import { renderPlainText, type PlainTextOptions } from '../core/render/plaintext.js';
import { customDelims } from '../core/render/wrap.js';
import type { AuditIssue, AuditOptions } from '../core/audit.js';
import { createChrome } from './chrome.js';
import { createDnd } from './dnd.js';
import { createPalette } from './palette.js';
import { createSidebar } from './sidebar.js';
import { createListView } from './list-view.js';
import { createStatusbar } from './statusbar.js';
import { createAutosave, type AutosaveOptions, type RevisionsAdapter, type SaveState } from './revisions.js';
import { createRevisionsUi, type RevisionsUi } from './revisions-ui.js';
import { createCanvas } from './canvas.js';
import { createInserter } from './inserter.js';
import { createSlash } from './slash.js';
import { createKeyboard } from './keyboard.js';
import { createClipboard } from './clipboard.js';
import { createShortcutsHelp } from './shortcuts-help.js';
import { createCommandPalette } from './command-palette.js';
import { createLayoutController } from './layout-controller.js';
import { createBottomSheet } from './bottom-sheet.js';
import { createEditorBlocks } from './blocks.js';
import { defineBlocks, type CustomBlockDefinition } from '../core/blocks/custom.js';
import type { BlockRegistry } from '../core/blocks/custom-types.js';

/** `blocks` option: a registry as it is, definitions compiled (invalid ones throw, like `defineBlocks`). */
const isRegistry = (b: unknown): b is BlockRegistry => typeof b === 'object' && b !== null && (b as { __mcRegistry?: unknown }).__mcRegistry === true;
const toRegistry = (b: unknown): BlockRegistry | undefined => (Array.isArray(b) ? defineBlocks(b as CustomBlockDefinition[]) : isRegistry(b) ? b : undefined);
import { createMergeTags } from './merge-tags.js';
import { createSendTestUi } from './send-test-ui.js';
import type { SendTestOptions } from './send-test.js';
import type { MergeTagsInput, MergeTagSyntax } from '../core/merge-tags.js';
import { createGallery, type EditorTemplatesOption } from './gallery.js';
import { effectiveEdit, lockGuard, type LockMode, type LockViolation } from '../core/lock.js';
import './styles/index.css';

export interface EditorOptions {
  design?: Design;
  /**
   * Content locking (ROADMAP 4-6, core/lock.ts). `'enforce'` (default): the design's locks are kept — a change that breaks one
   * is refused and the reason announced, and new content (paste, patterns, sections) never brings locks in. `'author'`: the
   * template author's editor, nothing is refused. Only this option selects `'author'`; a loaded design never does.
   * A lock guides people; it is not a security boundary (check `lockViolations` where designs are saved).
   */
  locking?: LockMode;
  /** Called after every change with the latest design JSON. */
  onChange?: (design: Design) => void;
  /** Return a hosted URL for an uploaded image. Default: embed as a base64 data URL. Errors/rejections are caught and shown inline. */
  imageUploader?: (file: File) => Promise<string>;
  /**
   * Media Library (image storage) adapter: list / upload (with progress and cancel) / delete / update in your own storage.
   * With it, image uploads go through `media.upload` and the image properties and empty image placeholders offer
   * "Choose from library". Takes precedence over `imageUploader`. See `MediaAdapter` and docs/EMBEDDING.md.
   */
  media?: MediaAdapter;
  /**
   * Saved sections (WordPress-style patterns): with an adapter, rows can be saved ("Save as section" in the row properties)
   * and inserted again from the inserter ("My sections"), the Rows palette and the slash command. See `SectionsAdapter`.
   */
  sections?: SectionsAdapter;
  /**
   * Your own image picker (a CMS asset browser, Cloudinary's widget …) for "Choose from library" in the image properties
   * and on empty image placeholders; used instead of the Media Library dialog when both are set (uploads still go
   * through `media` / `imageUploader`). Resolve `{ src, alt?, width?, assetId? }`, or `null` when the user cancelled.
   * The answer is validated like any input (`src` must be http(s), root-relative, a merge tag or an image data URL).
   */
  onSelectImage?: SelectImageHook;
  /**
   * Image editing lite ("Edit image": crop, rotate, focal point, display width with 2x pixels), done in the browser;
   * the result is uploaded as a new image through `media` / `imageUploader` (or kept as a data URL). On by default;
   * `false` hides it. Output formats are JPEG and PNG; `{ webp: true }` adds WebP (off by default: Outlook desktop
   * does not show WebP).
   */
  imageEditor?: boolean | { webp?: boolean };
  /**
   * Hosts the web fonts of the Styles section may be loaded from (https, exact host names), for the panel's check, the
   * preview, copy / export and test sends. Same as `RenderOptions.fontHosts`; default `['fonts.googleapis.com']`. Add your
   * Adobe Fonts (`use.typekit.net`) or self-hosted font host here.
   */
  fontHosts?: readonly string[];
  /**
   * Style variations (ROADMAP 4-5): named `body.styles` presets shown at the top of the Styles section. A click replaces
   * the design's styles and restyles the blocks (never making text harder to read, like "Apply to existing blocks"), as
   * one undo step. Invalid entries are dropped (`normalizeStyleVariations`); at most 12. Built-in set:
   * `starterStyleVariations` from `mailcraft/templates`.
   */
  styleVariations?: readonly StyleVariation[];
  /**
   * Autosave: `save(design, meta)` is called after changes (debounced), when the page is hidden and on `saveNow()`; the
   * status bar shows Saving… / Saved / Not saved (Retry). With `recover()` the stored draft is offered for restoring when it differs from the canvas (also after a later `loadDesign`).
   * The editor stores nothing itself. See `AutosaveOptions`.
   */
  autosave?: AutosaveOptions;
  /** Saved versions ("Versions…" in the History popover, `openRevisions()`): list, preview, restore, save, delete. See `RevisionsAdapter`. */
  revisions?: RevisionsAdapter;
  /**
   * "Send test" (toolbar button + `openSendTest()`): the editor collects recipients and a subject, renders the email (merge
   * tags replaced by their samples unless turned off) and calls `sendTest.send({ to, subject, html, text, ... })`; the host
   * sends it. Recipients are kept only in memory; see `SendTestOptions` for defaults, remembering and allowed domains.
   */
  sendTest?: SendTestOptions;
  /**
   * Patterns: ready-made groups of rows for the inserter's Patterns tab and the slash menu, e.g. `starterPatterns` from
   * `mailcraft/templates`. Per editor (no global registry); inserting gives fresh copies as one undo step. See `EditorPattern`.
   */
  patterns?: readonly EditorPattern[];
  /** Largest accepted image file in bytes (checked before `imageUploader` / FileReader run). Default 5 MB. Allowed types: PNG, JPEG, GIF, WebP. */
  maxImageBytes?: number;
  /** Editor chrome theme (not the email content). Partial values are merged over the light or dark preset. */
  theme?: Partial<MailcraftTheme>;
  /** UI language, e.g. "en" or "ja". Default: detected from `navigator.language`, falling back to "en". */
  locale?: string;
  /** Custom / override dictionaries per locale. Missing keys fall back to the built-in dictionary, then to English. */
  messages?: Record<string, Partial<Messages>>;
  /** Pane arrangement. Switches by the editor's container width by default (`mode: 'auto'`). Invalid values are ignored. */
  layout?: MailcraftLayoutInput;
  /** Called when the resolved arrangement changes (not for the initial one; read `getResolvedLayout()` for that). */
  onLayoutChange?: (mode: ResolvedLayout) => void;
  /** Show the status bar with the selection breadcrumb under the canvas (Body › Row 2 › Column 1 › Button). Default `true`. */
  statusBar?: boolean;
  /**
   * Pre-send checks (`auditDesign`) shown as a badge over the canvas and in the preview's Checks tab, re-run live while editing.
   * Pass options (e.g. `{ subject: () => mySubjectInput.value, disable: { 'unsubscribe-missing': true } }`) or `false` to hide
   * the badge and the tab (`audit()` keeps working). The locale follows the editor.
   */
  audit?: false | EditorAuditOptions;
  /**
   * Called with the latest issues after each run of the checks (debounced after edits; also when a function `audit.subject`
   * changes, polled every second, and on `audit()` without overrides when that finds a pending change; only when the result changed; never re-entrantly, so calling `editor.audit()` inside it is safe), e.g. to gate your own "Send" button. The first call
   * happens right after `createEditor` returns (microtask), so the callback can already use the editor instance.
   */
  onAudit?: (issues: AuditIssue[]) => void;
  /** Called when the undo history changes (new step, undo, redo, jump, `loadDesign`); not for keystrokes merged into one step. */
  onHistoryChange?: (history: EditorHistory) => void;
  /**
   * Custom blocks (plugins): `defineBlocks([...])` or the definitions themselves. They appear in the palette, `+`, `/`,
   * list view and properties panel, and render on the canvas; pass the same registry to `renderHtml` / `renderPlainText` /
   * `auditDesign` on the server. Plugin blocks of a design without their definition here are kept (shown as "missing plugin").
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each definition has its own attrs type (see defineBlocks)
  blocks?: BlockRegistry | readonly CustomBlockDefinition<any>[];
  /**
   * Merge tags (personalization) offered by the text toolbar's `{ }` button, by typing the opening delimiter (`{{`) in a text
   * or heading, and next to the button label / link URL / preheader fields. A list or an Unlayer-style object, nested groups
   * allowed: `[{ name: 'First name', value: '{{first_name}}', sample: 'Alex' }, { name: 'Order', mergeTags: [...] }]`.
   * The design and the export contain the tag text (`value`) as is; the canvas shows it as a chip, the preview can show `sample`.
   */
  mergeTags?: MergeTagsInput;
  /**
   * Special links (ROADMAP 6-2): unsubscribe, view in browser, preferences... offered in the link popover and under link
   * fields, e.g. `[{ label: { en: 'Unsubscribe', ja: '配信停止' }, url: '{{unsubscribe_url}}', required: true, unsubscribe: true }]`.
   * The URL is inserted as is (a merge tag of your ESP, or an https URL) and must pass the link checks (`safeUrl`); entries
   * that do not are ignored. `required` makes the pre-send checks report `link-required-missing` while no link points to it;
   * `unsubscribe` makes such a link count as the unsubscribe link. At most 20.
   */
  specialLinks?: readonly SpecialLink[];
  /** Delimiters for tags without a `value` and for the typed trigger: `'curly'` `{{x}}` (default), `'mailchimp'` `*|X|*`, `'percent'` `%%x%%`, or `{ open, close }`. */
  mergeTagSyntax?: MergeTagSyntax;
  /**
   * Display conditions offered in the row panel (ROADMAP 6-3), e.g. `[{ id: 'vip', label: 'VIP customers', before:
   * '{% if customer.vip %}', after: '{% endif %}' }]`. A row stores only the id; `exportHtml` / the preview / the plain
   * text put the row between the code. Host configuration (trusted), but code that would break out of the HTML comment
   * it is placed in is refused. Without it the row panel shows no condition picker (rows that have one keep it).
   */
  displayConditions?: readonly DisplayCondition[];
  /**
   * Templates for the template gallery ("Start from a template", `openTemplateGallery()`): a list, or a loader called the
   * first time the gallery opens, e.g. `() => import('mailcraft/templates').then((m) => m.starterTemplates)`. Without it the
   * gallery and its entry points are not shown. The editor itself bundles no templates.
   */
  templates?: EditorTemplatesOption;
}

export interface EditorInstance {
  getDesign(): Design;
  loadDesign(design: Design): void;
  exportHtml(opts?: { title?: string; trustedHtml?: boolean }): string;
  undo(): void;
  redo(): void;
  /** Undo steps with their (translated) labels and times, oldest first, and how many are applied. */
  getHistory(): EditorHistory;
  /** Jump to history position `index` (0 = as loaded, `getHistory().entries.length` = latest) with one change notification. */
  goToHistory(index: number): void;
  /** Merge a partial theme into the current one and re-apply it. Does not touch the design. */
  setTheme(theme: Partial<MailcraftTheme>): void;
  /** The resolved theme including derived tokens (`vars`, `palette`, `warnings`; these extra fields are @experimental, issue #4). `setTheme(getTheme())` is a no-op: `setTheme` recognizes a resolved theme and uses the input it was derived from. */
  getTheme(): ResolvedTheme;
  /** @experimental (issue #4) The three resolved brand colors and their derived tints (for hosts and UI). */
  getBrandPalette(): BrandPalette;
  /** Switch the UI language and re-render. */
  setLocale(locale: string): void;
  getLocale(): string;
  /** Merge a partial layout into the current one (like `setTheme`). Does not touch the design or the selection. */
  setLayout(layout: MailcraftLayoutInput): void;
  getLayout(): MailcraftLayout;
  /** The arrangement currently in effect (`data-layout` on the root). */
  getResolvedLayout(): ResolvedLayout;
  /**
   * Run the pre-send checks now on the current design (synchronous). Uses the `audit` option and the editor locale;
   * `opts` overrides them for this call (e.g. `{ subject: 'Autumn sale' }`). Messages are plain text: render with textContent.
   */
  audit(opts?: Partial<AuditOptions>): AuditIssue[];
  /** Replace the merge tags offered in the editor (and optionally the syntax). Does not touch the design. */
  setMergeTags(mergeTags: MergeTagsInput, syntax?: MergeTagSyntax): void;
  /**
   * Change creation options in place (no re-creation, the design / selection / undo history stay): `statusBar` shows or
   * hides the status bar, `messages` replaces the custom dictionaries (re-renders in the current locale),
   * `maxImageBytes` applies to the next upload. Keys that are absent are left alone; `undefined` restores the default.
   */
  setOptions(opts: EditorLiveOptions): void;
  /** Open the template gallery (no-op without the `templates` option). Applying a template is one undo step. */
  openTemplateGallery(): void;
  /** Open the saved versions dialog (no-op without the `revisions` option). Restoring a version is one undo step. */
  openRevisions(): void;
  /** Save now through `autosave.save` (flushes the debounce). Resolves when saved or failed; no-op without `autosave`. */
  saveNow(): Promise<void>;
  /** The autosave status (`idle` without `autosave`). */
  getSaveState(): SaveState;
  /** Open the "Send test" dialog (no-op without the `sendTest` option). */
  openSendTest(): void;
  destroy(): void;
}

/** Options that `setOptions` can change after creation. */
export type EditorLiveOptions = Partial<Pick<EditorOptions, 'statusBar' | 'messages' | 'maxImageBytes' | 'displayConditions'>>;

/**
 * Assembles the editor from its modules (see docs/ARCHITECTURE.md "エディタのモジュール構成"). Each module is a factory
 * `createX(ctx, deps)` over the shared `EditorCtx`; this function only wires them together and exposes the public API.
 */
export function createEditor(container: HTMLElement, input: EditorOptions = {}): EditorInstance {
  const options: EditorOptions = { ...input }; // own copy: setOptions changes it
  const blockRegistry = toRegistry(options.blocks);
  const store = new EditorStore(options.design ? normalizeDesign(options.design) : createDesign());
  const lockMode: LockMode = options.locking === 'author' ? 'author' : 'enforce';
  if (lockMode === 'enforce') store.guard = lockGuard();
  let userTheme: Partial<MailcraftTheme> = mergeThemeInput({}, options.theme);
  const collapsed = new Set<string>(); // panel sections the user collapsed (kept across panel re-renders)
  const specialLinks = normalizeSpecialLinks(options.specialLinks); // (6-2: validated once; unusable entries dropped)
  const styleVariations = normalizeStyleVariations(options.styleVariations); // (4-5: validated once)

  // ---------- skeleton ----------
  const indicator = h('div', { class: 'mc-indicator' });
  const canvas = h('div', { class: 'mc-canvas' });
  const page = h('div', { class: 'mc-page' }, canvas);
  const canvasWrap = h('div', { class: 'mc-canvas-wrap' }, page);
  const center = h('div', { class: 'mc-center' }, canvasWrap); // + the status bar (statusbar.ts) below the canvas
  const toolbar = h('div', { class: 'mc-toolbar' });
  const sidebar = h('aside', { class: 'mc-sidebar' });
  const panel = h('aside', { class: 'mc-panel' });
  const notices = h('div', { class: 'mc-notices' });
  const live = h('div', { class: 'mc-live', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const root = h('div', { class: 'mc-root', tabindex: '0' }, toolbar, h('div', { class: 'mc-main' }, sidebar, center, panel), notices, live);
  const ctx: EditorCtx = {
    store, options,
    dom: { root, toolbar, sidebar, panel, canvasWrap, page, canvas, indicator, notices, live },
    state: { device: 'desktop', preview: false, focusTextId: null, focusOverride: null, unloadedImages: new Set<string>() },
    i18n: createI18n(options.locale, options.messages),
    t: (k, p) => ctx.i18n.t(k, p),
    blocks: createEditorBlocks(blockRegistry, () => ctx.i18n),
  };
  const t = ctx.t;
  container.replaceChildren(root);
  applyTheme(root, resolveTheme(userTheme));
  root.lang = ctx.i18n.locale;

  // ---------- modules (cross-module calls are late-bound arrows, so construction order only matters for listeners) ----------
  const notice = createNotices(ctx);
  // a change that breaks a lock (enforce mode) was put back: say why (one message: the first broken lock)
  const unsubscribeRefused = store.subscribeRefused((reasons) => {
    const v = reasons[0] as LockViolation | undefined;
    if (!v) return;
    // a move refused because of another (locked) item: name that one, not "this row" (PR #143 review M1)
    const sel = store.selection;
    if (v.rule === 'move' && (sel.kind === 'body' || sel.id !== v.id)) {
      notice.showNotice([v.target === 'row' ? ctx.i18n.t('lockRowMoveOther', { n: store.design.rows.findIndex((r) => r.id === v.id) + 1 }) : ctx.i18n.t('lockBlockMoveOther', { name: actions.itemName('block', v.id) })], 'info');
      return;
    }
    const key = v.rule === 'lock' ? 'lockLock' : v.target === 'row' ? ({ move: 'lockRowMove', remove: 'lockRowRemove', edit: 'lockRowEdit' } as const)[v.rule]
      : v.rule === 'edit' && store.design.rows.some((r) => r.columns.some((c) => c.blocks.some((b) => b.id === v.id && effectiveEdit(b, r) === 'none'))) ? 'lockBlockFrozen'
        : ({ move: 'lockBlockMove', remove: 'lockBlockRemove', edit: 'lockBlockEdit' } as const)[v.rule];
    notice.showNotice([ctx.i18n.t(key)], 'info');
  });
  const sheet = createBottomSheet(ctx, { announce: notice.announce });
  const layout = createLayoutController(ctx, { onResize: () => { chrome.schedulePlace(); sheet.refresh(); }, onSheet: (on) => sheet.setActive(on) });
  const mergeTags = createMergeTags(ctx, { getEditable: (id) => text.getEditable(id), announce: (m) => notice.announce(m) });
  let mergeSyntax = options.mergeTagSyntax;
  /** The options every export path uses (exportHtml, copyHtml, the test email), so they cannot drift apart. */
  const conditionsOf = () => (options.displayConditions ? { displayConditions: options.displayConditions } : {});
  const exportOptions = (o: RenderOptions = {}): RenderOptions => ({ mergeTagSyntax: mergeSyntax, ...fontHostsOf(options), ...conditionsOf(), ...o, blocks: ctx.blocks.registry });
  const plainTextOptions = (o: PlainTextOptions = {}): PlainTextOptions => ({ mergeTagSyntax: mergeSyntax, ...conditionsOf(), ...o, blocks: ctx.blocks.registry });
  const text = createTextEditing(ctx, { syncHistory: () => tb.syncHistory(), mergeTags, onLiveEditable: (el, b) => slash.attach(el, b) });
  const focus = createFocus(ctx, { getEditable: text.getEditable });
  const actions = createActions(ctx, { announce: notice.announce, neighborFocusKey: focus.neighborFocusKey });
  const upload = createImageUpload(ctx, { rerenderCanvas: () => focus.withFocus(cv.render), showNotice: notice.showNotice });
  const imageEditor = createImageEditor(ctx, { upload, announce: notice.announce, showNotice: notice.showNotice, sheetBreakpoint: () => layout.getLayout().breakpoints.sheet });
  const media = createMediaLibrary(ctx, { upload, announce: notice.announce, showNotice: notice.showNotice, sheetBreakpoint: () => layout.getLayout().breakpoints.sheet, editImage: (id, src, name) => imageEditor.open(id, src, name), canEditImage: (src) => imageEditor.enabled() && imageEditor.canEdit(src) });
  const picker = createImagePicker(ctx, { library: media, announce: notice.announce, showNotice: notice.showNotice }, () => options.onSelectImage);
  const checks = createChecks(ctx, { openPreview: (tab) => preview.open(tab), center, mergeTags: () => ({ values: mergeTags.tags.map((x) => x.value), syntax: mergeSyntax }), announce: (m) => notice.announce(m) });
  const preview = createPreview(ctx, { plainText: (d, o) => renderPlainText(d, plainTextOptions(o)), checks: checks.enabled ? checks : undefined, samples: () => mergeTags.samples(), mergeTagSyntax: () => mergeSyntax });
  // Undo steps are labeled from the change itself (history.ts); callers pass `{ label }` only where the difference alone misleads (paste, cut, drag swap, upload).
  store.labeler = (before, after) => inferLabel(before, after, store.selection);
  let revisionsUi: RevisionsUi | null = null;
  const autosave = createAutosave(store, options.autosave, (s) => { revisionsUi?.setState(s); try { options.autosave?.onStatus?.(s); } catch { /* host callback */ } });
  const history = createHistory(ctx, { announce: notice.announce, openVersions: options.revisions ? () => revisionsUi?.open() : undefined });
  const help = createShortcutsHelp(ctx);
  const sendTest = createSendTestUi(ctx, {
    announce: (m) => notice.announce(m), sheetBreakpoint: () => layout.getLayout().breakpoints.sheet,
    samples: () => mergeTags.samples(), audit: () => (checks.enabled ? checks.audit() : null),
    render: () => ({ html: renderHtml(store.design, exportOptions()), text: renderPlainText(store.design, plainTextOptions()) }),
  });
  const tb = createToolbar(ctx, { renderAll, openPreview: () => preview.open(), history, openHelp: () => help.open(), openPalette: () => palette.open(), openSendTest: sendTest.available() ? () => { void sendTest.open(); } : undefined });
  const unsubscribeHistory = store.subscribeHistory(() => options.onHistoryChange?.(history.history()));
  const chrome = createChrome(ctx, { actions, announce: notice.announce, makeRoom: () => { if (sheet.getState() !== 'half') return false; sheet.setState('peek'); return true; } });
  const dnd = createDnd(ctx, { actions, upload, announce: notice.announce, showNotice: notice.showNotice });
  const listView = createListView(ctx, { actions, dnd, announce: notice.announce });
  const sections = createSections(ctx, {
    adapter: () => options.sections, actions, announce: notice.announce, sheetBreakpoint: () => layout.getLayout().breakpoints.sheet,
    onChange: () => { if (ctx.dom.sidebar.dataset.activeTab === 'rows') focus.withFocus(() => sb.render()); inserter.refresh(); },
  });
  const sb = createSidebar(ctx, { palette: createPalette(ctx, { actions, dnd, sections: sections.enabled() ? sections : undefined }), listView });
  const status = createStatusbar(ctx, { announce: notice.announce, extra: () => revisionsUi?.status() ?? null });
  if (options.statusBar !== false) center.append(status.el);
  const patterns = createPatterns(ctx);
  const inserter = createInserter(ctx, {
    actions, sheetBreakpoint: () => layout.getLayout().breakpoints.sheet,
    ...(sections.enabled() || patterns.enabled() ? { extraItems: () => [...sections.inserterItems(), ...patterns.inserterItems()] } : {}),
    ...(sections.enabled() ? { extraLabel: () => t('secMy'), extraEmpty: () => t('secEmpty'), onOpen: () => void sections.refresh() } : {}),
  });
  const slash = createSlash(ctx, { inserter, actions, announce: notice.announce });
  const gallery = createGallery(ctx, { sheetBreakpoint: () => layout.getLayout().breakpoints.sheet, announce: notice.announce });
  const rvUi = createRevisionsUi(ctx, { autosave, announce: notice.announce, sheetBreakpoint: () => layout.getLayout().breakpoints.sheet });
  revisionsUi = rvUi;
  const cv = createCanvas(ctx, { imagesChanged: () => { checks.schedule(); }, actions, chrome, dnd, text, inserter, openGallery: gallery.available ? () => gallery.open() : undefined, uploading: upload.uploading, openMedia: picker.enabled() ? (id) => picker.open(id) : undefined, decorateStatic: (el) => mergeTags.decorate(el), mergeTagSyntax: () => mergeSyntax, renderToolbar: () => { tb.render(); textToolbar.afterRender(); } });
  const textToolbar = createTextToolbar(ctx, { getEditable: text.getEditable, syncText: text.syncText, brandColors, refreshPanel: () => focus.withFocus(renderPanelEl), syncHistory: () => tb.syncHistory(), specialLinks, announce: notice.announce });
  textToolbar.addItem(mergeTags.toolbarItem);

  /** Text color swatches: the host's brand colors as given (not the dark-mode-adapted chrome tones), else the resolved palette. */
  function brandColors() {
    const p = resolveTheme(userTheme).palette;
    const b = userTheme.brand ?? {};
    const pick = (v: unknown, fallback: string) => (isSafeColor(v) ? v.trim() : fallback);
    return { primary: pick(b.primary ?? userTheme.accent, p.primary), secondary: pick(b.secondary, p.secondary), normal: pick(b.normal, p.normal) };
  }

  /** Right panel: context. Nothing selected -> email-wide (Body) settings; a row/block -> its properties. */
  /** Re-renders the panel keeping focus and where it was scrolled to (fields a plugin's `derive` filled in). */
  function refreshPanelKeepingScroll() {
    const top = panel.querySelector('.mc-panel-scroll')?.scrollTop ?? 0;
    focus.withFocus(renderPanelEl);
    const sc = panel.querySelector('.mc-panel-scroll');
    if (sc) sc.scrollTop = top;
  }
  function renderPanelEl() {
    const pctx = { store, i18n: ctx.i18n, blocks: ctx.blocks, collapsed, specialLinks, styleVariations, refreshCanvas: () => cv.render(), refreshPanel: refreshPanelKeepingScroll, ...fontHostsOf(options), upload: upload.uploadFile, announce: notice.announce, mergeTagButton: mergeTags.inputButton, mergeDelims: () => customDelims(mergeSyntax), locking: lockMode, displayConditions: () => options.displayConditions, openMedia: picker.enabled() ? (id: string) => picker.open(id) : undefined, editImage: imageEditor.enabled() ? (id: string) => imageEditor.open(id) : undefined, saveSection: sections.enabled() ? (id: string) => sections.openSave(id) : undefined };
    const view = store.selection.kind === 'body' ? 'body' : 'props';
    panel.dataset.view = view;
    panel.setAttribute('aria-label', t(view === 'body' ? 'panelBodyTitle' : 'tabProperties'));
    panelRendering(store); // before the old fields go (their late change / blur events then do nothing)
    panel.replaceChildren(h('div', { class: 'mc-panel-scroll' }, renderPanel(pctx, view)));
    sheet.decorate(); // bottom-sheet handle (hidden unless the sheet is active)
  }

  function renderAll() {
    focus.withFocus(() => {
      cv.render();
      sb.render();
      renderPanelEl();
    });
    if (options.statusBar !== false) status.render();
  }

  const unsubscribe = store.subscribe((scope) => {
    focus.withFocus(() => {
      if (scope === 'all') {
        // The palette (left) is selection-independent and is left untouched so a finished drag never replaces its own source tile.
        cv.render();
        renderPanelEl();
      }
      else if (scope === 'canvas') cv.render();
      else if (scope === 'revert') { cv.render(); renderPanelEl(); } // a refused change was put back: nothing changed for hosts
    });
    if (scope === 'revert') return;
    // Outside withFocus: both keep focus on their own node / crumb across re-renders (any scope: text edits update names).
    sb.renderList(scope);
    if (options.statusBar !== false) status.render();
    if (checks.enabled || options.onAudit) checks.schedule();
    preview.refresh(); // e.g. loadDesign() while the preview is open
    options.onChange?.(structuredClone(store.design));
  });

  const clipboard = createClipboard(ctx, { announce: notice.announce, showNotice: notice.showNotice, itemName: actions.itemName, deleteItem: actions.deleteItem });
  // ⌘K / Ctrl+K: every command here, with the shortcuts of the same registry as the keys and the help (shortcuts.ts)
  const palette = createCommandPalette(ctx, {
    insertBlock: (type) => actions.addBlockByClick(type),
    blocks: ctx.blocks,
    insertRow: (ratios) => actions.addRowByClick(ratios),
    undo: () => store.undo(), redo: () => store.redo(), canUndo: () => store.canUndo, canRedo: () => store.canRedo,
    openHelp: () => help.open(),
    openPreview: () => preview.open('html'),
    openPreviewDark: () => preview.openDark(),
    openChecks: checks.enabled ? () => { checks.run(); preview.open('checks'); } : undefined,
    openHistory: () => { if (store.getHistory().entries.length) history.open(); },
    openGallery: gallery.available ? () => gallery.open() : undefined,
    rowItems: sections.enabled() || patterns.enabled() ? () => [...sections.inserterItems(), ...patterns.inserterItems()].flatMap(({ rows, ...i }) => (rows ? [{
      id: i.id, label: i.label, keywords: i.keywords, hint: i.hint,
      insert: () => { actions.insertRowsAt(rows(), actions.clickAt(), { focus: true, name: i.label, label: i.insertLabel ?? t('histInsertSection', { name: i.label }) }); },
    }] : [])) : undefined,
    copyHtml: async () => { try { await navigator.clipboard.writeText(renderHtml(store.design, exportOptions())); return true; } catch { return false; } },
    announce: notice.announce,
    sheetBreakpoint: () => layout.getLayout().breakpoints.sheet,
  });
  const keyboard = createKeyboard(ctx, { actions, announce: notice.announce, getEditable: text.getEditable, clipboard, help, palette });

  renderAll();
  void sections.load(); // no-op without `sections`
  void rvUi.recover(); // no-op without `autosave.recover`

  /** The locale last asked for (setOptions({ messages }) re-resolves it against the new dictionaries). */
  let localeCode = options.locale;
  const api: EditorInstance = {
    getDesign: () => structuredClone(store.design),
    loadDesign: (d) => { store.replace(normalizeDesign(d)); autosave.markSaved(); rvUi.onLoaded(); },
    exportHtml: (opts) => renderHtml(store.design, exportOptions(opts)),
    undo: () => store.undo(),
    redo: () => store.redo(),
    getHistory: () => history.history(),
    goToHistory: (index) => store.goTo(index),
    setTheme: (patch) => {
      userTheme = mergeThemeInput(userTheme, patch);
      applyTheme(root, resolveTheme(userTheme));
    },
    getTheme: () => resolveTheme(userTheme),
    getBrandPalette: () => resolveTheme(userTheme).palette,
    setLocale: (code) => {
      localeCode = code;
      ctx.i18n = createI18n(code, options.messages);
      root.lang = ctx.i18n.locale;
      renderAll();
      if (checks.enabled || options.onAudit) checks.relocalize();
      preview.refresh();
      gallery.refresh();
      rvUi.refresh();
      // labels are translated on output: refresh an open history popover and tell hosts (onHistoryChange / history:changed)
      history.refresh();
      options.onHistoryChange?.(history.history());
    },
    getLocale: () => ctx.i18n.locale,
    setLayout: (patch) => layout.setLayout(patch),
    getLayout: () => layout.getLayout(),
    getResolvedLayout: () => layout.getResolvedLayout(),
    // without overrides: the editor's own check run (refreshes the badge and calls onAudit); with overrides: a one-off result
    audit: (opts) => (opts && Object.values(opts).some((v) => v !== undefined) ? checks.audit(opts) : checks.run()),
    setMergeTags: (list, syntax) => {
      if (syntax !== undefined) mergeSyntax = syntax;
      mergeTags.configure(list, mergeSyntax);
      renderAll(); // re-decorate the canvas, show / hide the panel buttons
      checks.relocalize(); // the merge-tag checks depend on the list
    },
    setOptions: (o) => {
      if ('maxImageBytes' in o) options.maxImageBytes = o.maxImageBytes; // read at each upload (image-upload.ts / dnd.ts)
      if ('statusBar' in o && (o.statusBar !== false) !== (options.statusBar !== false)) {
        options.statusBar = o.statusBar;
        if (o.statusBar === false) status.el.remove();
        else { center.append(status.el); status.render(); }
      }
      if ('displayConditions' in o) {
        options.displayConditions = o.displayConditions;
        renderAll(); // the row panel's picker and the canvas badges
        if (checks.enabled || options.onAudit) checks.relocalize(); // re-audit: condition-unknown depends on the list
      }
      if ('messages' in o) {
        options.messages = o.messages;
        api.setLocale(localeCode ?? ctx.i18n.locale); // rebuilds the dictionaries and re-renders
      }
    },
    openTemplateGallery: () => { if (gallery.available) gallery.open(); },
    openSendTest: () => { void sendTest.open(); },
    openRevisions: () => rvUi.open(),
    saveNow: () => autosave.saveNow(),
    getSaveState: () => { const id = autosave.pendingId(); return id ? { ...autosave.state(), id } : autosave.state(); },
    destroy: () => { unsubscribeRefused(); autosave.destroy(); rvUi.destroy(); sendTest.destroy(); palette.destroy(); sections.destroy(); gallery.destroy(); unsubscribe(); unsubscribeHistory(); history.destroy(); tb.destroy(); checks.destroy(); preview.destroy(); media.destroy(); picker.destroy(); imageEditor.destroy(); upload.destroy(); textToolbar.destroy(); mergeTags.destroy(); listView.destroy(); slash.destroy(); inserter.destroy(); notice.destroy(); chrome.destroy(); keyboard.destroy(); layout.destroy(); sheet.destroy(); dnd.destroy(); container.replaceChildren(); },
  };
  return api;
}

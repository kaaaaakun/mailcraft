/**
 * Public types of the embed SDK (`mailcraft.init` / `createMailcraft`). See docs/EMBEDDING.md.
 * The instance API is the same for `isolation: 'none'` (editor mounted in the host page) and `isolation: 'iframe'`
 * (editor in an iframe, driven over postMessage), so switching modes does not change host code.
 */
import type { SpecialLink } from '../core/special-links.js';
import type { StyleVariation } from '../core/style-variations.js';
import type { MergeTagsInput, MergeTagSyntax } from '../core/merge-tags.js';
import type { DisplayCondition } from '../core/conditions.js';
import type { MediaAdapter } from '../editor/media.js';
import type { SectionsAdapter } from '../editor/sections.js';
import type { SelectImageHook } from '../editor/select-image.js';
import type { AutosaveOptions, RevisionsAdapter, SaveState } from '../editor/revisions.js';
import type { SendTestOptions } from '../editor/send-test.js';
import type { EditorHistory } from '../editor/history.js';
import type { Design } from '../core/types.js';
import type { BlockRegistry } from '../core/blocks/custom-types.js';
import type { ValidationError } from '../core/validate.js';
import type { AuditCode, AuditIssue, AuditSeverity } from '../core/audit.js';
import type { Messages } from '../i18n/index.js';
import type { MailcraftLayout, MailcraftLayoutInput, ResolvedLayout } from '../editor/layout.js';
import type { MailcraftTheme } from '../editor/theme.js';
import type { EditorTemplate } from '../editor/gallery.js';
import type { EditorPattern } from '../editor/patterns.js';

export type { ValidationError };

/** Unlayer-style appearance. `theme` accepts our preset names plus Unlayer's names (`modern_dark`, `classic_light` ...). */
export interface MailcraftAppearance {
  theme?: 'light' | 'dark' | 'modern_light' | 'modern_dark' | 'classic_light' | 'classic_dark' | 'default' | Partial<MailcraftTheme>;
}

/** Options that can cross a postMessage boundary (structured-clone safe). */
export interface MailcraftSerializableOptions {
  /** Initial design. Validated + normalized (never throws); fixes are reported as `warnings` on `design:loaded`. */
  design?: Design;
  locale?: string;
  messages?: Record<string, Partial<Messages>>;
  theme?: Partial<MailcraftTheme>;
  appearance?: MailcraftAppearance;
  layout?: MailcraftLayoutInput;
  /** `false` hides the status bar (selection breadcrumb) under the canvas (`'false'` too, e.g. from untyped config). Default `true`. */
  statusBar?: boolean;
  /** Largest image the editor accepts (bytes, default 5 MB, PNG/JPEG/GIF/WebP). In iframe mode the host re-checks it. */
  maxImageBytes?: number;
  /** Image editing lite (crop / rotate / focal point / width). Default on; `false` hides it; `{ webp: true }` adds WebP output. */
  imageEditor?: boolean | { webp?: boolean };
  /** Special links offered in the link popover and link fields (same as `createEditor({ specialLinks })`). */
  specialLinks?: SpecialLink[];
  /** Hosts web fonts (Styles section) may be loaded from, https only (same as `createEditor({ fontHosts })`). Default `['fonts.googleapis.com']`. */
  fontHosts?: string[];
  /** Style variations at the top of the Styles section (same as `createEditor({ styleVariations })`; plain data). */
  styleVariations?: StyleVariation[];
  /**
   * Content locking (same as `createEditor({ locking })`): `'enforce'` (default) keeps the design's locks; `'author'` lets the
   * template author set and clear them. Only this option selects `'author'`; a design never does.
   */
  locking?: 'enforce' | 'author';
  /** Debounce for `design:updated`, in ms. Default 300, at most 10000. `0` emits on every change (still async). */
  updateDebounceMs?: number;
  /** Merge tags offered in the editor (same as `createEditor({ mergeTags })`; Unlayer's `mergeTags` object form works too). */
  mergeTags?: MergeTagsInput;
  /** `'curly'` `{{x}}` (default), `'mailchimp'` `*|X|*`, `'percent'` `%%x%%` or `{ open, close }`. */
  mergeTagSyntax?: MergeTagSyntax;
  /**
   * Display conditions for rows (same as `createEditor({ displayConditions })`, ROADMAP 6-3): `{ id, label, before, after,
   * description? }`. `exportHtml` puts a conditioned row between `before` / `after`; `setOptions` changes the list in place.
   */
  displayConditions?: DisplayCondition[];
  /**
   * Templates for the template gallery ("Start from a template" on an empty canvas, `openTemplateGallery()`), e.g.
   * `starterTemplates` from `mailcraft/templates` or your own. Before crossing to the editor each one is reduced to plain
   * data (`create()` is called once with `locale`), and the editor side keeps only id / name / description / category /
   * tags (strings) and a validated design. Without it the gallery is not shown.
   */
  templates?: readonly EditorTemplate[];
  /**
   * Patterns for the inserter's Patterns tab and the slash menu, e.g. `starterPatterns` from `mailcraft/templates`. Like
   * `templates`, each one is reduced to plain data before crossing (`create()` called once with `locale`); the editor side
   * keeps id / name / description / category / tags and validated, sanitized rows (at most 200 patterns).
   */
  patterns?: readonly EditorPattern[];
}

/**
 * Creation options that `setOptions` changes in place (the design, selection and undo history stay). Absent keys are
 * left alone; a key set to `undefined` restores the default.
 */
export type MailcraftLiveOptions = Partial<Pick<MailcraftSerializableOptions, 'statusBar' | 'messages' | 'maxImageBytes' | 'updateDebounceMs' | 'displayConditions'>>;

export interface MailcraftInitOptionsBase extends MailcraftSerializableOptions {
  /** Unlayer's `displayMode`. Only `'email'` is supported; anything else throws. */
  displayMode?: 'email';
  /** Unlayer's `projectId`. Accepted for migration convenience and ignored (mailcraft needs no account). */
  projectId?: number | string;
  /** Upload callback, same as `registerCallback('image', ...)` but promise-style. Default: base64 data URL. */
  imageUploader?: (file: File) => Promise<string>;
  /**
   * Media Library adapter (see `MediaAdapter`). It always runs in the host page: with `isolation: 'iframe'` the editor
   * frame reaches it over postMessage (allow-listed `media:*` requests, files re-checked on the host, progress events,
   * cancellation). Takes precedence over `imageUploader` / `registerCallback('image')` for uploads.
   */
  media?: MediaAdapter;
  /**
   * Saved sections adapter (see `SectionsAdapter`): "Save as section" and "My sections" in the inserter / palette / slash
   * menu. Runs in the host page; with `isolation: 'iframe'` the frame reaches it over allow-listed `sections:*` requests,
   * and saved rows are validated and sanitized again on the host. Without it the feature is hidden.
   */
  sections?: SectionsAdapter;
  /**
   * Your own image picker for "Choose from library" (see `EditorOptions.onSelectImage`). It always runs in the host page:
   * with `isolation: 'iframe'` the frame asks for it over postMessage and only the validated answer crosses back.
   */
  onSelectImage?: SelectImageHook;
  /**
   * Autosave + draft recovery (see `AutosaveOptions`): `save` is called after a quiet time, when the page is hidden and on
   * `saveNow()`; `recover` offers the stored draft on start when it differs from the canvas. The functions run in the host page; with
   * `isolation: 'iframe'` the frame reaches them over allow-listed `autosave:*` requests and every design is validated and
   * sanitized again on the host. `onStatus` also follows the `save:status` event. `warnUnsaved` asks before leaving the
   * host page while a change is not saved.
   */
  autosave?: AutosaveOptions;
  /**
   * Saved versions (see `RevisionsAdapter`): the Versions dialog (History popover → "Versions…", `openRevisions()`) lists,
   * previews and restores versions, and saves / deletes them when the adapter has `save` / `delete`. Runs in the host page
   * (iframe mode: `revisions:*` requests, designs re-sanitized on both sides). Without it the feature is hidden.
   */
  revisions?: RevisionsAdapter;
  /**
   * "Send test" (see `SendTestOptions`): a toolbar button and `openSendTest()` open a dialog; `send` gets the rendered
   * email and the recipients. Runs in the host page; with `isolation: 'iframe'` the frame reaches it over allow-listed
   * `sendTest:*` requests, and recipients / allowed domains / sizes are checked again on the host.
   */
  sendTest?: SendTestOptions;
}

export interface MailcraftInlineOptions extends MailcraftInitOptionsBase {
  /** Default. The editor is mounted directly into the container (shares the page's DOM / CSS / JS realm). */
  isolation?: 'none';
  /**
   * Custom blocks (`defineBlocks`, docs/PLUGINS.md). Inline mode only: plugin code cannot cross postMessage, so with
   * `isolation: 'iframe'` they are registered in the frame page instead (`startFrame({ blocks })`).
   */
  blocks?: BlockRegistry;
}

export interface MailcraftIframeOptions extends MailcraftInitOptionsBase {
  isolation: 'iframe';
  /**
   * URL of a page that runs `mailcraft.startFrame(...)` (see examples/embed-frame.html). May be cross-origin.
   * Either this or `scriptUrl` (+ `styleUrl`) is required.
   */
  frameUrl?: string;
  /** Alternative to `frameUrl`: build a same-origin `srcdoc` frame that loads this UMD script... */
  scriptUrl?: string;
  /** ...and this stylesheet (dist/mailcraft.css). */
  styleUrl?: string;
  /**
   * Origin the frame must have. Default: the origin of `frameUrl` (or this page's origin for `srcdoc`).
   * `'*'` disables the origin check; it is an explicit opt-in and not recommended.
   */
  frameOrigin?: string;
  /** Request timeout in ms (default 10000). Image uploads are timed by the frame (`startFrame({ timeoutMs })`, default 120000). */
  timeoutMs?: number;
  /** How long to wait for the frame's `hello` + `init` (page load included). Default 30000. */
  readyTimeoutMs?: number;
  /** Extra attributes for the iframe (e.g. `title`, `allow`). `src` / `srcdoc` are managed by the SDK. */
  iframeAttributes?: Record<string, string>;
}

export type MailcraftInitOptions = (MailcraftInlineOptions | MailcraftIframeOptions) & ({ container: HTMLElement; id?: string } | { id: string; container?: HTMLElement });

/** Unlayer-compatible `design:updated` types (`design:updated` = no structural difference, e.g. undo back to the same state). */
export type DesignUpdateType = 'content:added' | 'content:removed' | 'content:modified' | 'row:added' | 'row:removed' | 'row:modified' | 'body:modified' | 'design:updated';

export interface ExportWarning {
  /** Stable machine-readable code. */
  /** `custom-block-missing`: a plugin block whose plugin is not registered here, or a block of a newer version; left out of the HTML. */
  code: 'data-image' | 'html-sanitized' | 'empty-design' | 'custom-block-missing';
  path?: string;
  message: string;
}

export interface ExportHtmlOptions {
  /** `<title>` of the exported document. */
  title?: string;
  /** Emit custom HTML blocks verbatim. Only for trusted authors (see README "Security notes"). */
  trustedHtml?: boolean;
}

/** Same field names as Unlayer's `exportHtml` callback data (`design`, `html`) plus `warnings`. */
export interface ExportHtmlResult {
  html: string;
  design: Design;
  warnings: ExportWarning[];
}

/** `audit()` options over the SDK (a serializable subset of `AuditOptions`). */
export interface AuditCallOptions {
  /** Subject line to check (omit to skip the subject checks). */
  subject?: string;
  /** Message language; defaults to the editor locale. */
  locale?: string;
  /** Turn checks off by code, e.g. `{ 'unsubscribe-missing': true }`. */
  disable?: Partial<Record<AuditCode, boolean>>;
  /** Extra placeholder texts to report as `default-text`. */
  placeholders?: string[];
}
export interface AuditResult {
  issues: AuditIssue[];
  counts: Record<AuditSeverity, number>;
}

export interface LoadDesignResult {
  /** What `validateDesign` had to fix while loading (empty when the input was already valid). */
  warnings: ValidationError[];
}

export interface MailcraftEventMap {
  /** The editor is mounted and accepts calls. Fired once. Listeners added later are called immediately. */
  'editor:ready': Record<string, never>;
  /** `loadDesign` (or the initial `design` option) was applied. */
  'design:loaded': { design: Design; warnings: ValidationError[] };
  /**
   * The user changed the design. Debounced (`updateDebounceMs`). Not fired for `loadDesign`.
   * `type` follows Unlayer's names; when several changes fall into one debounce window the most significant one is reported.
   */
  'design:updated': { type: DesignUpdateType; design: Design };
  /** `exportHtml` resolved. */
  'html:exported': ExportHtmlResult;
  /** The resolved pane arrangement changed (container resize / `setLayout`). */
  'layout:changed': { layout: ResolvedLayout };
  /** The undo history changed (new step, undo, redo, jump, load). Labels are translated; keystrokes merged into one step do not fire it. */
  'history:changed': { history: EditorHistory };
  /** The autosave state changed (`autosave` option): idle / pending / saving / saved / error, and when it last saved. */
  'save:status': SaveState;
  /**
   * A test email went out (`sendTest.send` resolved): recipients, subject, whether merge tags were replaced by samples, and
   * the idempotency key. Fired in the host page, once per sent email (a duplicate request dropped by the host does not fire).
   */
  'test:sent': { to: string[]; subject: string; sampleData: boolean; idempotencyKey: string };
  /** A transport / callback error that could not be returned to a caller (iframe mode). */
  error: { message: string };
}
export type MailcraftEventName = keyof MailcraftEventMap;
export type MailcraftListener<K extends MailcraftEventName> = (data: MailcraftEventMap[K]) => void;

/** `registerCallback('image', fn)`. Unlayer form: call `done({ url })`; or return a URL / `{ url }` / a promise of either. */
export type ImageCallback = (
  file: { file: File; attachments: File[] },
  done: (result: { url: string; progress?: number }) => void,
) =>
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- public type: a callback that only calls `done` returns nothing
  void | string | { url: string } | Promise<string | { url: string }>;

export interface MailcraftCallbackMap {
  image: ImageCallback;
}
export type MailcraftCallbackName = keyof MailcraftCallbackMap;

export type PreviewDevice = 'desktop' | 'mobile';

export interface MailcraftInstance {
  /** Resolves when `editor:ready` has fired; rejects if the frame failed to start. */
  readonly ready: Promise<void>;
  readonly isolation: 'none' | 'iframe';
  /** The iframe in `isolation: 'iframe'` mode, otherwise `null`. */
  readonly iframe: HTMLIFrameElement | null;

  // eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- `Design` documents the expected shape (the value is validated)
  loadDesign(design: Design | unknown): Promise<LoadDesignResult>;
  /** Unlayer-compatible: `saveDesign(cb)` and/or `await saveDesign()`. */
  saveDesign(callback?: (design: Design) => void): Promise<Design>;
  /** Unlayer-compatible: `exportHtml(cb, opts)` or `await exportHtml(opts)`. */
  exportHtml(callback?: (data: ExportHtmlResult) => void, opts?: ExportHtmlOptions): Promise<ExportHtmlResult>;
  exportHtml(opts?: ExportHtmlOptions): Promise<ExportHtmlResult>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  /** Undo steps (translated labels, times), oldest first, and how many are applied. */
  getHistory(): Promise<EditorHistory>;
  /** Jump to a history position (0 = as loaded). */
  goToHistory(index: number): Promise<void>;

  setLocale(locale: string): Promise<void>;
  /** Merge a partial chrome theme (same as `createEditor().setTheme`). */
  setTheme(theme: Partial<MailcraftTheme>): Promise<void>;
  /** Unlayer-style: `setAppearance({ theme: 'dark' })`. */
  setAppearance(appearance: MailcraftAppearance): Promise<void>;
  setLayout(layout: MailcraftLayoutInput): Promise<void>;
  /** Change `statusBar` / `messages` / `maxImageBytes` / `updateDebounceMs` without re-creating the editor. */
  setOptions(opts: MailcraftLiveOptions): Promise<void>;
  getLayout(): Promise<{ layout: MailcraftLayout; resolved: ResolvedLayout }>;
  /** Replace the merge tags offered in the editor (Unlayer's `setMergeTags`). Optionally switch the syntax. */
  setMergeTags(mergeTags: MergeTagsInput, syntax?: MergeTagSyntax): Promise<void>;
  /** Run the pre-send checks (`auditDesign`) on the current design, e.g. before `exportHtml`. Messages are plain text. */
  audit(opts?: AuditCallOptions): Promise<AuditResult>;
  /** Open the template gallery (needs the `templates` option; otherwise nothing happens). Applying a template is one undo step. */
  openTemplateGallery(): Promise<void>;
  /** Open the Versions dialog (needs the `revisions` option; otherwise nothing happens). Restoring is one undo step. */
  openRevisions(): Promise<void>;
  /** Save now through `autosave.save` (reason `'manual'`), e.g. on the host's own Save button. Resolves when done. */
  saveNow(): Promise<void>;
  /** Open the "Send test" dialog (needs the `sendTest` option; otherwise nothing happens). */
  openSendTest(): Promise<void>;

  /** Read-only rendering of the current HTML in an overlay over the editor (sandboxed iframe, no scripts). */
  showPreview(device?: PreviewDevice | { device?: PreviewDevice }): Promise<void>;
  hidePreview(): void;

  on<K extends MailcraftEventName>(event: K, fn: MailcraftListener<K>): () => void;
  off<K extends MailcraftEventName>(event: K, fn: MailcraftListener<K>): void;
  /** Unlayer alias of `on`. */
  addEventListener<K extends MailcraftEventName>(event: K, fn: MailcraftListener<K>): void;
  /** Unlayer alias of `off`. */
  removeEventListener<K extends MailcraftEventName>(event: K, fn: MailcraftListener<K>): void;

  registerCallback<K extends MailcraftCallbackName>(name: K, fn: MailcraftCallbackMap[K]): void;
  unregisterCallback(name: MailcraftCallbackName): void;

  destroy(): void;
}

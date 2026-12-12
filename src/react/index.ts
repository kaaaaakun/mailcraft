/**
 * `mailcraft/react`: React bindings (the counterpart of Unlayer's `react-email-editor`). See README "React" and
 * docs/EMBEDDING.md §2.2.1.
 *
 *   <MailcraftEditor ref={ref} design={initial} onChange={save} />      component
 *   const mc = useMailcraft({ design: initial }); <div ref={mc.containerRef} />   hook
 *
 * Built on the embed SDK (`createMailcraft`), so `mode="inline"` (default) and `mode="iframe"` share one API, and the ref
 * methods are the SDK's (promise + Unlayer-style callbacks). The core is imported from the `mailcraft` package itself
 * (external in the build), so this entry adds a few KB and nothing to the main bundle for non-React users.
 *
 * - No `window` / `document` at import and nothing during render: the editor is created in an effect, so server
 *   rendering (Next.js, `renderToString`) only outputs the empty container `<div>`.
 * - StrictMode: effects mount → unmount → mount; every mount creates its own SDK instance and its cleanup destroys
 *   exactly that one, so the double mount leaves one live editor and no leaked listeners.
 * - Props after mount: `locale` / `theme` / `appearance` / `layout` / `mergeTags` (SDK setters) and `statusBar` / `messages` /
 *   `maxImageBytes` / `updateDebounceMs` (`setOptions`) are applied in place; callbacks (`onChange`, `imageUploader`, ...)
 *   and the `media` / `sections` / `revisions` adapters and `autosave` functions are read through refs (always the latest). Only `mode`, the iframe URLs / origin / attributes, and a live prop going
 *   back to `undefined` (= default) recreate the editor; the current design is carried over (see RECREATE_KEYS).
 *   `design`: see `MailcraftReactOptions.design`.
 */
import { createElement, forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ForwardedRef, ReactElement, RefAttributes } from 'react';
import { createMailcraft, MailcraftError, renderHtml } from 'mailcraft';
import type {
  SpecialLink, StyleVariation, AuditCallOptions, AuditResult, Design, DesignUpdateType, DisplayCondition, EditorHistory, EditorPattern, EditorTemplate, ExportHtmlOptions, ExportHtmlResult, LoadDesignResult,
  BlockRegistry, MailcraftAppearance, MailcraftCallbackMap, MailcraftCallbackName, MailcraftInitOptions, MailcraftInstance, MailcraftLayout, MailcraftLiveOptions,
  MailcraftLayoutInput, MailcraftTheme, MediaAdapter, MergeTagsInput, MergeTagSyntax, Messages, SectionsAdapter, SelectImageHook, AutosaveOptions, RevisionsAdapter, SendTestOptions, PreviewDevice, RenderOptions, ResolvedLayout,
} from 'mailcraft';

/** Saved-sections adapter of the `sections` prop: the core's `SectionsAdapter` (kept as an alias for compatibility). */
export type MailcraftReactSectionsAdapter = SectionsAdapter;

/** Options of `useMailcraft` / props of `<MailcraftEditor>` (besides `style` / `className` / `minHeight`). */
export interface MailcraftReactOptions {
  /**
   * Content locking: `'enforce'` (default) keeps the design's locks, `'author'` lets the template author set and clear
   * them. Read at creation (a change re-creates the editor, design carried over); a design never selects `'author'`.
   */
  locking?: 'enforce' | 'author';
  /**
   * Design to show. Applied at mount; when the prop later changes to a design that differs from what the editor last
   * reported through `onChange`, it is loaded with `loadDesign` (which resets the undo history). Recommended:
   * **uncontrolled** — pass the initial design once and save from `onChange`. Feeding `onChange` back into `design`
   * works (the echo is recognized and skipped), but each external change costs a reload; a dev warning is logged when
   * reloads loop.
   */
  design?: Design;
  /** `'inline'` (default): the editor lives in this page. `'iframe'`: isolated frame (needs `frameUrl` or `scriptUrl`). */
  mode?: 'inline' | 'iframe';
  locale?: string;
  messages?: Record<string, Partial<Messages>>;
  theme?: Partial<MailcraftTheme>;
  appearance?: MailcraftAppearance;
  layout?: MailcraftLayoutInput;
  statusBar?: boolean;
  maxImageBytes?: number;
  /** Image editing lite (`EditorOptions.imageEditor`): `false` hides "Edit image", `{ webp: true }` adds WebP output. Changing it re-creates the editor. */
  imageEditor?: boolean | { webp?: boolean };
  /** Special links (`EditorOptions.specialLinks`): unsubscribe, view in browser... Changing them re-creates the editor. */
  specialLinks?: SpecialLink[];
  /** Hosts web fonts (Styles section) may be loaded from (`EditorOptions.fontHosts`). Changing it re-creates the editor. */
  fontHosts?: string[];
  /** Style variations (`EditorOptions.styleVariations`, e.g. `starterStyleVariations`). Changing them (by value) re-creates the editor. */
  styleVariations?: readonly StyleVariation[];
  /** Debounce of `onChange` in ms (SDK `updateDebounceMs`, default 300). */
  updateDebounceMs?: number;
  /** Merge tags offered in the editor (`{ }` buttons, typing `{{`); a change is applied in place with `setMergeTags`. */
  mergeTags?: MergeTagsInput;
  /** Merge-tag syntax: `'curly'` `{{x}}` (default), `'mailchimp'` `*|X|*`, `'percent'` `%%x%%` or `{ open, close }`. */
  mergeTagSyntax?: MergeTagSyntax;
  /** Display conditions for rows (`EditorOptions.displayConditions`, ROADMAP 6-3); a change is applied in place (`setOptions`). */
  displayConditions?: DisplayCondition[];
  /** Promise-style image upload (default: base64 data URL). For Unlayer's `done()` form use `registerCallback('image', ...)`. */
  imageUploader?: (file: File) => Promise<string>;
  /**
   * Templates for the gallery (`openTemplateGallery()`, "Start from a template" on an empty canvas), e.g. `starterTemplates`
   * from `mailcraft/templates`. A change of the template ids recreates the editor (the design is carried over). Templates
   * are read when the editor is created: a template whose content changed but kept its id is **not** updated; give it a
   * new id (or remount the component, e.g. with a React `key`) to apply new content.
   */
  templates?: readonly EditorTemplate[];
  /** Patterns for the inserter / slash menu, e.g. `starterPatterns` from `mailcraft/templates`. Like `templates`: read at creation, a change of the ids recreates the editor. */
  patterns?: readonly EditorPattern[];
  /**
   * Custom blocks (`defineBlocks([...], { trustedBlocks })`, docs/PLUGINS.md). **Inline mode only**: plugin code cannot
   * cross postMessage, so with `mode="iframe"` register them in the frame page (`startFrame({ blocks })`); the prop is
   * ignored there. The registry is read when the editor is created. A new registry object with the same block types,
   * versions and trust (e.g. `defineBlocks` called during render) does **not** recreate the editor, which keeps the
   * registry it was created with; adding / removing a type, or changing a `version` or `trustedBlocks`, recreates it (the
   * design is carried over). Prefer a module-level registry (or `useMemo`); to apply a changed `render` without a version
   * bump, remount (React `key`).
   */
  blocks?: BlockRegistry;
  /**
   * Media Library adapter (see `MediaAdapter`, README "Media Library"). A new object on every render is fine: calls always
   * go to the latest adapter. Only adding / removing the adapter, or its optional `delete` / `update`, recreates the
   * editor (the design is carried over). In `mode="iframe"` the adapter stays in this page (postMessage proxy).
   */
  media?: MediaAdapter;
  /**
   * Your own image picker (`EditorOptions.onSelectImage`): always the latest function is called; adding / removing it
   * recreates the editor (the design is carried over). In `mode="iframe"` it runs in this page.
   */
  onSelectImage?: SelectImageHook;
  /**
   * Saved sections adapter (README "Saved sections").
   * Same rules as `media`: always the latest adapter; adding / removing it or its optional `delete` / `rename` recreates.
   */
  sections?: MailcraftReactSectionsAdapter;
  /**
   * Autosave + draft recovery (README "Autosave & versions"). The functions are always the latest props; adding /
   * removing it, its optional `recover` / `discard`, or changing `debounceMs` / `warnUnsaved` recreates the editor.
   */
  autosave?: AutosaveOptions;
  /** Saved versions adapter (README "Autosave & versions"). Same rules as `media` (optional `save` / `delete`). */
  revisions?: RevisionsAdapter;
  /**
   * "Send test" hooks (README "Send test"). `send` / `defaultRecipients` / `rememberRecipients` / `subject` are always the
   * latest props; adding / removing it, or changing `allowedRecipients` / `maxRecipients`, recreates the editor.
   */
  sendTest?: SendTestOptions;
  /** `mode="iframe"` only (see `MailcraftIframeOptions`). */
  frameUrl?: string;
  scriptUrl?: string;
  styleUrl?: string;
  frameOrigin?: string;
  timeoutMs?: number;
  readyTimeoutMs?: number;
  iframeAttributes?: Record<string, string>;
  /** Unlayer's `projectId` / `displayMode` are accepted and ignored (`displayMode` must be `'email'`). */
  projectId?: number | string;
  displayMode?: 'email';

  /** The editor is ready (react-email-editor's `onReady`; `onLoad` is an alias). Receives the same API as the ref. */
  onReady?: (editor: MailcraftEditorApi) => void;
  onLoad?: (editor: MailcraftEditorApi) => void;
  /** The user changed the design (debounced, not for `loadDesign`). */
  onChange?: (design: Design, type: DesignUpdateType) => void;
  /** Pre-send checks, re-run when ready and after each `onChange`; only called when the result changed. */
  onAudit?: (result: AuditResult) => void;
  /** Options for the checks behind `onAudit` (subject, disabled codes, ...). */
  auditOptions?: AuditCallOptions;
  /** Undo history changed (new step, undo / redo, jump, load). */
  onHistoryChange?: (history: EditorHistory) => void;
  /** Resolved pane arrangement changed. */
  onLayoutChange?: (layout: ResolvedLayout) => void;
  /** Transport / callback errors and failed starts (e.g. the iframe did not answer). */
  onError?: (error: Error) => void;
}

/**
 * Imperative API (ref of `<MailcraftEditor>`, `useMailcraft().api`). Same names and shapes as the embed SDK instance
 * (`MailcraftInstance`), so Unlayer callback styles keep working: `ref.current.exportHtml((data) => ...)`.
 * Calls made before the editor is ready wait for it (also across StrictMode's simulated unmount and re-creations); calls
 * after a real unmount reject with `MailcraftError('destroyed')`.
 */
export interface MailcraftEditorApi {
  /** The SDK instance (null before the first mount / after unmount). */
  readonly editor: MailcraftInstance | null;
  /** Resolves when the current editor is ready. */
  ready(): Promise<void>;
  exportHtml(callback?: (data: ExportHtmlResult) => void, opts?: ExportHtmlOptions): Promise<ExportHtmlResult>;
  exportHtml(opts?: ExportHtmlOptions): Promise<ExportHtmlResult>;
  /** Current design JSON (Unlayer: `saveDesign(cb)`). */
  saveDesign(callback?: (design: Design) => void): Promise<Design>;
  /** Alias of `saveDesign()` (`EditorInstance.getDesign`, but async because of iframe mode). */
  getDesign(): Promise<Design>;
  // eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- `Design` documents the expected shape (the value is validated)
  loadDesign(design: Design | unknown): Promise<LoadDesignResult>;
  /** `renderHtml(design, opts)` of the current design: all render options (minify, colorScheme, preheader, ...). */
  renderHtml(opts?: RenderOptions): Promise<string>;
  audit(opts?: AuditCallOptions): Promise<AuditResult>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  getHistory(): Promise<EditorHistory>;
  goToHistory(index: number): Promise<void>;
  setLocale(locale: string): Promise<void>;
  setTheme(theme: Partial<MailcraftTheme>): Promise<void>;
  setAppearance(appearance: MailcraftAppearance): Promise<void>;
  setLayout(layout: MailcraftLayoutInput): Promise<void>;
  /** Open the template gallery (needs the `templates` prop). Applying a template is one undo step. */
  openTemplateGallery(): Promise<void>;
  /** Open the Versions dialog (needs the `revisions` prop). */
  openRevisions(): Promise<void>;
  /** Save now through `autosave.save` (reason `'manual'`). */
  saveNow(): Promise<void>;
  /** Open the "Send test" dialog (needs the `sendTest` prop). */
  openSendTest(): Promise<void>;
  /** SDK `setOptions` (in place). Props of the same names win at their next change. */
  setOptions(opts: MailcraftLiveOptions): Promise<void>;
  /** Replace the merge tags (and optionally the syntax); the `mergeTags` prop wins at its next change. */
  setMergeTags(mergeTags: MergeTagsInput, syntax?: MergeTagSyntax): Promise<void>;
  getLayout(): Promise<{ layout: MailcraftLayout; resolved: ResolvedLayout }>;
  showPreview(device?: PreviewDevice | { device?: PreviewDevice }): Promise<void>;
  hidePreview(): void;
  /** Unlayer-style callbacks (`'image'`); kept across re-creations of the editor (mode / iframe URL changes). */
  registerCallback<K extends MailcraftCallbackName>(name: K, fn: MailcraftCallbackMap[K]): void;
  unregisterCallback(name: MailcraftCallbackName): void;
}

export interface UseMailcraftResult {
  /** Put on the element that should contain the editor (it must have a size; the editor fills it). */
  containerRef: (el: HTMLDivElement | null) => void;
  /** Stable for the lifetime of the component (safe in dependency arrays). */
  api: MailcraftEditorApi;
  /** `true` once the current editor is ready (re-renders the component once). */
  ready: boolean;
}

/**
 * Props whose change recreates the editor (they define where / how it runs). The design is carried over: the old editor
 * is asked for its current design (a pending `onChange` is delivered first) and the new one starts from it; only the undo
 * history starts over. `timeoutMs` / `readyTimeoutMs` / `displayMode` / `projectId` are read at creation and do not
 * recreate by themselves.
 */
/** What of a block registry recreates the editor: its types with version and trust (not the object identity, see `blocks`). */
const registryKeys = new WeakMap<BlockRegistry, string>();
function registryKey(r: BlockRegistry | undefined): string | null {
  if (!r || typeof r.types !== 'function') return null;
  let k = registryKeys.get(r);
  if (k === undefined) {
    k = json(r.types().map((t) => { const d = r.get(t); return [t, d?.version ?? 0, !!d?.trusted]; }));
    registryKeys.set(r, k);
  }
  return k;
}

const RECREATE_KEYS = ['frameUrl', 'scriptUrl', 'styleUrl', 'frameOrigin'] as const; // + `mode`, `iframeAttributes`
/** Applied in place (SDK setters / `setOptions`). A live prop going back to `undefined` recreates instead (= its default). */
const LIVE_KEYS = ['locale', 'theme', 'appearance', 'layout', 'statusBar', 'messages', 'maxImageBytes', 'updateDebounceMs', 'mergeTags', 'mergeTagSyntax', 'displayConditions'] as const;
/**
 * How long the design capture before a re-creation / unmount may take (an iframe round-trip; `timeoutMs` if smaller).
 * On timeout or failure the last design reported through `onChange` is used, so every edit since that `onChange` is
 * lost (continuous editing keeps postponing the debounced `onChange`, so this is not bounded by `updateDebounceMs`),
 * and `onError` gets `MailcraftError('recreate-save-timeout')` (after an unmount too, up to 2 s later).
 */
const CAPTURE_TIMEOUT_MS = 2000;
const LOOP_WINDOW_MS = 1000;
const LOOP_LIMIT = 5;
// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for undefined / functions
const json = (v: unknown) => { try { return JSON.stringify(v) ?? ''; } catch { return ''; } };
const isDev = () => {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.NODE_ENV !== 'production';
};
const liveKeyOf = (o: MailcraftReactOptions) => json(LIVE_KEYS.map((k) => o[k]));
/** Which adapter methods exist (part of the re-creation key: the editor shows only what the adapter can do). */
const capsOf = (a: object | undefined, optional: readonly string[]) =>
  (a ? optional.map((k) => typeof (a as Record<string, unknown>)[k] === 'function') : null);
const MEDIA_OPTIONAL = ['delete', 'update'] as const;
const SECTIONS_OPTIONAL = ['delete', 'rename'] as const;
const AUTOSAVE_OPTIONAL = ['recover', 'discard'] as const;
const REVISIONS_OPTIONAL = ['save', 'delete'] as const;
/**
 * `autosave` with its functions read from the latest props (like `latestAdapter`); the numbers / flags as at creation.
 * `recover` only for the first editor: a re-created one starts from the previous editor's design (carried over, and
 * saved by its `destroy()`), so offering the stored draft again would offer an older copy.
 */
function latestAutosave(get: () => AutosaveOptions | undefined, at: AutosaveOptions, first: boolean): AutosaveOptions {
  const fns = latestAdapter(get, ['save'], AUTOSAVE_OPTIONAL, at);
  if (!first) delete fns.recover;
  return {
    ...fns,
    ...(at.debounceMs !== undefined ? { debounceMs: at.debounceMs } : {}),
    ...(at.warnUnsaved !== undefined ? { warnUnsaved: at.warnUnsaved } : {}),
    onStatus: (s) => { (get() ?? at).onStatus?.(s); },
  };
}
/** `sendTest` with its functions read from the latest props; domains / cap as at creation (they are part of the key). */
function latestSendTest(get: () => SendTestOptions | undefined, at: SendTestOptions): SendTestOptions {
  const cur = () => get() ?? at;
  const pick = <T,>(v: T | (() => T | Promise<T>) | undefined) => (typeof v === 'function' ? (v as () => T | Promise<T>)() : v);
  return {
    send: (req) => cur().send(req),
    defaultRecipients: async () => (await pick(cur().defaultRecipients)) ?? [],
    rememberRecipients: (to) => { cur().rememberRecipients?.(to); },
    subject: async () => (await pick(cur().subject)) ?? '',
    ...(at.allowedRecipients ? { allowedRecipients: at.allowedRecipients } : {}),
    ...(at.maxRecipients !== undefined ? { maxRecipients: at.maxRecipients } : {}),
  };
}
/**
 * A stable adapter whose methods call the adapter currently in the props (`get()`), so a new adapter object on each
 * render neither recreates the editor nor leaves it with a stale one. Optional methods exist if they did at creation.
 */
function latestAdapter<T extends object>(get: () => T | undefined, required: readonly string[], optional: readonly string[], at: T): T {
  const out: Record<string, unknown> = {};
  const call = (k: string) => (...args: unknown[]) => {
    // `at` (the adapter at creation) only between a render without the prop and the re-creation that render triggers
    const cur = (get() ?? at) as Record<string, unknown>;
    const fn = cur[k];
    if (typeof fn !== 'function') return Promise.reject(Object.assign(new Error(`mailcraft/react: the adapter has no ${k}()`), { code: 'failed' }));
    return (fn as (...a: unknown[]) => unknown).apply(cur, args);
  };
  for (const k of required) out[k] = call(k);
  for (const k of optional) if (typeof (at as Record<string, unknown>)[k] === 'function') out[k] = call(k);
  return out as T;
}
const destroyedError = () => new MailcraftError('destroyed', 'mailcraft/react: the editor is unmounted');

/** Hook form of `<MailcraftEditor>`: you render the container yourself. */
export function useMailcraft(options: MailcraftReactOptions = {}): UseMailcraftResult {
  const opts = useRef(options);
  opts.current = options;
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  const instRef = useRef<MailcraftInstance | null>(null);
  const waiters = useRef<{ resolve: (i: MailcraftInstance) => void; reject: (e: Error) => void }[]>([]);
  const callbacks = useRef<Partial<MailcraftCallbackMap>>({});
  const lastEmitted = useRef<string | null>(null); // JSON of the design the editor has (loaded or reported)
  const propDesign = useRef<string | null | undefined>(undefined); // JSON of the `design` prop last seen
  const lastAudit = useRef<string>('');
  const reloads = useRef<number[]>([]);
  const mounted = useRef(true);
  /** The design the next editor starts from, while the previous one is being captured and destroyed (re-creation). */
  const handoff = useRef<Promise<Design | undefined> | null>(null);
  /** The last design the editor reported or was given (fallback when a capture fails). */
  const lastDesign = useRef<Design | undefined>(undefined);
  /** The `design` prop changed while no editor existed: the next editor starts from the prop, not from the handoff. */
  const propPending = useRef(false);
  const created = useRef(false);
  /** The block registry the current editor was created with (inline mode). */
  const usedBlocks = useRef<BlockRegistry | undefined>(undefined);
  /** Bumped to force a re-creation (e.g. a frame of an older version without `setOptions`). */
  const [rev, setRev] = useState(0);

  // A change of these recreates the editor (design carried over).
  const iframe = options.mode === 'iframe';
  const initKey = json([iframe, iframe ? [RECREATE_KEYS.map((k) => options[k]), options.iframeAttributes] : null, options.templates?.map((x) => x.id) ?? null, options.patterns?.map((x) => x.id) ?? null, options.imageEditor ?? null, options.fontHosts ?? null, options.specialLinks ?? null, options.locking === 'author', options.styleVariations ?? null,
    iframe ? null : registryKey(options.blocks),
    capsOf(options.media, MEDIA_OPTIONAL), capsOf(options.sections, SECTIONS_OPTIONAL), !!options.onSelectImage,
    capsOf(options.autosave, AUTOSAVE_OPTIONAL), options.autosave ? [options.autosave.debounceMs ?? null, options.autosave.warnUnsaved ?? null] : null, capsOf(options.revisions, REVISIONS_OPTIONAL),
    options.sendTest ? [options.sendTest.allowedRecipients ?? null, options.sendTest.maxRecipients ?? null] : null, rev]);

  const current = useCallback((): Promise<MailcraftInstance> => {
    const i = instRef.current;
    if (i) return i.ready.then(() => i);
    if (!mounted.current) return Promise.reject(destroyedError());
    return new Promise((resolve, reject) => waiters.current.push({ resolve, reject }));
  }, []);

  const api = useMemo<MailcraftEditorApi>(() => {
    const via = <T,>(f: (i: MailcraftInstance) => Promise<T>) => current().then(f);
    return {
      get editor() { return instRef.current; },
      ready: () => via(() => Promise.resolve()),
      exportHtml: ((a?: ((d: ExportHtmlResult) => void) | ExportHtmlOptions, b?: ExportHtmlOptions) =>
        via((i) => (typeof a === 'function' ? i.exportHtml(a, b) : i.exportHtml(a)))),
      saveDesign: (cb) => via((i) => i.saveDesign(cb)),
      getDesign: () => via((i) => i.saveDesign()),
      loadDesign: (d) => via((i) => i.loadDesign(d)),
      // custom blocks render with the registry of the editor (inline mode; in iframe mode the host page has none)
      renderHtml: (o) => via((i) => i.saveDesign()).then((d) => renderHtml(d, { ...(usedBlocks.current ? { blocks: usedBlocks.current } : {}), mergeTagSyntax: opts.current.mergeTagSyntax, ...(opts.current.fontHosts ? { fontHosts: opts.current.fontHosts } : {}), ...(opts.current.displayConditions ? { displayConditions: opts.current.displayConditions } : {}), ...o })),
      audit: (o) => via((i) => i.audit(o)),
      undo: () => via((i) => i.undo()),
      redo: () => via((i) => i.redo()),
      getHistory: () => via((i) => i.getHistory()),
      goToHistory: (n) => via((i) => i.goToHistory(n)),
      setLocale: (l) => via((i) => i.setLocale(l)),
      setTheme: (t) => via((i) => i.setTheme(t)),
      setAppearance: (a) => via((i) => i.setAppearance(a)),
      setLayout: (l) => via((i) => i.setLayout(l)),
      setOptions: (o) => via((i) => i.setOptions(o)),
      setMergeTags: (m, syn) => via((i) => i.setMergeTags(m, syn)),
      openTemplateGallery: () => via((i) => i.openTemplateGallery()),
      openRevisions: () => via((i) => i.openRevisions()),
      saveNow: () => via((i) => i.saveNow()),
      openSendTest: () => via((i) => i.openSendTest()),
      getLayout: () => via((i) => i.getLayout()),
      showPreview: (d) => via((i) => i.showPreview(d)),
      hidePreview: () => instRef.current?.hidePreview(),
      registerCallback: (name, fn) => {
        if (typeof fn !== 'function') throw new TypeError('mailcraft/react: callback must be a function');
        callbacks.current[name] = fn;
        instRef.current?.registerCallback(name, fn);
      },
      unregisterCallback: (name) => {
        Reflect.deleteProperty(callbacks.current, name);
        instRef.current?.unregisterCallback(name);
      },
    };
  }, [current]);

  // Create / destroy. Runs on the client only (effects do not run during server rendering).
  useEffect(() => {
    mounted.current = true;
    if (!el) return undefined;
    let alive = true;
    let inst: MailcraftInstance | null = null;
    let instReady = false;
    let offs: (() => void)[] = [];
    const report = (e: unknown) => opts.current.onError?.(e instanceof Error ? e : new Error(String(e)));

    const start = (seed: Design | undefined) => {
      if (!alive) return;
      const o = opts.current;
      const first = !created.current;
      // The previous editor's design, unless this is the first editor or the prop changed in between.
      const design = first || propPending.current || seed === undefined ? o.design : seed;
      propPending.current = false;
      const base = {
        design, locale: o.locale, messages: o.messages, theme: o.theme, appearance: o.appearance, layout: o.layout,
        statusBar: o.statusBar, maxImageBytes: o.maxImageBytes, updateDebounceMs: o.updateDebounceMs, projectId: o.projectId, displayMode: o.displayMode, templates: o.templates, patterns: o.patterns, imageEditor: o.imageEditor, fontHosts: o.fontHosts, specialLinks: o.specialLinks, styleVariations: o.styleVariations ? [...o.styleVariations] : undefined,
        mergeTags: o.mergeTags, mergeTagSyntax: o.mergeTagSyntax, displayConditions: o.displayConditions,
        ...(o.locking === 'author' ? { locking: 'author' as const } : {}),
        // Always the latest prop; the SDK default (data URL) when none is given.
        imageUploader: o.imageUploader ? ((up) => (f: File) => (opts.current.imageUploader ?? up)(f))(o.imageUploader) : undefined,
        onSelectImage: o.onSelectImage ? ((pick: SelectImageHook): SelectImageHook => (c) => (opts.current.onSelectImage ?? pick)(c))(o.onSelectImage) : undefined,
        media: o.media ? latestAdapter(() => opts.current.media, ['list', 'upload'], MEDIA_OPTIONAL, o.media) : undefined,
        sections: o.sections ? latestAdapter(() => opts.current.sections, ['list', 'save'], SECTIONS_OPTIONAL, o.sections) : undefined,
        autosave: o.autosave ? latestAutosave(() => opts.current.autosave, o.autosave, first) : undefined,
        revisions: o.revisions ? latestAdapter(() => opts.current.revisions, ['list', 'load'], REVISIONS_OPTIONAL, o.revisions) : undefined,
        sendTest: o.sendTest ? latestSendTest(() => opts.current.sendTest, o.sendTest) : undefined,
      };
      const init = (o.mode === 'iframe'
        ? { ...base, container: el, isolation: 'iframe', frameUrl: o.frameUrl, scriptUrl: o.scriptUrl, styleUrl: o.styleUrl, frameOrigin: o.frameOrigin, timeoutMs: o.timeoutMs, readyTimeoutMs: o.readyTimeoutMs, iframeAttributes: o.iframeAttributes }
        : { ...base, container: el, isolation: 'none', blocks: o.blocks }) as MailcraftInitOptions;
      usedBlocks.current = o.mode === 'iframe' ? undefined : o.blocks;
      for (const k of Object.keys(init) as (keyof typeof init)[]) if (init[k] === undefined) Reflect.deleteProperty(init, k);

      let i: MailcraftInstance;
      try {
        i = createMailcraft(init);
      } catch (e) {
        report(e);
        return;
      }
      inst = i;
      created.current = true;
      instRef.current = i;
      lastDesign.current = design;
      lastEmitted.current = design ? json(design) : null;
      if (first) propDesign.current = o.design ? json(o.design) : null;
      applied.current = { inst: i, key: liveKeyOf(o) };
      lastAudit.current = '';
      for (const [name, fn] of Object.entries(callbacks.current)) i.registerCallback(name as MailcraftCallbackName, fn);
      for (const w of waiters.current.splice(0)) w.resolve(i);

      const runAudit = () => {
        if (!opts.current.onAudit) return;
        i.audit(opts.current.auditOptions).then((r) => {
          const k = json(r);
          if (!alive || k === lastAudit.current) return;
          lastAudit.current = k;
          opts.current.onAudit?.(r);
        }, () => { /* a failed audit just reports nothing (the editor works on) */ });
      };
      offs = [
        i.on('design:updated', ({ design: d, type }) => {
          lastDesign.current = d;
          lastEmitted.current = json(d);
          opts.current.onChange?.(d, type);
          runAudit();
        }),
        i.on('design:loaded', ({ design: d }) => { lastDesign.current = d; }),
        i.on('history:changed', ({ history }) => opts.current.onHistoryChange?.(history)),
        i.on('layout:changed', ({ layout }) => opts.current.onLayoutChange?.(layout)),
        // Also carries a failed start (the SDK reports ready rejections here), so `ready` below does not report again.
        i.on('error', ({ message }) => opts.current.onError?.(new Error(message))),
      ];
      i.ready.then(() => {
        if (!alive) return;
        instReady = true;
        setReady(true);
        opts.current.onReady?.(api);
        opts.current.onLoad?.(api);
        runAudit();
      }, () => { /* a failed start is reported by the 'error' event (onError) */ });
    };

    // Wait for the previous editor's design when it is being replaced (re-creation); otherwise start now.
    const prev = handoff.current;
    handoff.current = null;
    if (prev) void prev.then(start); else start(undefined);

    return () => {
      alive = false;
      const i = inst;
      if (!i) {
        handoff.current = prev; // still waiting: pass the pending design on
        return;
      }
      for (const off of offs) off();
      if (instRef.current === i) instRef.current = null;
      setReady(false);
      if (!instReady) {
        // Never ready (e.g. StrictMode's immediate re-mount, a frame still handshaking): nothing was edited.
        i.destroy();
        return;
      }
      // Capture the current design (incl. an edit still inside the onChange debounce), deliver it, then destroy.
      // The next editor (if any: re-creation, StrictMode, fast refresh) starts from it; on unmount nobody waits.
      const ms = Math.min(CAPTURE_TIMEOUT_MS, opts.current.timeoutMs ?? CAPTURE_TIMEOUT_MS);
      handoff.current = new Promise<Design | undefined>((resolve) => {
        let settled = false;
        const lost = (why: string) => {
          clearTimeout(timer);
          if (settled) return; // our timer and the request's own timeout can both fire
          settled = true;
          opts.current.onError?.(new MailcraftError('recreate-save-timeout', `mailcraft/react: could not read the current design before re-creating / unmounting the editor (${why}); continuing from the last design reported through onChange, so the edits made since that onChange are lost`));
          resolve(undefined);
        };
        const timer = setTimeout(() => lost(`no answer within ${ms}ms`), ms);
        i.saveDesign().then((d) => { clearTimeout(timer); if (!settled) { settled = true; resolve(d); } }, (e: unknown) => lost(e instanceof Error ? e.message : String(e)));
      }).then((d) => {
        i.destroy();
        if (d && json(d) !== lastEmitted.current) {
          lastEmitted.current = json(d);
          lastDesign.current = d;
          opts.current.onChange?.(d, 'design:updated');
        }
        return d ?? lastDesign.current;
      });
    };
    // `initKey` stands for the options that need a new editor; everything else is applied below or read through `opts`.
  }, [el, initKey, api]);

  // Unmount: pending calls reject. Deferred: StrictMode's simulated unmount is followed by a re-mount right away, and
  // calls queued before it go to the next editor instead.
  useEffect(() => () => {
    mounted.current = false;
    queueMicrotask(() => {
      if (mounted.current) return;
      for (const w of waiters.current.splice(0)) w.reject(destroyedError());
    });
  }, []);

  // Live options (no remount). Skipped on the first run after (re)creation: the editor already got them at init.
  const liveKey = liveKeyOf(options);
  const applied = useRef<{ inst: MailcraftInstance | null; key: string }>({ inst: null, key: '' });
  useEffect(() => {
    const inst = instRef.current;
    if (!inst) return;
    if (applied.current.inst !== inst || applied.current.key === liveKey) return;
    const prev = JSON.parse(applied.current.key || '[]') as unknown[];
    applied.current.key = liveKey;
    const o = opts.current;
    // Back to `undefined` = back to the default: the setters merge, so only a new editor (design carried over) resets.
    if (LIVE_KEYS.some((k, n) => prev[n] != null && o[k] === undefined)) {
      setRev((r) => r + 1);
      return;
    }
    const changed = (k: (typeof LIVE_KEYS)[number]) => o[k] !== undefined && json(prev[LIVE_KEYS.indexOf(k)]) !== json(o[k]);
    const fail = (e: unknown) => o.onError?.(e instanceof Error ? e : new Error(String(e)));
    if (o.locale !== undefined && changed('locale')) inst.setLocale(o.locale).catch(fail);
    if (o.theme !== undefined && changed('theme')) inst.setTheme(o.theme).catch(fail);
    if (o.appearance !== undefined && changed('appearance')) inst.setAppearance(o.appearance).catch(fail);
    if (o.layout !== undefined && changed('layout')) inst.setLayout(o.layout).catch(fail);
    if (changed('mergeTags') || changed('mergeTagSyntax')) inst.setMergeTags(o.mergeTags ?? [], o.mergeTagSyntax).catch(fail);
    const set: MailcraftLiveOptions = {};
    for (const k of ['statusBar', 'messages', 'maxImageBytes', 'updateDebounceMs', 'displayConditions'] as const) if (changed(k)) (set as Record<string, unknown>)[k] = o[k];
    // A frame of an older version may not know `setOptions`: fall back to a re-creation (the design is carried over).
    if (Object.keys(set).length) inst.setOptions(set).catch(() => { if (instRef.current === inst) setRev((r) => r + 1); });
  }, [liveKey, ready]);

  // `design` prop changes after mount.
  const designKey = options.design ? json(options.design) : null;
  useEffect(() => {
    // Only a change of the prop counts (not the editor becoming ready, not re-renders with the same design).
    if (designKey === propDesign.current) return;
    propDesign.current = designKey;
    const inst = instRef.current;
    if (!inst) { if (designKey !== null && created.current) propPending.current = true; return; }
    if (designKey === null || designKey === lastEmitted.current) return;
    lastEmitted.current = designKey;
    if (isDev()) {
      const now = Date.now();
      reloads.current = [...reloads.current.filter((t) => now - t < LOOP_WINDOW_MS), now];
      if (reloads.current.length > LOOP_LIMIT) {
        // eslint-disable-next-line no-console -- a developer warning (a render loop), not user-facing
        console.warn('mailcraft/react: the `design` prop changed and was reloaded more than 5 times in 1 s. If you pass a new design on every render (or transform the design from onChange before passing it back), the editor reloads and loses the undo history each time. Prefer an uncontrolled editor: pass the initial design once and save from onChange.');
        reloads.current = [];
      }
    }
    inst.loadDesign(opts.current.design).catch((e: unknown) => opts.current.onError?.(e instanceof Error ? e : new Error(String(e))));
  }, [designKey]);

  const containerRef = useCallback((node: HTMLDivElement | null) => setEl(node), []);
  return { containerRef, api, ready };
}

export interface MailcraftEditorProps extends MailcraftReactOptions {
  style?: CSSProperties;
  className?: string;
  /** Minimum height of the container (react-email-editor prop). Default 500px; `style.height` / CSS can override. */
  minHeight?: number | string;
}

function MailcraftEditorImpl(props: MailcraftEditorProps, ref: ForwardedRef<MailcraftEditorApi>): ReactElement {
  const { style, className, minHeight = 500, ...options } = props;
  const { containerRef, api } = useMailcraft(options);
  useImperativeHandle(ref, () => api, [api]);
  return createElement('div', {
    ref: containerRef,
    className,
    'data-mailcraft-react': '',
    style: { display: 'flex', flexDirection: 'column', minHeight, ...style },
  });
}

/** Drop-in counterpart of react-email-editor's `<EmailEditor>`; see `MailcraftReactOptions` and `MailcraftEditorApi`. */
export const MailcraftEditor = forwardRef<MailcraftEditorApi, MailcraftEditorProps>(MailcraftEditorImpl) as (
  props: MailcraftEditorProps & RefAttributes<MailcraftEditorApi>,
) => ReactElement | null;
(MailcraftEditor as { displayName?: string }).displayName = 'MailcraftEditor';


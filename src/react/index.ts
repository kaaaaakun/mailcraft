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
 * - Props after mount: `locale` / `theme` / `appearance` / `layout` are applied with the SDK setters (no remount);
 *   callbacks (`onChange`, `imageUploader`, ...) are read through refs (always the latest); `mode`, the iframe URLs /
 *   origin and `messages` recreate the editor (they are fixed at init). `design`: see `MailcraftReactOptions.design`.
 */
import { createElement, forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ForwardedRef, ReactElement, RefAttributes } from 'react';
import { createMailcraft, MailcraftError, renderHtml } from 'mailcraft';
import type {
  AuditCallOptions, AuditResult, Design, DesignUpdateType, EditorHistory, ExportHtmlOptions, ExportHtmlResult, LoadDesignResult,
  MailcraftAppearance, MailcraftCallbackMap, MailcraftCallbackName, MailcraftInitOptions, MailcraftInstance, MailcraftLayout,
  MailcraftLayoutInput, MailcraftTheme, Messages, PreviewDevice, RenderOptions, ResolvedLayout,
} from 'mailcraft';

/** Options of `useMailcraft` / props of `<MailcraftEditor>` (besides `style` / `className` / `minHeight`). */
export interface MailcraftReactOptions {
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
  /** Debounce of `onChange` in ms (SDK `updateDebounceMs`, default 300). */
  updateDebounceMs?: number;
  /** Promise-style image upload (default: base64 data URL). For Unlayer's `done()` form use `registerCallback('image', ...)`. */
  imageUploader?: (file: File) => Promise<string>;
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
 * Calls made before the editor is ready wait for it; calls after unmount reject with `MailcraftError('destroyed')`.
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

const INIT_KEYS = ['mode', 'frameUrl', 'scriptUrl', 'styleUrl', 'frameOrigin', 'timeoutMs', 'readyTimeoutMs', 'statusBar', 'maxImageBytes', 'updateDebounceMs', 'displayMode'] as const;
const LOOP_WINDOW_MS = 1000;
const LOOP_LIMIT = 5;
const json = (v: unknown) => { try { return JSON.stringify(v) ?? ''; } catch { return ''; } };
const isDev = () => {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.NODE_ENV !== 'production';
};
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

  // Messages and init-only options: a change recreates the editor.
  const initKey = json([INIT_KEYS.map((k) => options[k]), options.messages, options.mode === 'iframe' ? options.iframeAttributes : null]);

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
        via((i) => (typeof a === 'function' ? i.exportHtml(a, b) : i.exportHtml(a)))) as MailcraftEditorApi['exportHtml'],
      saveDesign: (cb) => via((i) => i.saveDesign(cb)),
      getDesign: () => via((i) => i.saveDesign()),
      loadDesign: (d) => via((i) => i.loadDesign(d)),
      renderHtml: (o) => via((i) => i.saveDesign()).then((d) => renderHtml(d, o)),
      audit: (o) => via((i) => i.audit(o)),
      undo: () => via((i) => i.undo()),
      redo: () => via((i) => i.redo()),
      getHistory: () => via((i) => i.getHistory()),
      goToHistory: (n) => via((i) => i.goToHistory(n)),
      setLocale: (l) => via((i) => i.setLocale(l)),
      setTheme: (t) => via((i) => i.setTheme(t)),
      setAppearance: (a) => via((i) => i.setAppearance(a)),
      setLayout: (l) => via((i) => i.setLayout(l)),
      getLayout: () => via((i) => i.getLayout()),
      showPreview: (d) => via((i) => i.showPreview(d)),
      hidePreview: () => instRef.current?.hidePreview(),
      registerCallback: (name, fn) => {
        if (typeof fn !== 'function') throw new TypeError('mailcraft/react: callback must be a function');
        callbacks.current[name] = fn;
        instRef.current?.registerCallback(name, fn);
      },
      unregisterCallback: (name) => {
        delete callbacks.current[name];
        instRef.current?.unregisterCallback(name);
      },
    };
  }, [current]);

  // Create / destroy. Runs on the client only (effects do not run during server rendering).
  useEffect(() => {
    mounted.current = true;
    if (!el) return undefined;
    const o = opts.current;
    const report = (e: unknown) => o.onError?.(e instanceof Error ? e : new Error(String(e)));
    const base = {
      design: o.design, locale: o.locale, messages: o.messages, theme: o.theme, appearance: o.appearance, layout: o.layout,
      statusBar: o.statusBar, maxImageBytes: o.maxImageBytes, updateDebounceMs: o.updateDebounceMs, projectId: o.projectId, displayMode: o.displayMode,
      // Always the latest prop; the SDK default (data URL) when none is given.
      imageUploader: o.imageUploader ? (f: File) => (opts.current.imageUploader ?? o.imageUploader!)(f) : undefined,
    };
    const init = (o.mode === 'iframe'
      ? { ...base, container: el, isolation: 'iframe', frameUrl: o.frameUrl, scriptUrl: o.scriptUrl, styleUrl: o.styleUrl, frameOrigin: o.frameOrigin, timeoutMs: o.timeoutMs, readyTimeoutMs: o.readyTimeoutMs, iframeAttributes: o.iframeAttributes }
      : { ...base, container: el, isolation: 'none' }) as MailcraftInitOptions;
    // Strip undefined values: the SDK validates what it gets (e.g. `design: undefined` is fine, but keep it clean).
    for (const k of Object.keys(init) as (keyof typeof init)[]) if (init[k] === undefined) delete init[k];

    let inst: MailcraftInstance;
    try {
      inst = createMailcraft(init);
    } catch (e) {
      report(e);
      return undefined;
    }
    instRef.current = inst;
    lastEmitted.current = o.design ? json(o.design) : null;
    propDesign.current = lastEmitted.current;
    applied.current = { inst, key: json([o.locale, o.theme, o.appearance, o.layout]) };
    lastAudit.current = '';
    for (const [name, fn] of Object.entries(callbacks.current)) inst.registerCallback(name as MailcraftCallbackName, fn as MailcraftCallbackMap[MailcraftCallbackName]);
    for (const w of waiters.current.splice(0)) w.resolve(inst);

    let alive = true;
    const runAudit = () => {
      if (!opts.current.onAudit) return;
      inst.audit(opts.current.auditOptions).then((r) => {
        const k = json(r);
        if (!alive || k === lastAudit.current) return;
        lastAudit.current = k;
        opts.current.onAudit?.(r);
      }, () => {});
    };
    const offs = [
      inst.on('design:updated', ({ design, type }) => {
        lastEmitted.current = json(design);
        opts.current.onChange?.(design, type);
        runAudit();
      }),
      inst.on('history:changed', ({ history }) => opts.current.onHistoryChange?.(history)),
      inst.on('layout:changed', ({ layout }) => opts.current.onLayoutChange?.(layout)),
      inst.on('error', ({ message }) => opts.current.onError?.(new Error(message))),
    ];
    inst.ready.then(() => {
      if (!alive) return;
      setReady(true);
      opts.current.onReady?.(api);
      opts.current.onLoad?.(api);
      runAudit();
    }, (e) => { if (alive) report(e); });

    return () => {
      alive = false;
      for (const off of offs) off();
      inst.destroy();
      if (instRef.current === inst) instRef.current = null;
      setReady(false);
    };
    // `initKey` stands for the init-only options; everything else is applied below or read through `opts`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el, initKey, api]);

  // Unmount: pending calls reject.
  useEffect(() => () => {
    mounted.current = false;
    for (const w of waiters.current.splice(0)) w.reject(destroyedError());
  }, []);

  // Live options (no remount). Skipped on the first run after (re)creation: the editor already got them at init.
  const liveKey = json([options.locale, options.theme, options.appearance, options.layout]);
  const applied = useRef<{ inst: MailcraftInstance | null; key: string }>({ inst: null, key: '' });
  useEffect(() => {
    const inst = instRef.current;
    if (!inst) return;
    if (applied.current.inst !== inst || applied.current.key === liveKey) return;
    const prev = JSON.parse(applied.current.key || '[]') as unknown[];
    applied.current.key = liveKey;
    const o = opts.current;
    const changed = (i: number, v: unknown) => json(prev[i]) !== json(v);
    const fail = (e: unknown) => o.onError?.(e instanceof Error ? e : new Error(String(e)));
    if (o.locale && changed(0, o.locale)) inst.setLocale(o.locale).catch(fail);
    if (o.theme && changed(1, o.theme)) inst.setTheme(o.theme).catch(fail);
    if (o.appearance && changed(2, o.appearance)) inst.setAppearance(o.appearance).catch(fail);
    if (o.layout && changed(3, o.layout)) inst.setLayout(o.layout).catch(fail);
  }, [liveKey, ready]);

  // `design` prop changes after mount.
  const designKey = options.design ? json(options.design) : null;
  useEffect(() => {
    // Only a change of the prop counts (not the editor becoming ready, not re-renders with the same design).
    if (designKey === propDesign.current) return;
    propDesign.current = designKey;
    const inst = instRef.current;
    if (!inst || designKey === null || designKey === lastEmitted.current) return;
    lastEmitted.current = designKey;
    if (isDev()) {
      const now = Date.now();
      reloads.current = [...reloads.current.filter((t) => now - t < LOOP_WINDOW_MS), now];
      if (reloads.current.length > LOOP_LIMIT) {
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


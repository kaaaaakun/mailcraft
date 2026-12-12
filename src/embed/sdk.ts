/**
 * Unlayer-style embed SDK: `mailcraft.init({ id | container, ... })` / `createMailcraft(...)`.
 * A thin adapter over `createEditor` (inline) or over the postMessage protocol (iframe). See docs/EMBEDDING.md.
 */
import type { BlockRegistry } from '../core/blocks/custom-types.js';
import type { Design, Row } from '../core/types.js';
import type { EditorPattern } from '../editor/patterns.js';
import type { EditorTemplate } from '../editor/gallery.js';
import { createBackend, type BackendMethod } from './backend.js';
import { Emitter } from './emitter.js';
import { assertDesignInput, MailcraftError } from './errors.js';
import { createIframeTransport, type Transport } from './host.js';
import { createPreviewOverlay } from './preview.js';
import { sanitizeStoredDesign, type SaveState, type SaveStatus } from '../editor/revisions.js';
import type { SendTestOptions } from '../editor/send-test.js';
import type {
  ExportHtmlOptions, ExportHtmlResult, LoadDesignResult, MailcraftCallbackMap, MailcraftEventMap,
  AuditResult, MailcraftInitOptions, MailcraftInstance, MailcraftSerializableOptions, PreviewDevice,
} from './types.js';

const readAsDataUrl = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => { if (typeof r.result === 'string') res(r.result); else rej(new Error('mailcraft: could not read the file')); };
    r.onerror = () => { rej(r.error ?? new Error('mailcraft: could not read the file')); };
    r.readAsDataURL(f);
  });

function pickSerializable(o: MailcraftSerializableOptions): MailcraftSerializableOptions {
  const out: MailcraftSerializableOptions = {};
  for (const k of ['design', 'locale', 'messages', 'theme', 'appearance', 'layout', 'updateDebounceMs', 'maxImageBytes', 'statusBar', 'mergeTags', 'mergeTagSyntax', 'displayConditions', 'imageEditor', 'fontHosts', 'specialLinks', 'locking', 'styleVariations'] as const) {
    if (o[k] !== undefined) (out as Record<string, unknown>)[k] = o[k];
  }
  if (Array.isArray(o.templates)) out.templates = templatesToData(o.templates, o.locale);
  if (Array.isArray(o.patterns)) out.patterns = patternsToData(o.patterns, o.locale);
  return out;
}

/** A copy of a tag list (untyped input: kept only when it is an array; the frame validates the items). */
const stringsOf = (v: unknown): string[] | undefined => (Array.isArray(v) ? (v as unknown[]).map((x) => x as string) : undefined);

/** Patterns as plain data (`create()` called once with `locale`), so they cross postMessage; failing ones are left out. */
export function patternsToData(list: readonly EditorPattern[], locale = typeof navigator !== 'undefined' ? navigator.language : 'en'): EditorPattern[] {
  const out: EditorPattern[] = [];
  for (const p of list) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers: checked at runtime
    if (!p || typeof p !== 'object') continue;
    let rows: Row[] | undefined;
    try { rows = typeof p.create === 'function' ? p.create({ locale }) : p.rows; } catch { continue; }
    if (!Array.isArray(rows)) continue;
    const pick = (v: unknown) => (typeof v === 'string' ? v : v && typeof v === 'object' ? { ...(v as Record<string, string>) } : undefined);
    // (a missing name is left for the frame's own pattern validation to reject, as before)
    out.push({ id: p.id, name: pick(p.name) as EditorPattern['name'], description: pick(p.description), category: p.category, tags: stringsOf(p.tags), rows });
  }
  return out;
}

/** Templates as plain data (no functions), so they cross postMessage; a template whose `create()` throws is left out. */
export function templatesToData(list: readonly EditorTemplate[], locale = typeof navigator !== 'undefined' ? navigator.language : 'en'): EditorTemplate[] {
  const out: EditorTemplate[] = [];
  for (const t of list) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers: checked at runtime
    if (!t || typeof t !== 'object') continue;
    let design: Design | undefined;
    try { design = typeof t.create === 'function' ? t.create({ locale }) : t.design; } catch { continue; }
    if (!design) continue;
    const pick = (v: unknown) => (typeof v === 'string' ? v : v && typeof v === 'object' ? { ...(v as Record<string, string>) } : undefined);
    // (a missing name is left for the frame's own template validation to reject, as before)
    out.push({ id: t.id, name: pick(t.name) as EditorTemplate['name'], description: pick(t.description), category: t.category, tags: stringsOf(t.tags), design });
  }
  return out;
}

function resolveContainer(opts: MailcraftInitOptions): HTMLElement {
  if (opts.container) return opts.container;
  const id = typeof opts.id === 'string' ? opts.id.replace(/^#/, '') : '';
  const el = id ? document.getElementById(id) : null;
  if (!el) throw new Error(`mailcraft: container ${id ? `#${id}` : ''} not found (pass \`id\` or \`container\`)`);
  return el;
}

/** Run an Unlayer-style or promise-style image callback and normalize its result to a URL. */
export function runImageCallback(fn: MailcraftCallbackMap['image'], file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const accept = (v: unknown) => {
      const url = typeof v === 'string' ? v : (typeof v === 'object' && v !== null && typeof (v as { url?: unknown }).url === 'string' ? (v as { url: string }).url : '');
      if (url) resolve(url); else reject(new Error('image callback returned no url'));
    };
    try {
      const ret = fn({ file, attachments: [file] }, (r) => {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers: checked at runtime
        if (r && (r.progress === undefined || r.progress >= 100)) accept(r);
      });
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers: checked at runtime
      if (ret !== undefined && ret !== null) Promise.resolve(ret).then(accept, (e: unknown) => {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the host callback's own rejection value, passed through
        reject(e);
      });
    } catch (e) {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- what the host callback threw, passed through
      reject(e);
    }
  });
}

const SAVE_STATUSES: readonly SaveStatus[] = ['idle', 'pending', 'saving', 'saved', 'error'];
/** A save id from the frame (`AutosaveMeta.id` shape, as the host's `autosave:save` handler accepts). */
const SAVE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function createMailcraft(opts: MailcraftInitOptions): MailcraftInstance {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers: checked at runtime
  if (!opts || typeof opts !== 'object') throw new TypeError('mailcraft.init: options object required');
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers: checked at runtime
  if (opts.displayMode !== undefined && opts.displayMode !== 'email') throw new Error(`mailcraft: displayMode "${String(opts.displayMode)}" is not supported (only "email")`);
  if (opts.design !== undefined) assertDesignInput(opts.design);
  const container = resolveContainer(opts);
  const events = new Emitter<MailcraftEventMap>();
  /** `opts.sendTest` with `test:sent` fired after each send (in both modes: the host page's own `send` is wrapped). */
  const hostSendTest = opts.sendTest;
  const sendTest: SendTestOptions | undefined = hostSendTest && {
    ...hostSendTest,
    send: async (req) => {
      const r: unknown = await hostSendTest.send(req);
      if (!destroyed) events.emit('test:sent', { to: [...req.to], subject: req.subject, sampleData: req.sampleData, idempotencyKey: req.idempotencyKey });
      return r;
    },
  };
  const callbacks: Partial<MailcraftCallbackMap> = {};
  const preview = createPreviewOverlay(container);
  const init = pickSerializable(opts);
  let locale = init.locale;
  let isReady = false;
  let destroyed = false;

  const uploadImage = (file: File): Promise<string> => {
    if (callbacks.image) return runImageCallback(callbacks.image, file);
    if (opts.imageUploader) return opts.imageUploader(file);
    return readAsDataUrl(file);
  };
  let saveStatus: SaveStatus = 'idle';
  let draftPending = false;
  /** The latest design the frame reported (`design:updated` / `design:loaded`), for the host-side unload save. */
  let lastDesign: unknown = null;
  /** The frame's save id for `lastDesign` (`design:updated`), reused by the host-side unload save (dedupable). */
  let lastSaveId: string | null = null;
  const emit = <K extends keyof MailcraftEventMap>(e: K, d: MailcraftEventMap[K]) => {
    if (destroyed) return;
    if (e === 'save:status') {
      // (from the frame: untrusted shape) only a known status and a finite time are passed on
      const raw = d as Partial<SaveState>;
      const status = SAVE_STATUSES.find((x) => x === raw.status);
      if (!status) return;
      const s: SaveState = { status, savedAt: typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : null, ...(raw.draftPending === true ? { draftPending: true } : {}) };
      saveStatus = s.status;
      draftPending = s.draftPending === true;
      try { opts.autosave?.onStatus?.(s); } catch { /* host callback */ }
      events.emit('save:status', s);
      return;
    }
    if (e === 'design:updated' || e === 'design:loaded') {
      const { saveId, ...rest } = d as { design?: unknown; saveId?: unknown };
      lastDesign = rest.design;
      lastSaveId = e === 'design:updated' && typeof saveId === 'string' && SAVE_ID_RE.test(saveId) ? saveId : null;
      events.emit(e, rest as MailcraftEventMap[K]);
      return;
    }
    events.emit(e, d);
  };
  // iframe mode: the frame cannot hold the host page's unload, so `warnUnsaved` is handled here, from `save:status`.
  const onBeforeUnload = (ev: BeforeUnloadEvent) => {
    if (saveStatus !== 'pending' && saveStatus !== 'saving' && saveStatus !== 'error') return;
    ev.preventDefault();
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- still required by Safari < 17 and older Chromium to show the prompt
    ev.returnValue = '';
  };
  const warnHere = opts.isolation === 'iframe' && opts.autosave?.warnUnsaved === true && typeof window !== 'undefined';
  if (warnHere) window.addEventListener('beforeunload', onBeforeUnload);
  // iframe mode: the frame's own unload save goes over postMessage and may not arrive. The host page saves the latest
  // design the frame reported (at most `updateDebounceMs` old) itself, synchronously in its own `pagehide`.
  const onHostPageHide = () => {
    if (saveStatus !== 'pending' && saveStatus !== 'saving' && saveStatus !== 'error') return;
    const design = sanitizeStoredDesign(lastDesign);
    if (!design || !opts.autosave) return;
    const time = Date.now();
    try {
      void Promise.resolve(opts.autosave.save(design, { reason: 'hidden', time, id: lastSaveId ?? `host-${time.toString(36)}`, ...(draftPending ? { draftPending: true } : {}) })).catch(() => { /* page is going away */ });
    } catch { /* page is going away */ }
  };
  const flushHere = opts.isolation === 'iframe' && !!opts.autosave && typeof window !== 'undefined';
  if (flushHere) window.addEventListener('pagehide', onHostPageHide);

  let transport: Transport;
  let iframe: HTMLIFrameElement | null = null;
  let ready: Promise<void>;
  if (opts.isolation === 'iframe') {
    const t = createIframeTransport(container, opts, init, { onEvent: emit, uploadImage, media: opts.media, sections: opts.sections, onSelectImage: opts.onSelectImage, autosave: opts.autosave, revisions: opts.revisions, sendTest });
    transport = t;
    iframe = t.iframe;
    ready = t.ready.then((r) => {
      isReady = true;
      emit('editor:ready', {});
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the frame's answer: checked at runtime
      const initial = r && typeof r === 'object' ? r.initial : null;
      if (initial) emit('design:loaded', initial);
    });
  } else {
    const backend = createBackend(container, init, { emit, uploadImage, media: opts.media, sections: opts.sections, onSelectImage: opts.onSelectImage, blocks: (opts as { blocks?: BlockRegistry }).blocks, autosave: opts.autosave, revisions: opts.revisions, sendTest });
    transport = {
      request: (method, params = {}) => {
        if (destroyed) return Promise.reject(new MailcraftError('destroyed', 'mailcraft: instance destroyed'));
        const h = backend.handlers[method as BackendMethod];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- `method` is any string (the cast only names the lookup)
        if (!h) return Promise.reject(new Error(`unknown method ${method}`));
        // run the handler now (like the old async function): a load / emit happens before the caller's next line
        try { return Promise.resolve(h(params)); } catch (e) { return Promise.reject(e); } // eslint-disable-line @typescript-eslint/prefer-promise-reject-errors -- rethrow what the handler threw, as is
      },
      destroy: () => backend.destroy(),
    };
    // Deferred so that listeners registered right after `init()` still receive the events.
    ready = Promise.resolve().then(() => {
      if (destroyed) throw new MailcraftError('destroyed', 'mailcraft: destroyed before the editor was ready');
      isReady = true;
      emit('editor:ready', {});
      if (backend.initial) emit('design:loaded', backend.initial);
    });
  }
  ready.catch((e: unknown) => emit('error', { message: e instanceof Error ? e.message : String(e) }));

  const call = <T>(method: string, params?: Record<string, unknown>) => transport.request(method, params) as Promise<T>;

  const instance: MailcraftInstance = {
    ready,
    isolation: opts.isolation === 'iframe' ? 'iframe' : 'none',
    iframe,

    loadDesign: (design) => call<LoadDesignResult>('loadDesign', { design }),
    saveDesign: async (cb) => {
      const d = await call<Design>('saveDesign');
      cb?.(d);
      return d;
    },
    exportHtml: (async (a?: ((d: ExportHtmlResult) => void) | ExportHtmlOptions, b?: ExportHtmlOptions) => {
      const cb = typeof a === 'function' ? a : undefined;
      const o = (typeof a === 'function' ? b : a) ?? {};
      const result = await call<ExportHtmlResult>('exportHtml', { opts: { title: o.title, trustedHtml: o.trustedHtml } });
      emit('html:exported', result);
      cb?.(result);
      return result;
    }),
    undo: () => call<undefined>('undo'),
    redo: () => call<undefined>('redo'),
    getHistory: () => call('getHistory'),
    goToHistory: (index) => call<undefined>('goToHistory', { index }),

    setLocale: async (code) => { await call('setLocale', { locale: code }); locale = code; },
    setTheme: (theme) => call<undefined>('setTheme', { theme }),
    setAppearance: (appearance) => call<undefined>('setAppearance', { appearance }),
    setLayout: (layout) => call<undefined>('setLayout', { layout }),
    setOptions: async (o) => {
      const params: Record<string, unknown> = {};
      // `undefined` cannot cross postMessage as a present key: sent as null (= restore the default)
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers may pass nothing
      for (const k of ['statusBar', 'messages', 'maxImageBytes', 'updateDebounceMs'] as const) if (o && k in o) params[k] = o[k] ?? null;
      await call('setOptions', params);
      // the host side keeps what it uses itself: the preview's dictionaries, the iframe upload limit
      if ('messages' in params) init.messages = o.messages;
      if ('maxImageBytes' in params) init.maxImageBytes = o.maxImageBytes;
    },
    getLayout: () => call('getLayout'),
    setMergeTags: (mergeTags, syntax) => call<undefined>('setMergeTags', { mergeTags, ...(syntax !== undefined ? { syntax } : {}) }),
    openTemplateGallery: () => call<undefined>('openTemplateGallery'),
    openRevisions: async () => { await call('openRevisions'); },
    saveNow: async () => { await call('saveNow'); },
    openSendTest: async () => { await call('openSendTest'); },
    audit: (o) => call<AuditResult>('audit', { opts: o ? { subject: o.subject, locale: o.locale, disable: o.disable, placeholders: o.placeholders } : {} }),

    showPreview: async (arg) => {
      const device: PreviewDevice = (typeof arg === 'string' ? arg : arg?.device) === 'mobile' ? 'mobile' : 'desktop';
      const { html } = await call<ExportHtmlResult>('exportHtml', { opts: {} });
      if (!destroyed) preview.show(html, device, locale, init.messages);
    },
    hidePreview: () => preview.hide(),

    on: (event, fn) => {
      const off = events.on(event, fn);
      if (event === 'editor:ready' && isReady) queueMicrotask(() => { if (!destroyed) (fn as (d: object) => void)({}); });
      return off;
    },
    off: (event, fn) => events.off(event, fn),
    addEventListener: (event, fn) => { instance.on(event, fn); },
    removeEventListener: (event, fn) => events.off(event, fn),

    registerCallback: (name, fn) => {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- untyped JS callers: checked at runtime
      if (name !== 'image') throw new Error(`mailcraft: unsupported callback "${String(name)}"`);
      if (typeof fn !== 'function') throw new TypeError('mailcraft: callback must be a function');
      callbacks[name] = fn;
    },
    unregisterCallback: (name) => { Reflect.deleteProperty(callbacks, name); },

    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (warnHere) window.removeEventListener('beforeunload', onBeforeUnload);
      if (flushHere) window.removeEventListener('pagehide', onHostPageHide);
      preview.destroy();
      transport.destroy();
      events.clear();
    },
  };
  return instance;
}

/** Unlayer-style alias: `mailcraft.init({ id: 'editor', ... })`. Unlike Unlayer it returns the instance (no global singleton). */
export const init = createMailcraft;

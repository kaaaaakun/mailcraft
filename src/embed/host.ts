/**
 * Host-side client for `isolation: 'iframe'`: creates the iframe, performs the handshake and turns instance calls
 * into protocol requests. See protocol.ts for the message format and docs/EMBEDDING.md for the sequence diagram.
 */
import type { Design } from '../core/types.js';
import type { ValidationError } from '../core/validate.js';
import { FRAME_EVENTS, FRAME_NAME_PREFIX, HOST_METHODS } from './frame.js';
import { Peer, randomId, TimeoutError } from './protocol.js';
import { MailcraftError } from './errors.js';
import { formatBytes, imageTypeOf, IMAGE_TYPES, resolveMaxBytes } from '../editor/upload.js';
import type { MailcraftEventMap, MailcraftIframeOptions, MailcraftSerializableOptions } from './types.js';
import type { MediaAdapter } from '../editor/media.js';
import { createMediaHost, mediaCaps } from './media-proxy.js';
import type { SectionsAdapter } from '../editor/sections.js';
import { createSectionsHost, sectionsCaps } from './sections-proxy.js';
import { createSelectHost } from './select-proxy.js';
import type { SelectImageHook } from '../editor/select-image.js';
import type { AutosaveOptions, RevisionsAdapter } from '../editor/revisions.js';
import { autosaveCaps, createRevisionsHost, revisionsCaps } from './revisions-proxy.js';
import type { SendTestOptions } from '../editor/send-test.js';
import { createSendTestHost, sendTestCaps } from './send-test-proxy.js';

export interface Transport {
  request(method: string, params?: Record<string, unknown>): Promise<unknown>;
  destroy(): void;
}

export interface IframeTransport extends Transport {
  iframe: HTMLIFrameElement;
  /** Resolves with the initial design announcement once the frame has mounted the editor. */
  ready: Promise<{ initial: { design: Design; warnings: ValidationError[] } | null }>;
}

export interface IframeHooks {
  onEvent<K extends keyof MailcraftEventMap>(event: K, data: MailcraftEventMap[K]): void;
  uploadImage(file: File): Promise<string>;
  /** The host's Media Library adapter: the frame reaches it through `media:*` requests (media-proxy.ts). */
  media?: MediaAdapter;
  /** The host's saved-sections adapter: the frame reaches it through `sections:*` requests (sections-proxy.ts). */
  sections?: SectionsAdapter;
  /** The host's image picker: the frame asks for it with `image:select` (select-proxy.ts). */
  onSelectImage?: SelectImageHook;
  /** The host's autosave hooks: the frame reaches them through `autosave:*` requests (revisions-proxy.ts). */
  autosave?: AutosaveOptions;
  /** The host's saved-versions adapter: the frame reaches it through `revisions:*` requests (revisions-proxy.ts). */
  revisions?: RevisionsAdapter;
  /** The host's "Send test" hooks: the frame reaches them through `sendTest:*` requests (send-test-proxy.ts). */
  sendTest?: SendTestOptions;
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** JSON that is safe inside an inline <script>. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

/** Resolve against the page and allow only http(s) (also for `scriptUrl` / `styleUrl`). */
export function httpUrl(u: string, name: string): URL {
  let url: URL;
  try { url = new URL(u, location.href); } catch { throw new MailcraftError('invalid-options', `${name} is not a valid URL`); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new MailcraftError('invalid-options', `${name} must be http(s)`);
  return url;
}

/**
 * srcdoc page for the `scriptUrl` variant. Same origin as the host; needs inline scripts to be allowed by the host's CSP.
 * NOTE: this isolates CSS / globals only. It is NOT a security boundary (the frame can reach `parent.document`).
 */
export function buildSrcdoc(scriptUrl: string, styleUrl: string | undefined, hostOrigin: string): string {
  const abs = (u: string) => httpUrl(u, 'scriptUrl/styleUrl').href;
  return '<!doctype html><html><head><meta charset="utf-8">'
    + (styleUrl ? `<link rel="stylesheet" href="${attr(abs(styleUrl))}">` : '')
    + `</head><body><script src="${attr(abs(scriptUrl))}"></script>`
    + `<script>(window.mailcraft||window.Mailcraft).startFrame({allowedOrigins:[${scriptJson(hostOrigin)}]});</script></body></html>`;
}

/** Host-side re-check of files the frame asks us to upload (defense in depth: the frame's origin could be compromised). */
export function checkUploadFile(file: unknown, maxBytes: number): File {
  if (typeof Blob === 'undefined' || !(file instanceof Blob)) throw new MailcraftError('invalid-file', 'expected a File');
  const f = file as File;
  const type = typeof f.name === 'string' ? imageTypeOf(f) : (f.type || '').toLowerCase();
  if (!(IMAGE_TYPES as readonly string[]).includes(type)) throw new MailcraftError('invalid-file', `unsupported image type "${type || 'unknown'}" (PNG, JPEG, GIF or WebP)`);
  if (f.size > maxBytes) throw new MailcraftError('invalid-file', `image is larger than ${formatBytes(maxBytes)}`);
  return f;
}

const OPAQUE_HINT = 'the editor frame has an opaque ("null") origin, e.g. `sandbox` without `allow-same-origin`. Opaque origins are not supported: postMessage cannot be addressed to them safely';

export function createIframeTransport(container: HTMLElement, opts: MailcraftIframeOptions, init: MailcraftSerializableOptions, hooks: IframeHooks): IframeTransport {
  if (!opts.frameUrl && !opts.scriptUrl) throw new MailcraftError('invalid-options', "isolation 'iframe' needs `frameUrl` or `scriptUrl`");
  if (opts.frameOrigin === 'null') throw new MailcraftError('opaque-origin', `frameOrigin 'null': ${OPAQUE_HINT}`);
  const sandbox = Object.entries(opts.iframeAttributes ?? {}).find(([k]) => k.toLowerCase() === 'sandbox')?.[1];
  if (typeof sandbox === 'string') {
    const tokens = sandbox.toLowerCase().split(/\s+/);
    if (!tokens.includes('allow-scripts') || !tokens.includes('allow-same-origin')) {
      throw new MailcraftError('opaque-origin', `iframeAttributes.sandbox needs "allow-scripts allow-same-origin": without them ${OPAQUE_HINT}`);
    }
  }
  const channel = randomId().slice(0, 32);
  const iframe = document.createElement('iframe');
  for (const [k, v] of Object.entries(opts.iframeAttributes ?? {})) {
    if (/^(src|srcdoc|name)$/i.test(k) || /^on/i.test(k)) continue; // managed by the SDK / never allow handlers
    iframe.setAttribute(k, v);
  }
  if (!iframe.hasAttribute('title')) iframe.setAttribute('title', 'Mailcraft email editor');
  iframe.name = FRAME_NAME_PREFIX + channel;
  iframe.style.cssText = 'display:block;width:100%;height:100%;border:0;' + (iframe.getAttribute('style') ?? '');

  let expectedOrigin: string;
  if (opts.frameUrl) {
    const url = httpUrl(opts.frameUrl, 'frameUrl');
    expectedOrigin = opts.frameOrigin ?? url.origin;
    iframe.src = url.href;
  } else if (opts.scriptUrl) {
    expectedOrigin = opts.frameOrigin ?? location.origin;
    iframe.srcdoc = buildSrcdoc(opts.scriptUrl, opts.styleUrl, location.origin);
  } else throw new MailcraftError('invalid-options', "isolation 'iframe' needs `frameUrl` or `scriptUrl`"); // (checked above)

  const timeoutMs = opts.timeoutMs ?? 10_000;
  const readyTimeoutMs = opts.readyTimeoutMs ?? 30_000;
  let onHello!: () => void;
  const hello = new Promise<void>((r) => { onHello = r; });
  /** Rejects the startup race: destroy before ready, ready timeout, opaque frame origin. */
  let abort!: (e: Error) => void;
  const aborted = new Promise<never>((_, rej) => { abort = rej; });

  const mediaHost = hooks.media ? createMediaHost(hooks.media, { maxImageBytes: () => resolveMaxBytes(init.maxImageBytes), emit: (event, data) => peer.emit(event, data) }) : null;
  const sectionsHost = hooks.sections ? createSectionsHost(hooks.sections) : null;
  const selectHost = hooks.onSelectImage ? createSelectHost(hooks.onSelectImage, () => iframe) : null;
  const revisionsHost = hooks.autosave || hooks.revisions ? createRevisionsHost(hooks.autosave, hooks.revisions) : null;
  const sendTestHost = hooks.sendTest && typeof hooks.sendTest.send === 'function' ? createSendTestHost(hooks.sendTest) : null;
  const peer: Peer = new Peer({
    channel,
    target: () => iframe.contentWindow,
    origins: expectedOrigin === '*' ? '*' : [expectedOrigin],
    methods: HOST_METHODS,
    events: FRAME_EVENTS,
    timeoutMs,
    onHello: () => onHello(),
    onEvent: (event, data) => {
      if (typeof data !== 'object' || data === null) return;
      hooks.onEvent(event as keyof MailcraftEventMap, data as never);
    },
    onRequest: async (method, params) => {
      if (method === 'callback:image') {
        return { url: await hooks.uploadImage(checkUploadFile(params.file, resolveMaxBytes(init.maxImageBytes))) };
      }
      if (method.startsWith('image:select')) {
        if (!selectHost) throw new Error('no image picker');
        return selectHost.handle(method, params);
      }
      if (method.startsWith('media:')) {
        if (!mediaHost) throw new Error('no media adapter');
        return mediaHost.handle(method, params);
      }
      if (method.startsWith('sections:')) {
        if (!sectionsHost) throw new Error('no sections adapter');
        return sectionsHost.handle(method, params);
      }
      if (method.startsWith('autosave:') || method.startsWith('revisions:')) {
        if (!revisionsHost) throw new Error('no autosave / revisions hooks');
        return revisionsHost.handle(method, params);
      }
      if (method.startsWith('sendTest:')) {
        if (!sendTestHost) throw new Error('no sendTest hooks');
        return sendTestHost.handle(method, params);
      }
      throw new Error(`unknown method ${method}`);
    },
    onInvalid: (reason) => {
      if (reason === 'opaque origin') abort(new MailcraftError('opaque-origin', OPAQUE_HINT));
      hooks.onEvent('error', { message: `mailcraft: ignored message (${reason})` });
    },
  });

  const readyTimer = setTimeout(() => abort(new TimeoutError('ready', readyTimeoutMs)), readyTimeoutMs);
  const ready = Promise.race([
    hello.then(() => peer.request<{ initial: { design: Design; warnings: ValidationError[] } | null }>('init', { options: init, media: mediaCaps(hooks.media), sections: sectionsCaps(hooks.sections), autosave: autosaveCaps(hooks.autosave), revisions: revisionsCaps(hooks.revisions), selectImage: !!hooks.onSelectImage, sendTest: sendTestCaps(hooks.sendTest) }, timeoutMs)),
    aborted,
  ]).finally(() => clearTimeout(readyTimer));
  // A failed start leaves nothing listening: stop handling messages (the iframe stays until destroy()).
  ready.catch(() => peer.close());

  container.replaceChildren(iframe);

  return {
    iframe,
    ready,
    request: (method, params = {}) => ready.then(() => peer.request(method, params, timeoutMs)),
    destroy: () => {
      clearTimeout(readyTimer);
      abort(new MailcraftError('destroyed', 'mailcraft: destroyed before the editor was ready'));
      mediaHost?.destroy();
      sectionsHost?.destroy();
      selectHost?.destroy();
      revisionsHost?.destroy();
      peer.close();
      iframe.remove();
    },
  };
}

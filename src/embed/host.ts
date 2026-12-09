/**
 * Host-side client for `isolation: 'iframe'`: creates the iframe, performs the handshake and turns instance calls
 * into protocol requests. See protocol.ts for the message format and docs/EMBEDDING.md for the sequence diagram.
 */
import type { Design } from '../core/types.js';
import type { ValidationError } from '../core/validate.js';
import { FRAME_EVENTS, FRAME_NAME_PREFIX, HOST_METHODS } from './frame.js';
import { Peer, randomId, TimeoutError } from './protocol.js';
import type { MailcraftEventMap, MailcraftIframeOptions, MailcraftSerializableOptions } from './types.js';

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
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** JSON that is safe inside an inline <script>. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

/** srcdoc page for the `scriptUrl` variant. Same origin as the host; needs inline scripts to be allowed by the host's CSP. */
export function buildSrcdoc(scriptUrl: string, styleUrl: string | undefined, hostOrigin: string): string {
  const abs = (u: string) => new URL(u, location.href).href;
  return '<!doctype html><html><head><meta charset="utf-8">'
    + (styleUrl ? `<link rel="stylesheet" href="${attr(abs(styleUrl))}">` : '')
    + `</head><body><script src="${attr(abs(scriptUrl))}"></script>`
    + `<script>(window.mailcraft||window.Mailcraft).startFrame({allowedOrigins:[${scriptJson(hostOrigin)}]});</script></body></html>`;
}

export function createIframeTransport(container: HTMLElement, opts: MailcraftIframeOptions, init: MailcraftSerializableOptions, hooks: IframeHooks): IframeTransport {
  if (!opts.frameUrl && !opts.scriptUrl) throw new Error("mailcraft: isolation 'iframe' needs `frameUrl` or `scriptUrl`");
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
    const url = new URL(opts.frameUrl, location.href);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('mailcraft: frameUrl must be http(s)');
    expectedOrigin = opts.frameOrigin ?? url.origin;
    iframe.src = url.href;
  } else {
    expectedOrigin = opts.frameOrigin ?? location.origin;
    iframe.srcdoc = buildSrcdoc(opts.scriptUrl!, opts.styleUrl, location.origin);
  }

  const timeoutMs = opts.timeoutMs ?? 10_000;
  const readyTimeoutMs = opts.readyTimeoutMs ?? 30_000;
  let onHello!: () => void;
  const hello = new Promise<void>((r) => { onHello = r; });

  const peer = new Peer({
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
        const file = params.file;
        if (typeof Blob === 'undefined' || !(file instanceof Blob)) throw new Error('expected a File');
        return { url: await hooks.uploadImage(file as File) };
      }
      throw new Error(`unknown method ${method}`);
    },
    onInvalid: (reason) => hooks.onEvent('error', { message: `mailcraft: ignored message (${reason})` }),
  });

  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  const ready = Promise.race([
    hello.then(() => peer.request<{ initial: { design: Design; warnings: ValidationError[] } | null }>('init', { options: init }, timeoutMs)),
    new Promise<never>((_, rej) => { readyTimer = setTimeout(() => rej(new TimeoutError('ready', readyTimeoutMs)), readyTimeoutMs); }),
  ]).finally(() => clearTimeout(readyTimer));
  ready.catch(() => { /* surfaced through instance.ready */ });

  container.replaceChildren(iframe);

  return {
    iframe,
    ready,
    request: (method, params = {}) => ready.then(() => peer.request(method, params, timeoutMs)),
    destroy: () => {
      clearTimeout(readyTimer);
      peer.close();
      iframe.remove();
    },
  };
}

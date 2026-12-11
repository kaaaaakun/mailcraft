/**
 * Iframe-side bootstrap for `isolation: 'iframe'`. Call `startFrame` in the page the host loads as `frameUrl`
 * (see examples/embed-frame.html). It announces itself with `hello`, waits for the host's `init`, mounts the editor
 * and then serves requests / forwards events. See docs/EMBEDDING.md for the sequence.
 */
import { BACKEND_METHODS, createBackend, type Backend, type BackendMethod } from './backend.js';
import { isChannelId, Peer } from './protocol.js';
import { MailcraftError } from './errors.js';
import { createMediaProxy, MEDIA_FRAME_EVENTS, MEDIA_HOST_METHODS } from './media-proxy.js';
import { createSectionsProxy, SECTIONS_HOST_METHODS } from './sections-proxy.js';
import { createSelectProxy, SELECT_HOST_METHODS } from './select-proxy.js';
import { createAutosaveProxy, createRevisionsProxy, REVISIONS_HOST_METHODS } from './revisions-proxy.js';
import { createSendTestProxy, SEND_TEST_HOST_METHODS } from './send-test-proxy.js';
import type { MailcraftSerializableOptions } from './types.js';
import type { BlockRegistry } from '../core/blocks/custom-types.js';

export const FRAME_NAME_PREFIX = 'mailcraft:';
/** Requests the host may send to the frame. */
export const FRAME_METHODS = ['init', 'destroy', ...BACKEND_METHODS] as const;
/** Requests the frame may send to the host. */
export const HOST_METHODS = ['callback:image', ...MEDIA_HOST_METHODS, ...SECTIONS_HOST_METHODS, ...REVISIONS_HOST_METHODS, ...SELECT_HOST_METHODS, ...SEND_TEST_HOST_METHODS] as const;
/** Events the frame may send to the host. */
export const FRAME_EVENTS = ['design:loaded', 'design:updated', 'layout:changed', 'history:changed', 'save:status'] as const;

export interface StartFrameOptions {
  /**
   * Origins of host pages allowed to drive this editor, e.g. `['https://app.example.com']`.
   * Required. `'*'` accepts any embedding page and is an explicit, documented opt-in (anyone could then read designs).
   */
  allowedOrigins: string[] | '*';
  /** Where to mount. Default: `document.body` (made full-height). */
  container?: HTMLElement;
  /** Channel id. Default: read from `window.name` (`mailcraft:<id>`), which the host sets on the iframe. */
  channel?: string;
  /** Timeout for requests to the host (image upload). Default 120000. */
  timeoutMs?: number;
  /**
   * Custom blocks (`defineBlocks`, docs/PLUGINS.md), registered here because plugin code cannot cross postMessage. The
   * host's exportHtml / audit then include them; the host needs no plugin code (only the design JSON travels).
   */
  blocks?: BlockRegistry;
}

export interface FrameHandle {
  /** Resolves once the host's `init` has mounted the editor. */
  readonly ready: Promise<void>;
  destroy(): void;
}

const normOrigin = (o: string): string => { try { return new URL(o).origin; } catch { return o; } };

export function startFrame(opts: StartFrameOptions): FrameHandle {
  if (typeof window === 'undefined' || window.parent === window) throw new Error('mailcraft.startFrame must run inside an iframe');
  const origins = opts.allowedOrigins === '*' ? '*' : (Array.isArray(opts.allowedOrigins) ? opts.allowedOrigins.map(normOrigin) : []);
  if (origins !== '*' && origins.length === 0) throw new MailcraftError('invalid-options', 'mailcraft.startFrame: allowedOrigins is required');
  if (origins !== '*' && origins.includes('null')) throw new MailcraftError('opaque-origin', "mailcraft.startFrame: 'null' (opaque origin) cannot be allowed; list real host origins");
  if (window.origin === 'null') {
    throw new MailcraftError('opaque-origin', 'mailcraft.startFrame: this frame has an opaque origin (sandbox without allow-same-origin?); add "allow-scripts allow-same-origin" to the iframe sandbox');
  }
  const channel = opts.channel ?? (window.name.startsWith(FRAME_NAME_PREFIX) ? window.name.slice(FRAME_NAME_PREFIX.length) : '');
  if (!isChannelId(channel)) throw new Error('mailcraft.startFrame: missing or invalid channel id');

  let container = opts.container;
  if (!container) {
    document.documentElement.style.height = '100%';
    document.body.style.cssText += ';margin:0;height:100%';
    container = document.body;
  }
  let backend: Backend | null = null;
  let media: ReturnType<typeof createMediaProxy> | null = null;
  let resolveReady!: () => void;
  const ready = new Promise<void>((r) => { resolveReady = r; });

  const peer: Peer = new Peer({
    channel,
    target: () => window.parent,
    origins,
    methods: FRAME_METHODS,
    events: MEDIA_FRAME_EVENTS,
    onEvent: (event, data) => { if (event === 'media:progress') media?.onProgress(data); },
    timeoutMs: opts.timeoutMs ?? 120_000,
    onRequest: (method, params) => {
      if (method === 'init') {
        if (backend) throw new Error('already initialized');
        const options = (typeof params.options === 'object' && params.options !== null ? params.options : {}) as MailcraftSerializableOptions;
        // The host has a MediaAdapter: the editor gets a proxy to it (only the capabilities the host announced).
        const caps = typeof params.media === 'object' && params.media !== null ? params.media as Record<string, unknown> : null;
        media = caps ? createMediaProxy(peer, { delete: caps.delete === true, update: caps.update === true }) : null;
        // Same for saved sections (sections-proxy.ts).
        const sc = typeof params.sections === 'object' && params.sections !== null ? params.sections as Record<string, unknown> : null;
        const sections = sc ? createSectionsProxy(peer, { delete: sc.delete === true, rename: sc.rename === true }) : undefined;
        // Autosave hooks and saved versions (revisions-proxy.ts): only flags / numbers crossed, the functions stay in the host.
        const obj = (v: unknown) => (typeof v === 'object' && v !== null ? v as Record<string, unknown> : null);
        const ac = obj(params.autosave);
        const autosave = ac ? createAutosaveProxy(peer, { recover: ac.recover === true, discard: ac.discard === true, ...(typeof ac.debounceMs === 'number' ? { debounceMs: ac.debounceMs } : {}) }) : undefined;
        const rc = obj(params.revisions);
        const revisions = rc ? createRevisionsProxy(peer, { save: rc.save === true, delete: rc.delete === true }) : undefined;
        // "Send test" (send-test-proxy.ts): only the allowed domains and the cap crossed; `send` stays in the host.
        const st = typeof params.sendTest === 'object' && params.sendTest !== null ? params.sendTest as Record<string, unknown> : null;
        const sendTest = st ? createSendTestProxy(peer, {
          allowedRecipients: Array.isArray(st.allowedRecipients) ? st.allowedRecipients.filter((x): x is string => typeof x === 'string') : [],
          maxRecipients: typeof st.maxRecipients === 'number' ? st.maxRecipients : 5,
        }) : undefined;
        backend = createBackend(container, options, {
          emit: (event, data) => peer.emit(event, data),
          blocks: opts.blocks,
          media: media?.adapter,
          sections,
          // the host has an onSelectImage picker: ask it over postMessage
          ...(params.selectImage === true ? { onSelectImage: createSelectProxy(peer) } : {}),
          autosave,
          revisions,
          sendTest,
          uploadImage: async (file) => {
            const res = await peer.request<{ url?: unknown }>('callback:image', { file });
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the other side's answer is untrusted: checked at runtime
            if (!res || typeof res.url !== 'string') throw new Error('image callback returned no url');
            return res.url;
          },
        });
        resolveReady();
        return { initial: backend.initial };
      }
      if (method === 'destroy') { handle.destroy(); return { ok: true }; }
      if (!backend) throw new Error('not initialized');
      return backend.handlers[method as BackendMethod](params);
    },
  });

  // Before the handshake we do not know which allowed origin embeds us; post to each (non-matching ones are dropped by the browser).
  if (origins === '*') peer.hello('*');
  else for (const o of origins) peer.hello(o);

  const handle: FrameHandle = {
    ready,
    destroy: () => { backend?.destroy(); backend = null; setTimeout(() => peer.close(), 0); /* let the destroy response go out */ },
  };
  return handle;
}

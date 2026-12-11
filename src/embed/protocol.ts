/**
 * Versioned postMessage protocol between the host page (host.ts) and the editor frame (frame.ts).
 *
 * Every message is a plain object `{ mailcraft: 'mailcraft-embed', v: 1, channel, type, ... }`:
 *   hello  frame -> host   the frame script is loaded and waits for `init`
 *   req    both ways       { id, method, params }      -> answered by exactly one `res` with the same id
 *   res                    { id, ok: true, result } | { id, ok: false, error }
 *   evt    frame -> host   { event, data }
 *
 * Receivers check (1) `event.source` is the expected window, (2) `event.origin` is allowed, (3) the shape below.
 * Nothing in a message is ever evaluated; methods / events are looked up in fixed allow-lists.
 */

import { isErrorCode, MailcraftError, type MailcraftErrorCode } from './errors.js';

export const PROTOCOL = 'mailcraft-embed';
export const PROTOCOL_VERSION = 1;

export type MessageType = 'hello' | 'req' | 'res' | 'evt';

export interface BaseMessage { mailcraft: typeof PROTOCOL; v: number; channel: string; type: MessageType }
export interface HelloMessage extends BaseMessage { type: 'hello' }
export interface RequestMessage extends BaseMessage { type: 'req'; id: string; method: string; params: Record<string, unknown> }
export interface ResponseMessage extends BaseMessage { type: 'res'; id: string; ok: boolean; result?: unknown; error?: string; code?: MailcraftErrorCode }
export interface EventMessage extends BaseMessage { type: 'evt'; event: string; data: unknown }
export type Message = HelloMessage | RequestMessage | ResponseMessage | EventMessage;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_RE = /^[A-Za-z0-9:_-]{1,64}$/;
const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  // Structured clone always creates objects with the receiving realm's Object.prototype.
  return proto === null || proto === Object.prototype;
};

export const isChannelId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);

export function randomId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, '');
  if (c?.getRandomValues) return Array.from(c.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** Does it claim to be one of ours? (Used to decide whether to report a malformed message or silently ignore it.) */
export const looksLikeOurs = (data: unknown): boolean => isPlainObject(data) && data.mailcraft === PROTOCOL;

/**
 * Validate an incoming message. Returns `null` for anything that is not a well-formed message of this protocol version
 * on `channel`. Method / event names are checked against allow-lists by the caller (`Peer`).
 */
export function parseMessage(data: unknown, channel: string): Message | null {
  if (!isPlainObject(data)) return null;
  if (data.mailcraft !== PROTOCOL || data.v !== PROTOCOL_VERSION || data.channel !== channel) return null;
  switch (data.type) {
    case 'hello':
      return { mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel, type: 'hello' };
    case 'req': {
      if (typeof data.id !== 'string' || !ID_RE.test(data.id)) return null;
      if (typeof data.method !== 'string' || !NAME_RE.test(data.method)) return null;
      const params = data.params === undefined ? {} : data.params;
      if (!isPlainObject(params)) return null;
      return { mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel, type: 'req', id: data.id, method: data.method, params };
    }
    case 'res': {
      if (typeof data.id !== 'string' || !ID_RE.test(data.id) || typeof data.ok !== 'boolean') return null;
      if (!data.ok) {
        const res: ResponseMessage = { mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel, type: 'res', id: data.id, ok: false, error: typeof data.error === 'string' ? data.error.slice(0, 2000) : 'unknown error' };
        if (isErrorCode(data.code)) res.code = data.code; // optional, unknown codes are dropped
        return res;
      }
      return { mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel, type: 'res', id: data.id, ok: true, result: data.result };
    }
    case 'evt':
      if (typeof data.event !== 'string' || !NAME_RE.test(data.event)) return null;
      return { mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel, type: 'evt', event: data.event, data: data.data };
    default:
      return null;
  }
}

export class TimeoutError extends MailcraftError {
  constructor(method: string, ms: number) { super('timeout', `mailcraft: "${method}" timed out after ${ms}ms`); this.name = 'TimeoutError'; }
}

export interface PeerOptions {
  channel: string;
  /** The window we talk to (iframe.contentWindow on the host, window.parent in the frame). */
  target: () => Window | null;
  /**
   * Origins we accept messages from. `'*'` = any (explicit opt-in, not recommended). The first accepted message
   * locks the peer to that exact origin: from then on we only accept from it and only post to it.
   */
  origins: readonly string[] | '*';
  /** Window to listen on. Default: the global window. */
  listenOn?: Window;
  /** Incoming request methods we answer. Others get an error response. */
  methods: readonly string[];
  /** Incoming event names we accept. Others are dropped (and reported via onInvalid). */
  events?: readonly string[];
  onRequest(method: string, params: Record<string, unknown>): unknown;
  onEvent?(event: string, data: unknown): void;
  onHello?(origin: string): void;
  /** A message that claims to be ours failed validation / came from a wrong origin. */
  onInvalid?(reason: string, ev: MessageEvent): void;
  timeoutMs: number;
}

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

/** One end of the protocol: request/response with ids and timeouts, events, strict origin/source checks. */
export class Peer {
  private pending = new Map<string, Pending>();
  private locked: string | null = null;
  private closed = false;
  private readonly win: Window;

  constructor(private opts: PeerOptions) {
    this.win = opts.listenOn ?? window;
    this.win.addEventListener('message', this.onMessage);
  }

  /** The origin of the other side once a valid message has been received, else `null`. */
  get origin(): string | null { return this.locked; }

  private originAllowed(origin: string): boolean {
    if (origin === 'null') return false; // opaque origins cannot be addressed by postMessage; never lock to them
    if (this.locked !== null) return origin === this.locked;
    return this.opts.origins === '*' || this.opts.origins.includes(origin);
  }

  private send(msg: Record<string, unknown>, targetOrigin: string): void {
    const t = this.opts.target();
    if (!t || this.closed) return;
    t.postMessage({ mailcraft: PROTOCOL, v: PROTOCOL_VERSION, channel: this.opts.channel, ...msg }, targetOrigin);
  }

  private post(msg: Record<string, unknown>): void {
    if (this.locked === null) throw new Error('mailcraft: not connected yet');
    this.send(msg, this.locked);
  }

  /** Announce ourselves. Before the handshake the other side's origin is unknown, so the caller names the target. */
  hello(targetOrigin: string): void { this.send({ type: 'hello' }, targetOrigin); }

  emit(event: string, data: unknown): void { if (this.locked !== null) this.post({ type: 'evt', event, data }); }

  request<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = this.opts.timeoutMs): Promise<T> {
    if (this.closed) return Promise.reject(new MailcraftError('destroyed', 'mailcraft: connection closed'));
    const id = randomId().slice(0, 32);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new TimeoutError(method, timeoutMs)); }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      try { this.post({ type: 'req', id, method, params }); } catch (e) {
        clearTimeout(timer); this.pending.delete(id); reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  private respond(id: string, run: () => unknown): void {
    Promise.resolve()
      .then(run)
      .then(
        (result) => {
          try { this.post({ type: 'res', id, ok: true, result }); } catch (e) { this.post({ type: 'res', id, ok: false, error: `result not transferable: ${e instanceof Error ? e.message : String(e)}` }); }
        },
        (e: unknown) => {
          const code = e instanceof MailcraftError ? e.code : undefined;
          this.post({ type: 'res', id, ok: false, error: e instanceof Error ? e.message : String(e), ...(code ? { code } : {}) });
        },
      )
      .catch(() => { /* peer gone */ });
  }

  private onMessage = (ev: MessageEvent): void => {
    if (this.closed) return;
    const target = this.opts.target();
    if (!target || ev.source !== target) return; // not from our peer window: not ours to judge
    if (!this.originAllowed(ev.origin)) {
      if (looksLikeOurs(ev.data)) this.opts.onInvalid?.(ev.origin === 'null' ? 'opaque origin' : `unexpected origin ${ev.origin}`, ev);
      return;
    }
    const msg = parseMessage(ev.data, this.opts.channel);
    if (!msg) {
      if (looksLikeOurs(ev.data)) this.opts.onInvalid?.('malformed message', ev);
      return;
    }
    this.locked ??= ev.origin;
    if (msg.type === 'hello') { this.opts.onHello?.(ev.origin); return; }
    if (msg.type === 'evt') {
      if (this.opts.events?.includes(msg.event)) this.opts.onEvent?.(msg.event, msg.data);
      else this.opts.onInvalid?.(`unknown event ${msg.event}`, ev);
      return;
    }
    if (msg.type === 'res') {
      const p = this.pending.get(msg.id);
      if (!p) return; // late (timed out) or foreign response
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result); else p.reject(msg.code ? new MailcraftError(msg.code, msg.error ?? '') : new Error(msg.error));
      return;
    }
    const { id, method, params } = msg;
    if (!this.opts.methods.includes(method)) { this.respond(id, () => { throw new Error(`unknown method ${method}`); }); return; }
    this.respond(id, () => this.opts.onRequest(method, params));
  };

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.win.removeEventListener('message', this.onMessage);
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new MailcraftError('destroyed', 'mailcraft: connection closed')); }
    this.pending.clear();
  }
}

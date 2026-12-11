/**
 * "Send test" over postMessage (isolation 'iframe'), like sections-proxy.ts: `SendTestOptions` (the host's mail API,
 * defaults, remembering) stays in the host page; the editor frame gets a proxy.
 *
 *   frame (editor)                         host page (SendTestOptions)
 *   defaultRecipients() / subject()  ── req sendTest:defaults ──▶ { to, subject } (cleaned, capped)
 *   send(req)                        ── req sendTest:send {to, subject, html, text, sampleData, idempotencyKey}
 *                                        ─▶ checkSendTestRequest (addresses, allowed domains, cap, sizes) ─▶ send
 *                                        ─▶ rememberRecipients(to)
 *        ◀── res { ok } | { error: code }    (errors cross as a code only)
 *
 * `init` carries only `{ allowedRecipients, maxRecipients }`, so the frame can show the hint and check early; the host
 * checks again. The HTML is produced by the frame: treat it as the email body it is (it goes to the allowed test
 * recipients only).
 */
import {
  checkSendTestRequest, cleanDomains, cleanSubject, maxRecipientsOf, parseRecipients, sendTestErrorCode, SEND_TEST_COOLDOWN_MS, SEND_TEST_ERROR_CODES,
  SendTestError, type SendTestErrorCode, type SendTestOptions,
} from '../editor/send-test.js';
import type { Peer } from './protocol.js';

export const SEND_TEST_HOST_METHODS = ['sendTest:defaults', 'sendTest:send'] as const;
/** The host gives up on a `send` after this long: the frame's request timeout (120 s) + a margin. */
export const SEND_TEST_HOST_DEADLINE_MS = 130_000;
/** After a failed send, another email waits this long (a retry is a click away, a loop is not). */
const SEND_TEST_RETRY_PAUSE_MS = 2_000;
export interface SendTestCaps { allowedRecipients: string[]; maxRecipients: number }

export const sendTestCaps = (o: SendTestOptions | undefined): SendTestCaps | null =>
  (o && typeof o.send === 'function' ? { allowedRecipients: cleanDomains(o.allowedRecipients), maxRecipients: maxRecipientsOf(o) } : null);

/** Host side: serve the frame's `sendTest:*` requests. */
export function createSendTestHost(o: SendTestOptions) {
  const allowed = cleanDomains(o.allowedRecipients);
  const max = maxRecipientsOf(o);
  /** Sends in flight by idempotency key: a repeated request (a retry racing the first) joins it instead of sending twice. */
  const inFlight = new Map<string, Promise<void>>();
  /** Keys already sent (bounded): a late duplicate is answered "ok" without sending again. */
  const done: string[] = [];
  let cooldownUntil = 0;
  /** The key of the last failed send: its retry is not held by the pause that follows a failure. */
  let retryKey: string | null = null;
  async function handle(method: string, p: Record<string, unknown>): Promise<unknown> {
    if (method === 'sendTest:defaults') {
      let to: string[] = [];
      let subject = '';
      try {
        const d = typeof o.defaultRecipients === 'function' ? await o.defaultRecipients() : o.defaultRecipients;
        if (Array.isArray(d)) to = parseRecipients(d.filter((x) => typeof x === 'string').join(',')).valid.slice(0, max);
      } catch { /* none */ }
      try { subject = cleanSubject(typeof o.subject === 'function' ? await o.subject() : o.subject); } catch { /* none */ }
      return { to, subject };
    }
    if (method === 'sendTest:send') {
      try {
        // defense in depth: the frame's origin could be compromised, so recipients, domains and sizes are checked here again
        const req = checkSendTestRequest(p, { allowed, max });
        const key = req.idempotencyKey;
        if (done.includes(key)) return { ok: true };
        let run = inFlight.get(key);
        if (!run) {
          // the same cooldown as the dialog's, here too: a compromised frame cannot loop sends
          // one email at a time: another key in flight, or within the cooldown, is refused (parallel requests included)
          if (inFlight.size || (Date.now() < cooldownUntil && key !== retryKey)) throw new SendTestError('rate_limited');
          // a host `send` that never settles must not block every later send: the slot is given up after the frame's own
          // request timeout (+ a margin), answered "network", and a late settle is ignored
          let timer: ReturnType<typeof setTimeout> | undefined;
          let timedOut = false;
          const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { timedOut = true; reject(new SendTestError('network')); }, SEND_TEST_HOST_DEADLINE_MS); });
          run = Promise.race([(async () => { await o.send(req); })(), deadline]);
          inFlight.set(key, run);
          try {
            await run;
            cooldownUntil = Date.now() + SEND_TEST_COOLDOWN_MS;
            retryKey = null;
            done.push(key);
            if (done.length > 50) done.shift();
            try { o.rememberRecipients?.(req.to); } catch { /* host callback */ }
          } catch (e) {
            // a pause after a failure too (the full cooldown after a timeout: that send may still go out); a retry of the
            // same key is not held (the host's server can drop a duplicate by the key)
            cooldownUntil = Date.now() + (timedOut ? SEND_TEST_COOLDOWN_MS : SEND_TEST_RETRY_PAUSE_MS);
            retryKey = key;
            throw e;
          } finally { clearTimeout(timer); inFlight.delete(key); }
        } else await run;
        return { ok: true };
      } catch (e) { return { error: sendTestErrorCode(e) }; }
    }
    throw new Error(`unknown method ${method}`);
  }
  return { handle };
}

const codeOf = (v: unknown): SendTestErrorCode => ((SEND_TEST_ERROR_CODES as readonly string[]).includes(v as string) ? (v as SendTestErrorCode) : 'failed');

/** Frame side: `SendTestOptions` whose calls go to the host. */
export function createSendTestProxy(peer: Pick<Peer, 'request'>, caps: SendTestCaps): SendTestOptions {
  let defaults: Promise<{ to: string[]; subject: string }> | null = null;
  const getDefaults = () => (defaults ??= peer.request<{ to?: unknown; subject?: unknown } | null>('sendTest:defaults', {}).then(
    (r) => ({ to: Array.isArray(r?.to) ? parseRecipients(r.to.filter((x): x is string => typeof x === 'string').join(',')).valid : [], subject: cleanSubject(r?.subject) }),
    () => ({ to: [], subject: '' }),
  ));
  return {
    send: async (req) => {
      let r: Record<string, unknown> | null;
      try { r = await peer.request<Record<string, unknown> | null>('sendTest:send', { ...req }); } catch (e) {
        throw new SendTestError((e as { code?: string } | null)?.code === 'timeout' ? 'network' : 'failed');
      }
      if (!r || typeof r !== 'object') throw new SendTestError('failed');
      if ('error' in r) throw new SendTestError(codeOf(r.error));
    },
    defaultRecipients: async () => (await getDefaults()).to,
    subject: async () => (await getDefaults()).subject,
    allowedRecipients: cleanDomains(caps.allowedRecipients),
    maxRecipients: caps.maxRecipients,
  };
}

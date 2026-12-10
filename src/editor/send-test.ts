/**
 * "Send test" (ROADMAP 6-4): the host sends; the editor collects recipients and a subject, checks them, renders the email
 * (merge tags replaced by their samples unless turned off) and hands everything to `SendTestOptions.send`.
 *
 *   dialog ─▶ parseRecipients (plain addresses, deduped, ≤ max) ─▶ recipientsAllowed (host's domain list)
 *          ─▶ buildSendTestRequest { to, subject, html, text, sampleData, idempotencyKey } ─▶ options.send(req)
 *
 * Recipients are personal data: the editor keeps the last list only in memory for the session. Hosts that want to
 * remember them pass `defaultRecipients` / `rememberRecipients` (their own storage, per user).
 */

export interface SendTestRequest {
  /** Plain addresses (`a@example.com`), deduplicated, lower-cased domain. */
  to: string[];
  subject: string;
  /** Exported HTML (`renderHtml`), merge tags replaced by their samples when `sampleData` is true. */
  html: string;
  /** Plain-text part (`renderPlainText`), same replacement. */
  text: string;
  /** Whether merge tags were replaced by their sample values. */
  sampleData: boolean;
  /** Unique per send attempt (kept for a retry of the same attempt): let the server drop duplicates. */
  idempotencyKey: string;
}

export interface SendTestOptions {
  /** Send the test email. Throw `new SendTestError(code)` for a translated message (server messages are never shown). */
  send(req: SendTestRequest): unknown; // (may return a promise: the dialog waits for it)
  /** Recipients to start with (e.g. the signed-in user's address). */
  defaultRecipients?: string[] | (() => string[] | Promise<string[]>);
  /** Called after a successful send with the recipients used, if the host wants to remember them (its own storage). */
  rememberRecipients?(to: string[]): void;
  /**
   * Only these domains may receive tests, e.g. `['example.com']` (subdomains included: `mail.example.com`). Checked in
   * the editor and, in iframe mode, again in the host page. Default: any address.
   */
  allowedRecipients?: string[];
  /** Subject to start with (e.g. the campaign's subject field). */
  subject?: string | (() => string | Promise<string>);
  /** At most this many recipients per send (default 5, at most 20). */
  maxRecipients?: number;
}

export const SEND_TEST_ERROR_CODES = ['invalid_recipient', 'not_allowed', 'too_large', 'unauthorized', 'forbidden', 'rate_limited', 'network', 'failed'] as const;
export type SendTestErrorCode = (typeof SEND_TEST_ERROR_CODES)[number];
export class SendTestError extends Error {
  constructor(readonly code: SendTestErrorCode, message?: string) { super(message ?? code); this.name = 'SendTestError'; }
}
export function sendTestErrorCode(e: unknown): SendTestErrorCode {
  const c = (e as { code?: unknown } | null)?.code;
  return (SEND_TEST_ERROR_CODES as readonly string[]).includes(c as string) ? c as SendTestErrorCode : 'failed';
}

export const SEND_TEST_LIMITS = { recipients: 20, rawRecipients: 200, defaultRecipients: 5, address: 254, subject: 250, html: 5_000_000, domains: 50 } as const;
/** After a send, the button waits this long before another send (a double click never sends twice). */
export const SEND_TEST_COOLDOWN_MS = 10_000;

/** A practical address check (not full RFC 5322): one `@`, no spaces / control / quote / angle characters, a dotted domain. */
const ADDR_RE = /^[^\s@"<>(),;:\\[\]\p{Cc}]{1,64}@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;

/** One address, normalized (trimmed, domain lower-cased), or null. */
export function normalizeAddress(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // invisible / bidi format characters (zero-width space, RLO, …) never belong in an address: dropped, so a pasted
  // address that looks right is checked as what it looks like
  const s = v.replace(/\p{Cf}+/gu, '').trim();
  if (!s || s.length > SEND_TEST_LIMITS.address) return null;
  const at = s.lastIndexOf('@');
  if (at <= 0) return null;
  const addr = s.slice(0, at) + '@' + s.slice(at + 1).toLowerCase();
  return ADDR_RE.test(addr) ? addr : null;
}

export const maxRecipientsOf = (o: Pick<SendTestOptions, 'maxRecipients'> | undefined): number => {
  const n = o?.maxRecipients;
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(SEND_TEST_LIMITS.recipients, Math.floor(n))) : SEND_TEST_LIMITS.defaultRecipients;
};

/** Split a typed list (commas, semicolons, spaces, new lines); returns the valid addresses (deduplicated) and the rejected parts. */
export function parseRecipients(input: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const part of input.split(/[\s,;]+/)) {
    if (!part) continue;
    const a = normalizeAddress(part.replace(/^<|>$/g, ''));
    if (!a) { invalid.push(part.slice(0, 80)); continue; }
    if (!valid.some((x) => x.toLowerCase() === a.toLowerCase())) valid.push(a);
  }
  return { valid, invalid };
}

/** Domains as given by the host, cleaned (`@example.com` / `Example.com.` → `example.com`); empty list = no restriction. */
export function cleanDomains(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const d of v.slice(0, SEND_TEST_LIMITS.domains)) {
    if (typeof d !== 'string') continue;
    const s = d.trim().toLowerCase().replace(/^@/, '').replace(/\.$/, '');
    if (/^[a-z0-9.-]{1,253}$/.test(s) && s.includes('.') && !out.includes(s)) out.push(s);
  }
  return out;
}

/** `to` all fall within the allowed domains (or there is no restriction). Returns the addresses that do not. */
export function disallowedRecipients(to: string[], allowed: string[]): string[] {
  if (!allowed.length) return [];
  return to.filter((a) => {
    const dom = a.slice(a.lastIndexOf('@') + 1).toLowerCase();
    return !allowed.some((d) => dom === d || dom.endsWith('.' + d));
  });
}

export const cleanSubject = (v: unknown): string =>
  (typeof v === 'string' ? v.replace(/[\p{Cc}‪-‮⁦-⁩]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, SEND_TEST_LIMITS.subject) : '');

export const newIdempotencyKey = (): string => {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};

/**
 * Validate a request (from the dialog, or arriving from a frame over postMessage): addresses, the domain list, the
 * recipient cap, subject and sizes. Throws `SendTestError` with the reason.
 */
export function checkSendTestRequest(v: unknown, opts: { allowed: string[]; max: number }): SendTestRequest {
  const r = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const rawTo = Array.isArray(r.to) ? r.to : [];
  // deduplicate first, then count: too many recipients is an error, never a silent cut
  if (rawTo.length > SEND_TEST_LIMITS.rawRecipients) throw new SendTestError('invalid_recipient');
  const to: string[] = [];
  for (const x of rawTo) {
    const a = normalizeAddress(x);
    if (!a) throw new SendTestError('invalid_recipient');
    if (!to.some((y) => y.toLowerCase() === a.toLowerCase())) to.push(a);
  }
  if (!to.length || to.length > opts.max) throw new SendTestError('invalid_recipient');
  if (disallowedRecipients(to, opts.allowed).length) throw new SendTestError('not_allowed');
  const html = typeof r.html === 'string' ? r.html : '';
  const text = typeof r.text === 'string' ? r.text : '';
  if (!html || html.length > SEND_TEST_LIMITS.html || text.length > SEND_TEST_LIMITS.html) throw new SendTestError('too_large');
  const key = typeof r.idempotencyKey === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(r.idempotencyKey) ? r.idempotencyKey : newIdempotencyKey();
  return { to, subject: cleanSubject(r.subject), html, text, sampleData: r.sampleData === true, idempotencyKey: key };
}

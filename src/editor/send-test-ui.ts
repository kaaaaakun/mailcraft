import { countAuditIssues, type AuditIssue } from '../core/audit.js';
import type { EditorCtx } from './context.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import {
  checkSendTestRequest, cleanDomains, cleanSubject, disallowedRecipients, maxRecipientsOf, newIdempotencyKey, parseRecipients,
  sendTestErrorCode, SEND_TEST_COOLDOWN_MS, SEND_TEST_LIMITS, type SendTestErrorCode, type SendTestOptions,
} from './send-test.js';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';
const ERR_KEY: Record<SendTestErrorCode, Parameters<EditorCtx['t']>[0]> = {
  invalid_recipient: 'stErrRecipient', not_allowed: 'stErrNotAllowed', too_large: 'stErrTooLarge', unauthorized: 'stErrAuth',
  forbidden: 'stErrAuth', rate_limited: 'stErrRate', network: 'stErrNetwork', failed: 'stErrFailed',
};

/**
 * "Send test" dialog (send-test.ts has the rules). Reuses the saved-sections dialog shell (`.mc-sec-layer` /
 * `.mc-sec-dialog`, a bottom sheet at the sheet breakpoint): modal, inert background, focus trap, Esc.
 *
 *   To  [a@example.com, b@example.com]     ← host defaults / the last list of this session (memory only)
 *   Subject [ … ]
 *   [x] Use sample data for merge tags      (only when some tag has a sample)
 *   Checks: 1 error, 2 warnings  [x] Send anyway   (only with errors; never blocks otherwise)
 *   (Cancel) (Send test)  → Sending… → "Sent to a@…" + 10 s cooldown
 */
export function createSendTestUi(ctx: EditorCtx, deps: {
  announce(msg: string): void;
  sheetBreakpoint(): number;
  samples(): { html(s: string): string; text(s: string): string } | null;
  audit(): AuditIssue[] | null;
  /** The email as exported (the editor's own `exportHtml` options: blocks, merge tag syntax, …) and its plain text. */
  render(): { html: string; text: string };
}) {
  const { t } = ctx;
  const opts = (): SendTestOptions | undefined => ctx.options.sendTest;
  const root = ctx.dom.root;
  /** The last recipients / subject of this session (memory only: addresses are personal data). */
  let lastTo: string[] | null = null;
  let lastSubject: string | null = null;
  let useSamples = true;
  /**
   * The unfinished attempt (same recipients, subject and content): a retry, also after closing and reopening the dialog,
   * keeps its idempotency key so the host can drop a duplicate. Cleared once sent: a later send is a new email.
   */
  let attempt: { key: string; sig: string } | null = null;
  let cooldownUntil = 0;
  let dlg: HTMLElement | null = null;
  let opener: HTMLElement | null = null;
  let inerted: HTMLElement[] = [];
  let sending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  /** (a function: TypeScript would otherwise narrow `dlg` across the awaits in `open`) */
  const isOpen = () => dlg !== null;
  const available = () => typeof opts()?.send === 'function';
  const isSheet = () => { const bp = deps.sheetBreakpoint(); const w = root.clientWidth || window.innerWidth || 0; return bp > 0 && w > 0 && (w <= bp || window.innerWidth <= bp); };
  const onResize = () => dlg?.classList.toggle('mc-sec-sheet', isSheet());
  const onFocusIn = (e: FocusEvent) => {
    if (!dlg) return;
    const tgt = e.target as Node;
    if (root.contains(tgt) && !dlg.contains(tgt)) dlg.querySelector<HTMLElement>('textarea, input')?.focus({ preventScroll: true });
  };

  async function initialRecipients(o: SendTestOptions): Promise<string[]> {
    if (lastTo) return lastTo;
    try {
      const d = typeof o.defaultRecipients === 'function' ? await o.defaultRecipients() : o.defaultRecipients;
      return Array.isArray(d) ? parseRecipients(d.filter((x) => typeof x === 'string').join(',')).valid.slice(0, maxRecipientsOf(o)) : [];
    } catch { return []; }
  }
  async function initialSubject(o: SendTestOptions): Promise<string> {
    if (lastSubject !== null) return lastSubject;
    try { return cleanSubject(typeof o.subject === 'function' ? await o.subject() : o.subject); } catch { return ''; }
  }

  async function open() {
    const o = opts();
    if (!o || !available()) return;
    if (dlg) { dlg.querySelector<HTMLElement>('textarea')?.focus(); return; }
    const act = document.activeElement as HTMLElement | null;
    opener = act && act !== document.body ? act : null;
    const [startTo, startSubject] = await Promise.all([initialRecipients(o), initialSubject(o)]);
    if (isOpen()) return; // opened twice while the defaults loaded
    const uid = `mc-st-${++seq}`;
    const max = maxRecipientsOf(o);
    const allowed = cleanDomains(o.allowedRecipients);
    const samples = deps.samples();
    const issues = deps.audit();
    const counts = issues ? countAuditIssues(issues) : null;

    const to = h('textarea', {
      id: `${uid}-to`, class: 'mc-sec-input mc-st-to', rows: '2', autocomplete: 'email', spellcheck: 'false', inputmode: 'email',
      placeholder: t('stToPh'), 'aria-describedby': `${uid}-to-hint ${uid}-err`, 'data-st': 'to',
    });
    to.value = startTo.join(', ');
    const subject = h('input', { type: 'text', id: `${uid}-subject`, class: 'mc-sec-input', maxlength: String(SEND_TEST_LIMITS.subject), autocomplete: 'off', 'data-st': 'subject' });
    subject.value = startSubject;
    const hint = h('p', { class: 'mc-st-hint', id: `${uid}-to-hint` },
      allowed.length ? t('stToHintDomains', { max, domains: allowed.join(', ') }) : t('stToHint', { max }));
    const samplesBox = samples ? h('input', { type: 'checkbox', 'data-st': 'samples', checked: useSamples }) : null;
    const confirmBox = counts?.error ? h('input', { type: 'checkbox', 'data-st': 'confirm' }) : null;
    const err = h('p', { class: 'mc-sec-err', id: `${uid}-err`, role: 'alert' });
    const status = h('p', { class: 'mc-st-status', role: 'status' });
    const sendLabel = h('span', {}, t('stSend'));
    const sendBtn = h('button', { type: 'submit', class: 'mc-sec-btn mc-sec-primary', 'data-st': 'send' }, icon('send', 16), sendLabel);

    const checksEl = counts && (counts.error || counts.warning)
      ? h('div', { class: 'mc-st-checks', 'data-level': counts.error ? 'error' : 'warning' },
        h('p', { class: 'mc-st-checks-msg' }, t('stChecks', { errors: counts.error, warnings: counts.warning })),
        confirmBox ? h('label', { class: 'mc-st-check' }, confirmBox, h('span', {}, t('stSendAnyway'))) : null)
      : null;

    const syncSend = () => {
      const left = cooldownUntil - Date.now();
      sendBtn.disabled = sending || left > 0;
      if (left > 0 && !sending) {
        clearTimeout(timer);
        timer = setTimeout(syncSend, Math.min(left, 1000));
        sendLabel.textContent = t('stWait', { s: Math.ceil(left / 1000) });
      } else sendLabel.textContent = t(sending ? 'stSending' : 'stSend');
    };

    const form = h('form', {
      class: 'mc-sec-dialog mc-st-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`, novalidate: true,
      'on:submit': (e: Event) => { e.preventDefault(); void submit(); },
      'on:keydown': (e: KeyboardEvent) => {
        e.stopPropagation(); // editor shortcuts never act behind the dialog
        if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); if (!sending) close(); return; }
        if (e.key === 'Enter' && e.target === to && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); return; }
        if (e.key === 'Tab' && dlg) {
          const list = Array.from(dlg.querySelectorAll<HTMLElement>(FOCUSABLE + ', input[type=checkbox]:not(:disabled)'));
          const i = list.indexOf(document.activeElement as HTMLElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1]?.focus(); } else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0]?.focus(); }
        }
      },
    },
    h('div', { class: 'mc-sec-dhead' }, h('h2', { class: 'mc-sec-title', id: `${uid}-title` }, t('stTitle')),
      h('button', { type: 'button', class: 'mc-sec-x', 'aria-label': t('stClose'), title: t('stClose'), 'data-st': 'close', 'on:click': () => { if (!sending) close(); } }, '×')),
    h('div', { class: 'mc-sec-dbody' },
      h('label', { class: 'mc-sec-label', for: `${uid}-to` }, t('stTo')), to, hint,
      h('label', { class: 'mc-sec-label', for: `${uid}-subject` }, t('stSubject')), subject,
      samplesBox ? h('label', { class: 'mc-st-check' }, samplesBox, h('span', {}, t('stSamples'))) : null,
      checksEl, err, status),
    h('div', { class: 'mc-sec-dfoot' },
      h('button', { type: 'button', class: 'mc-sec-btn', 'data-st': 'cancel', 'on:click': () => { if (!sending) close(); } }, t('stCancel')), sendBtn));

    async function submit() {
      if (sending || Date.now() < cooldownUntil) return;
      const o2 = opts();
      if (!o2) return;
      err.textContent = '';
      status.textContent = '';
      const parsed = parseRecipients(to.value);
      const bad = parsed.invalid.length ? parsed.invalid : null;
      const fail = (msg: string, el: HTMLElement) => { err.textContent = msg; el.setAttribute('aria-invalid', 'true'); el.focus(); };
      to.removeAttribute('aria-invalid');
      subject.removeAttribute('aria-invalid');
      if (bad) { fail(t('stErrInvalidList', { list: bad.slice(0, 3).join(', ') }), to); return; }
      if (!parsed.valid.length) { fail(t('stErrNoRecipient'), to); return; }
      if (parsed.valid.length > max) { fail(t('stErrTooMany', { max }), to); return; }
      const outside = disallowedRecipients(parsed.valid, allowed);
      if (outside.length) { fail(t('stErrDomain', { list: outside.slice(0, 3).join(', '), domains: allowed.join(', ') }), to); return; }
      const subj = cleanSubject(subject.value);
      if (!subj) { fail(t('stErrSubject'), subject); return; }
      if (confirmBox && !confirmBox.checked) { err.textContent = t('stErrConfirm'); confirmBox.focus(); return; }

      const sampleData = !!samples && !!samplesBox?.checked;
      useSamples = samplesBox ? samplesBox.checked : useSamples;
      let { html, text } = deps.render();
      if (sampleData) { html = samples.html(html); text = samples.text(text); }
      const sig = JSON.stringify([parsed.valid, subj, sampleData, html, text]);
      if (attempt?.sig !== sig) attempt = { key: newIdempotencyKey(), sig };
      let req;
      try { req = checkSendTestRequest({ to: parsed.valid, subject: subj, html, text, sampleData, idempotencyKey: attempt.key }, { allowed, max }); } catch (e) { err.textContent = t(ERR_KEY[sendTestErrorCode(e)]); return; }

      sending = true;
      syncSend();
      lastTo = req.to;
      lastSubject = subj;
      try {
        await o2.send(req);
        sending = false;
        attempt = null;
        cooldownUntil = Date.now() + SEND_TEST_COOLDOWN_MS;
        try { o2.rememberRecipients?.(req.to); } catch { /* host callback */ }
        const msg = t('stSent', { to: req.to.join(', ') });
        deps.announce(msg);
        if (!dlg) return;
        status.textContent = msg;
        syncSend();
      } catch (e) {
        sending = false;
        if (!dlg) return;
        err.textContent = t(ERR_KEY[sendTestErrorCode(e)]);
        syncSend();
      }
    }

    dlg = h('div', { class: 'mc-sec-layer mc-st-layer' + (isSheet() ? ' mc-sec-sheet' : '') }, h('div', { class: 'mc-sec-backdrop', 'on:click': () => { if (!sending) close(); } }), form);
    inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('mc-live') && !c.inert);
    for (const c of inerted) c.inert = true;
    root.append(dlg);
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('resize', onResize);
    syncSend();
    (startTo.length && !subject.value ? subject : to).focus({ preventScroll: true });
  }

  function close(restoreFocus = true) {
    if (!dlg) return;
    clearTimeout(timer);
    document.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('resize', onResize);
    for (const c of inerted) c.inert = false;
    inerted = [];
    dlg.remove();
    dlg = null;
    sending = false;
    const back = opener?.isConnected ? opener : root.querySelector<HTMLElement>('[data-action="send-test"]') ?? root;
    opener = null;
    if (restoreFocus) back.focus({ preventScroll: true });
  }

  return { available, open, close, isOpen, destroy: () => { close(false); } };
}

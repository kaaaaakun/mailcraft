import { auditDesign, countAuditIssues, type AuditIssue, type AuditOptions, type AuditSeverity } from '../core/audit.js';
import type { Design } from '../core/types.js';
import { findBlock } from '../core/ops.js';
import { h } from './dom.js';
import { itemKey } from './focus.js';
import type { EditorCtx } from './context.js';
import type { MessageKey } from '../i18n/index.js';

/*
 * Pre-send checks in the editor (on top of `auditDesign`, ROADMAP 2-4):
 *   - a small badge over the bottom-right corner of the canvas area with the issue counts (opens the preview's Checks tab)
 *   - the grouped issue list rendered inside the preview dialog's Checks tab (preview.ts)
 *   - "go to": select + scroll to the row / block of an issue
 * Re-runs live (debounced) when the design changes. Every message is plain text and is rendered with textContent only
 * (issue messages can contain user content such as link text and URLs).
 */

/** `EditorOptions.audit`: options for the editor's checks (`false` hides the badge and the Checks tab). */
export interface EditorAuditOptions extends Omit<AuditOptions, 'locale' | 'subject'> {
  /** The subject line to check (it lives outside the editor). A function is called on every run. Omit to skip subject checks. */
  subject?: string | (() => string | undefined);
}

export const AUDIT_DEBOUNCE_MS = 400;
const SEVERITIES: AuditSeverity[] = ['error', 'warning', 'info'];
const SEV_KEY: Record<AuditSeverity, MessageKey> = { error: 'ckError', warning: 'ckWarning', info: 'ckInfo' };
const SEV_ICON: Record<AuditSeverity, string> = {
  error: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5M12 16.3v.2"/>',
  warning: '<path d="M12 4 3 19.5h18zM12 10v4.5M12 17v.2"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/>',
};
const OK_ICON = '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>';
function svg(path: string, size = 15): HTMLElement {
  const s = document.createElement('span');
  s.className = 'mc-ico-wrap';
  s.innerHTML = `<svg class="mc-ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${path}</svg>`;
  return s;
}

export function createChecks(ctx: EditorCtx, deps: {
  openPreview(tab: 'checks'): void;
  center: HTMLElement;
  /** The editor's merge tags (values + syntax) for the merge-tag checks, unless `audit.mergeTags` is given. */
  mergeTags?(): { values: string[]; syntax?: AuditOptions['mergeTagSyntax'] };
  announce?(message: string): void;
}) {
  const { store, options } = ctx;
  const enabled = options.audit !== false;
  const cfg: EditorAuditOptions = options.audit && typeof options.audit === 'object' ? options.audit : {};
  let issues: AuditIssue[] = [];
  let lastKey = '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const subjectOf = (o: EditorAuditOptions): string | undefined => {
    const s = typeof o.subject === 'function' ? o.subject() : o.subject;
    return typeof s === 'string' ? s : undefined;
  };

  /** Run `auditDesign` on the current design with the editor's options (+ per-call overrides). */
  function audit(extra: Partial<AuditOptions> = {}): AuditIssue[] {
    const { subject: _s, ...rest } = cfg;
    // `undefined` in the overrides means "not given" (keeps the configured value); pass `subject: ''` to check an empty subject
    const given = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)) as Partial<AuditOptions>;
    const mt = deps.mergeTags?.();
    const fromEditor = !mt ? {} : mt.values.length ? { mergeTags: mt.values, mergeTagSyntax: mt.syntax } : { mergeTagSyntax: mt.syntax };
    // the editor's display conditions (a row naming another one is reported: the export sends it to everyone)
    const renderOptions = options.displayConditions ? { ...rest.renderOptions, displayConditions: options.displayConditions } : rest.renderOptions;
    return auditDesign(store.design, { ...fromEditor, ...rest, ...(renderOptions ? { renderOptions } : {}), locale: ctx.i18n.locale, subject: subjectOf(cfg), blocks: (ctx.blocks as EditorCtx['blocks'] | undefined)?.registry, specialLinks: options.specialLinks, unloadedImages: [...ctx.state.unloadedImages], ...given });
  }

  const badge = h('button', { type: 'button', class: 'mc-ck-badge', 'data-checks-badge': '', 'on:click': () => deps.openPreview('checks') });
  if (enabled) deps.center.append(badge);

  function renderBadge() {
    const c = countAuditIssues(issues);
    const level: AuditSeverity | 'ok' = c.error ? 'error' : c.warning ? 'warning' : 'ok';
    badge.dataset.level = level;
    badge.dataset.errors = String(c.error);
    badge.dataset.warnings = String(c.warning);
    badge.dataset.infos = String(c.info);
    const label = ctx.t('ckBadgeLabel', { errors: c.error, warnings: c.warning, infos: c.info });
    badge.setAttribute('aria-label', label);
    badge.title = label;
    const parts: (HTMLElement | null)[] = level === 'ok'
      ? [svg(OK_ICON), h('span', {}, c.info ? `${ctx.t('ckBadge')} · ${c.info}` : ctx.t('ckAllGood'))]
      : [
        svg(SEV_ICON[level]),
        h('span', {}, ctx.t('ckBadge')),
        c.error ? h('span', { class: 'mc-ck-count mc-ck-error' }, String(c.error)) : null,
        c.warning ? h('span', { class: 'mc-ck-count mc-ck-warning' }, String(c.warning)) : null,
      ];
    badge.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
  }

  let destroyed = false;
  let notifying = false; // re-entrancy guard: onAudit is never invoked synchronously from inside itself
  let notified: string | null = null; // the issues last sent to onAudit (serialized), to notify only on real changes
  // Follow-up notifications in a row (see below) are capped so a host that changes the result on every call cannot keep
  // the microtask queue busy. Past the cap the follow-up goes through the debounced run instead (throttled: at most one
  // notification per AUDIT_DEBOUNCE_MS until the result settles), so the final result is still always delivered.
  const MAX_FOLLOW_UPS = 3;
  let followUps = 0;
  let throttled = false;
  const notify = (followUp = false) => {
    if (destroyed || notifying || !options.onAudit) return;
    if (!followUp) followUps = 0;
    const sig = JSON.stringify(issues);
    if (sig === notified) return;
    notified = sig;
    notifying = true;
    try { options.onAudit(issues.map((i) => ({ ...i, params: { ...i.params } }))); } finally { notifying = false; }
    // The callback may have changed the design and called audit(): that run updated `issues` (and cancelled the debounced
    // run) while the guard suppressed its notification. Deliver the newer result right after this call returns.
    if (destroyed) return;
    if (JSON.stringify(issues) === notified) { throttled = false; return; }
    if (!throttled && followUps < MAX_FOLLOW_UPS) {
      followUps++;
      queueMicrotask(() => notify(true));
    } else {
      throttled = true;
      schedule();
    }
  };
  const keyOf = () => `${ctx.i18n.locale}|${subjectOf(cfg) ?? '\u0000'}|${[...ctx.state.unloadedImages].join('\n')}|${JSON.stringify(store.design)}`;

  /**
   * Bring the editor's checks up to date: re-audits only when the design / locale / subject changed since the last run
   * (otherwise returns the cached issues), refreshes the badge, and calls `onAudit` only when the result differs from
   * what it last received. Safe to call from inside `onAudit` (no recursion). `silent` skips `onAudit` (first run).
   */
  function run(silent = false): AuditIssue[] {
    clearTimeout(timer);
    timer = undefined;
    // After destroy(): no audit, badge or onAudit (a late timer / poll must not touch a torn-down DOM); last result.
    if (destroyed) return issues;
    const key = keyOf();
    if (key !== lastKey) {
      lastKey = key;
      issues = audit();
      if (enabled) renderBadge();
    }
    if (!silent) notify();
    return issues;
  }
  /** Debounced re-run after a design change. */
  function schedule() {
    clearTimeout(timer);
    if (destroyed) return;
    timer = setTimeout(() => run(), AUDIT_DEBOUNCE_MS);
  }

  /** Where an issue lives, as a short label ("Row 2 › Button"). */
  function locationOf(i: AuditIssue, d: Design): string {
    if (i.path === 'body.preheader') return ctx.t('ckBodySettings');
    const r = d.rows.findIndex((row) => row.id === i.rowId);
    if (r < 0) return ctx.t('ckWholeEmail');
    if (!i.blockId) return ctx.t('ckLocRow', { n: r + 1 });
    const b = d.rows[r].columns.flatMap((c) => c.blocks).find((x) => x.id === i.blockId);
    const names: Record<string, MessageKey> = { text: 'blockText', heading: 'blockHeading', image: 'blockImage', button: 'blockButton', divider: 'blockDivider', spacer: 'blockSpacer', html: 'blockHtml' };
    return ctx.t('ckLocBlock', { row: r + 1, block: b ? ctx.t(names[b.type] ?? 'blockText') : '?' });
  }
  const canGo = (i: AuditIssue) => !!(i.blockId || i.rowId || i.path === 'body.preheader');

  /** Select the issue's block / row (or the Body settings for the preheader), scroll it into view and focus it. */
  function goTo(i: AuditIssue) {
    const { canvas, panel } = ctx.dom;
    if (i.blockId || i.rowId) {
      const id = (i.blockId ?? i.rowId)!;
      ctx.state.focusOverride = itemKey(id);
      store.select(i.blockId ? { kind: 'block', id } : { kind: 'row', id });
      const el = Array.from(canvas.querySelectorAll<HTMLElement>('.mc-block, .mc-row')).find((n) => n.dataset.id === id);
      el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (i.path === 'body.preheader') {
      store.select({ kind: 'body' });
      const input = panel.querySelector<HTMLInputElement>('[data-field="body.preheader"]'); // stable hook set by panel.ts
      input?.scrollIntoView?.({ block: 'center' });
      input?.focus();
    }
  }

  /** The grouped list for the preview's Checks tab. `onPick` runs before `goTo` (the preview closes itself there). */
  function renderList(onPick: (i: AuditIssue) => void): HTMLElement {
    run();
    const t = ctx.t;
    const c = countAuditIssues(issues);
    const d = store.design;
    const head = h('div', { class: 'mc-ck-head' },
      h('h3', { class: 'mc-ck-title' }, t('ckTitle')),
      h('p', { class: 'mc-ck-summary', role: 'status' }, t('ckSummary', { errors: c.error, warnings: c.warning, infos: c.info })));
    const notes: HTMLElement[] = [];
    if (subjectOf(cfg) === undefined) notes.push(h('p', { class: 'mc-ck-note' }, t('ckSubjectUnchecked')));
    if (!issues.length) {
      return h('div', { class: 'mc-ck', 'data-checks': '' }, head, h('p', { class: 'mc-ck-empty' }, svg(OK_ICON, 18), h('span', {}, t('ckNone'))), ...notes);
    }
    const groups = SEVERITIES.filter((s) => c[s]).map((sev) => h('section', { class: `mc-ck-group mc-ck-${sev}`, 'data-severity': sev },
      h('h4', { class: 'mc-ck-gtitle' }, svg(SEV_ICON[sev]), h('span', {}, t(SEV_KEY[sev])), h('span', { class: 'mc-ck-gcount' }, String(c[sev]))),
      h('ul', { class: 'mc-ck-list' }, ...issues.filter((i) => i.severity === sev).map((i) => {
        const hintKey = `ckFix-${i.code}` as MessageKey;
        const hint = t(hintKey);
        const body = [
          h('span', { class: 'mc-ck-loc' }, locationOf(i, d)),
          h('span', { class: 'mc-ck-msg' }, i.message), // plain text: never innerHTML
          hint !== hintKey ? h('span', { class: 'mc-ck-fix' }, h('b', {}, t('ckFixPrefix')), ' ', hint) : null,
        ];
        const attrs = { class: 'mc-ck-item', 'data-code': i.code, 'data-path': i.path };
        // one-step fix (merge tags): a separate button next to the item (a button inside the item button is not allowed)
        const apply = i.fix ? h('button', {
          type: 'button', class: 'mc-ck-apply', 'data-fix': i.code,
          'on:click': () => { applyFix(i); const next = renderList(onPick); list.replaceWith(next); next.querySelector<HTMLElement>('.mc-ck-apply, .mc-ck-item, .mc-ck-empty')?.focus(); },
        }, t('ckApply', { to: i.fix.replace })) : null;
        return h('li', {}, canGo(i)
          ? h('button', { type: 'button', ...attrs, 'on:click': () => { onPick(i); goTo(i); } }, ...body, h('span', { class: 'mc-ck-go', 'aria-hidden': 'true' }, `${t('ckShow')} →`))
          : h('div', attrs, ...body), apply);
      }))));
    const list = h('div', { class: 'mc-ck', 'data-checks': '' }, head, ...notes, ...groups);
    return list;
  }

  /** Apply an issue's `fix` (replace `find` at `at` in the field) as one undo step; false when the text there changed. */
  function applyFix(i: AuditIssue): boolean {
    const f = i.fix;
    if (!f) return false;
    const d = store.design;
    const target = (f.field === 'preheader' ? d.body : i.blockId ? findBlock(d, i.blockId)?.block : undefined) as Record<string, unknown> | undefined;
    const v = target?.[f.field];
    if (!target || typeof v !== 'string') return false;
    // only exactly where the problem was found (an earlier, correct use of the same tag must not be touched), and only
    // while the list is current: the same problem must still be reported there (an edit within the debounce may have
    // put other text at that offset). Otherwise refresh the list and say so.
    const same = (x: AuditIssue) => x.code === i.code && x.blockId === i.blockId && x.fix?.field === f.field && x.fix.at === f.at && x.fix.find === f.find && x.fix.replace === f.replace;
    if (!v.startsWith(f.find, f.at) || !audit().some(same)) {
      run();
      deps.announce?.(ctx.t('ckStale'));
      return false;
    }
    const next = v.slice(0, f.at) + f.replace + v.slice(f.at + f.find.length);
    const ok = store.change(() => { target[f.field] = next; });
    run();
    if (!ok) return false; // a lock refused it (the store told why)
    deps.announce?.(ctx.t('ckApplied', { to: f.replace }));
    return true;
  }

  // In the stacked layout the badge is sticky in the scrolling area. When the palette strip above it is sticky too (touch
  // bottom-sheet mode), keep the badge below that strip so it never covers (or steals taps from) the palette tiles.
  const updateStickyTop = () => {
    const sb = ctx.dom.sidebar;
    const h = sb.isConnected && getComputedStyle(sb).position === 'sticky' ? sb.offsetHeight : 0;
    badge.style.setProperty('--mc-ck-sticky-top', `${h + 12}px`);
  };
  const stickyObserver = enabled && typeof ResizeObserver === 'function' ? new ResizeObserver(updateStickyTop) : undefined;
  stickyObserver?.observe(ctx.dom.sidebar);
  stickyObserver?.observe(ctx.dom.root); // layout / sheet mode switches follow the container size

  const active = enabled || !!options.onAudit;
  if (active) {
    run(true);
    // The first onAudit call is deferred until createEditor has returned, so the callback can use the editor instance.
    queueMicrotask(() => notify());
  }
  // A function `subject` lives outside the editor (e.g. the host's subject input): poll it so the badge / onAudit follow it.
  const SUBJECT_POLL_MS = 1000;
  let lastSubject = subjectOf(cfg);
  const poll = active && typeof cfg.subject === 'function'
    ? setInterval(() => { const s = subjectOf(cfg); if (s !== lastSubject) { lastSubject = s; run(); } }, SUBJECT_POLL_MS)
    : undefined;

  return {
    enabled,
    audit,
    run,
    schedule,
    renderList,
    goTo,
    /** Latest counts (for the preview tab label). */
    counts: () => countAuditIssues(issues),
    /** Re-label after `setLocale` (messages are localized by auditDesign). */
    relocalize: () => { lastKey = ''; run(); }, // re-render badge text in the new language
    destroy: () => { destroyed = true; clearTimeout(timer); clearInterval(poll); stickyObserver?.disconnect(); badge.remove(); },
  };
}
export type Checks = ReturnType<typeof createChecks>;

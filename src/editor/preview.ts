import { renderHtml, type RenderOptions } from '../core/render.js';
import { fontHostsOf } from '../core/styles.js';
import type { Design } from '../core/types.js';
import { h } from './dom.js';
import type { EditorCtx } from './context.js';

/*
 * Preview dialog (ROADMAP 1-5, U6): shows the *exported* HTML (`renderHtml`) in a sandboxed iframe, so what you see is what
 * gets sent (the exported `<head>` @media rules included: `stackOnMobile` rows stack at mobile width).
 *
 * Security (docs/ARCHITECTURE.md "プレビュー"):
 *   - `sandbox=""` (no allow-* tokens at all): no scripts, no forms, no popups, no top navigation, opaque origin.
 *     NEVER add `allow-scripts` together with `allow-same-origin` (the frame could then remove its own sandbox).
 *   - The previewed copy gets a CSP `<meta>` that allows images only (no fetch / fonts / stylesheets / frames / media), and
 *     `<base target="_blank">` so a clicked link is a blocked popup instead of navigating the preview frame.
 *
 * The pure helpers below (`buildPreviewDoc`, `htmlBytes`, `sizeLevel`, `inboxInfo`, ...) have no editor dependency so the
 * embed SDK's `showPreview()` overlay (src/embed/preview.ts) or a template gallery (4-4) can reuse them.
 */

export type PreviewDeviceId = 'desktop' | 'tablet' | 'mobile';
export const PREVIEW_DEVICES: Record<PreviewDeviceId, { width: number; height: number } | null> = {
  desktop: null, // fills the dialog (at least `desktopMinWidth`)
  tablet: { width: 768, height: 1024 },
  mobile: { width: 375, height: 667 },
};
/** Gmail clips messages whose HTML is larger than about 102 KB ("[Message clipped] View entire message"). */
export const GMAIL_CLIP_BYTES = 102 * 1024;
/** From this size on the indicator turns amber. */
export const SIZE_NEAR_BYTES = 90 * 1024;

/** UTF-8 byte length (what mail servers / Gmail count), not the JS string length. */
export function htmlBytes(html: string): number {
  return new TextEncoder().encode(html).length;
}
export function sizeLevel(bytes: number): 'ok' | 'near' | 'over' {
  return bytes > GMAIL_CLIP_BYTES ? 'over' : bytes >= SIZE_NEAR_BYTES ? 'near' : 'ok';
}
export function formatKB(bytes: number): string {
  return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
}

/** Parse into an inert document (DOMParser: no scripts run, no resources load). */
const parseInert = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const DARK_RE = /\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi;
const LIGHT_RE = /\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi;
const styleEls = (doc: Document) => Array.from(doc.querySelectorAll('style'));

/** Does the email carry its own dark-mode CSS? Only `<style>` contents count (not body text that mentions it). */
export function hasDarkStyles(html: string): boolean {
  return styleEls(parseInert(html)).some((s) => { DARK_RE.lastIndex = 0; return DARK_RE.test(s.textContent ?? ''); });
}

/** Content-Security-Policy of the previewed copy: images (any scheme an email uses) and inline styles only. */
export const PREVIEW_CSP = "default-src 'none'; img-src http: https: data: blob: cid:; style-src 'unsafe-inline'; form-action 'none'";

/** Marks everything this module injects, so tests (and humans reading the srcdoc) can tell it apart from the email. */
const MARK = 'data-mc-preview';

const INVERT_CSS =
  // Forced inversion like the auto-darkening apps do. Images / backgrounds are inverted back so photos keep their colors.
  `html{filter:invert(1) hue-rotate(180deg)!important;background:#fff!important;min-height:100%}` +
  `body{min-height:100vh}` +
  `img,video,picture,svg,[background],[style*="background-image"]{filter:invert(1) hue-rotate(180deg)!important}`;

/**
 * The document put into the preview iframe: a copy of the exported HTML, parsed into an inert document, changed there and
 * re-serialized (so odd attribute values such as `title="a>b"` cannot confuse it). The exported HTML itself is never modified.
 *  - Injected first in `<head>`: CSP meta, `no-referrer`, `<base target="_blank">`.
 *  - Links (`a`, `area`) lose `target`, so the base target applies and a click is a popup the sandbox blocks instead of
 *    `target="_self"` navigating the preview frame. `<meta http-equiv="refresh">` is removed.
 *  - dark + the email has `prefers-color-scheme: dark` rules (in `<style>` only): those rules are switched on (the media
 *    condition is rewritten to always match, light-only rules are switched off) and `color-scheme: dark` is declared.
 *  - dark + no such rules: forced color inversion (see INVERT_CSS).
 */
export function buildPreviewDoc(html: string, opts: { dark?: boolean } = {}): string {
  const doc = parseInert(html);
  doc.querySelectorAll('a[target], area[target]').forEach((a) => a.removeAttribute('target'));
  doc.querySelectorAll('meta[http-equiv]').forEach((m) => { if (m.getAttribute('http-equiv')!.trim().toLowerCase() === 'refresh') m.remove(); });
  const add = (tag: string, attrs: Record<string, string>, text?: string) => {
    const el = doc.createElement(tag);
    el.setAttribute(MARK, '');
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text) el.textContent = text;
    return el;
  };
  const inject = [
    add('meta', { 'http-equiv': 'Content-Security-Policy', content: PREVIEW_CSP }),
    add('meta', { name: 'referrer', content: 'no-referrer' }),
    add('base', { target: '_blank' }),
  ];
  if (opts.dark) {
    const styles = styleEls(doc).filter((s) => { DARK_RE.lastIndex = 0; return DARK_RE.test(s.textContent ?? ''); });
    if (styles.length) {
      for (const s of styleEls(doc)) s.textContent = (s.textContent ?? '').replace(DARK_RE, '(min-width:0px)').replace(LIGHT_RE, '(max-width:0px)');
      inject.push(add('meta', { name: 'color-scheme', content: 'dark' }), add('style', {}, ':root{color-scheme:dark}'));
    } else {
      inject.push(add('style', {}, INVERT_CSS));
    }
  }
  doc.head.prepend(...inject);
  const dt = doc.doctype ? `<!DOCTYPE ${doc.doctype.name}>\n` : '';
  return dt + doc.documentElement.outerHTML;
}

/**
 * What an inbox list shows: the subject (the exported `<title>`, or a future `subject` field) and the preheader. Without a
 * preheader, clients show the start of the body text instead; `preheaderIsFallback` says that happened.
 */
export function inboxInfo(design: Design, html: string): { subject: string; preheader: string; preheaderIsFallback: boolean } {
  const parsed = new DOMParser().parseFromString(html, 'text/html'); // inert document: no scripts run, no images load
  const extra = design as unknown as { subject?: unknown; body?: { subject?: unknown } };
  const subjectField = typeof extra.subject === 'string' ? extra.subject : typeof extra.body?.subject === 'string' ? extra.body.subject : '';
  const subject = (subjectField || parsed.title || '').trim();
  const pre = (design.body.preheader ?? '').trim();
  if (pre) return { subject, preheader: pre, preheaderIsFallback: false };
  parsed.querySelectorAll('style, script, title').forEach((n) => n.remove());
  const text = (parsed.body?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return { subject, preheader: text.slice(0, 140), preheaderIsFallback: true };
}

// ---------- the dialog ----------

interface PreviewPrefs { device: PreviewDeviceId; landscape: boolean; dark: boolean; wrap: number; samples: boolean }
const STORE_KEY = 'mailcraft:preview';
function loadPrefs(): Partial<PreviewPrefs> {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
    if (!v || typeof v !== 'object') return {};
    return {
      device: typeof v.device === 'string' && Object.hasOwn(PREVIEW_DEVICES, v.device) ? (v.device as PreviewDeviceId) : undefined,
      landscape: typeof v.landscape === 'boolean' ? v.landscape : undefined,
      dark: typeof v.dark === 'boolean' ? v.dark : undefined,
      wrap: (PLAIN_TEXT_WIDTHS as readonly unknown[]).includes(v.wrap) ? (v.wrap as number) : undefined,
      samples: typeof v.samples === 'boolean' ? v.samples : undefined,
    };
  } catch { return {}; } // storage blocked (sandboxed / privacy mode): remember for this editor only
}
function savePrefs(p: PreviewPrefs) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

const SVG: Record<string, string> = {
  desktop: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/>',
  tablet: '<rect x="5" y="3" width="14" height="18" rx="2.2"/><path d="M11 18h2"/>',
  mobile: '<rect x="7" y="3" width="10" height="18" rx="2.2"/><path d="M11 18h2"/>',
  rotate: '<path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  warn: '<path d="M12 4 3 19.5h18zM12 10v4.5M12 17v.2"/>',
  braces: '<path d="M8 4.5H7a2 2 0 0 0-2 2V10a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3.5a2 2 0 0 0 2 2h1M16 4.5h1a2 2 0 0 1 2 2V10a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3.5a2 2 0 0 1-2 2h-1"/>',
};
function ico(name: keyof typeof SVG, size = 17): HTMLElement {
  const s = document.createElement('span');
  s.className = 'mc-ico-wrap';
  s.innerHTML = `<svg class="mc-ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SVG[name]}</svg>`;
  return s;
}

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select, textarea, iframe, [tabindex]:not([tabindex="-1"])';

export type PreviewTab = 'html' | 'text' | 'checks';
/** Line widths offered for the plain-text view (0 = no wrapping). 78 is the RFC 5322 recommendation and the default. */
export const PLAIN_TEXT_WIDTHS = [0, 60, 72, 78] as const;

export interface PreviewDeps {
  /** The Plain text tab (ROADMAP 2-3; the editor passes `renderPlainText`). Without it the tab is not shown. */
  plainText?: (design: Design, opts: { width: number }) => string;
  /** The Checks tab (checks.ts). Without it the tab is not shown. */
  checks?: { renderList(onPick: () => void): HTMLElement; counts(): { error: number; warning: number; info: number } };
  /** Merge tag sample values (merge-tags.ts). When it returns helpers, the HTML tab offers a "Sample values" toggle. */
  samples?: () => { html(s: string): string; text(s: string): string } | null;
  /** The editor's merge-tag syntax (custom delimiters are kept whole by the exporter). */
  mergeTagSyntax?: () => RenderOptions['mergeTagSyntax'];
}

/**
 * The preview dialog. `open()` from the toolbar; Escape / the close button close it and focus returns to the opener.
 * Focus is trapped (sentinels + `inert` on the rest of the editor) and every keydown inside is kept from the editor shortcuts.
 */
export function createPreview(ctx: EditorCtx, deps: PreviewDeps = {}) {
  const { store, state } = ctx;
  const { root } = ctx.dom;
  const saved = loadPrefs();
  const prefs: PreviewPrefs = {
    device: saved.device ?? (state.device === 'mobile' ? 'mobile' : 'desktop'),
    landscape: saved.landscape ?? false,
    dark: saved.dark ?? false,
    wrap: saved.wrap ?? 78,
    samples: saved.samples ?? true,
  };
  let tab: PreviewTab = 'html';
  const hasTab = (k: PreviewTab) => k === 'html' || (k === 'text' ? !!deps.plainText : !!deps.checks);
  let el: HTMLElement | null = null;
  let opener: HTMLElement | null = null;
  let inerted: HTMLElement[] = [];
  let seq = 0;

  const t = (k: Parameters<EditorCtx['t']>[0], p?: Record<string, string | number>) => ctx.t(k, p);

  function deviceSize(): { width: number; height: number | null } {
    const preset = PREVIEW_DEVICES[prefs.device];
    if (!preset) return { width: Math.max(640, store.design.body.contentWidth + 40), height: null };
    return prefs.landscape ? { width: preset.height, height: preset.width } : { ...preset };
  }

  function build(): HTMLElement {
    const id = `mc-pv-${++seq}`;
    const html = renderHtml(store.design, { blocks: (ctx.blocks as EditorCtx['blocks'] | undefined)?.registry, mergeTagSyntax: deps.mergeTagSyntax?.(), ...fontHostsOf(ctx.options), ...(ctx.options.displayConditions ? { displayConditions: ctx.options.displayConditions } : {}) });
    const bytes = htmlBytes(html);
    const level = sizeLevel(bytes);
    const info = inboxInfo(store.design, html);
    // merge tags shown with their sample values (the export, its size and the other tabs keep the tags)
    const samples = deps.samples?.() ?? null;
    const useSamples = !!samples && prefs.samples;
    const shownHtml = useSamples ? samples.html(html) : html;
    if (useSamples) { info.preheader = samples.text(info.preheader); if (info.subject) info.subject = samples.text(info.subject); }
    const dark = prefs.dark;
    const darkMode = hasDarkStyles(html) ? 'media' : 'invert';
    const size = deviceSize();
    const devLabel = t(prefs.device);

    const devBtn = (d: PreviewDeviceId) => h('button', {
      type: 'button', class: 'mc-pv-btn', 'data-device': d, 'aria-pressed': String(prefs.device === d), title: t(d),
      'on:click': () => update({ device: d }, `[data-device="${d}"]`),
    }, ico(d), h('span', { class: 'mc-pv-btn-label' }, t(d)));
    const rotate = h('button', {
      type: 'button', class: 'mc-pv-btn mc-pv-icon', 'data-action': 'rotate', title: t('pvRotate'), 'aria-label': t('pvRotate'),
      'aria-pressed': String(prefs.landscape && prefs.device !== 'desktop'), disabled: prefs.device === 'desktop',
      'on:click': () => update({ landscape: !prefs.landscape }, '[data-action="rotate"]'),
    }, ico('rotate'));
    const darkBtn = h('button', {
      type: 'button', class: 'mc-pv-btn mc-pv-dark', 'data-action': 'dark', 'aria-pressed': String(dark),
      title: `${t('pvDark')} (${t('pvDarkBadge')})`, 'on:click': () => update({ dark: !prefs.dark }, '[data-action="dark"]'),
    }, ico('moon'), h('span', { class: 'mc-pv-btn-label' }, t('pvDark')), h('span', { class: 'mc-pv-sim' }, t('pvDarkBadge')));
    const samplesBtn = samples ? h('button', {
      type: 'button', class: 'mc-pv-btn mc-pv-samples', 'data-action': 'samples', 'aria-pressed': String(prefs.samples), title: t('mtSamplesTitle'),
      'on:click': () => update({ samples: !prefs.samples }, '[data-action="samples"]'),
    }, ico('braces'), h('span', { class: 'mc-pv-btn-label' }, t('mtSamples'))) : null;
    const sizeTip = t(level === 'over' ? 'pvSizeOver' : level === 'near' ? 'pvSizeNear' : 'pvSizeOk');
    const sizeEl = h('span', { class: `mc-pv-size mc-pv-size-${level}`, 'data-level': level, 'data-bytes': String(bytes), title: sizeTip },
      level === 'ok' ? null : ico('warn', 14),
      h('span', {}, t('pvSize', { size: formatKB(bytes) })),
      level === 'over' ? h('span', { class: 'mc-pv-size-note' }, t('pvSizeClipped')) : null,
      h('span', { class: 'mc-pv-sr' }, sizeTip));
    const close = h('button', { type: 'button', class: 'mc-pv-btn mc-pv-close', 'data-action': 'close', title: `${t('pvClose')} (Esc)`, 'aria-label': t('pvClose'), 'on:click': () => closeDialog() },
      ico('close'), h('kbd', { class: 'mc-pv-kbd', 'aria-hidden': 'true' }, 'Esc'));

    const tabKeys = (['html', 'text', 'checks'] as const).filter(hasTab);
    const tabLabel = (k: PreviewTab) => {
      if (k === 'html') return [t('pvTabHtml')];
      if (k === 'text') return [t('pvTabText')];
      const c = deps.checks!.counts();
      const n = c.error + c.warning;
      return [t('pvTabChecks'), n ? h('span', { class: `mc-pv-tabcount mc-pv-tabcount-${c.error ? 'error' : 'warning'}` }, String(n)) : null];
    };
    const selectTab = (k: PreviewTab) => { tab = k; rerender(`[data-tab="${k}"]`); };
    const tabs = tabKeys.length > 1
      ? h('div', {
        class: 'mc-pv-tabs', role: 'tablist', 'aria-label': t('preview'),
        // WAI-ARIA tabs: arrows / Home / End move between tabs (automatic activation)
        'on:keydown': (e: KeyboardEvent) => {
          const i = tabKeys.indexOf(tab);
          const to = e.key === 'ArrowRight' ? tabKeys[(i + 1) % tabKeys.length] : e.key === 'ArrowLeft' ? tabKeys[(i - 1 + tabKeys.length) % tabKeys.length]
            : e.key === 'Home' ? tabKeys[0] : e.key === 'End' ? tabKeys[tabKeys.length - 1] : null;
          if (to) { e.preventDefault(); selectTab(to); }
        },
      }, ...tabKeys.map((k) => h('button', {
        type: 'button', role: 'tab', class: 'mc-pv-tab', 'data-tab': k, id: `${id}-tab-${k}`, 'aria-selected': String(tab === k), 'aria-controls': `${id}-panel`,
        tabindex: tab === k ? '0' : '-1', 'on:click': () => selectTab(k),
      }, ...tabLabel(k))))
      : null;

    const bar = h('div', { class: 'mc-pv-bar' },
      h('div', { class: 'mc-pv-head' }, h('h2', { class: 'mc-pv-title', id: `${id}-title` }, t('preview')), tabs),
      h('div', { class: 'mc-pv-controls' },
        tab === 'html' ? h('div', { class: 'mc-pv-seg', role: 'group', 'aria-label': t('pvDevice') }, devBtn('desktop'), devBtn('tablet'), devBtn('mobile')) : null,
        tab === 'html' ? rotate : null,
        tab === 'html' ? darkBtn : null,
        tab === 'html' ? samplesBtn : null,
        sizeEl,
        close));

    const note = dark && tab === 'html'
      ? h('p', { class: 'mc-pv-note', role: 'note', 'data-dark-mode': darkMode }, ico('moon', 14), t(darkMode === 'media' ? 'pvDarkNoteMedia' : 'pvDarkNoteInvert'))
      : null;

    let stageBody: HTMLElement;
    if (tab === 'checks' && deps.checks) {
      stageBody = h('div', { class: 'mc-pv-checks' }, deps.checks.renderList(() => closeDialog(false)));
    } else if (tab === 'text' && deps.plainText) {
      stageBody = buildText(deps.plainText);
    } else {
      const frame = h('iframe', {
        class: 'mc-pv-frame',
        sandbox: '', // no allow-* at all (see the file header)
        referrerpolicy: 'no-referrer',
        title: size.height ? t('pvFrameTitle', { device: devLabel, width: size.width }) : t('pvFrameTitleAuto', { device: devLabel }),
        // presets get their exact width (the email's @media rules see it); desktop fills the pane (CSS), at least size.width
        style: `${size.height ? `width:${size.width}px;height:${size.height}px;` : ''}${dark ? 'color-scheme:dark;' : ''}`,
      });
      frame.srcdoc = buildPreviewDoc(shownHtml, { dark });
      const inbox = h('div', { class: 'mc-pv-inbox', 'aria-label': t('pvInbox'), role: 'group', style: size.height ? `width:${size.width}px` : null },
        h('span', { class: 'mc-pv-avatar', 'aria-hidden': 'true' }),
        h('div', { class: 'mc-pv-inbox-text' },
          h('div', { class: 'mc-pv-inbox-top' },
            h('span', { class: 'mc-pv-from' }, t('pvFrom')),
            h('span', { class: 'mc-pv-inbox-label' }, t('pvInbox'))),
          h('div', { class: 'mc-pv-inbox-line' },
            h('span', { class: 'mc-pv-subject' + (info.subject ? '' : ' mc-pv-empty') }, info.subject || t('pvNoSubject')),
            h('span', { class: 'mc-pv-preheader' + (info.preheaderIsFallback ? ' mc-pv-fallback' : '') }, info.preheader))),
      );
      const hint = info.preheaderIsFallback ? h('p', { class: 'mc-pv-hint' }, t('pvNoPreheader')) : null;
      const device = h('div', {
        class: 'mc-pv-device', 'data-device': prefs.device, 'data-orient': prefs.landscape && size.height ? 'landscape' : 'portrait',
      }, prefs.device === 'mobile' ? h('span', { class: 'mc-pv-speaker', 'aria-hidden': 'true' }) : null, frame);
      const dims = h('div', { class: 'mc-pv-dims' }, size.height ? t('pvDims', { width: size.width, height: size.height }) : t('pvDimsAuto', { width: size.width }));
      stageBody = h('div', { class: 'mc-pv-col', 'data-device': prefs.device, style: `--mc-pv-min:${size.width}px` }, inbox, hint, device, dims);
    }
    const stage = h('div', { class: 'mc-pv-stage', id: `${id}-panel`, ...(tabs ? { role: 'tabpanel', 'aria-labelledby': `${id}-tab-${tab}` } : {}), 'data-tab': tab, 'data-dark': String(tab === 'html' && dark) }, stageBody);

    const sentinel = (where: 'start' | 'end') => h('span', { class: 'mc-pv-sentinel', tabindex: '0', 'data-sentinel': where, 'aria-hidden': 'true',
      'on:focus': () => { const list = focusables(); (where === 'start' ? list[list.length - 1] : list[0])?.focus(); } });

    return h('div', {
      class: 'mc-pv', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${id}-title`, 'data-device': prefs.device, 'data-dark': String(dark),
      'on:keydown': onKeydown,
      // the editor's block clipboard (document-level copy / cut / paste) never acts behind the dialog
      'on:copy': stop, 'on:cut': stop, 'on:paste': stop,
    }, sentinel('start'), bar, note, stage, sentinel('end'));
  }

  /** Plain-text tab: line width, copy, and the text itself (always set with textContent). */
  function buildText(plainText: NonNullable<PreviewDeps['plainText']>): HTMLElement {
    const text = plainText(store.design, { width: prefs.wrap });
    const status = h('span', { class: 'mc-pv-copystate', role: 'status', 'aria-live': 'polite' });
    const select = h('select', {
      class: 'mc-pv-wrap', 'data-action': 'wrap', 'aria-label': t('pvWrap'),
      'on:change': (e: Event) => update({ wrap: Number((e.target as HTMLSelectElement).value) }, '[data-action="wrap"]'),
    }, ...PLAIN_TEXT_WIDTHS.map((w) => h('option', { value: String(w), ...(w === prefs.wrap ? { selected: true } : {}) }, w ? t('pvWrapCols', { n: w }) : t('pvWrapOff'))));
    const pre = h('pre', { class: 'mc-pv-text', tabindex: '0', 'data-wrap': String(prefs.wrap) });
    pre.textContent = text;
    const copy = h('button', {
      type: 'button', class: 'mc-pv-btn', 'data-action': 'copy',
      'on:click': async () => {
        let ok = false;
        try { await navigator.clipboard.writeText(text); ok = true; } catch {
          // fallback (no permission / insecure context): select the text so the user can copy it
          const r = document.createRange();
          r.selectNodeContents(pre);
          const sel = getSelection();
          sel?.removeAllRanges();
          sel?.addRange(r);
          try { ok = document.execCommand?.('copy') ?? false; } catch { ok = false; }
        }
        status.textContent = ok ? t('pvCopied') : t('pvCopyFailed');
        status.dataset.ok = String(ok);
      },
    }, t('pvCopy'));
    return h('div', { class: 'mc-pv-textwrap' },
      h('div', { class: 'mc-pv-texttools' },
        h('label', { class: 'mc-pv-wraplabel' }, h('span', {}, t('pvWrap')), select),
        copy, status),
      h('p', { class: 'mc-pv-hint mc-pv-textnote' }, t('pvTextNote')),
      pre);
  }

  function focusables(): HTMLElement[] {
    if (!el) return [];
    return Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => !n.classList.contains('mc-pv-sentinel'));
  }

  const stop = (e: Event) => e.stopPropagation();
  function onKeydown(e: KeyboardEvent) {
    e.stopPropagation(); // the editor's document-level shortcuts (undo, Delete, arrows, Escape-deselect) never act behind the dialog
    if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); closeDialog(); return; }
    if (e.key === 'Tab') {
      const list = focusables();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0].focus(); }
    }
  }
  // Focus that escapes anyway (e.g. clicking the host page and tabbing back) is pulled back into the dialog.
  const onFocusIn = (e: FocusEvent) => {
    if (!el) return;
    const tgt = e.target as Node;
    if (root.contains(tgt) && !el.contains(tgt)) (el.querySelector<HTMLElement>('[data-action="close"]'))?.focus();
  };

  /** Rebuild the dialog in place and keep focus on the control with the same selector. */
  function rerender(focusSel?: string) {
    if (!el) return;
    const a = document.activeElement as HTMLElement | null;
    const sel = focusSel ?? (a && el.contains(a) ? selectorOf(a) : null);
    const next = build();
    el.replaceWith(next);
    el = next;
    const target = (sel && el.querySelector<HTMLElement>(sel)) || el.querySelector<HTMLElement>('[data-action="close"]');
    target?.focus({ preventScroll: true });
  }
  function selectorOf(a: HTMLElement): string | null {
    if (a.dataset.device) return `[data-device="${a.dataset.device}"]`;
    if (a.dataset.action) return `[data-action="${a.dataset.action}"]`;
    if (a.dataset.tab) return `[data-tab="${a.dataset.tab}"]`;
    return null;
  }

  /** `focusSel`: the control that triggered the change keeps focus (Safari does not focus buttons on click). */
  function update(patch: Partial<PreviewPrefs>, focusSel?: string) {
    Object.assign(prefs, patch);
    savePrefs(prefs);
    rerender(focusSel);
  }

  /** Open (or switch) the dialog, optionally on a given tab (ignored when that tab is not available). */
  function open(which?: PreviewTab) {
    if (which && hasTab(which)) tab = which;
    if (!hasTab(tab)) tab = 'html';
    if (el) { rerender(which ? `[data-tab="${which}"]` : undefined); return; }
    const a = document.activeElement as HTMLElement | null;
    opener = a && a !== document.body ? a : null;
    el = build();
    inerted = Array.from(root.children).filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('mc-live') && !c.inert);
    for (const c of inerted) c.inert = true;
    root.append(el);
    root.classList.add('mc-pv-open');
    document.addEventListener('focusin', onFocusIn, true);
    (el.querySelector<HTMLElement>(tab === 'html' ? '[data-device][aria-pressed="true"]' : `[data-tab="${tab}"]`) ?? el.querySelector<HTMLElement>('[data-action="close"]'))?.focus({ preventScroll: true });
  }

  /** `restoreFocus: false` when the caller moves focus itself (a Checks item jumping to its block). */
  function closeDialog(restoreFocus = true) {
    if (!el) return;
    document.removeEventListener('focusin', onFocusIn, true);
    for (const c of inerted) c.inert = false;
    inerted = [];
    el.remove();
    el = null;
    root.classList.remove('mc-pv-open');
    // The toolbar is re-rendered with the canvas, so the original button may have been replaced: fall back to its successor.
    const back = opener?.isConnected ? opener : ctx.dom.toolbar.querySelector<HTMLElement>('[data-action="preview"]');
    opener = null;
    if (restoreFocus) (back ?? root).focus({ preventScroll: true });
  }

  return {
    open,
    /** Open on the email tab with the dark-mode simulation on / off (command palette). */
    openDark: (on = true) => { open('html'); update({ dark: on }, '[data-action="close"]'); },
    close: () => closeDialog(),
    get tab() { return tab; },
    get isOpen() { return el !== null; },
    /** Re-render with the current design / locale (no-op when closed). */
    refresh: () => { if (el) rerender(); },
    destroy: () => {
      document.removeEventListener('focusin', onFocusIn, true);
      for (const c of inerted) c.inert = false;
      inerted = [];
      el?.remove();
      el = null;
      opener = null;
      root.classList.remove('mc-pv-open');
    },
  };
}
export type Preview = ReturnType<typeof createPreview>;

import { h } from './dom.js';
import { icon } from './icons.js';
import type { EditorCtx } from './context.js';

/** Screen-reader announcements (the `.mc-live` region) and the dismissable notice (`.mc-notices`): errors, or `info` (e.g. a background upload finished). */
export function createNotices(ctx: EditorCtx) {
  const { live, notices } = ctx.dom;
  const t = ctx.t;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let liveToggle = false;

  function announce(msg: string) {
    liveToggle = !liveToggle;
    live.textContent = msg + (liveToggle ? '' : '​'); // a changed string is re-announced even when the text repeats
  }
  function showNotice(msgs: string[], kind: 'error' | 'info' = 'error') {
    clearTimeout(noticeTimer);
    const close = h('button', { type: 'button', class: 'mc-notice-x', title: t('dismiss'), 'aria-label': t('dismiss'), 'on:click': () => notices.replaceChildren() }, '×');
    const info = kind === 'info';
    notices.replaceChildren(h('div', { class: 'mc-notice' + (info ? ' mc-notice-info' : ''), role: info ? 'status' : 'alert' }, icon(info ? 'check' : 'warn', 16), h('div', { class: 'mc-notice-msg' }, ...msgs.map((m) => h('p', {}, m))), close));
    noticeTimer = setTimeout(() => notices.replaceChildren(), 8000);
  }

  return { announce, showNotice, destroy: () => clearTimeout(noticeTimer) };
}
export type Notices = ReturnType<typeof createNotices>;

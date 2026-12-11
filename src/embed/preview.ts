/**
 * Host-side preview overlay for `showPreview()` (Unlayer has the same call). Shows the exported HTML in a fully
 * sandboxed iframe (`sandbox=""`: no scripts, opaque origin) over the editor container. Styles are inline so the
 * overlay works in both isolation modes without touching the editor stylesheet.
 */
import { createI18n } from '../i18n/index.js';
import type { Messages } from '../i18n/index.js';
import type { PreviewDevice } from './types.js';

export interface PreviewOverlay {
  show: (html: string, device: PreviewDevice, locale: string | undefined, messages?: Record<string, Partial<Messages>>) => void;
  hide: () => void;
  readonly open: boolean;
  destroy(): void;
}

export function createPreviewOverlay(container: HTMLElement): PreviewOverlay {
  let el: HTMLElement | null = null;
  let restorePosition: string | null = null;

  const hide = () => {
    el?.remove();
    el = null;
    if (restorePosition !== null) { container.style.position = restorePosition; restorePosition = null; }
  };

  const show: PreviewOverlay['show'] = (html, device, locale, messages) => {
    hide();
    const i18n = createI18n(locale, messages);
    const t: typeof i18n.t = (k, p) => i18n.t(k, p);
    if (getComputedStyle(container).position === 'static') { restorePosition = container.style.position; container.style.position = 'relative'; }
    const overlay = document.createElement('div');
    overlay.className = 'mc-embed-preview';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', t('preview'));
    overlay.style.cssText = 'position:absolute;inset:0;z-index:2147483000;display:flex;flex-direction:column;background:#eef0f3;font:13px system-ui,sans-serif';
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;background:#fff;border-bottom:1px solid #e2e5ea;color:#1d2330';
    const title = document.createElement('strong');
    title.textContent = t('preview');
    title.style.marginRight = 'auto';
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', '');
    frame.setAttribute('title', t('preview'));
    frame.srcdoc = html;
    const setDevice = (d: PreviewDevice) => {
      frame.style.cssText = `flex:1;align-self:center;width:${d === 'mobile' ? '375px' : '100%'};max-width:100%;border:0;background:#fff;${d === 'mobile' ? 'margin:12px 0;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,.15)' : ''}`;
      for (const b of devBtns) b.setAttribute('aria-pressed', String(b.dataset.device === d));
    };
    const mkBtn = (label: string, onClick: () => void, device?: PreviewDevice) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (device) b.dataset.device = device;
      b.style.cssText = 'height:28px;padding:0 10px;border:1px solid #e2e5ea;border-radius:6px;background:#fff;color:inherit;cursor:pointer;font:inherit';
      b.addEventListener('click', onClick);
      return b;
    };
    const devBtns = [mkBtn(t('desktop'), () => setDevice('desktop'), 'desktop'), mkBtn(t('mobile'), () => setDevice('mobile'), 'mobile')];
    const close = mkBtn(t('exitPreview'), hide);
    close.dataset.action = 'close';
    bar.append(title, ...devBtns, close);
    overlay.append(bar, frame);
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
    setDevice(device);
    container.append(overlay);
    el = overlay;
    close.focus();
  };

  return { show, hide, get open() { return el !== null; }, destroy: hide };
}

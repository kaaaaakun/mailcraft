import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEditor, createSampleDesign, locales, renderHtml, type Design, type EditorInstance } from '../src';
import {
  GMAIL_CLIP_BYTES, PREVIEW_CSP, buildPreviewDoc, formatKB, hasDarkStyles, htmlBytes, inboxInfo, sizeLevel,
} from '../src/editor/preview';
import { en } from '../src/i18n/en';

describe('preview helpers (pure)', () => {
  const html = renderHtml(createSampleDesign());

  const parse = (h: string) => new DOMParser().parseFromString(h, 'text/html');
  const strip = (h: string) => { const d = parse(h); d.querySelectorAll('[data-mc-preview]').forEach((n) => n.remove()); d.querySelectorAll('a, area').forEach((a) => a.removeAttribute('target')); return d.documentElement.outerHTML; };

  it('injects the CSP + link guard first in <head>; apart from that (and link targets) the email is unchanged', () => {
    const doc = buildPreviewDoc(html);
    expect(doc.startsWith('<!DOCTYPE html>\n')).toBe(true);
    const head = parse(doc).head;
    expect(head.firstElementChild?.getAttribute('http-equiv')).toBe('Content-Security-Policy');
    expect(head.firstElementChild?.getAttribute('content')).toBe(PREVIEW_CSP);
    expect(head.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe('no-referrer');
    expect(head.querySelector('base')?.getAttribute('target')).toBe('_blank');
    expect(strip(doc)).toBe(strip(html));
    expect(buildPreviewDoc(html)).toBe(doc); // deterministic
  });

  it('links lose target (so the blocked-popup <base> applies) and meta refresh is removed, even with ">" in attribute values', () => {
    const src = '<html><head><meta http-equiv=" Refresh " content="0;url=https://x.test"><meta http-equiv="content-type" content="text/html"></head><body>'
      + '<a title="a>b target=_self" href="https://a.test" target="_self" style="x">a</a><A TARGET=_top href="/b">b</A>'
      + '<map><area alt=">" target=\'_parent\' href="/c"></map><p target="_self">p</p></body></html>';
    const d = parse(buildPreviewDoc(src));
    expect(d.querySelectorAll('a[target], area[target]')).toHaveLength(0);
    expect(d.querySelector('a')!.getAttribute('title')).toBe('a>b target=_self'); // attribute values untouched
    expect(d.querySelector('a')!.getAttribute('href')).toBe('https://a.test');
    expect(d.querySelector('p')!.getAttribute('target')).toBe('_self'); // non-links untouched
    expect(d.querySelectorAll('meta[http-equiv]')).toHaveLength(2); // CSP + content-type; refresh gone
    expect(Array.from(d.querySelectorAll('meta[http-equiv]')).map((m) => m.getAttribute('http-equiv')?.toLowerCase())).not.toContain(' refresh ');
  });

  it('CSP allows images only (no script / connect / font / frame sources)', () => {
    expect(PREVIEW_CSP).toMatch(/default-src 'none'/);
    expect(PREVIEW_CSP).toMatch(/img-src [^;]*https:/);
    expect(PREVIEW_CSP).not.toMatch(/script-src|connect-src|font-src|frame-src|unsafe-eval/);
  });

  it('handles fragments and documents without <head>', () => {
    for (const src of ['<!DOCTYPE html><p>x</p>', '<p>x</p>', '<html><HEAD lang="x"><title>t</title>']) {
      const d = parse(buildPreviewDoc(src));
      expect(d.head.firstElementChild?.getAttribute('http-equiv'), src).toBe('Content-Security-Policy');
    }
  });

  it('dark without dark styles = forced inversion; with dark styles (in <style> only) = the media rules switched on', () => {
    const plain = '<!DOCTYPE html><html><head><style>body{margin:0}</style></head><body><p>Our tip: use @media (prefers-color-scheme: dark) in CSS</p></body></html>';
    expect(hasDarkStyles(plain)).toBe(false); // body text that mentions it does not count
    const inv = buildPreviewDoc(plain, { dark: true });
    expect(inv).toContain('filter:invert(1) hue-rotate(180deg)');
    expect(inv).toContain('@media (prefers-color-scheme: dark) in CSS'); // body text never rewritten
    const withDark = plain.replace('</style>', '@media (prefers-color-scheme: dark){body{background:#000!important}}@media (prefers-color-scheme:light){.x{color:red}}</style>');
    expect(hasDarkStyles(withDark)).toBe(true);
    const med = buildPreviewDoc(withDark, { dark: true });
    expect(med).toContain('@media (min-width:0px){body{background:#000!important}}');
    expect(med).toContain('@media (max-width:0px){.x{color:red}}');
    expect(med).toContain('@media (prefers-color-scheme: dark) in CSS');
    expect(med).toMatch(/<meta data-mc-preview="" name="color-scheme" content="dark">/);
    expect(med).not.toContain('invert(1)');
    expect(buildPreviewDoc(withDark)).toContain('(prefers-color-scheme: dark){'); // light preview leaves them alone
  });

  it('measures UTF-8 bytes and classifies against the Gmail 102 KB clip', () => {
    expect(htmlBytes('aé日')).toBe(1 + 2 + 3);
    expect(sizeLevel(10 * 1024)).toBe('ok');
    expect(sizeLevel(95 * 1024)).toBe('near');
    expect(sizeLevel(GMAIL_CLIP_BYTES)).toBe('near');
    expect(sizeLevel(GMAIL_CLIP_BYTES + 1)).toBe('over');
    expect(formatKB(2560)).toBe('2.5 KB');
    expect(formatKB(150 * 1024)).toBe('150 KB');
  });

  it('inbox info: preheader, subject from <title>, fallback to the start of the body text', () => {
    const d = createSampleDesign();
    d.body.preheader = 'Hello there';
    expect(inboxInfo(d, renderHtml(d, { title: 'Big sale' }))).toEqual({ subject: 'Big sale', preheader: 'Hello there', preheaderIsFallback: false });
    d.body.preheader = '';
    const r = inboxInfo(d, renderHtml(d));
    expect(r.subject).toBe('');
    expect(r.preheaderIsFallback).toBe(true);
    expect(r.preheader.length).toBeGreaterThan(5);
    expect(r.preheader.length).toBeLessThanOrEqual(140);
    expect(r.preheader).not.toMatch(/[{}]/); // no CSS from <style>
  });
});

describe('preview dialog (editor)', () => {
  let el: HTMLElement;
  let ed: EditorInstance;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s);
  const openBtn = () => q<HTMLButtonElement>('[data-action="preview"]')!;
  const frame = () => q<HTMLIFrameElement>('.mc-pv iframe')!;
  const key = (target: Element, k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e;
  };
  const mount = (design: Design = createSampleDesign(), locale = 'en') => { ed = createEditor(el, { design, locale }); };

  beforeEach(() => { localStorage.clear(); el = document.createElement('div'); document.body.append(el); });
  afterEach(() => { ed?.destroy(); el.remove(); });

  it('the preview loads web fonts from EditorOptions.fontHosts (#93 follow-up)', () => {
    const design = createSampleDesign();
    design.body.styles = { fonts: [{ family: 'Proxima Nova', url: 'https://use.typekit.net/abc1234.css' }] };
    ed = createEditor(el, { locale: 'en', design, fontHosts: ['use.typekit.net'] });
    openBtn().click();
    expect(frame().srcdoc).toContain('href="https://use.typekit.net/abc1234.css"');
    ed.destroy();
    ed = createEditor(el, { locale: 'en', design });
    openBtn().click();
    expect(frame().srcdoc).not.toContain('use.typekit.net');
  });

  it('opens a modal dialog with the exported HTML in a fully sandboxed iframe', () => {
    mount();
    expect(openBtn().getAttribute('aria-haspopup')).toBe('dialog');
    openBtn().click();
    const dlg = q('.mc-pv')!;
    expect(dlg.getAttribute('role')).toBe('dialog');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(q(`#${dlg.getAttribute('aria-labelledby')}`)?.textContent).toBe(en.preview);
    const f = frame();
    expect(f.getAttribute('sandbox')).toBe('');
    expect(f.srcdoc).toBe(buildPreviewDoc(ed.exportHtml()));
    // the rest of the editor is inert while the dialog is open
    expect(q<HTMLElement>('.mc-toolbar')!.inert).toBe(true);
    expect(q<HTMLElement>('.mc-main')!.inert).toBe(true);
  });

  it('device presets: desktop / tablet 768 / mobile 375, rotate swaps, desktop cannot rotate; last choice is remembered', () => {
    mount();
    openBtn().click();
    expect(q('.mc-pv')!.dataset.device).toBe('desktop');
    expect(q<HTMLButtonElement>('[data-action="rotate"]')!.disabled).toBe(true);
    q<HTMLButtonElement>('.mc-pv [data-device="tablet"]')!.click();
    expect(frame().style.width).toBe('768px');
    expect(frame().style.height).toBe('1024px');
    q<HTMLButtonElement>('.mc-pv [data-device="mobile"]')!.click();
    expect(frame().style.width).toBe('375px');
    expect(q('.mc-pv [data-device="mobile"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(q('.mc-pv [data-device="mobile"]')); // focus survives the re-render
    q<HTMLButtonElement>('[data-action="rotate"]')!.click();
    expect(frame().style.width).toBe('667px');
    expect(q('.mc-pv-device')!.dataset.orient).toBe('landscape');
    q<HTMLButtonElement>('[data-action="rotate"]')!.click();
    q<HTMLButtonElement>('[data-action="close"]')!.click();
    expect(q('.mc-pv')).toBeNull();
    openBtn().click();
    expect(q('.mc-pv')!.dataset.device).toBe('mobile');
    ed.destroy();
    mount(); // a new editor (same storage) remembers it too
    openBtn().click();
    expect(frame().style.width).toBe('375px');
  });

  it('dark toggle: simulated, says so, and injects the simulation into a copy only', () => {
    // the sample ships with dark-mode colors since the starter templates (#34): strip them to get the "invert" case
    mount(JSON.parse(JSON.stringify(createSampleDesign(), (k, v) => (k === 'dark' ? undefined : v))));
    openBtn().click();
    const html = ed.exportHtml();
    q<HTMLButtonElement>('[data-action="dark"]')!.click();
    expect(q('[data-action="dark"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-action="dark"]')!.textContent).toContain(en.pvDarkBadge);
    expect(q('.mc-pv-note')!.textContent).toContain(en.pvDarkNoteInvert);
    expect(frame().srcdoc).toBe(buildPreviewDoc(html, { dark: true }));
    expect(frame().style.colorScheme).toBe('dark');
    expect(ed.exportHtml()).toBe(html); // export untouched
  });

  it('dark toggle on the sample (which has dark-mode colors): its own dark styles are used', () => {
    mount();
    openBtn().click();
    q<HTMLButtonElement>('[data-action="dark"]')!.click();
    expect(q('.mc-pv-note')!.textContent).toContain(en.pvDarkNoteMedia);
  });

  it('size indicator: KB, Gmail clip warning over 102 KB', () => {
    const d = createSampleDesign();
    mount(d);
    openBtn().click();
    const s = q('.mc-pv-size')!;
    expect(s.dataset.level).toBe('ok');
    expect(Number(s.dataset.bytes)).toBe(htmlBytes(ed.exportHtml()));
    expect(s.textContent).toContain('KB');
    q<HTMLButtonElement>('[data-action="close"]')!.click();
    const big = createSampleDesign();
    const tb = big.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.type === 'text')!;
    if (tb.type === 'text') tb.html = '<p>' + 'lorem ipsum '.repeat(10_000) + '</p>';
    ed.loadDesign(big);
    openBtn().click();
    expect(q('.mc-pv-size')!.dataset.level).toBe('over');
    expect(q('.mc-pv-size')!.textContent).toContain(en.pvSizeClipped);
  });

  it('inbox row shows the preheader, or a hint when it is missing', () => {
    const d = createSampleDesign();
    d.body.preheader = 'Fresh arrivals inside';
    mount(d);
    openBtn().click();
    expect(q('.mc-pv-preheader')!.textContent).toBe('Fresh arrivals inside');
    expect(q('.mc-pv-subject')!.textContent).toBe(en.pvNoSubject);
    expect(q('.mc-pv-hint')).toBeNull();
    q<HTMLButtonElement>('[data-action="close"]')!.click();
    d.body.preheader = '';
    ed.loadDesign(d);
    openBtn().click();
    expect(q('.mc-pv-hint')!.textContent).toBe(en.pvNoPreheader);
  });

  it('keyboard: Escape closes and returns focus to the opener; Tab is trapped; editor shortcuts do not fire behind it', () => {
    mount();
    const rows = ed.getDesign().rows.length;
    // select a row so Delete / Escape would have an effect if they leaked
    q<HTMLElement>('.mc-row')!.click();
    openBtn().focus();
    openBtn().click();
    const dlg = q('.mc-pv')!;
    expect(dlg.contains(document.activeElement)).toBe(true);
    const ctrlZ = key(document.activeElement!, 'z', { ctrlKey: true });
    key(document.activeElement!, 'Delete');
    expect(ctrlZ.defaultPrevented).toBe(false);
    expect(ed.getDesign().rows.length).toBe(rows);
    // Tab from the last focusable wraps to the first, Shift+Tab from the first wraps to the last
    const list = Array.from(dlg.querySelectorAll<HTMLElement>('button:not(:disabled), iframe')).filter((n) => !n.classList.contains('mc-pv-sentinel'));
    list[list.length - 1].focus();
    expect(key(list[list.length - 1], 'Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(list[0]);
    expect(key(list[0], 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(list[list.length - 1]);
    // a sentinel reached anyway sends focus back inside
    q<HTMLElement>('[data-sentinel="end"]')!.focus();
    expect(document.activeElement).toBe(list[0]);
    key(document.activeElement!, 'Escape');
    expect(q('.mc-pv')).toBeNull();
    expect(document.activeElement).toBe(openBtn());
    expect(q<HTMLElement>('.mc-toolbar')!.inert).toBe(false);
    expect(q('.mc-row.selected')).not.toBeNull(); // Escape closed the dialog only; it did not also deselect
  });

  it('is localized and follows setLocale and loadDesign while open', () => {
    mount(createSampleDesign(), 'ja');
    openBtn().click();
    expect(q('.mc-pv [data-device="tablet"]')!.textContent).toContain(locales.ja.tablet);
    ed.setLocale('en');
    expect(q('.mc-pv [data-device="tablet"]')!.textContent).toContain(en.tablet);
    const d = createSampleDesign();
    d.body.preheader = 'Changed while open';
    ed.loadDesign(d);
    expect(q('.mc-pv-preheader')!.textContent).toBe('Changed while open');
  });

  it('destroy removes the dialog', () => {
    mount();
    openBtn().click();
    ed.destroy();
    expect(document.querySelector('.mc-pv')).toBeNull();
  });
});

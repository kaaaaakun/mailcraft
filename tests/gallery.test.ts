import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Design, type EditorInstance, type EditorTemplate } from '../src';
import { starterTemplates } from '../src/templates';
import { cleanTemplates, filterTemplates, localize } from '../src/editor/gallery';
import { createDesign, createRow, createBlock } from '../src/core/defaults';

const tick = () => new Promise((r) => setTimeout(r, 0));
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));

function oneRow(text = 'Hello'): Design {
  const d = createDesign();
  const r = createRow([1]);
  const b = createBlock('text') as Extract<ReturnType<typeof createBlock>, { type: 'text' }>;
  b.html = text;
  r.columns[0].blocks.push(b);
  d.rows.push(r);
  return d;
}
const hostTpl: EditorTemplate = { id: 'acme-hello', name: { en: 'Acme hello', ja: 'Acme こんにちは' }, description: 'Our house style', category: 'acme', tags: ['brand'], design: oneRow('ACME') };

let editor: EditorInstance | null = null;
let host: HTMLElement;
function mount(opts: Parameters<typeof createEditor>[1] = {}) {
  host = document.createElement('div');
  document.body.append(host);
  editor = createEditor(host, { locale: 'en', ...opts });
  return editor;
}
afterEach(() => { editor?.destroy(); editor = null; host?.remove(); });
const dlg = () => host.querySelector<HTMLElement>('.mc-gl');

describe('gallery helpers', () => {
  it('localize: string, exact locale, language, English, any', () => {
    expect(localize('x', 'ja')).toBe('x');
    expect(localize({ en: 'A', ja: 'B' }, 'ja-JP')).toBe('B');
    expect(localize({ en: 'A', ja: 'B' }, 'fr')).toBe('A');
    expect(localize({ de: 'D' }, 'fr')).toBe('D');
    expect(localize(undefined, 'en')).toBe('');
  });
  it('cleanTemplates keeps only usable entries with unique ids', () => {
    const ok = cleanTemplates([hostTpl, { ...hostTpl }, { id: 'x', name: 'X' }, { id: '', name: 'Y', design: createDesign() }, null, 3, { id: 'f', name: 'F', create: () => createDesign() }]);
    expect(ok.map((x) => x.id)).toEqual(['acme-hello', 'f']);
    expect(cleanTemplates('nope')).toEqual([]);
  });
  it('filterTemplates by category and search (any language, kana-folded, all words)', () => {
    const list = cleanTemplates(starterTemplates);
    const label = (t: EditorTemplate) => localize(t.name, 'en');
    expect(filterTemplates(list, 'transactional', '', label).every((t) => t.category === 'transactional')).toBe(true);
    expect(filterTemplates(list, '', 'password', label).map((t) => t.id)).toContain('password-reset');
    expect(filterTemplates(list, '', 'パスワード', label).map((t) => t.id)).toContain('password-reset');
    expect(filterTemplates(list, '', 'password zzz', label)).toHaveLength(0);
    expect(filterTemplates(list, '', '', label)).toHaveLength(list.length);
  });
});

describe('template gallery in the editor', () => {
  it('without the templates option: no CTA, openTemplateGallery is a no-op', () => {
    const ed = mount();
    expect(host.querySelector('.mc-gl-cta')).toBeNull();
    ed.openTemplateGallery();
    expect(dlg()).toBeNull();
  });

  it('empty canvas shows "Start from a template" which opens a modal dialog; Esc closes and restores focus', () => {
    mount({ templates: [hostTpl] });
    const cta = host.querySelector<HTMLButtonElement>('.mc-gl-cta')!;
    expect(cta.textContent).toBe('Start from a template');
    cta.focus();
    cta.click();
    const d = dlg()!;
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(d.getAttribute('aria-labelledby')!)!.textContent).toBe('Templates');
    expect(host.querySelector<HTMLElement>('.mc-toolbar')!.closest('[inert]')).not.toBeNull();
    expect(document.activeElement).toBe(d.querySelector('.mc-gl-search'));
    key(document.activeElement!, 'Escape');
    expect(dlg()).toBeNull();
    expect(host.querySelector<HTMLElement>('.mc-toolbar')!.closest('[inert]')).toBeNull();
  });

  it('lists host templates as a listbox with a roving tabindex and translated text (no HTML injection)', () => {
    const evil: EditorTemplate = { id: 'evil', name: '<img src=x onerror=alert(1)>', design: createDesign() };
    mount({ templates: [hostTpl, evil] });
    editor!.openTemplateGallery();
    const cards = [...host.querySelectorAll<HTMLElement>('.mc-gl-card')];
    expect(cards).toHaveLength(2);
    expect(host.querySelector('[role="listbox"]')).not.toBeNull();
    expect(cards.map((c) => c.tabIndex)).toEqual([0, -1]);
    expect(cards[0].getAttribute('aria-selected')).toBe('true');
    expect(cards[1].querySelector('.mc-gl-name')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(host.querySelector('.mc-gl img')).toBeNull();
    key(cards[0], 'ArrowRight');
    expect(cards[1].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(cards[1]);
    expect(host.querySelector('.mc-gl-pane-title')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('previews in a sandboxed iframe with the CSP (no allow-* tokens)', () => {
    mount({ templates: [hostTpl] });
    editor!.openTemplateGallery();
    const f = host.querySelector<HTMLIFrameElement>('.mc-gl-frame')!;
    expect(f.getAttribute('sandbox')).toBe('');
    expect(f.srcdoc).toContain('Content-Security-Policy');
    expect(f.srcdoc).toContain('ACME');
  });

  it('empty design: "Use this template" applies at once as one labeled undo step', () => {
    const changes = vi.fn();
    mount({ templates: [hostTpl], onChange: changes });
    editor!.openTemplateGallery();
    host.querySelector<HTMLButtonElement>('[data-action="use"]')!.click();
    expect(dlg()).toBeNull();
    const d = editor!.getDesign();
    expect(d.rows).toHaveLength(1);
    expect(JSON.stringify(d)).toContain('ACME');
    expect(d.rows[0].id).not.toBe(hostTpl.design!.rows[0].id); // fresh ids
    const h = editor!.getHistory();
    expect(h.entries.at(-1)!.label).toBe('Apply template: Acme hello');
    editor!.undo();
    expect(editor!.getDesign().rows).toHaveLength(0);
    editor!.redo();
    expect(editor!.getDesign().rows).toHaveLength(1);
  });

  it('non-empty design: asks before replacing; Cancel / Esc keep the email, Replace applies, undo restores', () => {
    mount({ design: oneRow('MINE'), templates: [hostTpl] });
    editor!.openTemplateGallery();
    host.querySelector<HTMLButtonElement>('[data-action="use"]')!.click();
    const confirm = host.querySelector('.mc-gl-confirm')!;
    expect(confirm.textContent).toContain('Replace the current email with “Acme hello”?');
    expect(document.activeElement).toBe(host.querySelector('[data-action="replace"]'));
    key(document.activeElement!, 'Escape'); // steps back from the question, the dialog stays
    expect(host.querySelector('.mc-gl-confirm')).toBeNull();
    expect(dlg()).not.toBeNull();
    host.querySelector<HTMLButtonElement>('[data-action="use"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.click();
    expect(JSON.stringify(editor!.getDesign())).toContain('MINE');
    host.querySelector<HTMLButtonElement>('[data-action="use"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-action="replace"]')!.click();
    expect(JSON.stringify(editor!.getDesign())).toContain('ACME');
    editor!.undo();
    expect(JSON.stringify(editor!.getDesign())).toContain('MINE');
  });

  it('loader option: called once, on first open; shows loading, then the list; errors offer a retry', async () => {
    let fail = true;
    const loader = vi.fn(async () => { if (fail) throw new Error('offline'); return [hostTpl]; });
    mount({ templates: loader });
    expect(loader).not.toHaveBeenCalled();
    editor!.openTemplateGallery();
    expect(host.querySelector('.mc-gl-msg')!.textContent).toBe('Loading templates…');
    await tick();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('could not be loaded');
    fail = false;
    host.querySelector<HTMLButtonElement>('[data-action="retry"]')!.click();
    await tick();
    expect(host.querySelectorAll('.mc-gl-card')).toHaveLength(1);
    expect(loader).toHaveBeenCalledTimes(2);
    key(dlg()!, 'Escape');
    editor!.openTemplateGallery();
    expect(loader).toHaveBeenCalledTimes(2); // cached
  });

  it('starter templates: search + category chips, translated, create() gets the editor locale', () => {
    mount({ templates: starterTemplates, locale: 'ja' });
    editor!.openTemplateGallery();
    const chips = [...host.querySelectorAll<HTMLButtonElement>('.mc-gl-chip')];
    expect(chips[0].textContent).toBe('すべて');
    expect(chips.map((c) => c.textContent)).toContain('取引・通知');
    chips.find((c) => c.dataset.cat === 'transactional')!.click();
    expect([...host.querySelectorAll<HTMLElement>('.mc-gl-card')].every((c) => starterTemplates.find((t) => t.id === c.dataset.tpl)!.category === 'transactional')).toBe(true);
    const s = host.querySelector<HTMLInputElement>('.mc-gl-search')!;
    s.value = 'zzzz'; s.dispatchEvent(new Event('input'));
    expect(host.querySelector('.mc-gl-count')!.textContent).toBe('「zzzz」に一致するテンプレートはありません。');
    s.value = 'パスワード'; s.dispatchEvent(new Event('input'));
    const card = host.querySelector<HTMLElement>('.mc-gl-card')!;
    expect(card.dataset.tpl).toBe('password-reset');
    host.querySelector<HTMLButtonElement>('[data-action="use"]')!.click();
    expect(editor!.getHistory().entries.at(-1)!.label).toMatch(/^テンプレートを適用: /);
    expect(JSON.stringify(editor!.getDesign())).toMatch(/パスワード/);
  });

  it('keydowns inside the dialog never reach the editor shortcuts (Ctrl+Z does not undo behind it)', () => {
    mount({ design: oneRow('MINE'), templates: [hostTpl] });
    editor!.openTemplateGallery();
    host.querySelector<HTMLButtonElement>('[data-action="use"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-action="replace"]')!.click();
    editor!.openTemplateGallery();
    key(host.querySelector('.mc-gl-search')!, 'z', { ctrlKey: true });
    expect(JSON.stringify(editor!.getDesign())).toContain('ACME');
  });

  it('Tab is trapped inside the dialog', () => {
    mount({ templates: [hostTpl] });
    editor!.openTemplateGallery();
    const d = dlg()!;
    const close = d.querySelector<HTMLElement>('[data-action="close"]')!;
    close.focus();
    key(close, 'Tab', { shiftKey: true });
    expect(d.contains(document.activeElement)).toBe(true);
  });

  it('setLocale re-renders an open gallery', () => {
    mount({ templates: [hostTpl] });
    editor!.openTemplateGallery();
    editor!.setLocale('ja');
    expect(host.querySelector('.mc-gl-title')!.textContent).toBe('テンプレート');
    expect(host.querySelector('.mc-gl-name')!.textContent).toBe('Acme こんにちは');
  });
});

describe('embed SDK passthrough', async () => {
  const { createMailcraft } = await import('../src/embed/sdk');
  const { sanitizeTemplates, BACKEND_METHODS } = await import('../src/embed/backend');
  const { templatesToData } = await import('../src/embed/sdk');

  it('openTemplateGallery is an allowlisted backend method', () => {
    expect(BACKEND_METHODS).toContain('openTemplateGallery');
  });

  it('templatesToData turns create() into plain designs (structured-clone safe) and skips throwing ones', () => {
    const data = templatesToData([...starterTemplates, { id: 'bad', name: 'Bad', create: () => { throw new Error('x'); } }], 'ja');
    expect(data).toHaveLength(starterTemplates.length);
    expect(() => structuredClone(data)).not.toThrow();
    expect(JSON.stringify(data.find((t) => t.id === 'password-reset')!.design)).toMatch(/パスワード/);
  });

  it('sanitizeTemplates keeps typed, capped fields and validated designs only', () => {
    const out = sanitizeTemplates([
      { id: 'a', name: { en: 'A', 'x"><img': 'bad key', ja: 7 }, description: 'd'.repeat(9999), category: 'c', tags: ['t', 3], design: oneRow('A'), extra: 'dropped' },
      { id: 'b', name: 'B', design: { rows: 'no' } },
      { id: 'c', name: 'C', create: 'nope' },
      'junk',
    ]);
    expect(out.map((t) => t.id)).toEqual(['a']);
    expect(out[0].name).toEqual({ en: 'A' });
    expect((out[0].description as string).length).toBe(500);
    expect(out[0].tags).toEqual(['t']);
    expect('extra' in out[0]).toBe(false);
    expect(sanitizeTemplates('x')).toEqual([]);
  });

  it('inline SDK: templates option + openTemplateGallery()', async () => {
    host = document.createElement('div');
    document.body.append(host);
    const inst = createMailcraft({ container: host, locale: 'en', templates: [hostTpl] });
    await new Promise<void>((r) => inst.on('editor:ready', () => r()));
    expect(host.querySelector('.mc-gl-cta')).not.toBeNull();
    await inst.openTemplateGallery();
    expect(host.querySelector('.mc-gl')).not.toBeNull();
    host.querySelector<HTMLButtonElement>('[data-action="use"]')!.click();
    const d = await inst.saveDesign();
    expect(JSON.stringify(d)).toContain('ACME');
    inst.destroy();
  });
});

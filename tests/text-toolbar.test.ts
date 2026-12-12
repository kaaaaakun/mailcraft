import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createSampleDesign, locales, type EditorInstance } from '../src';
import { en } from '../src/i18n/en';
import { safeUrl } from '../src/core/render';
import { sanitizeRichText } from '../src/core/sanitize';
import { isEmptyRich, normalizeLinkInput, stripColor } from '../src/editor/richtext';
import { SHORTCUT_GROUPS } from '../src/editor/shortcuts-help';

// jsdom has no layout and no document.execCommand: these tests cover state, wiring, keyboard, validation and the design /
// export side. Real formatting, placement and IME are covered by tests/e2e/text-toolbar-real.mjs in Chromium.

const frame = () => new Promise((r) => setTimeout(r, 40)); // selectionchange -> rAF
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};

let host: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
const qa = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(host.querySelectorAll<T>(sel));
const blocks = () => ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
const bar = () => q('.mc-tt');
const linkPop = () => q('.mc-tt-link');
const mount = (opts: Parameters<typeof createEditor>[1] = {}) => { ed = createEditor(host, { locale: 'en', design: createSampleDesign(), ...opts }); };

/** Select the first text block and put a selection over `[start, end)` of its first text node. */
async function selectText(start = 0, end = 5) {
  qa('.mc-block').find((b) => b.querySelector('[data-editable]'))!.click();
  const el = q('[data-editable][contenteditable="true"]');
  el.focus();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const node = walker.nextNode()!;
  const r = document.createRange();
  r.setStart(node, start);
  r.setEnd(node, Math.min(end, node.textContent!.length));
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(r);
  document.dispatchEvent(new Event('selectionchange'));
  await frame();
  return el;
}
const textBlock = (id: string) => blocks().find((b) => b.id === id) as { html: string; align: string };

beforeEach(() => { host = document.createElement('div'); document.body.append(host); });
afterEach(() => { ed?.destroy(); host.remove(); vi.restoreAllMocks(); (document as any).execCommand = undefined; });

describe('richtext helpers', () => {
  it('isEmptyRich: text, <br>, empty paragraphs, lists and images', () => {
    const el = document.createElement('div');
    for (const [html, empty] of [['', true], ['<p style="margin:0"></p>', true], ['<p><br></p>', true], [' ​ ', true], ['<p>a</p>', false], ['<ul><li></li></ul>', false], ['<img src="x">', false]] as const) {
      el.innerHTML = html;
      expect(isEmptyRich(el), html).toBe(empty);
    }
  });

  it('normalizeLinkInput uses the safeUrl rules and helps with bare domains / e-mail addresses', () => {
    const n = (v: string) => normalizeLinkInput(v, safeUrl);
    expect(n('')).toEqual({ ok: false, reason: 'empty' });
    expect(n('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(n('https://example.com/a?b=1')).toEqual({ ok: true, url: 'https://example.com/a?b=1' });
    expect(n('example.com/path')).toEqual({ ok: true, url: 'https://example.com/path' });
    expect(n('example.com:8080')).toEqual({ ok: true, url: 'https://example.com:8080' });
    expect(n('www.example.co.jp')).toEqual({ ok: true, url: 'https://www.example.co.jp' });
    expect(n('hello@example.com')).toEqual({ ok: true, url: 'mailto:hello@example.com' });
    expect(n('tel:+81312345678')).toEqual({ ok: true, url: 'tel:+81312345678' });
    expect(n('sms:+81312345678')).toEqual({ ok: true, url: 'sms:+81312345678' });
    expect(n('{{unsubscribe_url}}')).toEqual({ ok: true, url: '{{unsubscribe_url}}' });
    expect(n('#top')).toEqual({ ok: true, url: '#top' });
    for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'data:text/html,<b>', 'vbscript:x', '//evil.com', 'cid:img1', 'just some words'])
      expect(n(bad), bad).toEqual({ ok: false, reason: 'unsafe' });
  });

  it('stripColor removes only the marker color (span style and <font color>)', () => {
    const el = document.createElement('div');
    el.innerHTML = '<span style="color: rgb(1, 2, 3);">a</span><span style="color: rgb(1, 2, 3); font-weight: 700">b</span><font color="#010203">c</font><span style="color:#ff0000">d</span>';
    expect(stripColor(el, { hex: '#010203', rgb: 'rgb(1,2,3)' })).toBe(3);
    expect(el.innerHTML).toBe('a<span style="font-weight: 700;">b</span>c<span style="color:#ff0000">d</span>');
  });

  it('everything the toolbar can produce survives sanitizeRichText (and nothing unsafe does)', () => {
    const out = sanitizeRichText('<b>b</b><i>i</i><u>u</u><strike>s</strike><s>s</s><span style="color: rgb(47, 111, 237);">c</span><font color="#2f6fed">f</font><a href="https://x.test" target="_blank">l</a><a href="javascript:alert(1)" target="_top">bad</a>');
    for (const frag of ['<b>b</b>', '<i>i</i>', '<u>u</u>', '<strike>s</strike>', '<s>s</s>', 'color:', '<font color="#2f6fed">', 'href="https://x.test"', 'target="_blank"']) expect(out, frag).toContain(frag);
    expect(out).not.toMatch(/javascript|_top/);
  });
});

describe('placeholders instead of default body text (U4)', () => {
  it('a new text block starts empty, shows a placeholder, and the placeholder is never stored or exported', () => {
    mount({ design: undefined });
    q('[data-block-type="text"]').click();
    const b = blocks()[0] as { type: string; html: string };
    expect(b.type).toBe('text');
    expect(b.html.replace(/<[^>]+>/g, '')).toBe('');
    const el = q('[data-editable]');
    expect(el.hasAttribute('data-empty')).toBe(true);
    expect(el.dataset.placeholder).toBe(en.phText);
    expect(el.innerHTML).not.toContain(en.phText);
    expect(ed.exportHtml()).not.toContain(en.phText);
    expect(ed.exportHtml()).not.toContain('data-placeholder');
    expect(JSON.stringify(ed.getDesign())).not.toContain(en.phText);
    expect(ed.exportHtml()).not.toContain('Write something great');
  });

  it('typing removes the placeholder state, deleting everything brings it back and stores an empty html', () => {
    mount({ design: undefined });
    q('[data-block-type="text"]').click();
    const el = q('[data-editable][contenteditable="true"]');
    el.innerHTML = '<p style="margin:0">Hi</p>';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.hasAttribute('data-empty')).toBe(false);
    expect((blocks()[0] as { html: string }).html).toContain('Hi');
    el.innerHTML = '<p style="margin:0"><br></p>';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.hasAttribute('data-empty')).toBe(true);
    expect(el.getAttribute('aria-placeholder')).toBe(en.phText);
    expect((blocks()[0] as { html: string }).html).toBe('');
  });

  it('ja placeholder; hosts can still restore a default text via messages.defaultText', () => {
    mount({ design: undefined, locale: 'ja' });
    q('[data-block-type="text"]').click();
    expect(q('[data-editable]').dataset.placeholder).toBe(locales.ja.phText);
    expect(ed.exportHtml()).not.toContain(locales.ja.phText);
    ed.destroy();
    mount({ design: undefined, messages: { en: { defaultText: 'Hello there' } } });
    q('[data-block-type="text"]').click();
    expect((blocks()[0] as { html: string }).html).toContain('Hello there');
  });
});

describe('right panel', () => {
  it('has no inline format buttons any more (only a pointer to the floating toolbar) and never calls window.prompt', async () => {
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('https://x.test');
    mount();
    await selectText();
    expect(host.querySelector('.mc-panel .mc-rich')).toBeNull();
    expect(host.querySelector('.mc-panel .mc-tool-btn')).toBeNull();
    expect(q('.mc-panel .mc-format-hint').textContent).toBe(en.formatHint);
    expect(host.querySelector('.mc-panel input[type="range"]')).not.toBeNull(); // style settings stay
    key(q('[contenteditable="true"]'), 'k', { ctrlKey: true });
    expect(prompt).not.toHaveBeenCalled();
  });
});

describe('floating text toolbar', () => {
  it('appears for a non-collapsed selection in the text and hides for a caret', async () => {
    mount();
    expect(bar().hidden).toBe(true);
    expect(host.querySelectorAll('.mc-tt-pop[role="dialog"]')).toHaveLength(0); // hidden popovers are not dialogs
    const el = await selectText();
    expect(bar().hidden).toBe(false);
    expect(bar().getAttribute('role')).toBe('toolbar');
    expect(bar().getAttribute('aria-label')).toBe(en.ttLabel);
    for (const id of ['bold', 'italic', 'underline', 'strike', 'link', 'color', 'align-left', 'ul', 'ol', 'clear']) expect(bar().querySelector(`[data-tt="${id}"]`), id).not.toBeNull();
    expect(qa('.mc-tt button').filter((b) => b.tabIndex === 0)).toHaveLength(1); // roving tabindex
    window.getSelection()!.collapseToStart();
    document.dispatchEvent(new Event('selectionchange'));
    await frame();
    expect(bar().hidden).toBe(true);
    expect(el.isConnected).toBe(true);
  });

  it('does not react during IME composition (no flicker), then catches up on compositionend', async () => {
    mount();
    const el = await selectText();
    expect(bar().hidden).toBe(false);
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    window.getSelection()!.collapseToEnd(); // composing moves the caret / selection around
    document.dispatchEvent(new Event('selectionchange'));
    await frame();
    expect(bar().hidden).toBe(false); // frozen, not hidden mid-composition
    // keyboard shortcuts are ignored while composing
    const e = key(el, 'k', { ctrlKey: true, isComposing: true } as KeyboardEventInit);
    expect(e.defaultPrevented).toBe(false);
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'かな' }));
    await frame();
    expect(bar().hidden).toBe(true); // collapsed caret after the composition -> hidden now
  });

  it('Ctrl+B / I / U run the formatting command on the text and sync the design', async () => {
    mount();
    const exec = vi.fn((cmd: string) => {
      if (cmd !== 'bold') return true;
      const r = window.getSelection()!.getRangeAt(0);
      const b = document.createElement('b');
      b.append(r.extractContents());
      r.insertNode(b);
      return true;
    });
    (document as any).execCommand = exec;
    const el = await selectText(0, 4);
    const id = el.dataset.editable!;
    expect(key(el, 'b', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(exec).toHaveBeenCalledWith('bold', false, undefined);
    expect(textBlock(id).html).toMatch(/<b>.{1,4}<\/b>/);
    key(el, 'i', { metaKey: true });
    expect(exec).toHaveBeenCalledWith('italic', false, undefined);
    key(el, 'u', { ctrlKey: true });
    expect(exec).toHaveBeenCalledWith('underline', false, undefined);
    expect(q('.mc-block.selected')).not.toBeNull();
  });

  it('Ctrl+K opens the link popover; unsafe URLs are refused with a message; Enter applies; new tab sets target', async () => {
    mount();
    const el = await selectText(0, 4);
    const id = el.dataset.editable!;
    const before = textBlock(id).html;
    key(el, 'k', { ctrlKey: true });
    expect(linkPop().hidden).toBe(false);
    expect(bar().hidden).toBe(true);
    expect(linkPop().getAttribute('role')).toBe('dialog');
    expect(linkPop().getAttribute('aria-label')).toBe(en.link);
    const input = q<HTMLInputElement>('.mc-tt-url');
    expect(document.activeElement).toBe(input);
    input.value = 'javascript:alert(1)';
    key(input, 'Enter');
    expect(q('.mc-tt-err').textContent).toBe(en.linkErrUnsafe);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(q('.mc-tt-err').id);
    expect(textBlock(id).html).toBe(before);
    input.value = '';
    key(input, 'Enter');
    expect(q('.mc-tt-err').textContent).toBe(en.linkErrEmpty);
    input.value = 'example.com';
    input.dispatchEvent(new Event('input'));
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    q<HTMLInputElement>('.mc-tt-check input').checked = true;
    key(input, 'Enter');
    expect(linkPop().hidden).toBe(true);
    expect(linkPop().hasAttribute('role')).toBe(false);
    expect(textBlock(id).html).toMatch(/<a href="https:\/\/example\.com" target="_blank"[^>]*>.{4}<\/a>/);
    expect(document.activeElement).toBe(q('[contenteditable="true"]'));
  });

  it('special links (6-2): the link popover offers them; a click links the selection to the merge tag as is', async () => {
    mount({ specialLinks: [{ label: { en: 'Unsubscribe', ja: '配信停止' }, url: '{{unsubscribe_url}}' }, { label: 'Bad', url: 'javascript:alert(1)' }] });
    const el = await selectText(0, 4);
    const id = el.dataset.editable!;
    key(el, 'k', { ctrlKey: true });
    const chips = qa<HTMLButtonElement>('.mc-tt-link .mc-sl-chip');
    expect(chips.map((c) => c.textContent)).toEqual(['Unsubscribe']); // (the unsafe entry is dropped)
    expect(q('.mc-tt-link .mc-sl').getAttribute('aria-label')).toBe('Special links');
    chips[0].click();
    expect(linkPop().hidden).toBe(true);
    expect(textBlock(id).html).toMatch(/<a href="\{\{unsubscribe_url\}\}"[^>]*>.{4}<\/a>/);
  });

  it('editing an existing link shows its URL and can remove it', async () => {
    const d = createSampleDesign();
    const tb = d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).find((b) => b.type === 'text')!;
    if (tb.type === 'text') tb.html = '<p style="margin:0">Go <a href="https://a.test/x" target="_blank">there</a> now</p>';
    mount({ design: d });
    qa('.mc-block').find((b) => b.querySelector('[data-editable]'))!.click();
    const el = q('[data-editable][contenteditable="true"]');
    el.focus();
    const t = el.querySelector('a')!.firstChild!;
    const r = document.createRange(); r.setStart(t, 1); r.collapse(true);
    window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
    await frame();
    key(el, 'k', { ctrlKey: true });
    expect(q<HTMLInputElement>('.mc-tt-url').value).toBe('https://a.test/x');
    expect(q<HTMLInputElement>('.mc-tt-check input').checked).toBe(true);
    q('.mc-tt-unlink').click();
    expect(textBlock(tb.id).html).not.toContain('<a');
    expect(textBlock(tb.id).html).toContain('there');
  });

  it('Esc in the link popover goes back to the text; Esc in the text closes the toolbar and leaves the text for the block (staged Esc)', async () => {
    mount();
    const el = await selectText();
    key(el, 'k', { ctrlKey: true });
    key(q('.mc-tt-url'), 'Escape');
    expect(linkPop().hidden).toBe(true);
    expect(document.activeElement).toBe(el);
    expect(q('.mc-block.selected')).not.toBeNull();
    document.dispatchEvent(new Event('selectionchange'));
    await frame();
    expect(bar().hidden).toBe(false);
    key(el, 'Escape'); // toolbar closes, and the editor's staged Esc moves on to the block (still selected)
    expect(bar().hidden).toBe(true);
    const blk = q('.mc-block.selected');
    expect(document.activeElement).toBe(blk);
    document.dispatchEvent(new Event('selectionchange'));
    await frame();
    expect(bar().hidden).toBe(true); // does not come back
  });

  it('Alt+F10 moves focus into the toolbar; arrows / Home / End rove; Esc returns to the text', async () => {
    mount();
    const el = await selectText();
    window.getSelection()!.collapseToEnd();
    document.dispatchEvent(new Event('selectionchange'));
    await frame();
    expect(bar().hidden).toBe(true);
    key(el, 'F10', { altKey: true });
    expect(bar().hidden).toBe(false);
    const btns = qa<HTMLButtonElement>('.mc-tt .mc-tt-btn');
    expect(document.activeElement).toBe(btns[0]);
    key(btns[0], 'ArrowRight');
    expect(document.activeElement).toBe(btns[1]);
    expect(btns[1].tabIndex).toBe(0);
    expect(btns[0].tabIndex).toBe(-1);
    key(btns[1], 'ArrowLeft'); key(btns[0], 'ArrowLeft');
    expect(document.activeElement).toBe(btns[btns.length - 1]); // wraps
    key(document.activeElement!, 'Home');
    expect(document.activeElement).toBe(btns[0]);
    key(btns[0], 'Delete'); // keyboard.ts must not delete the block from the toolbar
    expect(q('.mc-block.selected')).not.toBeNull();
    key(btns[0], 'Escape');
    expect(bar().hidden).toBe(true);
    expect(document.activeElement).toBe(el);
    expect(q('.mc-block.selected')).not.toBeNull();
  });

  it('alignment buttons set the block alignment without re-rendering the text', async () => {
    mount();
    const el = await selectText();
    const id = el.dataset.editable!;
    q('[data-tt="align-right"]').click();
    expect(textBlock(id).align).toBe('right');
    expect(el.isConnected).toBe(true);
    expect(el.style.textAlign).toBe('right');
    expect(q('[data-tt="align-right"]').getAttribute('aria-pressed')).toBe('true');
    expect(q('.mc-panel .mc-seg button.on').getAttribute('aria-label')).toBe(en.alignRight);
    expect(q<HTMLButtonElement>(`.mc-toolbar button[title^="${en.undo}"]`).disabled).toBe(false); // history buttons refreshed
    ed.undo();
    expect(textBlock(id).align).not.toBe('right');
  });

  it('color swatches come from the brand colors; choosing one runs foreColor with that color', async () => {
    mount({ theme: { brand: { primary: '#e11d48', secondary: '#0ea5e9', normal: '#1f2937' } } });
    const exec = vi.fn(() => true);
    (document as any).execCommand = exec;
    await selectText();
    q('[data-tt="color"]').click();
    const sw = qa('.mc-tt-colors .mc-tt-swatch');
    expect(sw.map((s) => s.getAttribute('aria-label'))).toEqual([en.colorDefault, `${en.colorPrimary} #e11d48`, `${en.colorSecondary} #0ea5e9`, `${en.colorNormal} #1f2937`, `${en.colorBlack} #111111`, `${en.colorGray} #6b7280`]);
    expect(document.activeElement).toBe(sw[0]);
    key(sw[0], 'ArrowRight');
    expect(document.activeElement).toBe(sw[1]);
    sw[1].click();
    expect(exec).toHaveBeenCalledWith('foreColor', false, '#e11d48');
    expect(q('.mc-tt-colors').hidden).toBe(true);
    expect(bar().hidden).toBe(false);
  });

  it('closes when the canvas re-renders without the editable (e.g. another block selected)', async () => {
    mount();
    await selectText();
    expect(bar().hidden).toBe(false);
    qa('.mc-block').find((b) => !b.querySelector('[data-editable]') && !b.classList.contains('selected'))!.click();
    expect(bar().hidden).toBe(true);
  });
});

describe('heading inline editing', () => {
  it('the selected heading is editable as plain text, synced to the design and the panel field', async () => {
    mount();
    qa('.mc-block').find((b) => b.querySelector('[data-heading-editable]'))!.click();
    const el = q('[data-heading-editable][contenteditable="true"]');
    const id = el.dataset.headingEditable!;
    expect(host.querySelectorAll('[data-editable][contenteditable="true"]')).toHaveLength(0); // existing selectors unaffected
    el.textContent = 'New title';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const h = blocks().find((b) => b.id === id) as { text: string };
    expect(h.text).toBe('New title');
    expect(q<HTMLInputElement>(`.mc-panel [data-heading-text="${id}"]`).value).toBe('New title');
    // Ctrl+Z while editing the heading keeps the caret in the (re-rendered) heading editor
    el.focus();
    key(el, 'z', { ctrlKey: true });
    const back = q('[data-heading-editable][contenteditable="true"]');
    expect((blocks().find((b) => b.id === id) as { text: string }).text).not.toBe('New title');
    expect(document.activeElement).toBe(back);
    key(back, 'z', { ctrlKey: true, shiftKey: true });
    expect(document.activeElement).toBe(q('[data-heading-editable][contenteditable="true"]'));
    const el2 = q('[data-heading-editable][contenteditable="true"]');
    expect(key(el2, 'Enter').defaultPrevented).toBe(true);
    const ime = key(el2, 'Enter', { isComposing: true } as KeyboardEventInit);
    expect(ime.defaultPrevented).toBe(false); // Enter confirms the IME candidate
    el2.textContent = '';
    el2.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el2.hasAttribute('data-empty')).toBe(true);
    expect(el2.dataset.placeholder).toBe(en.phHeading);
    expect(ed.exportHtml()).not.toContain(en.phHeading + '<');
  });

  it('the toolbar on a heading has only alignment / color (no inline formats) and Ctrl+B does nothing', async () => {
    mount();
    const exec = vi.fn(() => true);
    (document as any).execCommand = exec;
    qa('.mc-block').find((b) => b.querySelector('[data-heading-editable]'))!.click();
    const el = q('[data-heading-editable][contenteditable="true"]');
    el.focus();
    const r = document.createRange(); r.selectNodeContents(el);
    window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
    await frame();
    expect(bar().hidden).toBe(false);
    expect(bar().querySelector('[data-tt="bold"]')).toBeNull();
    expect(bar().querySelector('[data-tt="align-right"]')).not.toBeNull();
    expect(key(el, 'b', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(exec).not.toHaveBeenCalled();
    q('[data-tt="color"]').click();
    expect(qa('.mc-tt-colors .mc-tt-swatch')[0].getAttribute('aria-label')).not.toBe(en.colorDefault);
    qa('.mc-tt-colors .mc-tt-swatch')[0].click();
    const id = el.dataset.headingEditable!;
    expect((blocks().find((b) => b.id === id) as { color: string }).color).toMatch(/^#|rgb/);
  });
});

describe('interplay with the clipboard / shortcuts (1-7)', () => {
  const clipEvent = (target: EventTarget, type: 'copy' | 'cut' | 'paste') => {
    const store: Record<string, string> = {};
    const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    e.clipboardData = { setData: (t: string, v: string) => { store[t] = v; }, getData: (t: string) => store[t] ?? '' };
    target.dispatchEvent(e);
    return { e, store };
  };

  it('the ? dialog lists the text editing shortcuts (en / ja) and hidden popovers are not dialogs', async () => {
    const text = SHORTCUT_GROUPS.find((g) => g.title === 'scGroupText')!;
    expect(text.items.map((i) => i.combos.map((c) => c.join('+')).join(','))).toEqual(['Mod+B', 'Mod+I', 'Mod+U', 'Mod+K', 'Alt+F10', 'Enter,Esc']);
    for (const i of text.items) { expect(en[i.label]).toBeTruthy(); expect(locales.ja[i.label]).toBeTruthy(); }
    mount();
    await selectText();
    const root = q('.mc-root');
    root.focus();
    key(root, '?', { shiftKey: true });
    expect(qa('[role="dialog"]')).toHaveLength(1); // only the shortcuts dialog (our popovers are closed)
    expect(q('[role="dialog"]').textContent).toContain(en.scTextToolbar);
    expect(q('[role="dialog"]').textContent).toContain('F10');
  });

  it('staged Esc: text (+toolbar) -> block -> deselected; copy is native while editing, block copy after Esc', async () => {
    mount();
    const el = await selectText();
    // while editing text, copy stays native (no envelope written, default not prevented)
    const c1 = clipEvent(el, 'copy');
    expect(c1.e.defaultPrevented).toBe(false);
    expect(c1.store['text/plain']).toBeUndefined();
    key(el, 'Escape'); // 1: closes the toolbar and leaves the text; the block stays selected and focused
    expect(bar().hidden).toBe(true);
    const blk = q('.mc-block.selected');
    expect(document.activeElement).toBe(blk);
    const c2 = clipEvent(blk, 'copy');
    expect(c2.store['text/plain']).toContain('"mailcraft"');
    key(blk, 'Escape'); // 2: deselect
    expect(host.querySelector('.mc-block.selected')).toBeNull();
  });
});

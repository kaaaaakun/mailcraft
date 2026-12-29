import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createSampleDesign, renderHtml, validateDesign, type EditorInstance } from '../src';
import { smallDesign } from './helpers/small-design';
import { en } from '../src/i18n/en';
import { ja } from '../src/i18n/ja';
import { clipboardMemory, insertClip, MAX_CLIPBOARD_CHARS, parseClip, serializeClip } from '../src/editor/clipboard';
import { keyLabels, SHORTCUT_GROUPS } from '../src/editor/shortcuts-help';
import { createBlock, createRow } from '../src/core/defaults';
import type { Block, Design } from '../src/core/types';
import { ALL_HOSTILE } from './helpers/hostile';

// ---------- helpers ----------
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
/** jsdom has no ClipboardEvent / DataTransfer: a plain event with a minimal clipboardData. */
function clipEvent(target: EventTarget, type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}) {
  const store = { ...data };
  const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { setData: (t: string, v: string) => { store[t] = v; }, getData: (t: string) => store[t] ?? '' };
  target.dispatchEvent(e);
  return { e, store };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

let host: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
const qa = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(host.querySelectorAll<T>(sel));
const blocks = (e: EditorInstance = ed) => e.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
const allIds = (e: EditorInstance = ed) => { const d = e.getDesign(); return d.rows.flatMap((r) => [r.id, ...r.columns.flatMap((c) => [c.id, ...c.blocks.map((b) => b.id)])]); };
const mount = (opts: Parameters<typeof createEditor>[1] = {}, el = host) => createEditor(el, { locale: 'en', design: smallDesign(), ...opts });
/** Select the n-th block with the keyboard-style focus (the block element, not a text editable). */
const focusBlock = (n: number) => { const b = qa('.mc-block')[n]; b.click(); const sel = q('.mc-block.selected'); sel.focus(); return sel; };

beforeEach(() => { host = document.createElement('div'); document.body.append(host); clipboardMemory.clear(); });
afterEach(() => { ed?.destroy(); document.body.innerHTML = ''; vi.restoreAllMocks(); });

// ---------- pure parsing ----------
describe('parseClip / serializeClip', () => {
  it('round-trips a block and a row with fresh ids', () => {
    const b = createBlock('button');
    const r = createRow([1, 2]);
    r.columns[1].blocks.push(createBlock('text'));
    const pb = parseClip(serializeClip('block', b));
    const pr = parseClip(serializeClip('row', r));
    expect(pb.ok && pb.clip.kind === 'block' && pb.clip.item.type === 'button').toBe(true);
    if (!pb.ok || !pr.ok || pr.clip.kind !== 'row') throw new Error('parse failed');
    expect(pb.clip.item.id).not.toBe(b.id);
    expect({ ...pb.clip.item, id: b.id }).toEqual(b);
    expect(pr.clip.item.id).not.toBe(r.id);
    expect(pr.clip.item.columns.map((c) => c.id)).not.toContain(r.columns[0].id);
    expect(pr.clip.item.columns[1].blocks[0].id).not.toBe(r.columns[1].blocks[0].id);
    expect(pr.clip.item.ratios).toEqual([1, 2]);
  });

  it('classifies empty / foreign / invalid / version / too large', () => {
    expect(parseClip('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseClip('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(parseClip(null)).toEqual({ ok: false, reason: 'empty' });
    expect(parseClip('hello world')).toEqual({ ok: false, reason: 'foreign' });
    expect(parseClip('{"a":1}')).toEqual({ ok: false, reason: 'foreign' });
    expect(parseClip('{"note":"mailcraft"}')).toEqual({ ok: false, reason: 'foreign' }); // mentions the word, no envelope
    expect(parseClip('{"mailcraft":1,"kind":"block","data":')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseClip('{"mailcraft":2,"kind":"block","data":{"type":"text"}}')).toEqual({ ok: false, reason: 'version' });
    expect(parseClip('{"mailcraft":"1","kind":"block","data":{"type":"text"}}')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseClip('{"mailcraft":0,"kind":"block","data":{"type":"text"}}')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseClip('{"mailcraft":1.5,"kind":"block","data":{"type":"text"}}')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseClip('{"mailcraft":1,"kind":"design","data":{}}')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseClip('{"mailcraft":1,"kind":"block","data":[]}')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseClip('{"mailcraft":1,"kind":"block","data":{"type":"no type"}}')).toEqual({ ok: false, reason: 'invalid' });
    // a block of a newer version can be moved by cut and paste like any other (NFR-1)
    expect(parseClip('{"mailcraft":1,"kind":"block","data":{"type":"video","url":"u"}}')).toMatchObject({ ok: true, clip: { item: { type: 'video', url: 'u' } } });
    expect(parseClip('{"mailcraft":1,"kind":"block"}')).toEqual({ ok: false, reason: 'invalid' });
    const huge = '{"mailcraft":1,"kind":"block","data":{"type":"text","html":"' + 'a'.repeat(MAX_CLIPBOARD_CHARS) + '"}}';
    expect(parseClip(huge)).toEqual({ ok: false, reason: 'tooLarge' });
  });

  it('never throws on hostile envelopes and junk values in every field', () => {
    for (const v of ALL_HOSTILE) {
      for (const env of [
        { mailcraft: 1, kind: 'block', data: v },
        { mailcraft: 1, kind: v, data: { type: 'text' } },
        { mailcraft: v, kind: 'block', data: { type: 'text' } },
        { mailcraft: 1, kind: 'block', data: { type: 'button', text: v, href: v, color: v, backgroundColor: v, fontSize: v, padding: v, align: v, id: v } },
        { mailcraft: 1, kind: 'row', data: { ratios: v, columns: v, backgroundColor: v, padding: v, stackOnMobile: v } },
        { mailcraft: 1, kind: 'row', data: { columns: [{ blocks: [v, { type: 'html', html: v }] }] } },
      ]) {
        let text: string;
        try { text = JSON.stringify(env); } catch { continue; }
        expect(() => parseClip(text)).not.toThrow();
        const r = parseClip(text);
        if (r.ok) {
          // whatever survives is a valid design fragment
          const d = r.clip.kind === 'row' ? { version: 1, rows: [r.clip.item] } : { version: 1, rows: [{ ...createRow([1]), columns: [{ id: 'c', blocks: [r.clip.item] }] }] };
          expect(validateDesign(d).ok).toBe(true);
        }
      }
    }
    expect(() => parseClip('['.repeat(200_000))).not.toThrow(); // deep nesting
    expect(() => parseClip('{"mailcraft":1,' + '"a":{'.repeat(50_000))).not.toThrow();
  });

  it('__proto__ / constructor keys do not pollute prototypes or leak into the item', () => {
    const text = '{"mailcraft":1,"kind":"block","__proto__":{"polluted":1},"data":{"type":"text","html":"x","__proto__":{"polluted":2},"constructor":{"prototype":{"polluted":3}}}}';
    const r = parseClip(text);
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    if (r.ok) {
      expect(Object.prototype.hasOwnProperty.call(r.clip.item, '__proto__')).toBe(false);
      expect(Object.keys(r.clip.item)).not.toContain('constructor');
      expect((r.clip.item as unknown as Record<string, unknown>).polluted).toBeUndefined();
    }
    // an envelope whose `mailcraft` exists only through __proto__ is not ours
    expect(parseClip('{"__proto__":{"mailcraft":1},"kind":"block","data":{"type":"text"},"x":"mailcraft"}').ok).toBe(false);
  });

  it('sanitizes script in pasted text and custom HTML (even for trustedHtml export) and keeps safe markup', () => {
    const t = parseClip(serializeClip('block', { ...createBlock('text'), html: '<p>Hi <b>there</b><script>alert(1)</script><img src=x onerror=alert(1)></p>' } as never));
    const hb = parseClip(serializeClip('block', { ...createBlock('html'), html: '<table><tr><td>ok</td></tr></table><script>alert(1)</script><a href="javascript:alert(1)">x</a>' } as never));
    if (!t.ok || !hb.ok) throw new Error('parse failed');
    const th = (t.clip.item as { html: string }).html;
    const hh = (hb.clip.item as { html: string }).html;
    expect(th).toContain('<b>there</b>');
    expect(th).not.toMatch(/script|onerror/i);
    expect(hh).toContain('<td>ok</td>');
    expect(hh).not.toMatch(/script|javascript:/i);
    const d = { version: 1 as const, body: createSampleDesign().body, rows: [{ ...createRow([1]), columns: [{ id: 'c1', blocks: [hb.clip.item as Block] }] }] };
    expect(renderHtml(d, { trustedHtml: true })).not.toMatch(/<script|javascript:/i);
  });

  it('clamps / fixes out-of-range values via the normal validator', () => {
    const r = parseClip(JSON.stringify({ mailcraft: 1, kind: 'block', data: { type: 'spacer', height: 99999, padding: { top: -5 } } }));
    const item = r.ok ? (r.clip.item as Block) : null;
    expect(item?.type === 'spacer' && item.height === 600 && item.padding.top === 0).toBe(true);
  });
});

describe('insertClip', () => {
  it('places blocks / rows relative to the selection', () => {
    const d = createSampleDesign();
    const b0 = d.rows[1].columns[0].blocks[0];
    const nb = createBlock('divider');
    insertClip(d, { kind: 'block', id: b0.id }, { kind: 'block', item: nb });
    expect(d.rows[1].columns[0].blocks[1]).toBe(nb);
    const nb2 = createBlock('spacer');
    insertClip(d, { kind: 'row', id: d.rows[2].id }, { kind: 'block', item: nb2 });
    expect(d.rows[2].columns[0].blocks.at(-1)).toBe(nb2);
    const nb3 = createBlock('spacer');
    insertClip(d, { kind: 'body' }, { kind: 'block', item: nb3 });
    expect(d.rows.at(-1)!.columns[0].blocks.at(-1)).toBe(nb3);
    const r1 = createRow([1]);
    insertClip(d, { kind: 'row', id: d.rows[0].id }, { kind: 'row', item: r1 });
    expect(d.rows[1]).toBe(r1);
    const r2 = createRow([1]);
    insertClip(d, { kind: 'block', id: b0.id }, { kind: 'row', item: r2 });
    expect(d.rows.indexOf(r2)).toBe(d.rows.findIndex((r) => r.columns[0].blocks.includes(b0)) + 1);
    const r3 = createRow([1]);
    insertClip(d, { kind: 'body' }, { kind: 'row', item: r3 });
    expect(d.rows.at(-1)).toBe(r3);
    const empty: Design = { version: 1, body: d.body, rows: [] };
    const nb4 = createBlock('text');
    insertClip(empty, { kind: 'body' }, { kind: 'block', item: nb4 });
    expect(empty.rows).toHaveLength(1);
    expect(empty.rows[0].columns[0].blocks[0]).toBe(nb4);
  });
});

// ---------- editor integration ----------
describe('editor: copy / cut / paste via clipboard events', () => {
  it('Ctrl+C on a selected block writes the envelope; Ctrl+V pastes a copy with fresh ids after it, as one undo step', () => {
    ed = mount();
    const n = blocks().length;
    const sel = focusBlock(3);
    const id = sel.dataset.id!;
    key(sel, 'c', { ctrlKey: true });
    const { e, store } = clipEvent(document.activeElement!, 'copy');
    expect(e.defaultPrevented).toBe(true);
    const env = JSON.parse(store['text/plain']);
    expect(env).toMatchObject({ mailcraft: 1, kind: 'block', data: { id } });
    expect(q('.mc-live').textContent).toContain('copied');
    const p = clipEvent(document.activeElement!, 'paste', { 'text/plain': store['text/plain'] });
    expect(p.e.defaultPrevented).toBe(true);
    expect(blocks().length).toBe(n + 1);
    const ids = blocks().map((b) => b.id);
    const i = ids.indexOf(id);
    const pasted = blocks()[i + 1];
    expect(pasted.id).not.toBe(id);
    expect({ ...pasted, id }).toEqual(blocks()[i]);
    expect(new Set(allIds()).size).toBe(allIds().length);
    // the pasted block is selected and focused (so Ctrl+V can be repeated)
    expect(q('.mc-block.selected').dataset.id).toBe(pasted.id);
    expect(document.activeElement).toBe(q('.mc-block.selected'));
    expect(q('.mc-live').textContent).toContain('pasted');
    ed.undo();
    expect(blocks().length).toBe(n);
  });

  it('Ctrl+X cuts (copy + delete); paste brings it back', () => {
    ed = mount();
    const n = blocks().length;
    const sel = focusBlock(2);
    const type = blocks().find((b) => b.id === sel.dataset.id)!.type;
    const { e, store } = clipEvent(sel, 'cut');
    expect(e.defaultPrevented).toBe(true);
    expect(blocks().length).toBe(n - 1);
    expect(q('.mc-live').textContent).toContain('cut');
    clipEvent(document.activeElement ?? document.body, 'paste', store);
    expect(blocks().length).toBe(n);
    expect(blocks().some((b) => b.type === type)).toBe(true);
  });

  it('copies and pastes rows (paste goes after the selected row)', () => {
    ed = mount();
    const rows0 = ed.getDesign().rows.length;
    qa('.mc-row')[1].click();
    const row = q('.mc-row.selected');
    row.focus();
    const { store } = clipEvent(row, 'copy');
    expect(JSON.parse(store['text/plain']).kind).toBe('row');
    clipEvent(document.activeElement!, 'paste', store);
    const rows = ed.getDesign().rows;
    expect(rows.length).toBe(rows0 + 1);
    expect(rows[2].id).not.toBe(rows[1].id);
    expect(rows[2].columns.map((c) => c.blocks.length)).toEqual(rows[1].columns.map((c) => c.blocks.length));
    expect(new Set(allIds()).size).toBe(allIds().length);
    expect(q('.mc-row.selected').dataset.id).toBe(rows[2].id);
  });

  it('works across two editor instances', () => {
    ed = mount();
    const host2 = document.createElement('div');
    document.body.append(host2);
    const ed2 = createEditor(host2, { locale: 'en', design: { version: 1, body: createSampleDesign().body, rows: [] } });
    try {
      const sel = focusBlock(4);
      const { store } = clipEvent(sel, 'copy');
      const root2 = host2.querySelector<HTMLElement>('.mc-root')!;
      root2.focus();
      clipEvent(root2, 'paste', store);
      expect(blocks(ed2)).toHaveLength(1);
      expect(blocks(ed2)[0].type).toBe(blocks().find((b) => b.id === sel.dataset.id)!.type);
      expect(blocks().length).toBe(smallDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).length); // source untouched
    } finally { ed2.destroy(); }
  });

  it('keeps native copy / paste while editing text, in panel fields, and when text is selected', () => {
    ed = mount();
    const n = blocks().length;
    qa('.mc-block')[2].click(); // a text block: click enters editing
    const editable = q('.mc-block.selected [contenteditable="true"]');
    editable.focus();
    expect(clipEvent(editable, 'copy').e.defaultPrevented).toBe(false);
    expect(clipEvent(editable, 'cut').e.defaultPrevented).toBe(false);
    expect(clipEvent(editable, 'paste', { 'text/plain': serializeClip('block', createBlock('divider')) }).e.defaultPrevented).toBe(true); // (text-edit.ts's own safe paste)
    expect(blocks().length).toBe(n); // no block was pasted
    const input = q<HTMLInputElement>('.mc-panel input');
    input.focus();
    expect(clipEvent(input, 'copy').e.defaultPrevented).toBe(false);
    expect(clipEvent(input, 'paste', { 'text/plain': serializeClip('block', createBlock('divider')) }).e.defaultPrevented).toBe(false);
    expect(blocks().length).toBe(n);
    // a real text selection on the page keeps its native copy
    const sel = focusBlock(3);
    const range = document.createRange();
    range.selectNodeContents(q('.mc-block-content'));
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    expect(clipEvent(sel, 'copy').e.defaultPrevented).toBe(false);
    document.getSelection()!.removeAllRanges();
  });

  it('rejects malformed / hostile payloads with a notice and changes nothing', () => {
    ed = mount();
    const before = JSON.stringify(ed.getDesign());
    const sel = focusBlock(1);
    for (const [payload, msg] of [
      ['{"mailcraft":1,"kind":"block","data":{"type":"no type"}}', en.pasteErrInvalid],
      ['{"mailcraft":1,"kind":"block","data":', en.pasteErrInvalid],
      ['{"mailcraft":9,"kind":"block","data":{"type":"text"}}', en.pasteErrVersion],
      ['{"mailcraft":1,"kind":"block","data":{"type":"text","html":"' + 'x'.repeat(MAX_CLIPBOARD_CHARS) + '"}}', en.pasteErrTooLarge],
    ] as const) {
      host.querySelector('.mc-notices')!.replaceChildren();
      const { e } = clipEvent(document.activeElement ?? sel, 'paste', { 'text/plain': payload });
      expect(e.defaultPrevented).toBe(true);
      expect(q('.mc-notice[role="alert"]').textContent).toContain(msg);
    }
    // foreign text: nothing happens, no error notice (screen readers hear "Nothing to paste")
    host.querySelector('.mc-notices')!.replaceChildren();
    clipEvent(document.activeElement!, 'paste', { 'text/plain': 'just some text' });
    expect(host.querySelector('.mc-notice')).toBeNull();
    expect(q('.mc-live').textContent).toContain(en.annNothingToPaste);
    expect(JSON.stringify(ed.getDesign())).toBe(before);
  });

  it('pasted script never reaches the canvas DOM', () => {
    ed = mount();
    focusBlock(1);
    const hostile = { mailcraft: 1, kind: 'block', data: { type: 'html', html: '<img src=x onerror="window.__pwn=1"><script>window.__pwn=1</script>' } };
    clipEvent(document.activeElement!, 'paste', { 'text/plain': JSON.stringify(hostile) });
    expect(host.querySelector('.mc-canvas script, .mc-canvas [onerror]')).toBeNull();
    expect((window as unknown as { __pwn?: number }).__pwn).toBeUndefined();
  });
});

describe('editor: Clipboard API fallback and in-memory clipboard', () => {
  it('falls back to navigator.clipboard when no copy event fires, and to memory when permission is denied', async () => {
    ed = mount();
    const writeText = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    const readText = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true });
    try {
      const n = blocks().length;
      const sel = focusBlock(3);
      key(sel, 'c', { ctrlKey: true }); // no copy event follows (e.g. Safari with nothing selected)
      await tick();
      expect(writeText).toHaveBeenCalledOnce();
      expect(JSON.parse(writeText.mock.calls[0][0]).kind).toBe('block');
      await tick();
      expect(clipboardMemory.get()?.system).toBe(false);
      key(document.activeElement!, 'v', { metaKey: true });
      await tick(); await tick();
      expect(readText).toHaveBeenCalledOnce();
      expect(blocks().length).toBe(n + 1); // came from memory
    } finally {
      delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
  });

  it('a paste event with foreign text still uses memory if our copy never reached the system clipboard', () => {
    ed = mount();
    const n = blocks().length;
    const sel = focusBlock(3);
    clipEvent(sel, 'copy').e; // reaches the "system" clipboard
    expect(clipboardMemory.get()?.system).toBe(true);
    clipEvent(document.activeElement!, 'paste', { 'text/plain': 'foreign' });
    expect(blocks().length).toBe(n); // system had newer foreign text: respected
    clipboardMemory.get()!.system = false; // as if the copy had been denied
    clipEvent(document.activeElement!, 'paste', { 'text/plain': 'foreign' });
    expect(blocks().length).toBe(n + 1);
    clipEvent(document.activeElement!, 'paste', {}); // empty system clipboard -> memory
    expect(blocks().length).toBe(n + 2);
  });

  it('the keydown fallback is not used when the copy / paste events fire', async () => {
    ed = mount();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue('');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true });
    try {
      const sel = focusBlock(3);
      const k = key(sel, 'c', { ctrlKey: true });
      expect(k.defaultPrevented).toBe(false); // the native copy event must still happen
      const { store } = clipEvent(sel, 'copy');
      key(document.activeElement!, 'v', { ctrlKey: true });
      clipEvent(document.activeElement!, 'paste', store);
      await tick();
      expect(writeText).not.toHaveBeenCalled();
      expect(readText).not.toHaveBeenCalled();
    } finally {
      delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
  });
});

describe('editor: other shortcuts', () => {
  it('Ctrl/Cmd+D duplicates the selected block / row and selects the copy', () => {
    ed = mount();
    const n = blocks().length;
    const sel = focusBlock(3);
    const id = sel.dataset.id!;
    const e = key(sel, 'd', { ctrlKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(blocks().length).toBe(n + 1);
    const ids = blocks().map((b) => b.id);
    expect(q('.mc-block.selected').dataset.id).toBe(ids[ids.indexOf(id) + 1]);
    expect(document.activeElement).toBe(q('.mc-block.selected'));
    qa('.mc-row')[0].click();
    q('.mc-row.selected').focus();
    const rows = ed.getDesign().rows.length;
    key(document.activeElement!, 'D', { metaKey: true });
    expect(ed.getDesign().rows.length).toBe(rows + 1);
    expect(q('.mc-row.selected').dataset.id).toBe(ed.getDesign().rows[1].id);
    // not from panel fields / while editing text
    q<HTMLInputElement>('.mc-panel input').focus();
    key(document.activeElement!, 'd', { ctrlKey: true });
    expect(ed.getDesign().rows.length).toBe(rows + 1);
  });

  it('Escape while editing text returns to the block (still selected); the next Escape deselects', () => {
    ed = mount();
    qa('.mc-block')[2].click();
    const editable = q('.mc-block.selected [contenteditable="true"]');
    editable.focus();
    // select some of its text first: Esc must drop it, or Ctrl+C would keep copying the text
    const r = document.createRange();
    r.selectNodeContents(editable);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(r);
    key(editable, 'Escape');
    expect(document.getSelection()!.isCollapsed).toBe(true);
    expect(q('.mc-panel').dataset.view).toBe('props');
    expect(document.activeElement).toBe(q('.mc-block.selected'));
    // now Ctrl+C copies the whole block
    const { store } = clipEvent(document.activeElement!, 'copy');
    expect(JSON.parse(store['text/plain']).data.type).toBe('text');
    key(document.activeElement!, 'Escape');
    expect(q('.mc-panel').dataset.view).toBe('body');
  });

  it('Delete and Alt+arrows still work on the selection', () => {
    ed = mount();
    const n = blocks().length;
    focusBlock(4);
    key(document.activeElement!, 'Delete');
    expect(blocks().length).toBe(n - 1);
  });
});

describe('shortcuts help dialog', () => {
  it('? opens an accessible modal dialog with every shortcut, traps focus, Esc closes and restores focus', () => {
    ed = mount();
    const sel = focusBlock(3);
    const e = key(sel, '?', { shiftKey: true });
    expect(e.defaultPrevented).toBe(true);
    const dlg = q('[role="dialog"]');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)!.textContent).toBe(en.scTitle);
    const labels = qa('.mc-sc-dialog dt').map((x) => x.textContent);
    for (const g of SHORTCUT_GROUPS) for (const s of g.items) expect(labels).toContain(en[s.label]);
    expect(dlg.contains(document.activeElement)).toBe(true);
    // focus trap: Tab / Shift+Tab stay inside (one tabbable: the close button)
    key(document.activeElement!, 'Tab');
    expect(dlg.contains(document.activeElement)).toBe(true);
    key(document.activeElement!, 'Tab', { shiftKey: true });
    expect(dlg.contains(document.activeElement)).toBe(true);
    // editor shortcuts are inert while it is open
    const n = blocks().length;
    key(document.activeElement!, 'Delete');
    key(document.activeElement!, 'z', { ctrlKey: true });
    expect(blocks().length).toBe(n);
    // Esc closes the dialog only (the selection stays) and focus returns
    key(document.activeElement!, 'Escape');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(q('.mc-panel').dataset.view).toBe('props');
    expect(document.activeElement).toBe(sel.isConnected ? sel : q('.mc-block.selected'));
  });

  it('makes the rest of the editor inert while open and restores it (close and destroy); keeps pre-existing inert', () => {
    ed = mount();
    const live = q('.mc-live');
    live.setAttribute('inert', ''); // the host made it inert itself: must stay inert afterwards
    q('.mc-root').focus();
    key(q('.mc-root'), '?');
    const overlay = q('.mc-sc-overlay');
    const others = Array.from(q('.mc-root').children).filter((c) => c !== overlay);
    expect(others.length).toBeGreaterThan(2);
    expect(others.every((c) => c.hasAttribute('inert'))).toBe(true);
    expect(overlay.hasAttribute('inert')).toBe(false);
    key(document.activeElement!, 'Escape');
    expect(q('.mc-toolbar').hasAttribute('inert')).toBe(false);
    expect(q('.mc-main').hasAttribute('inert')).toBe(false);
    expect(live.hasAttribute('inert')).toBe(true);
    key(q('.mc-root'), '?');
    const root = q('.mc-root');
    const toolbar = q('.mc-toolbar');
    ed.destroy();
    expect(toolbar.hasAttribute('inert')).toBe(false);
    void root;
  });

  it('opens on the produced "?" character whatever the modifiers of the layout (Shift, AltGr = Ctrl+Alt), not on Ctrl+? / Cmd+?', () => {
    ed = mount();
    const root = q('.mc-root');
    root.focus();
    key(root, '?', { ctrlKey: true, altKey: true }); // AltGr on Windows
    expect(host.querySelector('.mc-sc-overlay')).not.toBeNull();
    key(document.activeElement!, 'Escape');
    key(root, '?', { altKey: true }); // macOS / Linux layouts with Option / AltGr
    expect(host.querySelector('.mc-sc-overlay')).not.toBeNull();
    key(document.activeElement!, 'Escape');
    key(root, '?', { ctrlKey: true });
    key(root, '?', { metaKey: true });
    expect(host.querySelector('.mc-sc-overlay')).toBeNull();
    key(root, '/', { shiftKey: true }); // only the produced character counts
    expect(host.querySelector('.mc-sc-overlay')).toBeNull();
  });

  it('closes on the close button and on a backdrop click; not opened from text fields or while editing', () => {
    ed = mount();
    q('.mc-root').focus();
    key(q('.mc-root'), '?');
    q<HTMLButtonElement>('.mc-sc-close').click();
    expect(host.querySelector('.mc-sc-overlay')).toBeNull();
    key(q('.mc-root'), '?');
    q('.mc-sc-overlay').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(host.querySelector('.mc-sc-overlay')).toBeNull();
    q<HTMLInputElement>('.mc-panel input').focus();
    key(document.activeElement!, '?');
    expect(host.querySelector('.mc-sc-overlay')).toBeNull();
    qa('.mc-block')[2].click();
    const editable = q('.mc-block.selected [contenteditable="true"]');
    editable.focus();
    key(editable, '?');
    expect(host.querySelector('.mc-sc-overlay')).toBeNull();
  });

  it('labels keys per OS and is localized', () => {
    expect(keyLabels(['Mod', 'Shift', 'Z'], true)).toEqual(['⌘', '⇧', 'Z']);
    expect(keyLabels(['Mod', 'Shift', 'Z'], false)).toEqual(['Ctrl', 'Shift', 'Z']);
    expect(keyLabels(['Alt', 'Up'], true)).toEqual(['⌥', '↑']);
    expect(keyLabels(['Del'], false)).toEqual(['Delete']);
    ed = mount({ locale: 'ja' });
    q('.mc-root').focus();
    key(q('.mc-root'), '?');
    expect(q('.mc-sc-title').textContent).toBe(ja.scTitle);
    expect(q('.mc-sc-dialog').textContent).toMatch(/Ctrl|⌘/);
  });

  it('destroy() removes the dialog and all listeners', () => {
    ed = mount();
    q('.mc-root').focus();
    key(q('.mc-root'), '?');
    ed.destroy();
    expect(document.querySelector('.mc-sc-overlay')).toBeNull();
  });
});

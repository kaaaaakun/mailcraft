import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createI18n, type EditorInstance } from '../src';
import { smallDesign } from './helpers/small-design';
import { en } from '../src/i18n/en';
import { ja } from '../src/i18n/ja';
import { SHORTCUTS, matchShortcut, matchCombo, comboText, shortcutText, shortcutGroups } from '../src/editor/shortcuts';
import { editorCommands, scoreCommand, type PaletteDeps } from '../src/editor/command-palette';
import { foldSearch } from '../src/editor/inserter';

const ev = (key: string, o: Partial<KeyboardEventInit & { code: string }> = {}) => ({ key, code: o.code ?? '', ctrlKey: !!o.ctrlKey, metaKey: !!o.metaKey, altKey: !!o.altKey, shiftKey: !!o.shiftKey });
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};

describe('shortcut registry', () => {
  it('every shortcut has en / ja labels, unique ids, and belongs to one of the four groups', () => {
    const ids = new Set<string>();
    for (const s of SHORTCUTS) {
      expect(ids.has(s.id), s.id).toBe(false);
      ids.add(s.id);
      expect(en[s.label], s.id).toBeTruthy();
      expect(ja[s.label], s.id).toBeTruthy();
    }
    expect(shortcutGroups().map((g) => g.group)).toEqual(['history', 'navigation', 'editing', 'blocks']);
    expect(shortcutGroups().flatMap((g) => g.items)).toHaveLength(SHORTCUTS.length);
  });

  it('matching keeps the previous key handling (modifiers exact, Mod = Ctrl or ⌘)', () => {
    expect(matchShortcut(ev('z', { ctrlKey: true }), 'undo')).toBe(true);
    expect(matchShortcut(ev('Z', { metaKey: true }), 'undo')).toBe(true);
    expect(matchShortcut(ev('z', { ctrlKey: true, shiftKey: true }), 'undo')).toBe(false);
    expect(matchShortcut(ev('Z', { ctrlKey: true, shiftKey: true }), 'redo')).toBe(true);
    expect(matchShortcut(ev('y', { ctrlKey: true }), 'redo')).toBe(true);
    expect(matchShortcut(ev('z', { ctrlKey: true, altKey: true }), 'undo')).toBe(false);
    expect(matchShortcut(ev('d', { metaKey: true }), 'duplicate')).toBe(true);
    expect(matchShortcut(ev('d', { metaKey: true, shiftKey: true }), 'duplicate')).toBe(false);
    // Delete / Backspace, Shift ignored (as before); never with a modifier
    expect(matchShortcut(ev('Backspace'), 'delete')).toBe(true);
    expect(matchShortcut(ev('Delete', { shiftKey: true }), 'delete')).toBe(true);
    expect(matchShortcut(ev('Delete', { ctrlKey: true }), 'delete')).toBe(false);
    expect(matchShortcut(ev('ArrowUp', { altKey: true }), 'move')).toBe(true);
    expect(matchShortcut(ev('ArrowUp', { altKey: true, shiftKey: true }), 'move')).toBe(false);
  });

  it('help: "?" by the produced character (Shift, AltGr, ⌥), not with ⌘ or plain Ctrl; Mod+/ also by key code', () => {
    expect(matchShortcut(ev('?', { shiftKey: true }), 'help')).toBe(true);
    expect(matchShortcut(ev('?', { ctrlKey: true, altKey: true }), 'help')).toBe(true); // AltGr
    expect(matchShortcut(ev('?', { altKey: true }), 'help')).toBe(true);
    expect(matchShortcut(ev('?', { metaKey: true }), 'help')).toBe(false);
    expect(matchShortcut(ev('?', { ctrlKey: true }), 'help')).toBe(false);
    expect(matchShortcut(ev('/', { ctrlKey: true }), 'help')).toBe(true);
    expect(matchShortcut(ev(':', { metaKey: true, code: 'Slash' }), 'help')).toBe(true); // a layout where the key types another char
    expect(matchShortcut(ev('/'), 'help')).toBe(false);
    expect(matchShortcut(ev('k', { metaKey: true }), 'palette')).toBe(true);
    expect(matchCombo(ev('k'), ['Mod', 'K'])).toBe(false);
  });

  it('platform-aware text', () => {
    expect(comboText(['Mod', 'Shift', 'Z'], true)).toBe('⌘⇧Z');
    expect(comboText(['Mod', 'Shift', 'Z'], false)).toBe('Ctrl+Shift+Z');
    expect(shortcutText('palette', false)).toBe('Ctrl+K');
    expect(shortcutText('help', true)).toBe('?');
  });
});

describe('command palette commands', () => {
  const deps = (over: Partial<PaletteDeps> = {}): PaletteDeps => ({
    insertBlock: vi.fn(), insertRow: vi.fn(), undo: vi.fn(), redo: vi.fn(), canUndo: () => true, canRedo: () => false,
    openHelp: vi.fn(), openPreview: vi.fn(), openPreviewDark: vi.fn(), copyHtml: async () => true, announce: vi.fn(), sheetBreakpoint: () => 600, ...over,
  });
  it('lists inserts and available actions only; search works in either language', () => {
    const cmds = editorCommands(createI18n('en').t, deps());
    const ids = cmds.map((c) => c.id);
    expect(ids).toContain('insert:image');
    expect(ids).toContain('row:1:1');
    expect(ids).toContain('undo');
    expect(ids).not.toContain('redo'); // nothing to redo
    expect(ids).not.toContain('gallery'); // no templates
    expect(ids).not.toContain('checks');
    const best = (q: string) => cmds.map((c) => ({ c, s: scoreCommand(c, foldSearch(q)) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)[0]?.c.id;
    expect(best('image')).toBe('insert:image');
    expect(best('画像')).toBe('insert:image');
    expect(best('ダーク')).toBe('preview-dark');
    expect(best('export')).toBe('copy-html');
  });
});

describe('editor: help (?, ⌘/ / Ctrl+/) and palette (⌘K / Ctrl+K)', () => {
  let host: HTMLElement;
  let ed: EditorInstance;
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
  const qa = (sel: string) => Array.from(host.querySelectorAll<HTMLElement>(sel));
  const focusBlock = (n: number) => { qa('.mc-block')[n].click(); const sel = q('.mc-block.selected'); sel.focus(); return sel; };
  const blockCount = () => ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)).length;
  beforeEach(() => { host = document.createElement('div'); document.body.append(host); ed = createEditor(host, { locale: 'en', design: smallDesign() }); });
  afterEach(() => { ed.destroy(); document.body.innerHTML = ''; });

  it('Ctrl+/ opens the help from a text editable too; it lists every registry shortcut and is searchable', () => {
    const blk = focusBlock(0);
    key(blk, '/', { ctrlKey: true });
    const dlg = q('.mc-sc-dialog');
    expect(dlg).toBeTruthy();
    const labels = qa('.mc-sc-dialog dt').map((d) => d.textContent);
    for (const s of SHORTCUTS) expect(labels).toContain(en[s.label]);
    const search = q<HTMLInputElement>('.mc-sc-search');
    expect(document.activeElement).toBe(search);
    search.value = 'dupl';
    search.dispatchEvent(new Event('input'));
    expect(qa('.mc-sc-row').filter((r) => !r.hidden).map((r) => r.querySelector('dt')!.textContent)).toEqual([en.duplicate]);
    search.value = '複製'; // the other language
    search.dispatchEvent(new Event('input'));
    expect(qa('.mc-sc-row').filter((r) => !r.hidden)).toHaveLength(1);
    search.value = 'zzzz';
    search.dispatchEvent(new Event('input'));
    expect(q('.mc-sc-empty').hidden).toBe(false);
    expect(qa('.mc-sc-group').every((g) => g.hidden)).toBe(true);
    key(search, 'Escape');
    expect(host.querySelector('.mc-sc-dialog')).toBeNull();
    expect(document.activeElement).toBe(blk);
  });

  it('Ctrl+K opens the palette (combobox + listbox); typing filters; Enter runs; focus returns', () => {
    const blk = focusBlock(0);
    key(blk, 'k', { ctrlKey: true });
    const input = q<HTMLInputElement>('.mc-cp-input');
    expect(input.getAttribute('role')).toBe('combobox');
    expect(document.getElementById(input.getAttribute('aria-controls')!)!.getAttribute('role')).toBe('listbox');
    expect(document.activeElement).toBe(input);
    expect(q('.mc-cp-dialog').getAttribute('aria-modal')).toBe('true');
    const n0 = blockCount();
    input.value = 'button';
    input.dispatchEvent(new Event('input'));
    const act = document.getElementById(input.getAttribute('aria-activedescendant')!)!;
    expect(act.dataset.cmd).toBe('insert:button');
    expect(act.getAttribute('aria-selected')).toBe('true');
    key(input, 'Enter');
    expect(host.querySelector('.mc-cp-dialog')).toBeNull();
    expect(blockCount()).toBe(n0 + 1);
    // ↓ moves the active option; Esc closes without running
    key(q('.mc-block.selected'), 'k', { metaKey: true });
    const input2 = q<HTMLInputElement>('.mc-cp-input');
    const first = input2.getAttribute('aria-activedescendant');
    key(input2, 'ArrowDown');
    expect(input2.getAttribute('aria-activedescendant')).not.toBe(first);
    key(input2, 'Escape');
    expect(host.querySelector('.mc-cp-dialog')).toBeNull();
    expect(blockCount()).toBe(n0 + 1);
  });

  it('while the palette is open, editor shortcuts do not fire behind it (Delete in the search box)', () => {
    const blk = focusBlock(0);
    const n0 = blockCount();
    key(blk, 'k', { ctrlKey: true });
    key(q('.mc-cp-input'), 'Delete');
    key(q('.mc-cp-input'), 'z', { ctrlKey: true });
    expect(blockCount()).toBe(n0);
  });

  it('toolbar: palette and shortcuts buttons; undo tooltip keys come from the registry', () => {
    const pal = q('.mc-toolbar [data-action="palette"]');
    expect(pal.title).toBe(`${en.cpOpen} (Ctrl+K)`);
    pal.click();
    expect(q('.mc-cp-dialog')).toBeTruthy();
    key(q('.mc-cp-input'), 'Escape');
    q('.mc-toolbar [data-action="shortcuts"]').click();
    expect(q('.mc-sc-dialog')).toBeTruthy();
  });
});

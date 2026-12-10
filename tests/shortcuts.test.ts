import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createI18n, defineBlocks, type EditorInstance } from '../src';
import { productCard } from '../examples/plugins/acme-product-card';
import { smallDesign } from './helpers/small-design';
import { en } from '../src/i18n/en';
import { ja } from '../src/i18n/ja';
import { isImeKeydown, SHORTCUTS, matchShortcut, matchCombo, comboText, shortcutText, shortcutGroups } from '../src/editor/shortcuts';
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

  it('help: "?" by the produced character (Shift, AltGr, ⌥), not with ⌘ or plain Ctrl; Mod+/ only by the produced "/" (never the key code)', () => {
    expect(matchShortcut(ev('?', { shiftKey: true }), 'help')).toBe(true);
    expect(matchShortcut(ev('?', { ctrlKey: true, altKey: true }), 'help')).toBe(true); // AltGr
    expect(matchShortcut(ev('?', { altKey: true }), 'help')).toBe(true);
    expect(matchShortcut(ev('?', { metaKey: true }), 'help')).toBe(false);
    expect(matchShortcut(ev('?', { ctrlKey: true }), 'help')).toBe(false);
    expect(matchShortcut(ev('/', { ctrlKey: true }), 'help')).toBe(true);
    // PR #80 review M1: the physical Slash key is "-" on DE / ES / IT / Nordic (Ctrl+- = zoom out) and "!" on FR
    expect(matchShortcut(ev('-', { ctrlKey: true, code: 'Slash' }), 'help')).toBe(false);
    expect(matchShortcut(ev('!', { ctrlKey: true, code: 'Slash' }), 'help')).toBe(false);
    expect(matchShortcut(ev('-', { metaKey: true, code: 'Slash' }), 'help')).toBe(false);
    expect(matchShortcut(ev('/', { ctrlKey: true, shiftKey: true, code: 'Digit7' }), 'help')).toBe(true); // DE: Shift+7 types "/"
    expect(matchShortcut(ev('F10', { altKey: true }), 'textToolbar')).toBe(true); // m3: F-keys by name
    expect(matchShortcut(ev('F1', { altKey: true }), 'textToolbar')).toBe(false);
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

// PR #80 review m3: the registry is the single source; every combo can match, and every id has a handler.
describe('shortcut bindings (enumeration)', () => {
  const NAMED: Record<string, string> = { Del: 'Delete', Esc: 'Escape', Enter: 'Enter', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Home: 'Home', End: 'End' };
  const eventOf = (combo: string[], mac: boolean) => {
    const k = combo.find((x) => x !== 'Mod' && x !== 'Alt' && x !== 'Shift')!;
    return { key: NAMED[k] ?? (k.length === 1 ? k.toLowerCase() : k), code: '', ctrlKey: combo.includes('Mod') && !mac, metaKey: combo.includes('Mod') && mac, altKey: combo.includes('Alt'), shiftKey: combo.includes('Shift') || k === '?' };
  };
  it('every combo of every shortcut matches its own id (Ctrl and ⌘)', () => {
    for (const s of SHORTCUTS) for (const c of s.combos) for (const mac of [false, true]) {
      expect(matchShortcut(eventOf(c, mac), s.id), `${s.id} ${c.join('+')} mac=${mac}`).toBe(true);
    }
  });
  it('the same combo means one thing per context (only the documented context pairs overlap)', () => {
    const pairs = new Set<string>();
    for (const a of SHORTCUTS) for (const c of a.combos) for (const b of SHORTCUTS) {
      if (a.id !== b.id && matchShortcut(eventOf(c, false), b.id)) pairs.add([a.id, b.id].sort().join('/'));
    }
    // palette (canvas) vs link (in text); Enter / Esc on the canvas vs in the link popover
    expect([...pairs].sort()).toEqual(['editText/linkApplyCancel', 'escape/linkApplyCancel', 'link/palette']);
  });
  it('every id is handled: by matchShortcut in a view, or by a documented context handler; no unknown id is referenced', async () => {
    const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(p: string, e: string): string; readdirSync(p: string): string[] };
    const src = fs.readdirSync('src/editor').filter((f) => f.endsWith('.ts')).map((f) => fs.readFileSync(`src/editor/${f}`, 'utf8')).join('\n');
    const byId = new Set(Array.from(src.matchAll(/matchShortcut\(\w+, '([A-Za-z]+)'\)/g), (m) => m[1]));
    // context keys handled by their views' own key logic (roving lists accept Left / Right / Space too, so they are not 1:1 combos)
    const CONTEXT = ['selectNextPrev', 'selectFirstLast', 'selectParentRow', 'editText', 'escape', 'linkApplyCancel'];
    const ids = SHORTCUTS.map((s) => s.id);
    for (const id of byId) expect(ids, `unknown id ${id}`).toContain(id);
    for (const id of ids) expect(byId.has(id) || CONTEXT.includes(id), `no handler for ${id}`).toBe(true);
    for (const id of CONTEXT) expect(byId.has(id), `${id} is matched by id now: drop it from CONTEXT`).toBe(false);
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
  it('editorCommands: no blocks dependency = built-ins only; plugin types listed after them', () => {
    const builtIn = editorCommands(createI18n('en').t, deps()).filter((c) => c.id.startsWith('insert:')).map((c) => c.id);
    const fake = { types: () => ['text', 'acme/x'], isCustom: (t: string) => t.includes('/'), name: () => 'X block', names: () => ['X block', 'Xブロック'], keywords: () => ['xx'], description: () => 'An x', icon: () => document.createElement('span') };
    const withPlugin = editorCommands(createI18n('en').t, { ...deps(), blocks: fake }).filter((c) => c.id.startsWith('insert:')).map((c) => c.id);
    expect(withPlugin).toEqual([...builtIn, 'insert:acme/x']);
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

  // PR #80 review m1 / m2: IME keys (Safari commits with keyCode 229 and isComposing false) never run / close anything
  const imeKey = (target: EventTarget, k: string, composing: boolean) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, isComposing: composing });
    Object.defineProperty(e, 'keyCode', { value: 229 });
    target.dispatchEvent(e);
    return e;
  };
  it('palette: an IME Enter / Esc (keyCode 229) does not run a command or close it', () => {
    const blk = focusBlock(0);
    const n0 = blockCount();
    key(blk, 'k', { ctrlKey: true });
    const input = q<HTMLInputElement>('.mc-cp-input');
    input.value = 'button';
    input.dispatchEvent(new Event('input'));
    for (const composing of [false, true]) {
      expect(imeKey(input, 'Enter', composing).defaultPrevented).toBe(false);
      imeKey(input, 'Escape', composing);
      expect(host.querySelector('.mc-cp-dialog')).not.toBeNull();
    }
    expect(blockCount()).toBe(n0);
  });
  it('help: Esc while composing in the search box only cancels the composition (dialog stays, selection kept)', () => {
    const blk = focusBlock(0);
    key(blk, '/', { ctrlKey: true });
    const search = q<HTMLInputElement>('.mc-sc-search');
    for (const composing of [true, false]) imeKey(search, 'Escape', composing);
    expect(host.querySelector('.mc-sc-dialog')).not.toBeNull();
    expect(host.querySelector('.mc-block.selected')).not.toBeNull();
    key(search, 'Escape');
    expect(host.querySelector('.mc-sc-dialog')).toBeNull();
  });

  it('palette: patterns (and saved sections) are insert commands; Enter inserts the rows after the selection as one undo step', async () => {
    const { starterPatterns } = await import('../src/templates');
    ed.destroy();
    host.replaceChildren();
    ed = createEditor(host, { locale: 'en', design: smallDesign(), patterns: starterPatterns });
    focusBlock(0);
    const rows0 = ed.getDesign().rows.length;
    key(q('.mc-block.selected'), 'k', { ctrlKey: true });
    const input = q<HTMLInputElement>('.mc-cp-input');
    const cmds = qa('.mc-cp-opt').map((o) => o.dataset.cmd!);
    expect(cmds.filter((c) => c.startsWith('rows:')).length).toBeGreaterThan(0);
    const first = qa('.mc-cp-opt').find((o) => o.dataset.cmd!.startsWith('rows:'))!;
    input.value = first.textContent.replace(/^Insert /, '');
    input.dispatchEvent(new Event('input'));
    expect(document.getElementById(input.getAttribute('aria-activedescendant')!)!.dataset.cmd).toBe(first.dataset.cmd);
    key(input, 'Enter');
    expect(ed.getDesign().rows.length).toBeGreaterThan(rows0);
    ed.undo();
    expect(ed.getDesign().rows.length).toBe(rows0);
  });

  it('palette: saved sections (sections adapter) are insert commands too', async () => {
    const rows = structuredClone(smallDesign().rows.slice(0, 1));
    ed.destroy();
    host.replaceChildren();
    ed = createEditor(host, { locale: 'en', design: smallDesign(), sections: { list: async () => ({ items: [{ id: 'promo', name: 'My promo band', rows }] }), save: async () => { throw new Error('no'); } } });
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    focusBlock(0);
    const rows0 = ed.getDesign().rows.length;
    key(q('.mc-block.selected'), 'k', { ctrlKey: true });
    const input = q<HTMLInputElement>('.mc-cp-input');
    input.value = 'promo band';
    input.dispatchEvent(new Event('input'));
    const act = document.getElementById(input.getAttribute('aria-activedescendant')!)!;
    expect(act.textContent).toContain('Insert My promo band');
    key(input, 'Enter');
    expect(ed.getDesign().rows.length).toBe(rows0 + 1);
  });

  // #97: blocks registered with defineBlocks are insert commands (title in either language, own icon)
  it('palette: custom (plugin) blocks are insert commands too', () => {
    ed.destroy();
    host.replaceChildren();
    ed = createEditor(host, { locale: 'en', design: smallDesign(), blocks: defineBlocks([productCard]) });
    focusBlock(0);
    const count = () => JSON.stringify(ed.getDesign()).split('"acme/product-card"').length - 1;
    const n0 = count();
    for (const query of ['product card', '商品カード']) {
      key(q('.mc-block.selected'), 'k', { ctrlKey: true });
      const input = q<HTMLInputElement>('.mc-cp-input');
      input.value = query;
      input.dispatchEvent(new Event('input'));
      const act = document.getElementById(input.getAttribute('aria-activedescendant')!)!;
      expect(act.textContent).toContain('Insert Product card');
      expect(act.querySelector('.mc-cp-ico svg')).not.toBeNull();
      key(input, 'Enter');
    }
    expect(count()).toBe(n0 + 2);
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

// PR #80 review: every combo handled by keyboard.ts, dispatched as a real keydown in an editor, does what the help says
// (adapted from the reviewer's probe; text / list combos are covered by the text-toolbar / list-view tests and e2e).
describe('shortcut bindings (dispatched in an editor)', () => {
  let host: HTMLElement;
  let ed: EditorInstance;
  const NAMED: Record<string, string> = { Del: 'Delete', Esc: 'Escape', Enter: 'Enter', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Home: 'Home', End: 'End' };
  const init = (combo: string[]): KeyboardEventInit => {
    const k = combo.find((x) => !['Mod', 'Alt', 'Shift'].includes(x))!;
    return { key: NAMED[k] ?? (k.length === 1 ? k.toLowerCase() : k), ctrlKey: combo.includes('Mod'), altKey: combo.includes('Alt'), shiftKey: combo.includes('Shift') || k === '?', bubbles: true, cancelable: true };
  };
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
  const qa = (sel: string) => Array.from(host.querySelectorAll<HTMLElement>(sel));
  const blocks = () => ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
  const focusBlock = (n: number) => { qa('.mc-block')[n].click(); const s = q('.mc-block.selected')!; s.focus(); return s; };
  const send = (t: EventTarget, i: KeyboardEventInit) => { const e = new KeyboardEvent('keydown', i); t.dispatchEvent(e); return e; };
  const here = () => document.activeElement ?? host;
  beforeEach(() => { host = document.createElement('div'); document.body.append(host); ed = createEditor(host, { locale: 'en', design: smallDesign() }); });
  afterEach(() => { ed.destroy(); document.body.innerHTML = ''; });

  const CANVAS = ['undo', 'redo', 'help', 'palette', 'duplicate', 'delete', 'move', 'selectNextPrev', 'selectFirstLast', 'selectParentRow', 'escape', 'editText'];
  for (const s of SHORTCUTS.filter((x) => CANVAS.includes(x.id))) s.combos.forEach((c) => {
    it(`${s.id}: ${c.join('+')}`, () => {
      const i = init(c);
      const n0 = blocks().length;
      const blk = focusBlock(1);
      let ok = false;
      switch (s.id) {
        case 'undo': { send(blk, init(['Del'])); const n1 = blocks().length; send(here(), i); ok = blocks().length === n1 + 1; break; }
        case 'redo': { send(blk, init(['Del'])); const n1 = blocks().length; send(here(), init(['Mod', 'Z'])); send(here(), i); ok = blocks().length === n1; break; }
        case 'help': send(blk, i); ok = !!q('.mc-sc-dialog'); break;
        case 'palette': send(blk, i); ok = !!q('[data-mc-palette]'); break;
        case 'duplicate': send(blk, i); ok = blocks().length === n0 + 1; break;
        case 'delete': send(blk, i); ok = blocks().length === n0 - 1; break;
        case 'move': { const before = blocks().map((b) => b.id).join(); const tgt = c.includes('Up') ? focusBlock(blocks().length - 1) : blk; send(tgt, i); ok = blocks().map((b) => b.id).join() !== before; break; }
        case 'selectNextPrev': case 'selectFirstLast': { const sel0 = q('.mc-block.selected')?.dataset.id; send(blk, i); ok = q('.mc-block.selected, .mc-row.selected')?.dataset.id !== sel0; break; }
        case 'selectParentRow': send(blk, i); ok = !!q('.mc-row.selected'); break;
        case 'escape': send(blk, i); ok = !q('.mc-block.selected'); break;
        case 'editText': send(blk, i); ok = !!document.activeElement?.closest('[data-editable],[data-heading-editable]'); break;
      }
      expect(ok).toBe(true);
    });
  });
});

describe('isImeKeydown (review of #90)', () => {
  it('composing, Safari\'s commit keydown (keyCode 229) and a plain key', () => {
    // (jsdom's KeyboardEventInit has no keyCode: Safari's commit keydown is reproduced by overriding the property)
    const kd = (init: KeyboardEventInit, code?: number) => {
      const e = new KeyboardEvent('keydown', init);
      if (code !== undefined) Object.defineProperty(e, 'keyCode', { value: code });
      return e;
    };
    expect(isImeKeydown(kd({ key: 'Enter', isComposing: true }))).toBe(true);
    expect(isImeKeydown(kd({ key: 'Enter', isComposing: false }, 229))).toBe(true);
    expect(isImeKeydown(kd({ key: 'Enter' }, 13))).toBe(false);
  });
});

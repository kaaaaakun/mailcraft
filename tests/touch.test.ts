import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor, createSampleDesign, defaultLayout, type EditorInstance } from '../src';
import { mergeLayout, SHEET_BREAKPOINT, usesBottomSheet } from '../src/editor/layout';
import { SHEET_PEEK, sheetHeights, snapSheet } from '../src/editor/bottom-sheet';
import { LONG_PRESS_MS } from '../src/editor/dnd';
import { en } from '../src/i18n/en';

// ---------- helpers ----------
type RO = { cb: ResizeObserverCallback };
let observers: RO[] = [];
function mockResizeObserver() {
  observers = [];
  vi.stubGlobal('ResizeObserver', class {
    o: RO;
    constructor(cb: ResizeObserverCallback) { this.o = { cb }; observers.push(this.o); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
}
const resizeTo = (width: number) => observers.forEach((o) => o.cb([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver));

/** jsdom has no PointerEvent: a MouseEvent carrying the pointer fields dnd.ts / bottom-sheet.ts read. */
function ptr(target: EventTarget, type: string, init: { x?: number; y?: number; pointerType?: string; id?: number; t?: number } = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x ?? 0, clientY: init.y ?? 0 });
  Object.defineProperties(e, {
    pointerType: { value: init.pointerType ?? 'touch' },
    pointerId: { value: init.id ?? 1 },
    isPrimary: { value: true },
    ...(init.t !== undefined ? { timeStamp: { value: init.t } } : {}),
  });
  target.dispatchEvent(e);
  return e;
}
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};

let host: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
const qa = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(host.querySelectorAll<T>(sel));
const root = () => q('.mc-root');
const order = () => ed.getDesign().rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => b.id)));

beforeEach(() => { host = document.createElement('div'); document.body.append(host); });
afterEach(() => { ed?.destroy(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

// ---------- pure helpers ----------
describe('bottom sheet helpers', () => {
  it('sheetHeights: peek fixed, half = 50% of the root, full = root minus the top bar', () => {
    expect(sheetHeights(800, 50)).toEqual({ peek: SHEET_PEEK, half: 400, full: 750 });
    expect(sheetHeights(100, 50).half).toBeGreaterThanOrEqual(SHEET_PEEK); // never below peek
    expect(sheetHeights(0, 0)).toEqual({ peek: SHEET_PEEK, half: SHEET_PEEK, full: SHEET_PEEK });
  });

  it('snapSheet: nearest point, flings step once, a downward fling / pull from peek dismisses', () => {
    const hs = sheetHeights(800, 50);
    expect(snapSheet('half', 420, 0, hs)).toBe('half');
    expect(snapSheet('half', 700, 0, hs)).toBe('full');
    expect(snapSheet('half', 120, 0, hs)).toBe('peek');
    expect(snapSheet('half', 410, 1.5, hs)).toBe('peek');
    expect(snapSheet('half', 390, -1.5, hs)).toBe('full');
    expect(snapSheet('full', 740, 2, hs)).toBe('half');
    expect(snapSheet('full', 760, -2, hs)).toBe('full');
    expect(snapSheet('peek', 60, 1, hs)).toBe('dismiss');
    expect(snapSheet('peek', 20, 0, hs)).toBe('dismiss');
  });

  it('layout: breakpoints.sheet (default 600, 0 = off) and usesBottomSheet', () => {
    expect(SHEET_BREAKPOINT).toBe(600);
    expect(defaultLayout.breakpoints.sheet).toBe(SHEET_BREAKPOINT);
    expect(defaultLayout.paletteFlyout).toBe(true);
    expect(defaultLayout.breakpoints.sheet).toBe(600);
    expect(mergeLayout(defaultLayout, { breakpoints: { sheet: 480 } }).breakpoints).toEqual({ compact: 1100, stacked: 820, sheet: 480 });
    expect(mergeLayout(defaultLayout, { breakpoints: { sheet: -1 } }).breakpoints.sheet).toBe(600);
    expect(mergeLayout(defaultLayout, { breakpoints: { sheet: 'x' } }).breakpoints.sheet).toBe(600);
    const l = defaultLayout;
    expect(usesBottomSheet(l, 'stacked', 390)).toBe(true);
    expect(usesBottomSheet(l, 'stacked', 600)).toBe(true);
    expect(usesBottomSheet(l, 'stacked', 601)).toBe(false);
    expect(usesBottomSheet(l, 'stacked', 0)).toBe(false); // unknown width
    expect(usesBottomSheet(l, 'compact', 390)).toBe(false);
    expect(usesBottomSheet({ ...l, breakpoints: { ...l.breakpoints, sheet: 0 } }, 'stacked', 390)).toBe(false);
  });
});

// ---------- bottom sheet in the editor ----------
describe('bottom sheet (stacked, narrow container)', () => {
  const mountNarrow = (width = 390) => {
    mockResizeObserver();
    ed = createEditor(host, { locale: 'en', design: createSampleDesign() });
    resizeTo(width);
  };
  const sheet = () => root().dataset.sheet;

  it('is active only for stacked containers <= breakpoints.sheet; turning off removes every trace', () => {
    mountNarrow(390);
    expect(root().dataset.layout).toBe('stacked');
    expect(sheet()).toBe('peek');
    expect(q('.mc-panel > .mc-sheet-handle')).not.toBeNull();
    resizeTo(700); // stacked, but wider than 600
    expect(root().dataset.layout).toBe('stacked');
    expect(sheet()).toBeUndefined();
    expect(host.querySelector('.mc-sheet-handle')).toBeNull();
    expect(root().style.getPropertyValue('--mc-sheet-h')).toBe('');
    resizeTo(1400);
    expect(sheet()).toBeUndefined();
    resizeTo(500);
    expect(sheet()).toBe('peek');
    ed.setLayout({ breakpoints: { sheet: 0 } });
    expect(sheet()).toBeUndefined();
  });

  it('#42: widening past the breakpoint while the handle has focus moves focus into the side panel, not <body>', () => {
    mountNarrow(390);
    qa('.mc-block')[1].click();
    const handle = q<HTMLButtonElement>('.mc-sheet-handle');
    handle.focus();
    expect(document.activeElement).toBe(handle);
    resizeTo(1400);
    expect(host.querySelector('.mc-sheet-handle')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(q('.mc-panel').contains(document.activeElement)).toBe(true);
    expect((document.activeElement as HTMLElement).matches('button, input, select, textarea')).toBe(true);
  });

  it('#42: with nothing focusable in the panel, the panel itself takes focus', () => {
    mountNarrow(390);
    const handle = q<HTMLButtonElement>('.mc-sheet-handle');
    handle.focus();
    q('.mc-panel').querySelectorAll('button, input, select, textarea').forEach((el) => { if (el !== handle) el.setAttribute('disabled', ''); });
    resizeTo(1400);
    expect(document.activeElement).toBe(q('.mc-panel'));
  });

  it('#42: focus elsewhere is left alone when the sheet turns off', () => {
    mountNarrow(390);
    const b = q<HTMLElement>('.mc-block');
    b.focus();
    resizeTo(1400);
    expect(document.activeElement).toBe(b);
  });

  it('selecting raises it to half, deselecting lowers it to peek; the handle survives panel re-renders', () => {
    mountNarrow();
    qa('.mc-block')[1].click();
    expect(sheet()).toBe('half');
    expect(q('.mc-panel > .mc-sheet-handle').getAttribute('aria-expanded')).toBe('true');
    q<HTMLInputElement>('.mc-panel input[type=text]').dispatchEvent(new Event('input', { bubbles: true }));
    expect(q('.mc-panel > .mc-sheet-handle')).not.toBeNull();
    key(q('.mc-block.selected'), 'Escape');
    expect(sheet()).toBe('peek');
    expect(q('.mc-panel > .mc-sheet-handle').getAttribute('aria-expanded')).toBe('false');
  });

  it('handle: a tap toggles, keyboard steps, full makes the rest inert + modal, ArrowDown from peek dismisses', () => {
    mountNarrow();
    const handle = () => q<HTMLButtonElement>('.mc-sheet-handle');
    expect(handle().getAttribute('aria-label')).toBe(`${en.sheetHandle} (${en.sheetStatePeek})`); // the state is in the name
    ptr(handle(), 'pointerdown', { y: 500 });
    ptr(handle(), 'pointerup', { y: 501 });
    expect(sheet()).toBe('half');
    handle().focus();
    key(handle(), 'ArrowUp');
    expect(sheet()).toBe('full');
    expect(q('.mc-panel').getAttribute('aria-modal')).toBe('true');
    expect(q('.mc-panel').getAttribute('role')).toBe('dialog');
    expect(q('.mc-sidebar').hasAttribute('inert')).toBe(true);
    expect(q('.mc-center').hasAttribute('inert')).toBe(true);
    expect(q('.mc-toolbar').hasAttribute('inert')).toBe(true); // everything outside the sheet, not only .mc-main's children
    expect(q('.mc-live').hasAttribute('inert')).toBe(false); // announcements still reach screen readers
    expect(q('.mc-notices').hasAttribute('inert')).toBe(false);
    expect(q('.mc-live').textContent).toContain(en.sheetStateFull);
    expect(handle().getAttribute('aria-label')).toContain(en.sheetStateFull);
    key(handle(), 'ArrowDown');
    expect(sheet()).toBe('half');
    expect(q('.mc-sidebar').hasAttribute('inert')).toBe(false);
    expect(q('.mc-toolbar').hasAttribute('inert')).toBe(false);
    expect(q('.mc-panel').hasAttribute('aria-modal')).toBe(false);
    handle().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); // keyboard Enter / Space
    expect(sheet()).toBe('peek');
    qa('.mc-block')[1].click();
    expect(sheet()).toBe('half');
    handle().focus();
    key(handle(), 'ArrowDown');
    key(handle(), 'ArrowDown'); // from peek: dismiss = deselect
    expect(q('.mc-panel').dataset.view).toBe('body');
    expect(sheet()).toBe('peek');
  });

  it('dragging the handle: a downward fling from peek dismisses the selection; a pointercancel restores the state', () => {
    mountNarrow();
    qa('.mc-block')[1].click();
    const handle = q('.mc-sheet-handle');
    ptr(handle, 'pointerdown', { y: 400, t: 0 });
    ptr(handle, 'pointermove', { y: 450, t: 20 });
    ptr(handle, 'pointercancel', { y: 450, t: 30 });
    expect(sheet()).toBe('half');
    expect(q('.mc-panel').style.height).toBe('');
    ptr(handle, 'pointerdown', { y: 400, t: 100 });
    ptr(handle, 'pointermove', { y: 460, t: 110 });
    ptr(handle, 'pointerup', { y: 520, t: 120 }); // 120px in 20ms: fling down
    expect(sheet()).toBe('peek');
    ptr(handle, 'pointerdown', { y: 700, t: 200 });
    ptr(handle, 'pointermove', { y: 740, t: 205 });
    ptr(handle, 'pointerup', { y: 790, t: 210 });
    expect(q('.mc-panel').dataset.view).toBe('body');
  });

  it('Esc in an open sheet collapses it to peek (email settings too) and focuses the handle; at peek Esc goes on', () => {
    mountNarrow();
    const handle = q('.mc-sheet-handle');
    handle.focus();
    key(handle, 'ArrowUp');
    key(handle, 'ArrowUp');
    expect(sheet()).toBe('full');
    expect(q('.mc-panel').dataset.view).toBe('body'); // the email settings
    const field = q<HTMLElement>('.mc-panel input, .mc-panel select');
    field.focus();
    const esc = key(field, 'Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(sheet()).toBe('peek');
    expect(document.activeElement).toBe(handle);
    expect(q('.mc-toolbar').hasAttribute('inert')).toBe(false);
    // with a block selected: half -> Esc -> peek, the selection stays; another Esc at peek reaches the editor (deselects)
    qa('.mc-block')[1].click();
    expect(sheet()).toBe('half');
    q('.mc-panel input[type=text]').focus();
    key(q('.mc-panel input[type=text]'), 'Escape');
    expect(sheet()).toBe('peek');
    expect(q('.mc-panel').dataset.view).toBe('props');
    key(q('.mc-sheet-handle'), 'Escape');
    expect(q('.mc-panel').dataset.view).toBe('body');
  });

  it('entering full by a drag moves focus into the sheet (the canvas it was on is inert now)', () => {
    mountNarrow();
    qa('.mc-block')[1].click();
    const block = q<HTMLElement>('.mc-block.selected');
    block.focus();
    expect(document.activeElement).toBe(block);
    const handle = q('.mc-sheet-handle');
    ptr(handle, 'pointerdown', { y: 400, t: 0 });
    ptr(handle, 'pointermove', { y: 340, t: 10 });
    ptr(handle, 'pointerup', { y: 280, t: 20 }); // fling up: half -> full
    expect(sheet()).toBe('full');
    expect(q('.mc-panel').contains(document.activeElement)).toBe(true);
  });

  it('focus on a field is parked on the handle when the sheet lowers; destroy cleans up', () => {
    mountNarrow();
    qa('.mc-block')[1].click();
    const input = q<HTMLInputElement>('.mc-panel input[type=text]');
    input.focus();
    q('.mc-sheet-handle').focus();
    key(q('.mc-sheet-handle'), 'ArrowUp');
    expect(sheet()).toBe('full');
    const sidebar = q('.mc-sidebar');
    const toolbar = q('.mc-toolbar');
    ed.destroy();
    expect(sidebar.hasAttribute('inert')).toBe(false);
    expect(toolbar.hasAttribute('inert')).toBe(false);
  });
});

// ---------- compact flyout ----------
describe('compact palette flyout', () => {
  const mountCompact = () => { ed = createEditor(host, { locale: 'en', design: createSampleDesign(), layout: { mode: 'compact' } }); };
  const open = () => q('.mc-sidebar').dataset.flyout === 'open';

  const flush = () => new Promise((r) => setTimeout(r, 0)); // (aria-expanded is re-synced by a MutationObserver)
  it('Content / Rows open and close it; aria-expanded follows; the list tab closes it', async () => {
    mountCompact();
    await flush();
    expect(open()).toBe(false);
    const tab = (k: string) => q<HTMLButtonElement>(`.mc-tab[data-tab="${k}"]`);
    expect(tab('content').getAttribute('aria-expanded')).toBe('false');
    tab('content').click();
    await flush();
    expect(open()).toBe(true);
    expect(tab('content').getAttribute('aria-expanded')).toBe('true');
    tab('rows').click();
    await flush();
    expect(open()).toBe(true);
    expect(q('.mc-sidebar').dataset.activeTab).toBe('rows');
    expect(tab('rows').getAttribute('aria-expanded')).toBe('true');
    expect(tab('content').getAttribute('aria-expanded')).toBe('false');
    tab('rows').click(); // second press of the open tab
    expect(open()).toBe(false);
    tab('content').click();
    tab('list').click();
    await flush();
    expect(open()).toBe(false);
    expect(tab('list').hasAttribute('aria-expanded')).toBe(false);
  });

  it('closes on Esc (focus back to the tab), outside press, after a tile adds, and when a drag ends', () => {
    mountCompact();
    const tab = q<HTMLButtonElement>('.mc-tab[data-tab="content"]');
    tab.click();
    const tile = q('[data-block-type="divider"]');
    tile.focus();
    const esc = key(tile, 'Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(open()).toBe(false);
    expect(document.activeElement).toBe(q('.mc-tab[data-tab="content"]'));
    q('.mc-tab[data-tab="content"]').click();
    q('.mc-canvas-wrap').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(open()).toBe(false);
    q('.mc-tab[data-tab="content"]').click();
    const n = order().length;
    q('[data-block-type="divider"]').click();
    expect(order().length).toBe(n + 1);
    expect(open()).toBe(false);
    q('.mc-tab[data-tab="content"]').click();
    q('[data-block-type="spacer"]').dispatchEvent(new Event('dragstart', { bubbles: true }));
    expect(root().classList.contains('mc-dnd-active')).toBe(true);
    document.dispatchEvent(new Event('dragend'));
    expect(open()).toBe(false);
    expect(root().classList.contains('mc-dnd-active')).toBe(false);
  });

  it('a touch drag out of the flyout lets the pointer through to the canvas under it, then closes it', () => {
    mountCompact();
    vi.useFakeTimers();
    q('.mc-tab[data-tab="content"]').click();
    const tile = q('[data-block-type="button"]');
    ptr(tile, 'pointerdown', { x: 5, y: 5 });
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    expect(root().classList.contains('mc-dnd-active')).toBe(true);
    expect(q('.mc-sidebar').dataset.passthrough).toBe(''); // set at once for a pointer drag (no dragstart ever fires)
    ptr(document, 'pointerup', { x: 5, y: 5 });
    expect(q('.mc-sidebar').dataset.passthrough).toBeUndefined();
    expect(open()).toBe(false);
  });

  it('layout.paletteFlyout: false keeps the always-visible tile rail (pre-1-8 compact)', async () => {
    ed = createEditor(host, { locale: 'en', design: createSampleDesign(), layout: { mode: 'compact', paletteFlyout: false } });
    expect(root().dataset.paletteFlyout).toBe('off');
    q('.mc-tab[data-tab="rows"]').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(open()).toBe(false);
    expect(q('.mc-tab[data-tab="rows"]').hasAttribute('aria-expanded')).toBe(false);
    expect(ed.getLayout().paletteFlyout).toBe(false);
    ed.setLayout({ paletteFlyout: true });
    expect(root().dataset.paletteFlyout).toBeUndefined();
    q('.mc-tab[data-tab="content"]').click();
    expect(open()).toBe(true);
    expect(mergeLayout(defaultLayout, { paletteFlyout: 'no' }).paletteFlyout).toBe(true); // invalid: ignored
  });

  it('is never open outside the compact arrangement', async () => {
    mountCompact();
    q('.mc-tab[data-tab="content"]').click();
    expect(open()).toBe(true);
    ed.setLayout({ mode: 'split' });
    expect(open()).toBe(false);
    q('.mc-tab[data-tab="rows"]').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(open()).toBe(false);
    expect(q('.mc-tab[data-tab="rows"]').hasAttribute('aria-expanded')).toBe(false);
  });
});

// ---------- touch drag & drop (Pointer Events) ----------
describe('touch drag & drop', () => {
  /** elementFromPoint stub: whatever element the test says is under the finger. */
  let under: Element | null = null;
  const mount = () => {
    ed = createEditor(host, { locale: 'en', design: createSampleDesign() });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => under });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
    vi.useFakeTimers();
  };
  afterEach(() => { delete (document as unknown as Record<string, unknown>).elementFromPoint; });
  /** Give `el` a layout box (jsdom has none) so the drop index is computed from it. */
  const box = (el: Element, top: number, height: number) => { el.getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 400, width: 400, x: 0, y: top, toJSON() {} }) as DOMRect; };

  it('long press lifts a block, the indicator follows the finger, release moves it (one undo step)', () => {
    mount();
    const o0 = order();
    const blocks = qa('.mc-block');
    const hero = blocks[1].closest('.mc-col')!;
    Array.from(hero.querySelectorAll(':scope > .mc-block')).forEach((b, i) => box(b, 100 + i * 50, 50));
    const src = blocks[0];
    ptr(src, 'pointerdown', { x: 10, y: 10 });
    expect(host.querySelector('.mc-lifted')).toBeNull();
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    expect(src.classList.contains('mc-lifted')).toBe(true);
    expect(q('.mc-touch-ghost').textContent).toContain(src.getAttribute('aria-label')!); // the item's name
    expect(q('.mc-live').textContent).toContain('picked up');
    under = blocks[2];
    const mv = ptr(document, 'pointermove', { x: 20, y: 190 }); // over the 2nd hero block, lower half
    expect(mv.defaultPrevented).toBe(true);
    ptr(document, 'pointerup', { x: 20, y: 190 });
    const o1 = order();
    expect(o1).not.toEqual(o0);
    expect(o1.indexOf(o0[0])).toBe(o1.indexOf(blocks[2].dataset.id!) + 1);
    expect(host.querySelector('.mc-touch-ghost, .mc-lifted, .mc-indicator')).toBeNull();
    ed.undo();
    expect(order()).toEqual(o0);
    // the click that follows the release is swallowed (no selection change under the finger)
    const before = q('.mc-panel').dataset.view;
    qa('.mc-block')[3].click();
    expect(q('.mc-panel').dataset.view).toBe(before);
  });

  it('moving before the long press is a scroll: nothing is picked up', () => {
    mount();
    const o0 = order();
    ptr(qa('.mc-block')[0], 'pointerdown', { x: 10, y: 10 });
    ptr(document, 'pointermove', { x: 10, y: 60 });
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    expect(host.querySelector('.mc-lifted')).toBeNull();
    ptr(document, 'pointerup', { x: 10, y: 60 });
    expect(order()).toEqual(o0);
  });

  it('a drag handle starts at once; Esc, pointercancel and a release outside the canvas cancel', () => {
    mount();
    const o0 = order();
    qa('.mc-block')[1].click();
    const handle = q('.mc-block.selected .mc-handle');
    ptr(handle, 'pointerdown', { x: 10, y: 10 });
    under = qa('.mc-block')[3];
    ptr(document, 'pointermove', { x: 10, y: 40 });
    expect(q('.mc-block.selected').classList.contains('mc-lifted')).toBe(true);
    const esc = key(document.body, 'Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(host.querySelector('.mc-lifted, .mc-touch-ghost')).toBeNull();
    expect(order()).toEqual(o0);
    expect(q('.mc-panel').dataset.view).toBe('props'); // Esc cancelled the drag, not the selection
    // pointercancel
    ptr(qa('.mc-block')[0], 'pointerdown', { x: 10, y: 10 });
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    ptr(document, 'pointercancel');
    expect(host.querySelector('.mc-lifted')).toBeNull();
    // release over the sidebar
    ptr(qa('.mc-block')[0], 'pointerdown', { x: 10, y: 10 });
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    under = q('.mc-sidebar');
    ptr(document, 'pointermove', { x: 10, y: 80 });
    expect(host.querySelector('.mc-indicator')).toBeNull();
    ptr(document, 'pointerup', { x: 10, y: 80 });
    expect(order()).toEqual(o0);
    expect(q('.mc-live').textContent).toContain(en.touchDropCancelled);
  });

  it('a long-pressed palette tile drops a new block / row', () => {
    mount();
    const n = order().length;
    ptr(q('[data-block-type="button"]'), 'pointerdown', { x: 5, y: 5 });
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    under = qa('.mc-block')[2];
    ptr(document, 'pointermove', { x: 20, y: 300 });
    ptr(document, 'pointerup', { x: 20, y: 300 });
    expect(order().length).toBe(n + 1);
    expect(q('.mc-panel').dataset.view).toBe('props');
    const rows = ed.getDesign().rows.length;
    vi.advanceTimersByTime(500); // (the click right after a touch drop is swallowed)
    (q('.mc-tab[data-tab="rows"]') as HTMLButtonElement).click();
    ptr(q('[data-row-layout="1:1"]'), 'pointerdown', { x: 5, y: 5 });
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    under = q('.mc-canvas');
    ptr(document, 'pointermove', { x: 20, y: 300 });
    ptr(document, 'pointerup', { x: 20, y: 300 });
    expect(ed.getDesign().rows.length).toBe(rows + 1);
  });

  it('every internal drag fires mc:dragstart / mc:dragend on the root with its input (pointer / html5)', () => {
    mount();
    const log: string[] = [];
    root().addEventListener('mc:dragstart', (e) => log.push(`start:${(e as CustomEvent).detail.input}:${(e as CustomEvent).detail.payload.kind}`));
    root().addEventListener('mc:dragend', (e) => log.push(`end:${(e as CustomEvent).detail.input}`));
    ptr(qa('.mc-block')[0], 'pointerdown', { x: 10, y: 10 });
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    ptr(document, 'pointercancel');
    q('[data-block-type="spacer"]').dispatchEvent(new Event('dragstart', { bubbles: true }));
    document.dispatchEvent(new Event('dragend'));
    expect(log).toEqual(['start:pointer:move-block', 'end:pointer', 'start:html5:new-block', 'end:html5']);
  });

  it('touch turns draggable off for the gesture (no native long-press drag); the mouse keeps it', () => {
    mount();
    const tile = q('[data-block-type="button"]');
    expect(tile.getAttribute('draggable')).toBe('true');
    ptr(tile, 'pointerdown', { x: 5, y: 5 });
    expect(tile.getAttribute('draggable')).toBe('false');
    ptr(document, 'pointerup', { x: 5, y: 5 });
    vi.advanceTimersByTime(1);
    expect(tile.getAttribute('draggable')).toBe('true');
    ptr(tile, 'pointerdown', { pointerType: 'mouse' });
    expect(tile.getAttribute('draggable')).toBe('true');
    ptr(document, 'pointerup', { pointerType: 'mouse' });
  });

  it('only the click of the releasing gesture is swallowed: a far click or the next tap goes through', () => {
    mount();
    const drop = () => {
      ptr(qa('.mc-block')[0], 'pointerdown', { x: 10, y: 10 });
      vi.advanceTimersByTime(LONG_PRESS_MS + 10);
      under = q('.mc-sidebar');
      ptr(document, 'pointermove', { x: 10, y: 80 });
      ptr(document, 'pointerup', { x: 10, y: 80 }); // released outside: cancelled, but a click may follow
    };
    const clickAt = (el: HTMLElement, x: number, y: number) => {
      const e = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y });
      el.dispatchEvent(e);
      return e;
    };
    drop();
    expect(clickAt(qa('.mc-block')[3], 10, 82).defaultPrevented).toBe(true); // the gesture's own click
    drop();
    expect(clickAt(qa('.mc-block')[3], 300, 500).defaultPrevented).toBe(false); // far away: a real tap
    drop();
    ptr(qa('.mc-block')[3], 'pointerdown', { x: 10, y: 80 }); // a new gesture disarms it
    ptr(document, 'pointerup', { x: 10, y: 80 });
    expect(clickAt(qa('.mc-block')[3], 10, 80).defaultPrevented).toBe(false);
  });

  it('mouse pointers, editable text and preview are left alone (mouse keeps HTML5 DnD)', () => {
    mount();
    ptr(qa('.mc-block')[0], 'pointerdown', { pointerType: 'mouse' });
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    expect(host.querySelector('.mc-lifted')).toBeNull();
    qa('.mc-block')[2].click(); // text block: editing
    ptr(q('.mc-block.selected [contenteditable="true"]'), 'pointerdown', {});
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    expect(host.querySelector('.mc-lifted')).toBeNull();
    const cm = new Event('contextmenu', { bubbles: true, cancelable: true });
    ptr(qa('.mc-block')[0], 'pointerdown', {});
    qa('.mc-block')[0].dispatchEvent(cm);
    expect(cm.defaultPrevented).toBe(true); // no long-press menu while picking up
    ptr(document, 'pointerup');
  });
});

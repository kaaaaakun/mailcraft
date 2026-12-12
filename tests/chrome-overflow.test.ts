import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChrome, OVERFLOW_ACTS } from '../src/editor/chrome';
import { createI18n } from '../src';
import { h } from '../src/editor/dom';
import type { EditorCtx } from '../src/editor/context';

const { t } = createI18n('en');

function setup() {
  const canvas = h('div', {});
  const canvasWrap = h('div', {}, canvas);
  const root = h('div', {}, canvasWrap);
  document.body.append(root);
  const state: Record<string, unknown> = {};
  const ctx = { state, t, dom: { canvas, canvasWrap, root, sidebar: h('div', {}), panel: h('div', {}) } } as unknown as EditorCtx;
  const actions = { selectParentRow: vi.fn(), moveItem: vi.fn(), duplicateItem: vi.fn(), deleteItem: vi.fn(), itemName: vi.fn(() => 'Text') };
  const chrome = createChrome(ctx, { actions });
  const bar = h('div', { class: 'mc-chrome' }, h('span', { class: 'mc-handle' }), h('span', { class: 'mc-tag' }, 'Text'), ...chrome.actionBtns('block', 'b1'),
    h('button', { type: 'button', class: 'mc-chrome-ins', 'data-act': 'insert' }));
  const block = h('div', { class: 'mc-block selected', 'data-id': 'b1' }, bar);
  canvas.append(block);
  return { chrome, bar, block, actions, state, root };
}
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const acts = (els: Iterable<Element>) => Array.from(els, (e) => (e as HTMLElement).dataset.act);

describe('block toolbar overflow menu (#43)', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => { env = setup(); });
  afterEach(() => { env.chrome.destroy(); env.root.remove(); });

  it('folds the secondary actions into a "…" menu button, keeping data-act, labels and + last', () => {
    env.chrome.setOverflow(env.bar, true);
    const btn = env.bar.querySelector<HTMLButtonElement>(':scope > .mc-more > .mc-more-btn')!;
    const menu = document.getElementById(btn.getAttribute('aria-controls')!)!;
    expect(btn.getAttribute('aria-haspopup')).toBe('menu');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.getAttribute('aria-label')).toBe('More actions');
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.hidden).toBe(true);
    expect(acts(menu.querySelectorAll('[role="menuitem"]'))).toEqual([...OVERFLOW_ACTS]);
    expect(menu.querySelector('[data-act="dup"]')!.textContent).toBe('Duplicate'); // visible label
    expect(acts(env.bar.querySelectorAll(':scope > button'))).toEqual(['insert']);
    expect(env.bar.lastElementChild!.classList.contains('mc-chrome-ins')).toBe(true);
    expect(env.block.querySelector(':scope > .mc-chrome [data-act="del"]')).not.toBeNull(); // focus keys still resolve
  });

  it('restores the inline buttons (idempotent both ways)', () => {
    env.chrome.setOverflow(env.bar, true);
    env.chrome.setOverflow(env.bar, true);
    expect(env.bar.querySelectorAll('.mc-more')).toHaveLength(1);
    env.chrome.setOverflow(env.bar, false);
    env.chrome.setOverflow(env.bar, false);
    expect(env.bar.querySelector('.mc-more')).toBeNull();
    expect(acts(env.bar.querySelectorAll(':scope > button'))).toEqual([...OVERFLOW_ACTS, 'insert']);
    const del = env.bar.querySelector<HTMLElement>('[data-act="del"]')!;
    expect(del.getAttribute('role')).toBeNull();
    expect(del.hasAttribute('tabindex')).toBe(false);
    expect(del.textContent).toBe('');
  });

  it('keyboard: Enter / ArrowDown / ArrowUp open, arrows Home End wrap, Esc returns to "…" without bubbling', () => {
    env.chrome.setOverflow(env.bar, true);
    const btn = env.bar.querySelector<HTMLButtonElement>('.mc-more-btn')!;
    const menu = env.bar.querySelector<HTMLElement>('[role="menu"]')!;
    btn.focus();
    btn.click(); // keyboard activation: detail 0
    expect(menu.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const cur = () => (document.activeElement as HTMLElement).dataset.act;
    expect(cur()).toBe('select-parent');
    press(document.activeElement!, 'ArrowDown'); expect(cur()).toBe('up');
    press(document.activeElement!, 'End'); expect(cur()).toBe('del');
    press(document.activeElement!, 'ArrowDown'); expect(cur()).toBe('select-parent');
    press(document.activeElement!, 'ArrowUp'); expect(cur()).toBe('del');
    press(document.activeElement!, 'Home'); expect(cur()).toBe('select-parent');
    const outer = vi.fn();
    env.root.addEventListener('keydown', outer);
    press(document.activeElement!, 'Escape');
    expect(outer).not.toHaveBeenCalled(); // the editor's staged Esc must not deselect
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(btn);
    press(btn, 'ArrowUp');
    expect(menu.hidden).toBe(false);
    expect(cur()).toBe('del');
    press(document.activeElement!, 'Tab');
    expect(menu.hidden).toBe(true);
  });

  it('activating an item runs the action, closes the menu and sends keyboard focus back to "…"', () => {
    env.chrome.setOverflow(env.bar, true);
    const btn = env.bar.querySelector<HTMLButtonElement>('.mc-more-btn')!;
    btn.click();
    env.bar.querySelector<HTMLButtonElement>('[data-act="dup"]')!.click();
    expect(env.actions.duplicateItem).toHaveBeenCalledWith('block', 'b1');
    expect(env.bar.querySelector<HTMLElement>('[role="menu"]')!.hidden).toBe(true);
    expect(env.state.focusOverride).toBe('act|b1|more');
    env.bar.querySelector<HTMLButtonElement>('[data-act="down"]')!.click();
    expect(env.actions.moveItem).toHaveBeenCalledWith('block', 'b1', 1);
  });

  it('pointer outside closes; pointer inside does not', () => {
    env.chrome.setOverflow(env.bar, true);
    const menu = env.bar.querySelector<HTMLElement>('[role="menu"]')!;
    env.bar.querySelector<HTMLButtonElement>('.mc-more-btn')!.click();
    menu.querySelector('[data-act="up"]')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(false);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(true);
  });

  it('row toolbars fold without select-parent', () => {
    const bar = h('div', { class: 'mc-chrome mc-chrome-row' }, ...env.chrome.actionBtns('row', 'r1'));
    env.chrome.setOverflow(bar, true);
    expect(acts(bar.querySelectorAll('[role="menuitem"]'))).toEqual(['up', 'down', 'dup', 'del']);
  });
});

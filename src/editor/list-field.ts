import type { I18n } from '../i18n/index.js';
import { h } from './dom.js';
import { icon } from './icons.js';

// ---------- repeatable list field of a custom block's panel (CustomListField) ----------
//
//   fieldset.mc-list  [legend: label  (count / max)]
//   ├─ ol
//   │   ├─ li.mc-list-item[data-index=0]  ┌ grip (drag / arrow keys) · "Link 1 · Shop" · ↑ ↓ 🗑 ┐
//   │   │                                 └ the item's own fields                              ┘
//   │   └─ li.mc-list-item[data-index=1]  ...
//   └─ button "+ Add link"
//
// Every add / remove / move is one store change (= one undo step) and re-renders the panel; focus then goes back to the
// same control of the moved item (or to the neighbour / the add button) and the result is announced (aria-live).

export type ListOp =
  | { op: 'add' }
  | { op: 'remove'; index: number }
  | { op: 'move'; from: number; to: number };

export interface ListFieldOptions {
  i18n: I18n;
  /** Stable name of the list (data-list on the fieldset, to find the re-rendered controls again). */
  name: string;
  label: string;
  /** What one item is called, for the add button ("link" -> "Add link"). */
  itemKind: string;
  /** Number of items now, and the bounds. */
  count: number;
  min: number;
  max: number;
  /** Card title of item i ("Link 1") and its short name for announcements ("Shop", or "Link 1" without a title). */
  title(i: number): { label: string; name: string };
  /** The item's own controls. */
  body(i: number): Node[];
  /** Applies the operation as one undo step (and re-renders the panel synchronously). */
  apply(op: ListOp): void;
  announce?: (message: string) => void;
}

/** Text inputs keep Alt+Up / Alt+Down for themselves (caret moves on macOS). */
const typing = (el: EventTarget | null) => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'color', 'range'].includes(el.type)) || (el instanceof HTMLElement && el.isContentEditable);

export function listField(o: ListFieldOptions): HTMLElement {
  const tt = o.i18n.t.bind(o.i18n);
  const fs = h('fieldset', { class: 'mc-list', 'data-list': o.name });
  // the panel element stays while its content is replaced: the re-rendered controls are looked up there
  const host = () => fs.closest('.mc-panel') ?? fs.ownerDocument;
  const find = (sel: string) => Array.from(host().querySelectorAll<HTMLElement>('.mc-list')).find((l) => l.dataset.list === o.name)?.querySelector<HTMLElement>(sel) ?? null;
  /** Focus the first of the selectors that matches an enabled control (a disabled button cannot take focus). */
  const focusAfter = (...sels: string[]) => {
    for (const sel of [...sels, '.mc-list-add']) {
      const el = find(sel);
      if (el && !(el as HTMLButtonElement).disabled) { el.focus({ preventScroll: false }); return; }
    }
  };

  function move(from: number, to: number, via: 'up' | 'down' | 'grip') {
    if (to < 0 || to >= o.count || to === from) return;
    const { name } = o.title(from);
    o.apply({ op: 'move', from, to });
    // the same control of the moved item; at the top / bottom the arrow just used is disabled: the grip then
    const own = via === 'grip' || (via === 'up' && to === 0) || (via === 'down' && to === o.count - 1) ? 'grip' : via;
    focusAfter(`.mc-list-item[data-index="${to}"] [data-list-act="${own}"]`);
    o.announce?.(tt('listMoved', { item: name, pos: to + 1, count: o.count }));
  }
  function remove(i: number) {
    if (o.count <= o.min) return;
    const { name } = o.title(i);
    o.apply({ op: 'remove', index: i });
    const left = o.count - 1;
    // the neighbour's remove button (removing in a row), or its grip once the minimum is reached
    const at = `.mc-list-item[data-index="${Math.min(i, left - 1)}"]`;
    focusAfter(...(left ? [`${at} [data-list-act="remove"]`, `${at} [data-list-act="grip"]`] : []));
    o.announce?.(tt('listRemoved', { item: name, count: left }));
  }
  function add() {
    if (o.count >= o.max) return;
    o.apply({ op: 'add' });
    // into the new item's first field (it is there to be filled in)
    const i = o.count;
    focusAfter(`.mc-list-item[data-index="${i}"] .mc-list-body :is(input, textarea, select)`);
    o.announce?.(tt('listAdded', { item: o.title(i).name, count: i + 1 }));
  }

  // ---- drag (pointer events: mouse, pen and touch alike) ----
  let drag: { from: number; to: number; y0: number; id: number; on: boolean; item: HTMLElement; grip: HTMLElement } | null = null;
  const items = () => Array.from(fs.querySelectorAll<HTMLElement>(':scope > ol > .mc-list-item'));
  const clearMarks = () => { for (const el of items()) el.classList.remove('mc-list-drop-before', 'mc-list-drop-after', 'mc-list-dragging'); };
  function dragMove(e: PointerEvent) {
    const d = drag;
    if (d?.id !== e.pointerId) return;
    const dy = e.clientY - d.y0;
    if (!d.on) {
      if (Math.abs(dy) < 4) return;
      d.on = true;
      d.item.classList.add('mc-list-dragging');
    }
    e.preventDefault();
    d.item.style.transform = `translateY(${dy}px)`;
    // the target: the farthest slot whose midpoint the pointer passed (the dragged card itself is the "no move" slot)
    const list = items();
    let to = d.from;
    list.forEach((el, i) => {
      if (i === d.from) return;
      const r = el.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      if (i < d.from && e.clientY < mid) to = Math.min(to, i);
      if (i > d.from && e.clientY > mid) to = Math.max(to, i);
    });
    d.to = to;
    for (const [i, el] of list.entries()) {
      el.classList.toggle('mc-list-drop-before', to < d.from && i === to);
      el.classList.toggle('mc-list-drop-after', to > d.from && i === to);
    }
  }
  function dragEnd(pointerId: number, commit: boolean) {
    const d = drag;
    if (d?.id !== pointerId) return;
    drag = null;
    d.item.style.transform = '';
    clearMarks();
    if (d.grip.hasPointerCapture(pointerId)) d.grip.releasePointerCapture(pointerId);
    if (commit && d.on && d.to !== d.from) move(d.from, d.to, 'grip');
  }

  const card = (i: number): HTMLElement => {
    const { label } = o.title(i);
    const n = { item: o.title(i).name };
    const btn = (act: 'up' | 'down' | 'remove', ico: 'up' | 'down' | 'trash', aria: string, disabled: boolean, onClick: () => void) =>
      h('button', { type: 'button', class: 'mc-list-btn', 'data-list-act': act, 'aria-label': aria, title: aria, disabled, 'on:click': onClick }, icon(ico, 14));
    const grip = h('button', {
      type: 'button', class: 'mc-list-grip', 'data-list-act': 'grip',
      'aria-label': tt('listGrip', n), title: tt('listGrip', n), 'aria-keyshortcuts': 'ArrowUp ArrowDown Home End',
    }, icon('grip', 14));
    grip.addEventListener('keydown', (e) => {
      const to = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: o.count - 1 }[e.key];
      if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      move(i, to, 'grip');
    });
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || o.count < 2) return;
      drag = { from: i, to: i, y0: e.clientY, id: e.pointerId, on: false, item, grip };
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener('pointermove', dragMove);
    grip.addEventListener('pointerup', (e) => dragEnd(e.pointerId, true));
    grip.addEventListener('pointercancel', (e) => dragEnd(e.pointerId, false));
    grip.addEventListener('lostpointercapture', (e) => dragEnd(e.pointerId, false));
    const item = h('li', { class: 'mc-list-item', 'data-index': String(i) },
      h('div', { class: 'mc-list-head' },
        grip,
        h('span', { class: 'mc-list-title' }, label),
        btn('up', 'up', tt('listMoveUp', n), i === 0, () => move(i, i - 1, 'up')),
        btn('down', 'down', tt('listMoveDown', n), i === o.count - 1, () => move(i, i + 1, 'down')),
        btn('remove', 'trash', tt('listRemove', n), o.count <= o.min, () => remove(i))),
      h('div', { class: 'mc-list-body', role: 'group', 'aria-label': label }, ...o.body(i)));
    // Alt+Up / Alt+Down anywhere in the card (except while typing in a text field)
    item.addEventListener('keydown', (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || typing(e.target)) return;
      e.preventDefault();
      move(i, e.key === 'ArrowUp' ? i - 1 : i + 1, 'grip');
    });
    // the item's name can change while typing (titleKey field): keep the header and the button names current
    const rename = () => {
      const t = o.title(i);
      const m = { item: t.name };
      const head = item.querySelector('.mc-list-title');
      if (head) head.textContent = t.label;
      item.querySelector('.mc-list-body')?.setAttribute('aria-label', t.label);
      for (const [act, key] of [['grip', 'listGrip'], ['up', 'listMoveUp'], ['down', 'listMoveDown'], ['remove', 'listRemove']] as const) {
        const el = item.querySelector(`[data-list-act="${act}"]`);
        el?.setAttribute('aria-label', tt(key, m));
        el?.setAttribute('title', tt(key, m));
      }
    };
    item.addEventListener('input', rename);
    item.addEventListener('change', rename);
    return item;
  };
  // Escape cancels a drag (the card snaps back)
  fs.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drag) { e.preventDefault(); e.stopPropagation(); dragEnd(drag.id, false); }
  });

  const full = o.count >= o.max;
  const countText = tt('listCount', { count: o.count, max: o.max });
  fs.append(
    h('legend', { class: 'mc-field-label mc-list-legend' }, h('span', {}, o.label), h('span', { class: 'mc-list-count' }, countText)),
    o.count ? h('ol', { class: 'mc-list-items' }, ...Array.from({ length: o.count }, (_, i) => card(i))) : h('p', { class: 'mc-hint mc-list-empty' }, tt('listEmpty')),
    h('button', { type: 'button', class: 'mc-list-add', disabled: full, 'on:click': add, ...(full ? { title: tt('listFull', { max: o.max }) } : {}) },
      icon('plus', 14), h('span', {}, tt('listAdd', { item: o.itemKind }))),
    ...(full ? [h('p', { class: 'mc-hint mc-list-limit' }, tt('listFull', { max: o.max }))] : []),
    ...(o.min && o.count <= o.min ? [h('p', { class: 'mc-hint mc-list-limit' }, tt('listMin', { min: o.min }))] : []),
  );
  return fs;
}

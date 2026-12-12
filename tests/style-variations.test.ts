import { describe, expect, it } from 'vitest';
import { applyStyleVariation, auditDesign, createDesign, createEditor, normalizeStyleVariations, type Design, type StyleVariation } from '../src';
import { contrastRatio, parseColorAlpha } from '../src/core/color';
import { EditorStore } from '../src/core/store';
import { renderPanel } from '../src/editor/panel';
import { createI18n } from '../src/i18n';
import { starterTemplates, starterStyleVariations } from '../src/templates';

const ratio = (a: string, b: string) => contrastRatio(parseColorAlpha(a)!, parseColorAlpha(b)!);
const contrast = (d: Design) => auditDesign(d).filter((i) => i.code === 'contrast-low' || i.code === 'dark-contrast-low').map((i) => `${i.code} ${i.blockId}`).sort();

describe('style variations (4-5): normalizeStyleVariations', () => {
  it('keeps valid entries (copied, styles validated), drops the rest; unique ids; at most 12 of the first 50; throwing getters skipped', () => {
    const src = { id: 'navy', title: { en: 'Navy', ja: 'ネイビー' }, styles: { heading: { color: '#1e3a5f' }, button: { backgroundColor: 'red;x', color: '#ffffff' } } };
    const list = normalizeStyleVariations([
      src,
      { id: 'navy', title: 'Dup', styles: { heading: { color: '#000000' } } },
      { id: 'bad id!', title: 'X', styles: { heading: { color: '#000000' } } },
      { id: 'empty', title: 'E', styles: { button: { backgroundColor: 'url(x)' } } },
      { id: 'notitle', title: '', styles: { heading: { color: '#000000' } } },
      { get id(): string { throw new Error('x'); }, title: 'T', styles: {} },
      null, 'x',
      { id: 'plain', title: ' Plain ', styles: { text: { fontSize: 999 } } },
    ]);
    expect(list).toEqual([
      { id: 'navy', title: { en: 'Navy', ja: 'ネイビー' }, styles: { heading: { color: '#1e3a5f' }, button: { color: '#ffffff' } } },
      { id: 'plain', title: 'Plain', styles: { text: { fontSize: 120 } } },
    ]);
    src.styles.heading.color = '#ff0000';
    expect(list[0].styles.heading?.color).toBe('#1e3a5f'); // (a copy)
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `v${i}`, title: `V${i}`, styles: { heading: { color: '#000000' } } }));
    expect(normalizeStyleVariations(many)).toHaveLength(12);
    expect(normalizeStyleVariations([...Array.from({ length: 50 }, () => null), many[0]])).toEqual([]);
    expect(normalizeStyleVariations(undefined)).toEqual([]);
  });
  it('the built-in variations are valid and meet AA on white (text 4.5, headings 3, button labels 4.5)', () => {
    expect(normalizeStyleVariations(starterStyleVariations)).toEqual(starterStyleVariations);
    for (const v of starterStyleVariations) {
      const s = v.styles;
      expect(ratio(s.text!.color!, '#ffffff'), v.id).toBeGreaterThanOrEqual(4.5);
      expect(ratio(s.heading!.color!, '#ffffff'), v.id).toBeGreaterThanOrEqual(3);
      expect(ratio(s.button!.color!, s.button!.backgroundColor!), v.id).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('style variations: applying', () => {
  it('switching never adds a contrast finding to any starter template (en / ja, light and dark), and restyles blocks', () => {
    for (const tpl of starterTemplates) for (const locale of ['en', 'ja']) for (const v of starterStyleVariations) {
      const d = tpl.create({ locale });
      const before = contrast(d);
      const res = applyStyleVariation(d, v);
      expect(d.body.styles).toEqual(v.styles);
      expect(contrast(d).filter((x) => !before.includes(x)), `${tpl.id} ${locale} ${v.id}`).toEqual([]);
      expect(res.changed, `${tpl.id} ${v.id}`).toBeGreaterThan(0);
    }
  });
  it('the result does not depend on the variation applied before (A → B → A gives the first A; #141 minor 1)', () => {
    const vs = starterStyleVariations;
    for (const tpl of starterTemplates) for (const locale of ['en', 'ja']) for (const [i, a] of vs.entries()) {
      const first = tpl.create({ locale });
      applyStyleVariation(first, a);
      for (const b of [vs[(i + 1) % vs.length], vs[(i + 3) % vs.length]]) { // (two others each; Classic → Navy is the reported case)
        const d = structuredClone(first);
        applyStyleVariation(d, b);
        applyStyleVariation(d, a);
        expect(JSON.stringify(d), `${tpl.id} ${locale} ${a.id}→${b.id}→${a.id}`).toBe(JSON.stringify(first));
      }
    }
   }, 60_000);
  it('panel: the picker switches the design as one undo step, marks the current one and announces it (ja)', () => {
    const store = new EditorStore(starterTemplates[0].create({ locale: 'ja' }));
    const said: string[] = [];
    const ctx = { store, i18n: createI18n('ja'), upload: async () => ({ ok: false }) as never, collapsed: new Set<string>(), announce: (m: string) => said.push(m), styleVariations: starterStyleVariations };
    let el = renderPanel(ctx, 'body');
    const group = el.querySelector('.mc-sv-list')!;
    expect(el.querySelector(`#${group.getAttribute('aria-labelledby')}`)!.textContent).toBe('スタイルバリエーション');
    const btns = [...group.querySelectorAll<HTMLButtonElement>('.mc-sv')];
    expect(btns.map((b) => b.textContent)).toEqual(['クラシック', 'ネイビー', 'フォレスト', 'サンセット', 'バイオレット', 'モノクロ']);
    expect(btns.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    const before = JSON.stringify(store.design);
    const steps = store.getHistory().entries.length;
    btns[2].click();
    expect(store.design.body.styles).toEqual(starterStyleVariations[2].styles);
    expect(store.getHistory().entries.length).toBe(steps + 1);
    expect(said.at(-1)).toMatch(/^「フォレスト」を適用しました。\d+ 個のブロックを変更/);
    el = renderPanel(ctx, 'body');
    expect(el.querySelector('.mc-sv[data-style-variation="forest"]')!.getAttribute('aria-pressed')).toBe('true');
    const reordered = Object.fromEntries(Object.entries(store.design.body.styles!).reverse());
    store.design.body.styles = reordered; // (a saved design may list the groups in another order)
    expect(renderPanel(ctx, 'body').querySelector('.mc-sv[data-style-variation="forest"]')!.getAttribute('aria-pressed')).toBe('true');
    store.undo();
    expect(JSON.stringify(store.design)).toBe(before);
    expect(renderPanel({ ...ctx, styleVariations: [] }, 'body').querySelector('.mc-sv-list')).toBeNull();
    // a refused change (e.g. a content lock puts the design back): no announcement
    const n = said.length;
    const refuse = Object.assign(Object.create(Object.getPrototypeOf(store) as object) as EditorStore, store, { change: () => false });
    renderPanel({ ...ctx, store: refuse }, 'body').querySelector<HTMLButtonElement>('.mc-sv[data-style-variation="navy"]')!.click();
    expect(said.length).toBe(n);
  });
  it('editor option: the Styles section shows the valid entries; none given = no picker', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const opts = { design: createDesign(), styleVariations: [{ id: 'x', title: 'X', styles: { heading: { color: '#123456' } } }, { id: 'bad', title: 'B', styles: {} } as StyleVariation] };
    let ed = createEditor(host, opts);
    expect([...host.querySelectorAll('.mc-panel .mc-sv')].map((b) => b.getAttribute('data-style-variation'))).toEqual(['x']);
    ed.destroy();
    ed = createEditor(host, { design: createDesign() });
    expect(host.querySelector('.mc-panel .mc-sv-list')).toBeNull();
    ed.destroy();
    host.remove();
  });
});

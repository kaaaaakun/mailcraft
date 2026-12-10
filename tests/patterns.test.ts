/**
 * Starter patterns (src/templates/patterns.ts, ROADMAP 4-2 step 2): every pattern, in every language, gives valid rows
 * that export cleanly and pass the pre-send checks inside an email (no errors, warnings or infos), with WCAG contrast in
 * light and dark mode on the pattern's own row backgrounds (so it does not depend on the email around it).
 */
import { describe, expect, it } from 'vitest';
import { getStarterPattern, starterPatterns, TEMPLATE_MERGE_TAGS, starterTemplates } from '../src/templates';
import { base, footer, heading, row } from '../src/templates/kit';
import { renderHtml } from '../src/core/render';
import { validateDesign } from '../src/core/validate';
import { contrastRatio, parseColor } from '../src/core/color';
import { auditDesign } from '../src/core/audit';
import type { Block, Design, Row } from '../src/core/types';
import { byteLength, htmlProblems } from './helpers/htmlCheck';

const LOCALES = ['en', 'ja'] as const;
const blocksOf = (rows: Row[]) => rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => ({ r, b }))));
const ids = (rows: Row[]) => rows.flatMap((r) => [r.id, ...r.columns.flatMap((c) => [c.id, ...c.blocks.map((b) => b.id)])]);

/** The pattern inside a minimal email: an h1 first (unless the pattern has one) and a footer (unless it is one). */
export function inEmail(rows: Row[], locale: 'en' | 'ja'): Design {
  const d = base(locale, locale === 'ja' ? 'パターンの確認用のプレビューテキストです。' : 'A preview text long enough for the checks.');
  const hasH1 = blocksOf(rows).some(({ b }) => b.type === 'heading' && b.level === 1);
  const json = JSON.stringify(rows);
  if (!hasH1) d.rows.push(row([1], [[heading(locale === 'ja' ? 'メールの見出し' : 'Email title', { level: 1 })]], { padding: { top: 16, right: 0, bottom: 8, left: 0 } }));
  d.rows.push(...rows);
  if (!json.includes('{{unsubscribe_url}}')) d.rows.push(footer({ reason: 'Why you get this.', preferences: 'Preferences', unsubscribe: 'Unsubscribe', address: '{{company_name}} &middot; {{company_address}}' }));
  return d;
}

describe('starter patterns: registry', () => {
  it('has the 8 patterns with unique ids, names, descriptions, categories and tags', () => {
    expect(starterPatterns.map((p) => p.id)).toEqual(['hero', 'features-3', 'testimonial', 'cta-band', 'product-grid', 'section-break', 'order-summary', 'footer-social']);
    for (const p of starterPatterns) {
      for (const l of LOCALES) {
        expect(p.name[l].length, p.id).toBeGreaterThan(1);
        expect(p.description[l].length, p.id).toBeGreaterThan(10);
      }
      expect(p.tags.length).toBeGreaterThan(2);
    }
    expect(Object.isFrozen(starterPatterns)).toBe(true);
    expect(getStarterPattern('hero')?.category).toBe('header');
    expect(getStarterPattern('nope')).toBeUndefined();
  });

  it('create() gives fresh rows with new ids each time; unknown locales fall back to English', () => {
    const a = getStarterPattern('product-grid')!.create();
    const b = getStarterPattern('product-grid')!.create();
    expect(ids(a).some((id) => ids(b).includes(id))).toBe(false);
    expect(JSON.stringify(getStarterPattern('hero')!.create({ locale: 'fr' })).replace(/"id":"[^"]+"/g, '')).toBe(JSON.stringify(getStarterPattern('hero')!.create({ locale: 'en' })).replace(/"id":"[^"]+"/g, ''));
    expect(JSON.stringify(getStarterPattern('hero')!.create({ locale: 'ja-JP' }))).toContain('ぜんぶ、ここに');
  });

  it('every documented merge tag is used by a template or a pattern', () => {
    const used = new Set([...starterTemplates.flatMap((t) => [...t.mergeTags]), ...starterPatterns.flatMap((p) => [...p.mergeTags])]);
    for (const k of Object.keys(TEMPLATE_MERGE_TAGS)) expect(used.has(k as never), k).toBe(true);
  });
});

describe('starter patterns: every pattern and language', () => {
  for (const p of starterPatterns) {
    for (const locale of LOCALES) {
      it(`${p.id} (${locale})`, () => {
        const rows = p.create({ locale });
        expect(rows.length).toBeGreaterThan(0);
        const d = inEmail(rows, locale);

        // valid as-is
        const v = validateDesign(d);
        expect(v.errors, JSON.stringify(v.errors)).toEqual([]);
        expect(v.design).toEqual(d);

        // exports cleanly and small
        const html = renderHtml(d, { title: p.name[locale] });
        expect(htmlProblems(html)).toEqual([]);
        expect(byteLength(renderHtml({ ...d, rows }))).toBeLessThan(30 * 1024);

        // merge tags: exactly the declared ones, all documented; links are merge tags; no placeholders
        const json = JSON.stringify(rows);
        const used = new Set([...json.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/g)].map((m) => m[1]));
        expect([...used].sort()).toEqual([...p.mergeTags].sort());
        for (const tag of used) expect(Object.keys(TEMPLATE_MERGE_TAGS), tag).toContain(tag);
        expect(json).not.toMatch(/example\.(com|net|org)|lorem|href=\\"#\\"/i);
        for (const m of json.matchAll(/href=\\"([^"\\]*)/g)) expect(m[1], 'link').toMatch(/^\{\{[a-z_]+\}\}/);

        // every row has its own background in light and dark mode (independent of the email's body colors)
        for (const r of rows) {
          expect(r.backgroundColor, `${p.id} row bg`).toBeTruthy();
          expect(r.dark?.backgroundColor, `${p.id} row dark bg`).toBeTruthy();
        }

        // readable sizes, heading levels at most h1 for the hero, h2/h3 elsewhere
        for (const { b } of blocksOf(rows)) {
          if ('fontSize' in b) expect(b.fontSize, `${b.type} font size`).toBeGreaterThanOrEqual(14);
          if (b.type === 'heading') expect(b.level).toBe(p.id === 'hero' ? 1 : b.level === 3 ? 3 : 2);
          if (b.type === 'button') expect(b.text.trim().length).toBeGreaterThan(1);
        }
        for (const m of json.matchAll(/font-size:(\d+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(14);

        // pre-send checks inside an email: nothing
        const issues = auditDesign(d, { subject: p.name[locale] });
        // (the product grid's image slots are empty on purpose: the check asks for the product photos until they are set)
        const slots = p.id === 'product-grid' ? [[2, 0], [2, 1], [3, 0], [3, 1]].map(([r, c]) => `error image-src-missing rows[${r}].columns[${c}].blocks[0]`) : [];
        expect(issues.map((i) => `${i.severity} ${i.code} ${i.path}`)).toEqual(slots);

        // headings fit one line at 320 px when the column is full width (single-column or stacked rows): CJK text wraps
        // between any two characters, so a longer headline breaks mid-word (「ひと/つ」) or leaves an orphan (issue #84)
        if (locale === 'ja') {
          for (const r of rows) {
            if (r.ratios.length > 1 && !r.stackOnMobile) continue;
            for (const c of r.columns) for (const b of c.blocks) {
              if (b.type !== 'heading') continue;
              const avail = 320 - r.padding.left - r.padding.right - b.padding.left - b.padding.right;
              const w = Array.from(b.text).reduce((n, ch) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1 : 0.6) * b.fontSize, 0);
              expect(w, `${p.id} heading "${b.text}" at 320 px`).toBeLessThanOrEqual(avail);
            }
          }
        }

        // WCAG contrast on the pattern's own backgrounds, light and dark
        for (const mode of ['light', 'dark'] as const) for (const { r, b } of blocksOf(rows)) checkContrast(r, b, mode);
      });
    }
  }
});

function checkContrast(r: Row, b: Block, mode: 'light' | 'dark') {
  const dark = mode === 'dark';
  const bg = ((dark && r.dark?.backgroundColor) || r.backgroundColor);
  let fg: string | undefined;
  let back = bg;
  let large = false;
  if (b.type === 'text') { fg = (dark && b.dark?.color) || b.color; large = b.fontSize >= 24; }
  else if (b.type === 'heading') { fg = (dark && b.dark?.color) || b.color; large = b.fontSize >= 19; }
  else if (b.type === 'button') { fg = (dark && b.dark?.color) || b.color; back = (dark && b.dark?.backgroundColor) || b.backgroundColor; large = b.fontSize >= 24; }
  else if (b.type === 'divider') { const c = (dark && b.dark?.color) || b.color; expect(parseColor(c)).not.toBeNull(); return; }
  else return;
  expect(parseColor(fg), `${b.type} color ${fg}`).not.toBeNull();
  const ratio = contrastRatio(fg, back);
  expect(ratio, `${mode} ${b.type} ${fg} on ${back}`).toBeGreaterThanOrEqual(large ? 3 : 4.5);
}

// ---------------------------------------------------------------- in the editor
import { afterEach, beforeEach, vi } from 'vitest';
import { createEditor, createI18n, createSampleDesign, createMemorySectionsAdapter, type EditorInstance, type EditorPattern } from '../src';
import { cleanPatterns } from '../src/editor/patterns';
import { foldSearch, searchItems, type InserterItem } from '../src/editor/inserter';
import { editorCommands, scoreCommand } from '../src/editor/command-palette';
import { patternsToData } from '../src/embed/sdk';
import { sanitizePatterns } from '../src/embed/backend';

let el: HTMLElement;
let ed: EditorInstance;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
const qa = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(el.querySelectorAll<T>(sel));
const tick = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { el = document.createElement('div'); document.body.append(el); });
afterEach(() => { ed?.destroy(); el.remove(); document.body.innerHTML = ''; vi.restoreAllMocks(); });
const openPatterns = () => { q('.mc-row > .mc-ins-after .mc-ins-rbtn').click(); q('[data-ins-tab="patterns"]').click(); };

describe('patterns in the editor', () => {
  it('Patterns tab lists the patterns with sandboxed thumbnails; inserting is one labeled undo step with fresh ids', () => {
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), patterns: starterPatterns });
    openPatterns();
    const opts = qa('.mc-ins-opt').map((o) => o.dataset.insItem);
    expect(opts).toEqual(starterPatterns.map((p) => `pattern:${p.id}`));
    expect(q('.mc-ins-opt[data-ins-item="pattern:hero"] iframe').getAttribute('sandbox')).toBe('');
    expect(q('.mc-ins-opt[data-ins-item="pattern:hero"]').textContent).toContain('Hero');
    const before = ed.getDesign().rows.length;
    q('.mc-ins-opt[data-ins-item="pattern:product-grid"]').click();
    const rows = ed.getDesign().rows;
    expect(rows.length).toBe(before + getStarterPattern('product-grid')!.create().length);
    expect(new Set(ids(rows)).size).toBe(ids(rows).length);
    expect(ed.getHistory().entries.at(-1)!.label).toBe('Insert pattern: Product grid');
    ed.undo();
    expect(ed.getDesign().rows.length).toBe(before);
  });

  it('with saved sections too: both groups with headings (My sections first, then Patterns)', async () => {
    const mem = createMemorySectionsAdapter({ initial: [{ id: 's1', name: 'My footer', rows: structuredClone(createSampleDesign('en').rows.slice(0, 1)) }] });
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), patterns: starterPatterns, sections: mem });
    await tick();
    openPatterns();
    expect(qa('.mc-ins-group').map((g) => g.textContent)).toEqual(['My sections', 'Patterns']);
    expect(qa('.mc-ins-opt').map((o) => o.dataset.insItem)[0]).toBe('section:s1');
  });

  // issue #84: on equal scores the user's saved section comes before the built-in pattern of the same name
  it('search tie-break: a saved section named like a pattern comes first (searchItems and the shown list)', async () => {
    const all = [
      { id: 'pattern:hero', group: 'patterns', label: 'Hero', keywords: ['hero'] },
      { id: 'section:h', group: 'sections', label: 'Hero', keywords: ['hero'] },
    ] as InserterItem[];
    expect(searchItems(all, 'hero').map((i) => i.id)).toEqual(['section:h', 'pattern:hero']);
    const mem = createMemorySectionsAdapter({ initial: [{ id: 'h', name: 'Hero', rows: structuredClone(createSampleDesign('en').rows.slice(0, 1)) }] });
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), patterns: starterPatterns, sections: mem });
    await tick();
    openPatterns();
    const input = q<HTMLInputElement>('.mc-ins-search input, .mc-ins-pop input');
    input.value = 'hero';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const ids = qa('.mc-ins-opt').map((o) => o.dataset.insItem);
    expect(ids.indexOf('section:h')).toBeLessThan(ids.indexOf('pattern:hero'));
  });

  // PR #100 review M1: a section that only partly matches must not jump ahead of an exact pattern (inserter, slash, palette)
  it('weak-match section vs exact pattern: "+" search, slash and the palette all put the exact pattern first', async () => {
    const mem = createMemorySectionsAdapter({ initial: [{ id: 'sh', name: 'Superhero sale', rows: structuredClone(createSampleDesign('en').rows.slice(0, 1)) }] });
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), patterns: starterPatterns, sections: mem });
    await tick();
    // "+" search
    openPatterns();
    const input = q<HTMLInputElement>('.mc-ins-search input, .mc-ins-pop input');
    input.value = 'hero';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const ids = qa('.mc-ins-opt').map((o) => o.dataset.insItem);
    expect(ids.indexOf('pattern:hero')).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf('pattern:hero')).toBeLessThan(ids.indexOf('section:sh'));
    expect(q('.mc-ins-opt.on').dataset.insItem).toBe(ids[0]);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    // slash: see tests/slash.test.ts (same list inline, Enter inserts the exact pattern)
    // palette (⌘K): "Insert Hero" ranks above "Insert Superhero sale"
    const cmds = editorCommands(createI18n('en').t, {
      insertBlock: () => {}, insertRow: () => {}, undo: () => {}, redo: () => {}, canUndo: () => false, canRedo: () => false,
      openHelp: () => {}, openPreview: () => {}, openPreviewDark: () => {}, copyHtml: async () => true, announce: () => {}, sheetBreakpoint: () => 0,
      rowItems: () => [{ id: 'section:sh', label: 'Superhero sale', keywords: [], insert: () => {} }, { id: 'pattern:hero', label: 'Hero', keywords: [], insert: () => {} }],
    });
    const rank = (id: string) => scoreCommand(cmds.find((c) => c.id === `rows:${id}`)!, foldSearch('hero'));
    expect(rank('pattern:hero')).toBeGreaterThan(rank('section:sh'));
  });

  // PR #100 re-review B1 / m2: the arrow keys walk the merged grid as shown (2 columns), the heading names both
  it('"+" search with sections and patterns mixed: ArrowDown / ArrowUp move by the shown grid; one "Patterns & my sections" heading', async () => {
    const rows = () => structuredClone(createSampleDesign('en').rows.slice(0, 1));
    const mem = createMemorySectionsAdapter({ initial: ['Superhero one', 'Superhero two', 'Superhero three', 'Superhero four'].map((name, i) => ({ id: `s${i + 1}`, name, rows: rows() })) });
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), patterns: starterPatterns, sections: mem });
    await tick();
    openPatterns();
    const input = q<HTMLInputElement>('.mc-ins-search input, .mc-ins-pop input');
    input.value = 'hero';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const ids = qa('.mc-ins-opt').map((o) => o.dataset.insItem!);
    expect(ids.filter((x) => x.startsWith('section:')).length).toBe(4);
    expect(ids.some((x) => x.startsWith('pattern:'))).toBe(true);
    expect(qa('.mc-ins-group').map((g) => g.textContent)).toEqual(['Patterns & my sections']);
    const on = () => q('.mc-ins-opt.on').dataset.insItem!;
    const press = (key: string) => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    expect(on()).toBe(ids[0]);
    // down: two items further each time (the grid has two columns), every item in column 0 is reached
    for (let i = 2; i < ids.length; i += 2) { press('ArrowDown'); expect(on()).toBe(ids[i]); }
    for (let i = ids.length - 1 - ((ids.length - 1) % 2) - 2; i >= 0; i -= 2) { press('ArrowUp'); expect(on()).toBe(ids[i]); }
    // column 1 too (every section is reachable)
    press('ArrowRight');
    expect(on()).toBe(ids[1]);
    for (let i = 3; i < ids.length; i += 2) { press('ArrowDown'); expect(on()).toBe(ids[i]); }
  });

  it('Japanese UI: Japanese names and copy; search finds patterns by any language and category', () => {
    ed = createEditor(el, { locale: 'ja', design: createSampleDesign('ja'), patterns: starterPatterns });
    openPatterns();
    expect(q('.mc-ins-opt[data-ins-item="pattern:footer-social"]').textContent).toContain('フッター');
    const input = q<HTMLInputElement>('.mc-ins-search input, .mc-ins-pop input');
    input.value = 'footer';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(qa('.mc-ins-opt').map((o) => o.dataset.insItem)).toContain('pattern:footer-social');
    q('.mc-ins-opt[data-ins-item="pattern:footer-social"]').click();
    expect(JSON.stringify(ed.getDesign())).toContain('配信停止');
    expect(ed.getHistory().entries.at(-1)!.label).toBe('パターンを挿入: フッター(SNS リンクつき)');
  });

  it('host patterns: bad entries are skipped, rows are validated and sanitized, no patterns = tab says soon', () => {
    const rows = structuredClone(createSampleDesign('en').rows.slice(0, 1));
    const blk = rows[0].columns[0].blocks[0] as { type: string; html?: string };
    blk.type = 'html';
    blk.html = '<div onclick="x()">hi</div><script>alert(1)</script>';
    const list = [
      { id: 'ok', name: 'Mine', rows },
      { id: 'ok', name: 'dup', rows },
      { name: 'no id', rows },
      { id: 'norows', name: 'x' },
      { id: 'bad', name: 'Bad', rows: 'nope' },
    ] as unknown as EditorPattern[];
    expect(cleanPatterns(list).map((p) => p.id)).toEqual(['ok']);
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), patterns: list });
    openPatterns();
    expect(qa('.mc-ins-opt').map((o) => o.dataset.insItem)).toEqual(['pattern:ok']);
    q('.mc-ins-opt[data-ins-item="pattern:ok"]').click();
    expect(JSON.stringify(ed.getDesign())).not.toMatch(/onclick|<script/);
    ed.destroy();
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en') });
    openPatterns();
    expect(q('.mc-ins-empty').textContent).toContain('No patterns');
  });

  it('slash: "/testimonial" lists the pattern with its category and Enter inserts it', async () => {
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), patterns: starterPatterns });
    const blk = qa('.mc-block').find((b) => b.querySelector('[data-editable]') && b.dataset.type !== 'heading')!;
    blk.click();
    await Promise.resolve();
    const edt = q('.mc-block.selected [data-editable]');
    edt.innerHTML = '';
    edt.focus();
    const r = document.createRange(); r.setStart(edt, 0); r.collapse(true);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
    for (const ch of '/testimonial') {
      const s = getSelection()!; let rg = s.getRangeAt(0); let node = rg.startContainer; let off = rg.startOffset;
      if (node.nodeType !== Node.TEXT_NODE) { const tn = document.createTextNode(''); node.insertBefore(tn, node.childNodes[off] ?? null); node = tn; off = 0; }
      (node as Text).insertData(off, ch);
      rg = document.createRange(); rg.setStart(node, off + 1); rg.collapse(true); s.removeAllRanges(); s.addRange(rg);
      edt.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
    }
    const opt = q('.mc-ins-opt.on');
    expect(opt.dataset.insItem).toBe('pattern:testimonial');
    expect(opt.textContent).toContain('Content');
    edt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(ed.getHistory().entries.at(-1)!.label).toBe('Insert pattern: Testimonial');
    expect(JSON.stringify(ed.getDesign())).toContain('Jamie Rivera');
  });

  it('slash: the highlighted option is the one Enter inserts, also when a pattern outranks a block (results in display order)', async () => {
    const { defineBlocks } = await import('../src');
    const { productCard } = await import('../examples/plugins/acme-product-card');
    ed = createEditor(el, { locale: 'en', design: createSampleDesign('en'), patterns: starterPatterns, blocks: defineBlocks([productCard]) });
    const blk = qa('.mc-block').find((b) => b.querySelector('[data-editable]') && b.dataset.type !== 'heading')!;
    blk.click();
    await Promise.resolve();
    const edt = q('.mc-block.selected [data-editable]');
    edt.innerHTML = '';
    edt.focus();
    const r = document.createRange(); r.setStart(edt, 0); r.collapse(true);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
    for (const ch of '/cta') {
      const s = getSelection()!; let rg = s.getRangeAt(0); let node = rg.startContainer; let off = rg.startOffset;
      if (node.nodeType !== Node.TEXT_NODE) { const tn = document.createTextNode(''); node.insertBefore(tn, node.childNodes[off] ?? null); node = tn; off = 0; }
      (node as Text).insertData(off, ch);
      rg = document.createRange(); rg.setStart(node, off + 1); rg.collapse(true); s.removeAllRanges(); s.addRange(rg);
      edt.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
    }
    // the first highlighted option is the first one shown
    expect(q('.mc-ins-opt.on')).toBe(qa('.mc-ins-inline .mc-ins-opt')[0]);
    for (let i = 0; i < 10 && q('.mc-ins-opt.on').dataset.insItem !== 'pattern:cta-band'; i++) edt.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(q('.mc-ins-opt.on').dataset.insItem).toBe('pattern:cta-band');
    edt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(ed.getHistory().entries.at(-1)!.label).toBe('Insert pattern: Call-to-action band');
  });

  it('embed SDK: patterns become plain data for the chosen locale and are sanitized on the editor side', () => {
    const data = patternsToData(starterPatterns, 'ja');
    expect(data).toHaveLength(8);
    expect(data.every((p) => Array.isArray(p.rows) && !('create' in p && p.create))).toBe(true);
    expect(JSON.stringify(data)).toContain('ぜんぶ、ここに');
    expect(() => structuredClone(data)).not.toThrow();
    const clean = sanitizePatterns([...data, { id: 'x', name: { en: 'X', 'bad key!': 'y' }, rows: [] }, 'junk']);
    expect(clean.map((p) => p.id)).toEqual(starterPatterns.map((p) => p.id));
  });
});

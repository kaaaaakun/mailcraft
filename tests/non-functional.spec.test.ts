// @vitest-environment jsdom
/**
 * docs/requirements/non-functional.md, run as tests (docs/spec-as-test.md). The examples go through the public API:
 * open a stored design in an editor, save it again, look at the screen and at the exported mail.
 */
import { afterEach, describe, expect, it } from 'vitest';
import doc from '../docs/requirements/non-functional.md?raw';
import { createBlock, createEditor, normalizeDesign, renderPlainText, type Block, type CustomBlockDefinition, type Design, type EditorInstance, type EditorOptions } from '../src';
import { starterPatterns, starterTemplates } from '../src/templates';
import * as firstParty from '../src/blocks';
import { createListBlock } from '../src/blocks/list';
import { blockTypes } from '../src/core/blocks/registry';
import { createDesign, createRow } from '../src/core/defaults';
import { duplicateBlock } from '../src/core/ops';
import { parseClip, serializeClip } from '../src/editor/clipboard';
import { sanitizeStoredDesign } from '../src/editor/revisions';
import { sanitizeSectionRows } from '../src/editor/sections';
import { lintEmail, RULES } from '../scripts/email-lint.mjs';
import { pairUp, parseRequirements, type Cell } from './spec/requirements';

const reqs = parseRequirements(doc);

function meaning<T>(word: Cell, words: Record<string, T>): T {
  if (typeof word !== 'string' || !Object.hasOwn(words, word)) throw new Error(`"${String(word)}" is not one of: ${Object.keys(words).join(', ')}`);
  return words[word];
}

let ed: EditorInstance | null = null;
let el: HTMLElement;
afterEach(() => { ed?.destroy(); ed = null; document.body.replaceChildren(); });
const open = (design: unknown, blocks?: CustomBlockDefinition[], more: EditorOptions = {}): EditorInstance => {
  ed?.destroy();
  document.body.replaceChildren(el = document.createElement('div'));
  return (ed = createEditor(el, { design: structuredClone(design) as Design, locale: 'ja', blocks, ...more }));
};
const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => { field.value = value; for (const t of ['input', 'change']) field.dispatchEvent(new Event(t, { bubbles: true })); };

type Json = Record<string, unknown>;
/** Every way a stored design comes back into the editor; each gives what is saved afterwards. */
const ways: Record<string, (d: Json) => Design> = {
  'opened in a new editor': (d) => open(d).getDesign(),
  'loaded into an open editor': (d) => { const e = open(createDesign()); e.loadDesign(structuredClone(d) as unknown as Design); return e.getDesign(); },
  'edited, undone, redone': (d) => {
    const e = open(d);
    el.querySelector<HTMLElement>('.mc-palette [data-block-type="spacer"]')!.click();
    e.undo(); e.redo(); e.undo();
    return e.getDesign();
  },
  'saved and opened twice': (d) => open(JSON.parse(JSON.stringify(open(d).getDesign()))).getDesign(),
  'restored from a stored revision or draft': (d) => sanitizeStoredDesign(d)!,
  'rows from a saved section': (d) => ({ ...d, rows: sanitizeSectionRows(d.rows) }) as unknown as Design,
};

const MARK = '未来の設定';
/** A design with every built-in block and every optional group, so that a setting can be added to each object of it. */
function everything(): Json {
  const d = createDesign() as unknown as Json;
  const colors = { color: '#eeeeee' };
  d.body = { ...(d.body as Json), dark: { backgroundColor: '#111111' }, styles: { palette: [{ name: 'a', color: '#123456' }], text: { color: '#222222' }, heading: { color: '#333333' }, button: { color: '#ffffff' } } };
  const row = createRow([1]);
  row.columns[0].blocks = blockTypes().map((t) => ({ ...createBlock(t), id: `b-${t}`, lock: { move: true }, ...(t === 'text' || t === 'heading' ? { dark: colors } : {}), ...(t === 'image' ? { src: 'https://example.com/a.png' } : {}) }));
  d.rows = [{ ...row, dark: { backgroundColor: '#111111' }, condition: { id: 'vip', label: 'VIP' }, lock: { remove: true } }];
  return d;
}
/** `futureSetting` added to every object of `v`, however deep. */
const withFuture = (v: unknown): unknown => (Array.isArray(v) ? v.map(withFuture)
  : v && typeof v === 'object' ? { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withFuture(x)])), futureSetting: { note: MARK, list: [1, { deep: true }] } } : v);
/** The path of every `futureSetting` in `v`. */
const futurePaths = (v: unknown, path = '$'): string[] => (v && typeof v === 'object'
  ? Object.entries(v).flatMap(([k, x]) => (k === 'futureSetting' ? [`${path}: ${JSON.stringify(x)}`] : futurePaths(x, `${path}.${k}`))).sort() : []);

/** `block` after each way to copy it: pasted (after a cut, the only one left) and duplicated; the new id is taken out. */
const copies = (block: Json): Record<string, unknown> => {
  const same = (b: unknown) => ({ ...(b as Json), id: block.id });
  const clip = parseClip(serializeClip('block', block as unknown as Block));
  const d = normalizeDesign(holding(block, 2));
  const copy = duplicateBlock(d, block.id as string)!;
  expect(copy.padding, 'the copy is its own').not.toBe(d.rows[0].columns[0].blocks[1].padding);
  return { pasted: clip.ok && same(clip.clip.item), duplicated: same(copy) };
};

/** A one-column design holding `block` after a heading, as `version` stored it. */
const holding = (block: Json, version: unknown): Json => {
  const d = createDesign() as unknown as Json;
  const row = createRow([1]);
  row.columns[0].blocks = [{ ...createBlock('heading'), id: 'before' }, block as unknown as Block];
  return { ...d, version, rows: [row] };
};
const blocksOf = (d: Design) => d.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)) as unknown as Json[];
const canvasBlock = (id: string) => el.querySelector<HTMLElement>(`.mc-block[data-id="${id}"]`);
const panelOf = (id: string) => { canvasBlock(id)!.click(); return el.querySelector<HTMLElement>('.mc-panel')!; };

/** A press on the editor's own undo / redo button. */
const press = (action: 'undo' | 'redo') => el.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
const drag = (target: Element, what: string, clientY = 0) => {
  const ev = new Event(what, { bubbles: true, cancelable: true });
  target.dispatchEvent(Object.assign(ev, { clientX: 0, clientY, dataTransfer: { setData() {}, setDragImage() {}, getData: () => '', effectAllowed: '', dropEffect: '' } }));
};
/** What a person can do to the design of `undoable`: each way of doing it is one entry. */
const edits: Record<string, Record<string, () => void>> = {
  ブロックを足す: { 'a click in the palette': () => el.querySelector<HTMLElement>('.mc-palette [data-block-type="spacer"]')!.click() },
  ブロックを消す: { 'its button': () => blockButton('one', 'del'), 'the Delete key': () => { canvasBlock('one')!.click(); canvasBlock('one')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })); } },
  ブロックを動かす: {
    'its button': () => blockButton('one', 'down'),
    'dragged to the end of its column': () => dragBlock('one', canvasBlock('two')!),
    'dragged below the last row': () => dragBlock('one', el.querySelector('.mc-canvas-wrap')!),
  },
  ブロックを複製する: { 'its button': () => blockButton('one', 'dup') },
  続けて文字を打つ: Object.fromEntries([['a text', 'words', '[data-editable]'], ['a heading', 'one', '[data-heading-editable]']].map(([what, id, at]) => [what, () => {
    canvasBlock(id)!.click();
    for (const letter of 'abc') {
      const field = canvasBlock(id)!.querySelector<HTMLElement>(at)!;
      field.append(letter);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }])),
  色や大きさなどの設定を変える: Object.fromEntries(Object.entries({
    'the block': () => canvasBlock('one')!, 'the row': () => el.querySelector<HTMLElement>('.mc-canvas .mc-row')!, 'the whole mail': () => el.querySelector<HTMLElement>('.mc-canvas-wrap')!,
  }).flatMap(([of, target]) => (['color', 'number'] as const).map((kind) => [`a ${kind} of ${of}`, () => {
    target().click();
    const field = el.querySelector<HTMLInputElement>(`.mc-panel input[type="${kind}"]`)!;
    type(field, kind === 'color' ? '#123456' : String(Number(field.value) + 3));
  }]))),
  テンプレートを入れる: { 'from the gallery': () => { ed!.openTemplateGallery(); for (const act of ['use', 'replace']) el.querySelector<HTMLButtonElement>(`[data-action="${act}"]`)!.click(); } },
};
const dragBlock = (id: string, onto: Element) => {
  drag(canvasBlock(id)!.querySelector('.mc-handle')!, 'dragstart');
  for (const what of ['dragover', 'drop']) drag(onto, what, 1);
};
const blockButton = (id: string, act: string) => { canvasBlock(id)!.click(); canvasBlock(id)!.querySelector<HTMLButtonElement>(`[data-act="${act}"]`)!.click(); };
function undoable(): Design {
  const d = createDesign();
  const row = createRow([1]);
  row.columns[0].blocks = [{ ...createBlock('heading'), id: 'one' }, { ...createBlock('button'), id: 'two' }, { ...createBlock('text'), id: 'words' }] as Block[];
  return { ...d, rows: [row] };
}

/** Something to see in every built-in block. */
const content: Record<string, Json> = { text: { html: '<p>FIND-ME</p>' }, heading: { text: 'FIND-ME' }, button: { text: 'FIND-ME', href: 'https://example.com' }, image: { src: 'https://example.com/FIND-ME.png' }, html: { html: '<p>FIND-ME</p>' }, divider: { color: '#abcdef' }, spacer: { height: 77 } };
const SHOWN = /FIND-ME|#abcdef|height:77px/;

/** What breaks in Outlook for Windows: the rules of scripts/email-lint.mjs that NFR-2 names. */
const OUTLOOK_RULES = ['tag-balance', 'conditional-comment', 'css-unsupported', 'img-width', 'img-display', 'table-attrs', 'bgcolor', 'vml-button', 'vml-merge-label'];
/** Every block that mailcraft has, also the ones of `mailcraft/blocks` (found by their shape, so that a new one is included). */
const ownBlocks = (Object.values(firstParty) as unknown[]).filter((b): b is CustomBlockDefinition => typeof b === 'object' && b !== null && 'type' in b && 'render' in b);
/** What each block of `oneOfEach` leaves in a mail. */
const SHOWS: Record<string, RegExp> = {
  text: /<p[^>]*>TEXT</, heading: /<h1[^>]*>FIND-ME</, button: /<a [^>]*>FIND-ME</, image: /FIND-ME\.png/, html: /<p[^>]*>HTML</, divider: /#abcdef/, spacer: /height:77px/,
  'mailcraft/list': />First item</, 'mailcraft/menu': />Shop</, 'mailcraft/table': />Coffee</, 'mailcraft/social': />Instagram</, 'mailcraft/video': /film\.png/,
};
function oneOfEach(): Design {
  const blocks = [
    ...blockTypes().map((type) => ({ ...createBlock(type), id: `b-${type}`, ...content[type], ...(type === 'text' || type === 'html' ? { html: `<p>${type.toUpperCase()}</p>` } : {}) })),
    ...ownBlocks.map(({ type }) => ({ id: `b-${type}`, type, padding: { top: 10, right: 20, bottom: 10, left: 20 }, attrs: type === 'mailcraft/video' ? { url: 'https://example.com/film', thumbnail: 'https://example.com/film.png', alt: 'A film' } : {} })),
  ];
  return { ...createDesign(), rows: blocks.map((b) => { const row = createRow([1]); row.columns[0].blocks = [b as unknown as Block]; return row; }) };
}

const examples: Record<string, (...row: Cell[]) => void> = {
  'NFR-1': (from, what, saved, screen, mail) => {
    const version = meaning(from, { 古い版: 1, 新しい版: 2, 不明: undefined });
    const stays = meaning(saved, { 残る: true, 捨てる: false });
    const screenSays = meaning(screen, { 編集できる: 'editable', 編集できないと知らせる: 'notice', 見えない: 'nothing' } as const);
    const exported = meaning(mail, { 出る: true, 出ない: false });

    meaning(what, {
      今もある種類のブロック: () => {
        // stored before most settings existed: only the type and its content
        for (const type of blockTypes()) {
          const block = { id: 'old', type, ...content[type] };
          const d = holding(block, version);
          for (const [way, save] of Object.entries(ways)) expect(blocksOf(save(d)).some((b) => b.id === 'old' && Object.entries(block).every(([k, v]) => b[k] === v)), `${type}, ${way}`).toBe(stays);
          const e = open(d);
          expect(!panelOf('old').querySelector('.mc-cb-missing') && !!el.querySelector('.mc-panel input, .mc-panel textarea') ? 'editable' : 'other', type).toBe(screenSays);
          expect(SHOWN.test(e.exportHtml()), type).toBe(exported);
        }
      },
      この版が知らない種類のブロック: () => {
        const block = { id: 'new', type: 'countdown', padding: { top: 1, right: 2, bottom: 3, left: 4 }, until: '2030-01-01', html: '<p>FIND-ME</p>', items: [{ a: 1 }, null, 'x'], columns: [{ id: 'mine', blocks: [{ id: 'mine-too' }] }], rows: 2, lock: { move: true } };
        const d = holding(block, version);
        for (const [way, save] of Object.entries(ways)) expect(blocksOf(save(d)).filter((b) => b.type === 'countdown'), way).toEqual(stays ? [block] : []);
        expect(copies(block)).toEqual({ pasted: block, duplicated: block });
        const e = open(d);
        const notice = canvasBlock('new')?.textContent.includes('この版では編集できないブロックです: countdown') && panelOf('new').textContent.includes('ここでは編集できません');
        expect(notice ? 'notice' : 'other').toBe(screenSays);
        expect(e.audit().some((i) => i.code === 'block-unknown'), 'the check says that it is left out').toBe(true);
        el.querySelector<HTMLElement>('[data-checks-badge]')!.click();
        expect([...el.querySelectorAll('.mc-ck-loc')].map((x) => x.textContent).some((x) => x.includes('countdown')), 'the check names the block').toBe(true);
        for (const out of [e.exportHtml(), renderPlainText(e.getDesign())]) expect(/FIND-ME|countdown/.test(out)).toBe(exported);
      },
      この版が知らない設定: () => {
        const known = everything();
        const d = { ...(withFuture(known) as Json), version };
        const all = futurePaths(d);
        expect(all.length).toBeGreaterThan(30);
        for (const [way, save] of Object.entries(ways)) expect(futurePaths(save(d)), way).toEqual(stays ? all : []);
        // whatever its name: also one that means something elsewhere in a design
        const names = { columns: 2, blocks: 'x', rows: [1], ratios: [1], attrs: { a: 1 }, body: {}, version: 3, styles: null };
        for (const b of (known.rows as Design['rows'])[0].columns[0].blocks) {
          const block = { ...b, ...names } as unknown as Json;
          expect(copies(block), b.type).toEqual({ pasted: block, duplicated: block });
          expect(blocksOf(ways['saved and opened twice'](holding(block, version))), b.type).toContainEqual(block);
        }
        // edited in the panel, not only opened: a plugin's block and its list items, a style group
        const list = createListBlock();
        const attrs = withFuture({ items: ['a', 'b'].map((text) => ({ text })), marker: 'disc' }) as Json;
        const plugin = { id: 'new', type: list.type, padding: { top: 0, right: 0, bottom: 0, left: 0 }, v: 9, attrs };
        const edits: Record<string, [string, (saved: Json) => unknown, unknown]> = {
          'a text of an item': ['.mc-list-item[data-index="1"] [data-attr="text"]', (x) => (x.items as Json[]).map((i) => i.text), ['a', 'edited']],
          'an item moved': ['.mc-list-item[data-index="1"] [data-list-act="up"]', (x) => (x.items as Json[]).map((i) => i.text), ['b', 'a']],
          'an item added': ['.mc-list-add', (x) => (x.items as Json[]).length, 3],
        };
        for (const [what, [at, result, expected]] of Object.entries(edits)) {
          const e = open(holding(plugin, version), [list]);
          const field = panelOf('new').querySelector<HTMLElement>(at)!;
          if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) type(field, 'edited'); else field.click();
          const saved = blocksOf(e.getDesign()).find((b) => b.id === 'new')!;
          expect(result(saved.attrs as Json), what).toEqual(expected);
          expect(futurePaths(saved.attrs).length, what).toBe(stays ? futurePaths(attrs).length : 0);
          expect(saved.v, 'still the block of the newer version').toBe(9);
          expect(el.innerHTML.includes(MARK) ? 'shown' : 'nothing', what).toBe(screenSays);
          expect(e.exportHtml().includes(MARK), what).toBe(exported);
        }
        const styled = open({ ...holding(plugin, version), body: { ...(known.body as Json), styles: { heading: { future: '' }, button: { borderRadius: 4 } } } });
        const radius = [...el.querySelectorAll<HTMLInputElement>('.mc-panel input[type="number"]')].find((i) => i.closest('label, .mc-field')?.textContent.includes('ボタンの角の丸み'))!;
        type(radius, '8');
        expect(styled.getDesign().body.styles).toEqual({ heading: { future: '' }, button: { borderRadius: 8 } });

        // a lock flag of a newer version locks nothing here, and its colours and texts are not checked: nothing to show
        const image = { id: 'new', type: 'image', src: 'https://example.com/a.png', alt: 'a' };
        const checks = (block: Json) => open(holding(block, version)).audit().map((i) => `${i.code} ${i.path}`);
        const plain = checks(image);
        expect(checks({ ...image, lock: { future: true }, dark: { src: 'x' }, text: '{{open' })).toEqual(plain);
        expect(canvasBlock('new')!.classList.contains('mc-locked') ? 'shown' : 'nothing').toBe(screenSays);
        const e = open(d);
        for (const t of blockTypes()) expect(panelOf(`b-${t}`).textContent).not.toMatch(/futureSetting/);
        expect(el.innerHTML.includes(MARK) ? 'shown' : 'nothing').toBe(screenSays);
        for (const out of [e.exportHtml(), renderPlainText(e.getDesign())]) expect(out.includes(MARK)).toBe(exported);
        expect(e.exportHtml(), 'the mail is the same as without them').toBe(open(known).exportHtml());
      },
      種類の書かれていない壊れたブロック: () => {
        for (const broken of [{ id: 'bad', html: 'FIND-ME' }, { id: 'bad', type: '', html: 'FIND-ME' }, { id: 'bad', type: 7, html: 'FIND-ME' }, { id: 'bad', type: '<b>', html: 'FIND-ME' }]) {
          const d = holding(broken, version);
          for (const [way, save] of Object.entries(ways)) expect(blocksOf(save(d)).some((b) => JSON.stringify(b).includes('FIND-ME')), way).toBe(stays);
          const e = open(d);
          expect(canvasBlock('bad') ? 'shown' : 'nothing').toBe(screenSays);
          expect(e.exportHtml().includes('FIND-ME')).toBe(exported);
        }
      },
    })();
  },

  'NFR-2': (what, count) => {
    const inBoth = (make: (locale: 'en' | 'ja') => Record<string, Design>) => (['en', 'ja'] as const).flatMap((locale) => Object.entries(make(locale)).map(([name, d]) => [`${name} (${locale})`, d] as const));
    const mails = meaning(what, {
      最初から入っているテンプレートすべて: () => inBoth((locale) => Object.fromEntries(starterTemplates.map((t) => [t.id, t.create({ locale })]))),
      最初から入っているパターンすべて: () => inBoth((locale) => Object.fromEntries(starterPatterns.map((p) => [p.id, { ...createDesign(), rows: p.create({ locale }) }]))),
      'すべての種類のブロックを 1 つずつ入れたメール': () => [['one of each', oneOfEach()] as const],
    })();
    const found = mails.flatMap(([name, d]) => {
      const blocks = blocksOf(d);
      for (const b of blocks) if (b.type === 'image' && !b.src) b.src = 'https://example.com/FIND-ME.png'; // as when a photo has been chosen
      const html = open(d, ownBlocks).exportHtml();
      // nothing may be missing from the mail that is looked at
      const shown = new DOMParser().parseFromString(html, 'text/html');
      expect(shown.querySelectorAll('img[src*="FIND-ME"]'), name).toHaveLength(blocks.filter((b) => b.type === 'image').length);
      for (const b of blocks) {
        if (b.type === 'heading' || b.type === 'button') expect(shown.body.textContent, name).toContain(b.text);
        if (name !== 'one of each') continue;
        expect(SHOWS[b.type as string], `${String(b.type)}: say in SHOWS what it looks like in a mail`).toBeDefined();
        expect(SHOWS[b.type as string].test(html), `${String(b.type)} is in the mail`).toBe(true);
      }
      return lintEmail(html).findings.filter((f) => OUTLOOK_RULES.includes(f.rule)).map((f) => `${name}: ${f.rule}: ${f.message}`);
    });
    expect(mails.length).toBeGreaterThan(0);
    expect(found, found.join('\n')).toHaveLength(count as number);
  },

  'NFR-4': (what, undone, redone) => {
    const [before, after] = [[undone, 'する前と同じ'], [redone, 'したあとと同じ']].map(([word, same]) => meaning(word, { [same as string]: true }));
    for (const [way, edit] of Object.entries(meaning(what, edits))) {
      const e = open(undoable(), undefined, { templates: starterTemplates });
      el.querySelector<HTMLElement>('.mc-palette [data-block-type="divider"]')!.click(); // an edit before it, which has to stay
      const seen = () => ({ design: e.getDesign(), mail: e.exportHtml(), canvas: [...el.querySelectorAll('.mc-canvas .mc-block-content')].map((x) => x.textContent) });
      const was = seen();
      edit();
      const done = seen();
      expect(done.design, `${way}: something changed`).not.toEqual(was.design);
      press('undo');
      expect(seen(), `${way}, undone`).toEqual(before && was);
      press('redo');
      expect(seen(), `${way}, redone`).toEqual(after && done);
    }
  },
};

describe('非機能要件', () => {
  it('every requirement is checked, and every check is written down', () => {
    expect(pairUp(reqs, 'examples', examples)).toEqual({ missing: [], unwritten: [] });
  });
  it('NFR-2 counts the rules it names, and they exist', () => {
    const named = /^`tag-balance`.*。$/m.exec(doc)?.[0].match(/[a-z-]+/g);
    expect(named).toEqual(OUTLOOK_RULES);
    expect(Object.keys(RULES)).toEqual(expect.arrayContaining(OUTLOOK_RULES));
  });
  it('NFR-4 has a row for every kind of edit tried here', () => {
    expect(reqs.find((r) => r.id === 'NFR-4')?.rows.map((r) => r[0]).sort()).toEqual(Object.keys(edits).sort());
  });

  for (const r of reqs) if (r.todo) it.todo(`${r.id} ${r.title}`); else describe(`${r.id} ${r.title}`, () => {
    for (const row of r.rows) it(row.map((c) => JSON.stringify(c)).join(' → '), () => examples[r.id](...row));
  });
});

/** docs/requirements/headless-core.md, run as tests (docs/spec-as-test.md): each table row, through the public API of `mailcraft/core`. */
import { afterAll, describe, expect, it, vi } from 'vitest';
import doc from '../docs/requirements/headless-core.md?raw';
import { productCard } from '../examples/plugins/acme-product-card';
import { createDesign, createEditor, createRow, locales, type CustomBlockDefinition, type Design, type DisplayCondition, type EditorInstance, type EditorOptions } from '../src';
import * as firstParty from '../src/blocks';
import { listBlock, menuBlock, socialBlock, videoBlock } from '../src/blocks';
import { auditDesign, defineBlocks, getBlockList, renderHtml, renderPlainText, validateDesign, type AuditIssue, type BlockRegistry } from '../src/core';
import { createSampleDesign, starterTemplates } from '../src/templates';
import { packPackage, type Packed, type Ran } from './helpers/package';
import { pairUp, parseRequirements, type Cell } from './spec/requirements';

const reqs = parseRequirements(doc);

/** The value a word in the document stands for; a word nobody defined is an error, not a guess. */
function meaning<T>(word: Cell, words: Record<string, T>): T {
  if (typeof word !== 'string' || !Object.hasOwn(words, word)) throw new Error(`"${String(word)}" is not one of: ${Object.keys(words).join(', ')}`);
  return words[word];
}

const sameData = (a: unknown, b: unknown) => { try { expect(a).toEqual(b); return true; } catch { return false; } };

// ---------------------------------------------------------------- designs and settings
const own: CustomBlockDefinition<any> = { ...productCard, type: 'acme/own', title: { en: 'Our block', ja: '自作のブロック' } };
const FIRST_PARTY = Object.values(firstParty).filter((v): v is typeof listBlock => typeof v === 'object' && 'render' in v);
const padding = { top: 10, right: 20, bottom: 10, left: 20 };
let n = 0;
/** A design with one row per list of blocks (each a built-in block's fields, or a custom block's type and attrs). */
function design(...rows: { type: string; [key: string]: unknown }[][]): Design {
  const d = createDesign();
  for (const blocks of rows) {
    const row = createRow([1]);
    row.columns[0].blocks.push(...blocks.map((b) => ({ id: `b${++n}`, padding, ...b }) as never));
    d.rows.push(row);
  }
  return d;
}
/** One of each built-in block. */
const BUILTIN = [
  { type: 'text', html: '<p>本文 <a href="https://example.com">リンク</a></p>', color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left' },
  { type: 'heading', text: '見出し', level: 1, color: '#111111', fontSize: 28, align: 'left' },
  { type: 'image', src: 'https://example.com/a.png', alt: '写真の説明', href: 'https://example.com', widthPercent: 50, align: 'center' },
  { type: 'button', text: '申し込む', href: 'https://example.com', backgroundColor: '#2f6fed', color: '#ffffff', borderRadius: 6, fontSize: 16, innerPaddingY: 12, innerPaddingX: 24, align: 'center' },
  { type: 'divider', color: '#dddddd', thickness: 1 },
  { type: 'spacer', height: 24 },
  { type: 'html', html: '<table><tr><td>HTML <b>欄</b></td></tr></table>' },
];
const DARK = { backgroundColor: '#111111', contentBackgroundColor: '#222222' };
const text = (html: string) => ({ type: 'text', html, color: '#333333', fontSize: 15, lineHeight: 1.6, align: 'left' });
const custom = (def: { type: string }, attrs: Record<string, unknown> = {}) => ({ type: def.type, attrs });

type Settings = Pick<EditorOptions, 'mergeTags' | 'displayConditions' | 'fontHosts'> & { mergeTagSyntax?: { open: string; close: string }; blocks?: BlockRegistry };
interface Case { designs: Design[]; settings: Settings }
const templates: Case = { designs: ['en', 'ja'].flatMap((locale) => [createSampleDesign(locale), ...starterTemplates.map((t) => t.create({ locale }))]), settings: {} };
const VIP: DisplayCondition = { id: 'vip', label: 'VIP', before: '{% if customer.vip %}', after: '{% endif %}' };
const LONG = 'x'.repeat(60);
const CASES: Record<string, Case> = {
  同梱のテンプレートすべて: templates,
  'mailcraft/blocks の追加ブロックと自作のブロックが入ったもの': {
    settings: { blocks: defineBlocks([...FIRST_PARTY, own]) },
    designs: [design(
      [text('<p>あいさつ</p>')],
      FIRST_PARTY.map((def) => custom(def)), // as added from the palette
      [custom(listBlock, { style: 'number', items: [{ text: 'りんご' }, { text: '' }], markerColor: '#eeeeee' }), custom(own, { name: 'セーター', price: '¥8,900' })],
    )],
  },
  表示条件と差し込みタグが入ったもの: {
    settings: { mergeTagSyntax: { open: '[[', close: ']]' }, mergeTags: [{ name: 'Name', value: '[[name]]' }], displayConditions: [VIP], fontHosts: ['fonts.example.com'] },
    designs: [(() => {
      // (every built-in block too: the templates have no image, spacer or custom HTML)
      const d = design([text(`<p>[[name]] さん ${LONG}[[${'long_name_'.repeat(8)}]] [[typo]]</p>`)], [text('<p>{{other}} 会員だけ</p>')], [text('<p>知らない条件</p>')], BUILTIN);
      d.rows[1].condition = { id: 'vip', label: 'VIP' };
      d.rows[2].condition = { id: 'gone', label: '無い条件' };
      d.body.styles = { fonts: [{ family: 'Example', url: 'https://fonts.example.com/css?family=Example' }, { family: 'Inter', url: 'https://fonts.googleapis.com/css2?family=Inter' }] };
      d.body.fontFamily = 'Example, Inter, sans-serif';
      d.body.dark = DARK;
      return d;
    })()],
  },
  値が壊れているもの: {
    settings: {},
    designs: [
      { ...design([{ ...text('<p onclick="x()">残る<script>alert(1)</script>'), fontSize: 'big', color: 'url(x)' }]), body: { contentWidth: -5, fontFamily: '"><x', backgroundColor: 7 } },
      { rows: [null, 5, { columns: 'x' }, { ratios: [1, 'a'], columns: [{ blocks: [{ type: 'button', text: 'GO', href: 'javascript:alert(1)' }, { type: 'nope' }, 'x'] }, null] }] },
      { rows: 'x' }, {}, 'design', null, [],
    ] as unknown as Design[],
  },
};

// ---------------------------------------------------------------- the editor, as the reference
/** What the editor shows and exports for a design: its HTML, its plain text (in the preview), its checks, its design, its palette. */
function inEditor<T>(d: Design, s: Settings, use: (ed: EditorInstance, el: HTMLElement) => T, locale = 'ja'): T {
  const el = document.createElement('div');
  document.body.append(el);
  const ed = createEditor(el, { ...s, locale, audit: { subject: '' } });
  try {
    ed.loadDesign(structuredClone(d));
    return use(ed, el);
  } finally { ed.destroy(); el.remove(); }
}
function previewText(el: HTMLElement): string {
  el.querySelector<HTMLElement>('[data-action="preview"]')!.click();
  document.querySelector<HTMLElement>('[data-tab="text"]')!.click();
  const shown = document.querySelector('.mc-pv-text')!.textContent;
  document.querySelector<HTMLElement>('.mc-pv-close')!.click();
  return shown;
}
const exportOptions = ({ mergeTagSyntax, displayConditions, fontHosts, blocks }: Settings) => ({ mergeTagSyntax, displayConditions, blocks, ...(fontHosts ? { fontHosts } : {}) });
const auditOptions = (s: Settings, locale: string) => ({
  locale, subject: '', blocks: s.blocks, mergeTagSyntax: s.mergeTagSyntax, ...(s.mergeTags ? { mergeTags: s.mergeTags } : {}),
  ...(s.displayConditions ? { renderOptions: { displayConditions: s.displayConditions } } : {}),
});

// ---------------------------------------------------------------- the package as npm delivers it
let packing: Promise<Packed> | undefined;
const packed = () => (packing ??= packPackage(['core', 'blocks']));
afterAll(async () => { await (await packing)?.remove(); });
const SLOW = 90_000; // builds the package

/** Uses everything in the entry. Also runs as a program of its own (`toString()`), so it can only use its arguments. */
function useCore(core: typeof import('../src/core'), list: typeof listBlock, d: Design, s: Settings): string {
  const { mergeTags, ...rest } = s;
  const options = { ...rest, blocks: core.defineBlocks([list]) };
  const { blocks, displayConditions, mergeTagSyntax } = options;
  const { design: repaired, errors } = core.validateDesign(d);
  return JSON.stringify({
    html: core.renderHtml(d, options), report: core.renderHtmlWithReport(d, options).warnings, text: core.renderPlainText(d, options),
    repaired, errors, issues: core.auditDesign(d, { blocks, mergeTags, mergeTagSyntax, renderOptions: { displayConditions }, locale: 'ja' }), list: core.getBlockList({ blocks, locale: 'ja' }),
  });
}
const program = (load: string) => `${load}\n${useCore.toString()}\nconsole.log(${useCore.name}(core, listBlock, ${JSON.stringify(stored)}, ${JSON.stringify(settings)}));`;
const IMPORT = "import * as core from 'mailcraft/core'; import { listBlock } from 'mailcraft/blocks';";
const REQUIRE = "const core = require('mailcraft/core'); const { listBlock } = require('mailcraft/blocks');";
/** Every built-in block, a custom one and every setting (and one value to repair), so that all of the export runs there. */
const stored = (() => {
  const d = structuredClone(CASES.表示条件と差し込みタグが入ったもの.designs[0]);
  d.rows.push(...design([custom(listBlock, { items: [{ text: 'りんご' }] })]).rows);
  return { ...d, version: 2 } as unknown as Design;
})();
const settings = { ...CASES.表示条件と差し込みタグが入ったもの.settings, blocks: undefined };
/** Code run first, after which the name throws when touched. */
const trap = (names: string[]) => names.map((k) => `Object.defineProperty(globalThis, '${k}', { configurable: true, get() { throw new Error('touched: ${k}'); } });`).join('\n');
const NO_NODE = `import { registerHooks, isBuiltin } from 'node:module';
registerHooks({ resolve(s, c, next) { if (isBuiltin(s)) throw new Error('touched: ' + s); return next(s, c); } });
${trap(['process', 'Buffer', 'global', 'setImmediate', 'clearImmediate'])}`;
const NO_DOM = trap(['document', 'window']);
/** Run a program in the package's folder; `before` runs first. */
async function run(file: string, content: string, before?: string): Promise<Ran> {
  const p = await packed();
  await p.write({ [file]: content, ...(before ? { [`before-${file}.mjs`]: before } : {}) });
  return p.node(...(before ? ['--import', `./before-${file}.mjs`] : []), file);
}
const works = async (...args: Parameters<typeof run>) => {
  const r = await run(...args);
  expect(r.err).toBe('');
  return r.code === 0 && r.out.trim() === useCore(await import('../src/core'), listBlock, stored, settings);
};

// what would show in an app that the editor, the templates or the JSON Schema are in it
const classes = (s: string) => new Set(s.match(/\bmc-[a-z][\w-]*/g));
const EDITOR_WORDS = Object.values(locales.ja).filter((m) => m.length >= 12);
const TEMPLATE_WORDS = starterTemplates.map((t) => t.description.ja);
const SCHEMA_WORDS = ['json-schema.org', 'Rich-text HTML; sanitized on render'];
const has = (code: string, words: string[]) => words.filter((w) => code.includes(w));
/** Classes of the editor's own screen: in its style sheet, and not in a mail. */
const MAIL_CLASSES = ['mc-dk', 'mc-font', 'mc-img', 'mc-col', 'mc-container', 'mc-wrap', 'mc-img-bad'];
const screenClasses = async (code: string) => {
  const used = classes(code);
  return [...classes(await (await packed()).read('dist/mailcraft.css'))].filter((c) => used.has(c) && !MAIL_CLASSES.includes(c));
};
const ALL = "import * as core from 'mailcraft/core'; globalThis.core = core;";
const APPS: Record<string, string> = {
  この入口のすべて: ALL,
  'この入口と、リストのブロック 1 つ': `${ALL} import { listBlock } from 'mailcraft/blocks'; globalThis.blocks = listBlock;`,
  'この入口と mailcraft/blocks のすべて': `${ALL} import * as blocks from 'mailcraft/blocks'; globalThis.blocks = blocks;`,
};
const built = new Map<string, Promise<string>>();
const app = (name: string, content: string) => built.get(name) ?? built.set(name, packed().then((p) => p.app(name, content))).get(name)!;
const appOf = (used: Cell) => { const content = meaning(used, APPS); return app(`app${Object.values(APPS).indexOf(content)}`, content); };

const TYPES_OK = `import { auditDesign, defineBlocks, getBlockList, renderHtml, validateDesign, type AuditIssue, type Design } from 'mailcraft/core';
import { listBlock } from 'mailcraft/blocks';
const blocks = defineBlocks([listBlock]);
const design: Design = validateDesign(null).design!;
export const html: string = renderHtml(design, { blocks });
export const issues: AuditIssue[] = auditDesign(design, { blocks });
export const names: string[] = getBlockList({ blocks }).map((b) => b.name);
// @ts-expect-error (typed, not any)
export const wrong: number = renderHtml(design);
`;

const isJapanese = (i: AuditIssue) => /[ぁ-んァ-ン]/.test(i.message);

const examples: Record<string, (...row: Cell[]) => unknown> = {
  'CORE-1': async (where, usable) => {
    const go = meaning(where, {
      'Node の今の LTS 版(import で読み込む)': () => works('import.mjs', program(IMPORT)),
      'Node の今の LTS 版(require で読み込む)': () => works('require.cjs', program(REQUIRE)),
      'Node の組み込み機能を使うと止まる環境(Cloudflare Workers、Deno、Bun の代わり)': () => works('no-node.mjs', program(IMPORT), NO_NODE),
      'document や window に触ると止まる環境': () => works('no-dom.mjs', program(IMPORT), NO_DOM),
    });
    expect(await go()).toBe(usable);
  },
  'CORE-2': (which, same) => {
    const { designs, settings } = meaning(which, CASES);
    for (const d of designs) {
      const editor = inEditor(d, settings, (ed, el) => ({ html: ed.exportHtml(), text: previewText(el) }));
      const here = { html: renderHtml(d, exportOptions(settings)), text: renderPlainText(d, exportOptions(settings)) };
      if (same) expect(here).toEqual(editor);
      expect(here.html === editor.html && here.text === editor.text).toBe(same);
    }
  },
  'CORE-3': (registered, added) => {
    const defs = meaning(registered, { なし: [], 'mailcraft/blocks の 4 つ': [listBlock, menuBlock, socialBlock, videoBlock], '自作のブロック 1 つ': [own] }) as CustomBlockDefinition<any>[];
    const blocks = defs.length ? defineBlocks(defs) : undefined;
    const before = getBlockList({ locale: 'ja' });
    const list = getBlockList({ blocks, locale: 'ja' });
    expect(list.slice(0, before.length)).toEqual(before);
    expect(list.slice(before.length).map((b) => b.name)).toEqual(added);
    const d = design(defs.map((def) => custom(def)));
    const editor = inEditor(d, { blocks }, (ed, el) => ({
      html: ed.exportHtml(), issues: ed.audit(), palette: [...el.querySelectorAll<HTMLElement>('.mc-palette [data-block-type]')].map((t) => [t.dataset.blockType, t.textContent]),
    }));
    expect(list.map((b) => [b.type, b.name])).toEqual(editor.palette);
    expect(renderHtml(d, { blocks })).toBe(editor.html);
    expect(auditDesign(d, auditOptions({ blocks }, 'ja'))).toEqual(editor.issues);
  },
  'CORE-4': (scene, result) => {
    const d = design([text('<p>前</p>'), custom(own, { name: 'セーター' }), text('<p>後</p>')]);
    d.body.dark = DARK; // (the default dark colors are only for blocks that are in the mail)
    const without = structuredClone(d);
    without.rows[0].columns[0].blocks.splice(1, 1);
    const others = defineBlocks([listBlock]);
    const dropped = (out: (x: Design) => string) => {
      expect(out(d)).toContain('前');
      expect(out(d)).toContain('後');
      return out(d) === out(without) ? 'そのブロックだけ抜けて、残りは書き出される' : 'ほかも変わる';
    };
    const got = meaning(scene, {
      'HTML の書き出し': () => dropped((x) => renderHtml(x, { blocks: others })),
      プレーンテキスト版の書き出し: () => dropped((x) => renderPlainText(x, { blocks: others })),
      送信前チェック: () => {
        const unknown = (x: Design) => auditDesign(x, { blocks: others, locale: 'ja' }).filter((i) => i.message.includes('「acme/own」') && i.message.includes('書き出しには含まれません'));
        expect(unknown(without)).toEqual([]);
        return unknown(d).length === 1 ? '抜けたブロックがあると知らせる' : '知らせない';
      },
      保存データの修復: () => (sameData(validateDesign(d).design, d) ? 'そのブロックは消さずに残す' : '変わる'),
    });
    expect(got()).toBe(result);
  },
  'CORE-5': (input, problems, repaired) => {
    const broken = meaning<unknown>(input, {
      正しい保存データ: inEditor(createSampleDesign('ja'), {}, (ed) => ed.getDesign()),
      行の欄が一覧になっていない: { ...createDesign(), rows: 'x' },
      保存データでない文字: 'こんにちは',
      '何も無い(null)': null,
    }) as Design;
    const r = validateDesign(broken);
    expect(r.errors).toHaveLength(problems as number);
    for (const e of r.errors) expect(e.message).not.toBe('');
    const empty = createDesign();
    expect(r.design).toEqual(meaning(repaired, { 入力と同じ: broken, '行が 0 の空のメール': { ...empty, rows: [] }, 空のメール: { ...empty, rows: [] } }));
    expect(r.design).toEqual(inEditor(broken, {}, (ed) => ed.getDesign()));
  },
  'CORE-6': (which, locale, same, language) => {
    const { designs, settings } = meaning(which, CASES);
    let found = 0;
    for (const d of designs) {
      const editor = inEditor(d, settings, (ed) => ed.audit(), locale as string);
      const here = auditDesign(d, auditOptions(settings, locale as string));
      if (same) expect(here).toEqual(editor);
      expect(JSON.stringify(here) === JSON.stringify(editor)).toBe(same);
      found += here.length;
      // (a message can quote the mail, so the wording is compared with what each language says for this design)
      const wording = meaning(language, { 日本語: 'ja', 英語: 'en' });
      expect(here.map((i) => i.message)).toEqual(auditDesign(d, auditOptions(settings, wording)).map((i) => i.message));
      expect(here.filter((i) => i.code === 'subject-missing').map(isJapanese)).toEqual([language === '日本語']);
    }
    expect(found).toBeGreaterThanOrEqual(designs.length);
  },
  'CORE-7': async (first, second, result) => {
    vi.resetModules(); // as in a server that has just started
    const core = await import('../src/core');
    const blocks = core.defineBlocks([listBlock]);
    const d = design([text('<p>残る</p>'), custom(listBlock, { items: [{ text: 'りんご' }] })]);
    meaning(first, {
      追加ブロックあり: () => { expect(core.renderHtml(d, { blocks })).toContain('りんご'); core.getBlockList({ blocks }); core.auditDesign(d, { blocks }); },
      日本語でチェック: () => { expect(core.auditDesign(d, { subject: '', locale: 'ja' }).every(isJapanese)).toBe(true); },
      読み込んだだけ: () => {},
    })();
    const types = core.getBlockList().map((b) => b.type);
    const got = meaning(second, {
      追加ブロックなし: () => {
        const html = core.renderHtml(d);
        expect(html).toContain('残る');
        expect(html).not.toContain('りんご');
        expect(types).toEqual(['text', 'heading', 'image', 'button', 'divider', 'spacer', 'html']);
        return ['追加ブロックは抜ける', 'はじめから入っている 7 種類のブロックだけ'];
      },
      英語でチェック: () => {
        const issues = core.auditDesign(d, { subject: '', locale: 'en' });
        expect(issues.length).toBeGreaterThan(0);
        return issues.some(isJapanese) ? [] : ['英語'];
      },
    });
    expect(got()).toContain(result);
  },
  'CORE-8': async (used, editor, template, blocks) => {
    const code = await appOf(used);
    const inIt = (found: string[]) => (found.length ? `入る: ${found.slice(0, 5).join(', ')}` : '入らない');
    expect(inIt([...(await screenClasses(code)), ...has(code, EDITOR_WORDS)])).toBe(editor);
    expect(inIt(has(code, TEMPLATE_WORDS))).toBe(template);
    expect(has(code, SCHEMA_WORDS)).toEqual([]);
    expect(has(code, FIRST_PARTY.map((b) => b.type))).toEqual(meaning(blocks, { 無し: [], リストだけ: [listBlock.type], すべて: FIRST_PARTY.map((b) => b.type) }));
  },
  'CORE-9': async (how, usable) => {
    const go = meaning(how, {
      'import(ESM)': async () => (await run('esm.mjs', "import { renderHtml } from 'mailcraft/core'; console.log(typeof renderHtml);")).out.trim() === 'function',
      'require(CommonJS)': async () => (await run('cjs.cjs', "const { renderHtml } = require('mailcraft/core'); console.log(typeof renderHtml);")).out.trim() === 'function',
      'TypeScript の型の解決(node16、bundler)': async () => {
        const p = await packed();
        await p.write({ 'types.mts': TYPES_OK, 'types.cts': TYPES_OK });
        // (no DOM library: a server has none)
        const common = ['--noEmit', '--strict', '--target', 'es2022', '--lib', 'es2022', '--types', ''];
        const [node16, bundler] = await Promise.all([
          p.tsc(...common, '--module', 'node16', '--moduleResolution', 'node16', 'types.mts', 'types.cts'),
          p.tsc(...common, '--module', 'esnext', '--moduleResolution', 'bundler', 'types.mts'),
        ]);
        expect(node16.out + bundler.out).toBe('');
        return node16.code === 0 && bundler.code === 0;
      },
    });
    expect(await go()).toBe(usable);
  },
};

describe('画面なしで使う入口の要件', () => {
  it('every requirement is checked, and every check is written down', () => {
    expect(pairUp(reqs, 'examples', examples)).toEqual({ missing: [], unwritten: [] });
    expect(pairUp(reqs, 'contract', {})).toEqual({ missing: [], unwritten: [] });
  });
  for (const r of reqs) if (r.todo) it.todo(`${r.id} ${r.title}`); else describe(`${r.id} ${r.title}`, () => {
    for (const row of r.rows) it(row.map((c) => JSON.stringify(c)).join(' → '), async () => { await examples[r.id](...row); }, SLOW);
  });
});

// CORE-8 promises no size, only that it does not grow unnoticed: at most 3 % over the last measured value, like
// tests/bundle.test.ts. To measure again, run this file (it prints the sizes), and give the reason in the PR.
describe('CORE-8: the size of an app (minified, gzip) is watched', () => {
  const gzipSize = async (s: string) => {
    const { gzipSync } = await import(/* @vite-ignore */ 'node:' + 'zlib') as { gzipSync(s: string): { length: number } };
    return gzipSync(s).length;
  };
  for (const [used, baseline] of [['この入口のすべて', 40_277], ['この入口と mailcraft/blocks のすべて', 49_689]] as const) it(used, async () => {
    const size = await gzipSize(await appOf(used));
    const limit = Math.floor(baseline * 1.03);
    (globalThis as { process?: { stdout?: { write(s: string): void } } }).process?.stdout?.write(`${used}: ${size} B gzip (at most ${limit})\n`);
    expect(size).toBeLessThanOrEqual(limit);
  }, SLOW);
});

describe('the checks above can fail', () => {
  it('the design that CORE-1 and CORE-2 export uses every setting: without one of them, something changes', () => {
    const { designs: [d], settings: all } = CASES.表示条件と差し込みタグが入ったもの;
    const made = (s: Settings) => JSON.stringify([renderHtml(d, exportOptions(s)), renderPlainText(d, exportOptions(s)), auditDesign(d, auditOptions(s, 'ja'))]);
    expect(Object.keys(all)).toHaveLength(4);
    for (const key of Object.keys(all) as (keyof Settings)[]) expect(made({ ...all, [key]: undefined }) === made(all), key).toBe(false);
    for (const key of ['mergeTagSyntax', 'displayConditions', 'fontHosts'] as const) expect(renderHtml(d, exportOptions({ ...all, [key]: undefined })) === renderHtml(d, exportOptions(all)), key).toBe(false);
  });

  it('the environments of CORE-1 stop a program that touches what they have not got', async () => {
    const print = (js: string) => `${js}; console.log('went on');`;
    for (const [file, js, before] of [
      ['t1.mjs', "import 'node:fs'", NO_NODE], ['t2.cjs', "require('fs')", NO_NODE], ['t3.mjs', 'process.env', NO_NODE], ['t4.mjs', "Buffer.from('')", NO_NODE],
      ['t5.mjs', 'typeof document', NO_DOM], ['t6.mjs', 'globalThis.window', NO_DOM],
    ]) {
      const r = await run(file, print(js), before);
      expect([r.code === 0, r.out, r.err.includes('touched: ')], js).toEqual([false, '', true]);
    }
  }, SLOW);

  it('an app with the editor and the templates in it shows what CORE-8 looks for', async () => {
    const code = await app('everything', "import * as m from 'mailcraft'; import * as t from 'mailcraft/templates'; globalThis.app = [m, t];");
    expect((await screenClasses(code)).length).toBeGreaterThan(200);
    expect(has(code, EDITOR_WORDS).length).toBeGreaterThan(EDITOR_WORDS.length * 0.9);
    expect(has(code, TEMPLATE_WORDS)).toEqual(TEMPLATE_WORDS);
    expect(has(code, SCHEMA_WORDS)).toEqual(SCHEMA_WORDS);
  }, SLOW);
});

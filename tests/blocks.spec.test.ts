/**
 * docs/requirements/blocks.md, run as tests (docs/spec-as-test.md):
 *   document ─▶ contract (tests/contracts/block.ts) ─▶ every built-in block and every block of `mailcraft/blocks`
 */
import { describe, expect, it } from 'vitest';
import doc from '../docs/requirements/blocks.md?raw';
import { createDesign, createRow, defineBlocks, getDesignJsonSchema, normalizeCustomBlock, normalizeDesign, renderHtml, renderPlainText, type CustomBlockDefinition } from '../src';
import * as firstParty from '../src/blocks';
import { blockTypes } from '../src/core/blocks/registry';
import { createBlock } from '../src/core/defaults';
import type { Block, BlockType, CustomBlock, Design } from '../src/core/types';
import { blockContract, setPath, type BlockSubject } from './contracts/block';
import { pairUp, parseRequirements } from './spec/requirements';

const reqs = parseRequirements(doc);

const definitions = Object.values<unknown>(firstParty).filter((v): v is CustomBlockDefinition => typeof v === 'object' && v !== null && 'render' in v);
const blocks = defineBlocks(definitions);
const email = (...bs: Block[]): Design => {
  const row = createRow([1]);
  row.columns[0].blocks = bs;
  return { ...createDesign(), rows: [row] };
};
const IMG = 'https://example.com/a.png';
const URL = 'https://example.com/';
const dark = { color: '#ffffff' };
/**
 * Per block: the values a new block leaves out (`full`), and every place where a reader sees a text (`text`; a block that
 * shows no text of the user's has none). The type of `next`: tests/contracts/block.ts.
 */
interface Filling { full: object; text?(next: () => string): object[] }
const FILL: Record<string, Filling> = {
  text: { full: { dark }, text: (next) => [{ html: `<p>${next()}</p><ul><li>${next()}</li></ul>` }] },
  heading: { full: { dark }, text: (next) => [{ text: next() }] },
  image: { full: { src: IMG, alt: '見本', href: URL, assetId: 'a1' }, text: (next) => [{ src: IMG, alt: next() }] },
  button: { full: { dark: { color: '#000000', backgroundColor: '#ffffff' } }, text: (next) => [{ text: next() }] },
  divider: { full: { dark } },
  spacer: { full: {} },
  html: { full: {}, text: (next) => [{ html: `<p>${next()}</p><p>${next()}</p><img src="${IMG}" alt="${next()}">` }] },
  'mailcraft/list': { full: { markerColor: '#d93025', style: 'number' }, text: (next) => [{ items: [{ text: next() }, { text: next() }, { text: next() }] }, { style: 'number', items: [{ text: next() }] }] },
  'mailcraft/table': { full: { cells: [['見本', '見本'], ['見本', '']] }, text: (next) => [{ cells: [[next(), next()], [next(), next()]] }, { header: false, cells: [[next()], [next()]] }] },
  'mailcraft/menu': {
    full: { linkColor: '#0000ff', separatorColor: '#cccccc' },
    text: (next) => [{ links: [{ label: next(), url: URL }, { label: next(), url: '#' }, { label: next(), url: URL }] }],
  },
  'mailcraft/social': {
    full: { links: [{ service: 'x', url: URL, label: '見本' }, { service: 'email', url: 'mailto:a@example.com', label: '' }] },
    text: (next) => [{ links: [{ service: 'x', url: URL, label: next() }, { service: 'line', url: URL, label: next() }] }],
  },
  'mailcraft/video': {
    full: { url: URL, thumbnail: IMG, alt: '見本', title: '見本', duration: '3:12' },
    text: (next) => [
      { url: URL, thumbnail: IMG, title: next(), buttonText: next() },
      { url: URL, thumbnail: IMG, title: next(), duration: next() },
      { url: URL, thumbnail: IMG, alt: next(), buttonText: next(), play: 'caption' },
    ],
  },
};
const custom = (type: string) => type.includes('/');
const subject = (type: string): BlockSubject => {
  const { full, text } = FILL[type];
  const create = () => blocks.get(type)?.create('b1') ?? createBlock(type as BlockType);
  const set = (values: object): Block => {
    const b = create();
    return (custom(type) ? { ...b, attrs: { ...(b as CustomBlock).attrs, ...values } } : { ...b, ...values }) as Block;
  };
  return {
    create,
    full: () => set(full),
    ...(text ? { withText: (next: () => string) => text(next).map(set) } : {}),
    reopen: (b) => {
      const [saved] = normalizeDesign(JSON.parse(JSON.stringify(email(b)))).rows[0].columns[0].blocks;
      return custom(type) ? normalizeCustomBlock(saved as CustomBlock, blocks) : saved;
    },
    html: (...bs) => renderHtml(email(...bs), { blocks }),
    text: (b, width) => renderPlainText(email(b), { blocks, ...(width ? { width } : {}) }),
  };
};

describe('どのブロックも守ること', () => {
  it('every requirement is checked, on every block we ship', () => {
    expect(pairUp(reqs, 'contract', blockContract)).toEqual({ missing: [], unwritten: [] });
    expect(pairUp(reqs, 'examples', {})).toEqual({ missing: [], unwritten: [] });
    expect(Object.keys(FILL)).toEqual([...blockTypes(), ...blocks.types()]);
  });

  it.each(Object.keys(FILL))('%s: `full` sets every value the block can have', (type) => {
    const schema = getDesignJsonSchema(blocks).$defs.block.oneOf.find((o) => (o as { properties: { type: { const?: string } } }).properties.type.const === type) as { properties: Record<string, { properties?: object }> };
    const b = subject(type).full();
    const [has, can] = custom(type) ? [(b as CustomBlock).attrs, schema.properties.attrs.properties!] : [b, schema.properties];
    expect(Object.keys(can).filter((k) => k !== 'lock' && !(k in has))).toEqual([]);
  });

  for (const r of reqs) if (r.todo) it.todo(`${r.id} ${r.title}`); else describe(`${r.id} ${r.title}`, () => {
    for (const type of Object.keys(FILL)) {
      const s = subject(type);
      const { needs, check } = blockContract[r.id];
      if (!needs || s[needs]) it(type, () => check(s));
    }
  });
});

// ---------------------------------------------------------------- the contract itself: does each clause catch a broken block?
/** Blocks that break one clause and nothing else: a working block with one thing wrong. */
const ok = subject('heading');
const str = (b: Block, key: string) => { const v = (b as unknown as Record<string, unknown>)[key]; return typeof v === 'string' ? v : ''; };
const append = (html: string, extra: string) => html.replace('</body>', () => `${extra}</body>`);
const mso = (html: string) => `<!--[if mso]>${html}<![endif]-->`;
const menu = subject('mailcraft/menu');
const button = subject('button');
const spacer = subject('spacer');
const heightOf = (b: Block) => { const { height } = b as { height?: unknown }; return typeof height === 'number' ? height : 24; };
const broken: Record<string, Record<string, BlockSubject>> = {
  'BLK-1': { 'a default the block itself does not accept': { ...ok, create: () => setPath(ok.create(), ['level'], 9) } },
  'BLK-2': {
    'throws on a missing text': { ...ok, html: (...bs) => { if (bs.some((b) => (b as { text?: unknown }).text === null)) throw new TypeError('text is null'); return ok.html(...bs); } },
    'keeps a size no client can use': {
      ...spacer,
      reopen: (b) => ({ ...spacer.reopen(b), height: heightOf(b) }) as unknown as Block,
      html: (...bs) => append(spacer.html(...bs), bs.map((b) => `<div style="height:${heightOf(b)}px;"></div>`).join('')),
    },
  },
  'BLK-3': {
    'text that is not escaped': { ...ok, html: (...bs) => append(ok.html(...bs), bs.map((b) => (/<\w/.test(str(b, 'text')) ? str(b, 'text') : '')).join('')) },
    'a link that is not checked, in Outlook only': { ...button, html: (...bs) => append(button.html(...bs), bs.map((b) => (/script:/i.test(str(b, 'href')) ? mso('<a href="javascript:alert(1)"></a>') : '')).join('')) },
  },
  'BLK-4': {
    'plain text with the merge tags only': { ...ok, text: (b) => /[{*%]+.*[}*%]+/.exec(str(b, 'text'))?.[0] ?? '' },
    'plain text without the last item': { ...menu, text: (b, width) => { const t = menu.text(b, width); return t.includes('No.') ? t.split('\n').slice(0, -2).join('\n') : t; } },
  },
  'BLK-5': {
    'a break inside the tag': { ...ok, html: (...bs) => ok.html(...bs).replaceAll('{{', '{\u200b{') },
    'whole in Outlook only': { ...button, html: (...bs) => button.html(...bs).replace(/(<!--\[if !mso\]>[\s\S]*?<!--<!\[endif\]-->)/g, (m) => m.replaceAll('{{', '{ {')) },
  },
  'BLK-6': { 'closed in a browser, open in Outlook': { ...ok, html: (...bs) => append(ok.html(...bs), `${mso('<div>')}<!--[if !mso]><!--></div><!--<![endif]-->`) } },
};

describe('the block contract catches a broken block', () => {
  it('every clause has a broken block that proves it', () => {
    expect(Object.keys(broken)).toEqual(Object.keys(blockContract));
  });
  for (const [id, cases] of Object.entries(broken)) for (const [what, s] of Object.entries(cases)) it(`${id}, and only ${id}: ${what}`, async () => {
    const failed: string[] = [];
    for (const [clause, { check }] of Object.entries(blockContract)) {
      if (blockContract[clause].needs && !s.withText) continue;
      await check(s).catch((e: unknown) => {
        if ((e as Error).name !== 'AssertionError') throw e; // a crash proves nothing
        failed.push(clause);
      });
    }
    expect(failed).toEqual([id]);
  });
});

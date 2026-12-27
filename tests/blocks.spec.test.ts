/**
 * docs/requirements/blocks.md, run as tests (docs/spec-as-test.md):
 *   document ─▶ contract (tests/contracts/block.ts) ─▶ every built-in block and every block of `mailcraft/blocks`
 */
import { describe, expect, it } from 'vitest';
import doc from '../docs/requirements/blocks.md?raw';
import { createDesign, createRow, defineBlocks, normalizeCustomBlock, normalizeDesign, renderHtml, renderPlainText, type CustomBlockDefinition } from '../src';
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
/** Where a reader's text goes, per block. A block that shows no text of the user's says so with `null`. */
const TEXT: Record<string, ((b: Block, text: string) => Block) | null> = {
  text: (b, t) => setPath(b, ['html'], `<p>${t}</p>`),
  heading: (b, t) => setPath(b, ['text'], t),
  image: (b, t) => ({ ...b, src: 'https://example.com/a.png', alt: t }) as Block,
  button: (b, t) => setPath(b, ['text'], t),
  divider: null,
  spacer: null,
  html: (b, t) => setPath(b, ['html'], `<p>${t}</p>`),
  'mailcraft/menu': (b, t) => setPath(b, ['attrs', 'links'], [{ label: t, url: 'https://example.com' }]),
  'mailcraft/social': (b, t) => setPath(b, ['attrs', 'links'], [{ service: 'x', url: 'https://example.com', label: t }]),
  'mailcraft/video': (b, t) => ({ ...b, attrs: { ...(b as CustomBlock).attrs, title: t, thumbnail: 'https://example.com/a.png', url: 'https://example.com' } }) as Block,
};
const subject = (type: string): BlockSubject => {
  const fill = TEXT[type];
  const create = () => blocks.get(type)?.create('b1') ?? createBlock(type as BlockType);
  return {
    create,
    ...(fill ? { withText: (t: string) => fill(create(), t) } : {}),
    reopen: (b) => {
      const [saved] = normalizeDesign(JSON.parse(JSON.stringify(email(b)))).rows[0].columns[0].blocks;
      return type.includes('/') ? normalizeCustomBlock(saved as CustomBlock, blocks) : saved;
    },
    html: (...bs) => renderHtml(email(...bs), { blocks }),
    text: (b) => renderPlainText(email(b), { blocks }),
  };
};

describe('どのブロックも守ること', () => {
  it('every requirement is checked, on every block we ship', () => {
    expect(pairUp(reqs, 'contract', blockContract)).toEqual({ missing: [], unwritten: [] });
    expect(pairUp(reqs, 'examples', {})).toEqual({ missing: [], unwritten: [] });
    expect(Object.keys(TEXT)).toEqual([...blockTypes(), ...blocks.types()]);
  });

  for (const r of reqs) if (r.todo) it.todo(`${r.id} ${r.title}`); else describe(`${r.id} ${r.title}`, () => {
    for (const type of Object.keys(TEXT)) {
      const s = subject(type);
      const { needs, check } = blockContract[r.id];
      if (!needs || s[needs]) it(type, () => check(s));
    }
  });
});

// ---------------------------------------------------------------- the contract itself: does each clause catch a broken block?
/** One block per clause that breaks that clause and nothing else: a heading with one thing wrong. */
const ok = subject('heading');
const textOf = (b: Block) => { const { text } = b as { text?: unknown }; return typeof text === 'string' ? text : ''; };
const broken: Record<string, BlockSubject> = {
  'BLK-1': { ...ok, create: () => setPath(ok.create(), ['level'], 9) }, // a default the block itself does not accept
  'BLK-2': { ...ok, html: (...bs) => { for (const b of bs) if ((b as { text?: unknown }).text === null) throw new TypeError('text is null'); return ok.html(...bs); } },
  'BLK-3': { ...ok, html: (...bs) => ok.html(...bs).replace('</body>', () => `<p>${bs.map((b) => (/<\w/.test(textOf(b)) ? textOf(b) : '')).join('')}</p></body>`) }, // not escaped
  'BLK-4': { ...ok, text: (b) => /[{*%]+.*[}*%]+/.exec(textOf(b))?.[0] ?? '' }, // only the merge tags
  'BLK-5': { ...ok, html: (...bs) => ok.html(...bs).replaceAll('{{', '{\u200b{') }, // a break inside the tag
  'BLK-6': { ...ok, html: (...bs) => ok.html(...bs).replace('</body>', '<!--[if mso]><div><![endif]--><!--[if !mso]><!--></div><!--<![endif]--></body>') }, // fine in a browser only
};

describe('the block contract catches a broken block', () => {
  it('every clause has a broken block that proves it', () => {
    expect(Object.keys(broken)).toEqual(Object.keys(blockContract));
  });
  for (const [id, s] of Object.entries(broken)) it(`${id}, and only ${id}`, async () => {
    const failed: string[] = [];
    for (const [clause, { check }] of Object.entries(blockContract)) {
      await check(s).catch((e: unknown) => {
        if ((e as Error).name !== 'AssertionError') throw e; // a crash proves nothing
        failed.push(clause);
      });
    }
    expect(failed).toEqual([id]);
  });
});

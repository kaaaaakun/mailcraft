/**
 * Internal block registry (roadmap 0-7): every block type is one definition in src/core/blocks/*.ts.
 * These tests pin the contract the rest of the code relies on, and the properties panel DOM built from the
 * declarative `panel` descriptions (tests/golden/__panel__/<type>.html, regenerate with `-u` and review the diff).
 */
import { describe, expect, it } from 'vitest';
import { blockTypes, getBlockDef } from '../src/core/blocks/registry';
import { createBlock } from '../src/core/defaults';
import { createSampleDesign } from '../src/templates/sample';
import { designJsonSchema } from '../src/core/schema';
import { EditorStore } from '../src/core/store';
import { BLOCK_TYPES, normalizeBlock, validateDesign } from '../src/core/validate';
import { iconSvg, type IconName } from '../src/editor/icons';
import { BLOCK_PANELS } from '../src/editor/block-panels';
import { BLOCK_ICON, BLOCK_LABEL, renderPanel } from '../src/editor/panel';
import { BLOCK_SCHEMAS } from '../src/core/blocks/schemas';
import { createI18n, locales } from '../src/i18n';

const ALL = ['text', 'heading', 'image', 'button', 'divider', 'spacer', 'html'] as const;

describe('block registry', () => {
  it('registers the 7 built-in types in palette order; every view derives from it', () => {
    expect(blockTypes()).toEqual(ALL);
    expect(BLOCK_TYPES).toEqual(ALL);
    expect(Object.keys(BLOCK_ICON)).toEqual(ALL);
    expect(Object.keys(BLOCK_LABEL)).toEqual(ALL);
    expect(designJsonSchema.$defs.block.oneOf.map((s) => s.properties.type.const)).toEqual(ALL);
    expect(getBlockDef('video')).toBeUndefined();
    // the editor-side panel map and the schema map cover exactly the registered types
    expect(Object.keys(BLOCK_PANELS).sort()).toEqual([...ALL].sort());
    expect(Object.keys(BLOCK_SCHEMAS).sort()).toEqual([...ALL].sort());
  });

  it.each(ALL)('%s: label, icon, create / normalize round trip, panel keys', (type) => {
    const def = getBlockDef(type);
    expect(def.type).toBe(type);
    for (const m of Object.values(locales)) expect(typeof m[def.label], `${def.label}`).toBe('string');
    expect(iconSvg(def.icon as IconName)).not.toContain('undefined');
    const b = createBlock(type);
    expect(b.type).toBe(type);
    // defaults are already normalized (normalize puts padding right after type; the values are the same)
    expect(normalizeBlock(b)).toEqual(b);
    expect(validateDesign({ rows: [{ ratios: [1], columns: [{ blocks: [b] }] }] }).ok).toBe(true);
    for (const sec of BLOCK_PANELS[type]) for (const f of sec.fields) if ('key' in f) expect(b, `${type}.${f.key}`).toHaveProperty(f.key);
    expect(def.render(b as never, undefined, false)).toBeTypeOf('string');
  });

  it('section ids are shared across types (the collapsed state of "Style" follows the user from block to block)', () => {
    const ids = new Set(Object.values(BLOCK_PANELS).flatMap((secs) => secs.map((s) => s.id)));
    expect([...ids].sort()).toEqual(['content', 'format', 'image', 'style']);
  });
});

describe('properties panel built from the definitions (golden DOM)', () => {
  const t = createI18n('en');
  for (const type of ALL) {
    it(type, async () => {
      const d = createSampleDesign();
      const b = createBlock(type, { text: 'Hello', heading: 'Title', button: 'Go' });
      b.id = 'blk_fixed';
      d.rows[0].columns[0].blocks = [b];
      const store = new EditorStore(d);
      store.selection = { kind: 'block', id: b.id };
      const el = renderPanel({ store, i18n: t, upload: async () => ({ ok: false, error: 'uploadFailed', message: 'x' }) as never, collapsed: new Set() }, 'props');
      await expect(el.outerHTML.replace(/></g, '>\n<') + '\n').toMatchFileSnapshot(`./golden/__panel__/${type}.html`);
    });
  }
});

import { describe, expect, it } from 'vitest';
import { defineBlocks, getBlockList, getBlockTypes, locales } from '../src';
import * as main from '../src';
import * as core from '../src/core';
import { blockDefs } from '../src/core/blocks/registry';

describe('getBlockList', () => {
  it('names the built-in blocks as the editor does, in every language the editor has', () => {
    for (const [locale, messages] of Object.entries(locales)) {
      expect(getBlockList({ locale }), locale).toEqual(blockDefs().map((d) => ({ type: d.type, name: messages[d.label], custom: false })));
    }
    expect(getBlockList().map((b) => b.type)).toEqual(getBlockTypes());
  });

  it('a custom block: its name in the language asked for, or its type when it has none', () => {
    const render = () => null as never;
    const blocks = defineBlocks([
      { type: 'acme/a', title: { en: 'A', fr: 'Un' }, attributes: {}, render },
      { type: 'acme/b', title: { en: '' }, attributes: {}, render },
    ]);
    const names = (locale?: string) => getBlockList({ blocks, locale }).filter((b) => b.custom).map((b) => b.name);
    expect(names('fr')).toEqual(['Un', 'acme/b']);
    expect(names('ja')).toEqual(['A', 'acme/b']);
    expect(names()).toEqual(['A', 'acme/b']);
    expect(names(null as never)).toEqual(['A', 'acme/b']); // (from a settings file)
  });
});

it('everything in mailcraft/core is also in mailcraft, and the same', () => {
  for (const [name, value] of Object.entries(core)) expect((main as Record<string, unknown>)[name], name).toBe(value);
});

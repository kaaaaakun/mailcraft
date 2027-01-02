import type { BlockRegistry } from './blocks/custom-types.js';
import { blockTypes } from './blocks/registry.js';
import { pickText } from './localize.js';
import type { BlockType } from './types.js';

/**
 * The editor's names of the built-in blocks (i18n `blockText`, ...; tests/block-list.test.ts keeps them the same). Written
 * again here because the editor's dictionaries hold every text of the screen, which a server has no use for.
 */
const NAMES: Record<'en' | 'ja', Record<BlockType, string>> = {
  en: { text: 'Text', heading: 'Heading', image: 'Image', button: 'Button', divider: 'Divider', spacer: 'Spacer', html: 'HTML' },
  ja: { text: 'テキスト', heading: '見出し', image: '画像', button: 'ボタン', divider: '区切り線', spacer: '余白', html: 'HTML' },
};

/** One usable block, as the editor's palette shows it. */
export interface BlockListItem {
  /** `block.type` in the design JSON: "text", "mailcraft/list", "acme/product-card". */
  type: string;
  name: string;
  /** Registered with `defineBlocks` (not built in). */
  custom: boolean;
}

export interface BlockListOptions {
  /** Custom blocks (`defineBlocks`), the same registry you render with. */
  blocks?: BlockRegistry;
  /** Language of the names: "en" (default) or "ja"; a custom block can have more. */
  locale?: string;
}

/** The blocks a design can use, in the order of the editor's palette: the built-in ones, then `blocks` as registered. */
export function getBlockList({ blocks, locale }: BlockListOptions = {}): BlockListItem[] {
  const language = typeof locale === 'string' ? locale : 'en'; // (settings read from JSON can hold null)
  const builtin = NAMES[language.toLowerCase().startsWith('ja') ? 'ja' : 'en'];
  return [
    ...blockTypes().map((type) => ({ type, name: builtin[type], custom: false })),
    ...(blocks?.types() ?? []).map((type) => {
      const name = pickText(blocks?.get(type)?.title, language);
      return { type, name: name === '' ? type : name, custom: true };
    }),
  ];
}

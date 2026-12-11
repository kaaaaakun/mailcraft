import type { Block, BlockType, Design, Row } from './types.js';

import { getBlockDef } from './blocks/registry.js';
import { pad, uid } from './ids.js';

export { uid, pad } from './ids.js';

export const FONT_FAMILIES: Record<string, string> = {
  'Sans-serif': "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  Serif: "Georgia, 'Times New Roman', serif",
  Monospace: "'Courier New', Courier, monospace",
  'Japanese (Gothic)': "'Hiragino Kaku Gothic ProN', Meiryo, 'Yu Gothic', sans-serif",
};

/** Default texts for newly created blocks (the editor passes localized ones). */
export interface BlockLabels {
  text?: string;
  heading?: string;
  button?: string;
}

/** A new block of `type` with default values (definitions: core/blocks/*.ts). */
export function createBlock(type: BlockType, labels: BlockLabels = {}): Block {
  const id = uid('blk');
  // eslint-disable-next-line @typescript-eslint/non-nullable-type-assertion-style -- an unregistered type gives undefined at runtime (kept: callers check)
  return getBlockDef(type as string)?.create(id, labels) as Block;
}

export function createRow(ratios: number[] = [1]): Row {
  return {
    id: uid('row'),
    ratios: [...ratios],
    columns: ratios.map(() => ({ id: uid('col'), blocks: [] })),
    backgroundColor: '',
    padding: pad(0, 0, 0, 0),
    stackOnMobile: true,
  };
}

export function createDesign(): Design {
  return {
    version: 1,
    body: {
      backgroundColor: '#f3f4f6',
      contentBackgroundColor: '#ffffff',
      contentWidth: 600,
      fontFamily: FONT_FAMILIES['Sans-serif'],
      preheader: '',
    },
    rows: [],
  };
}

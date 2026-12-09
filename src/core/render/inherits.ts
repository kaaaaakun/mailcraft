import { getBlockDef } from '../blocks/registry.js';
import type { InheritedColors } from '../blocks/types.js';
import type { Block, Row } from '../types.js';
import type { BlockRegistry } from '../blocks/custom-types.js';

const cache = new WeakMap<Block, InheritedColors>();
/**
 * What in these rows inherits the default text / link colors (issue #59), collected from each block definition's
 * `inheritsColor` (Custom HTML, image alt text, uncolored links in rich text, ...). renderHtml emits the dark-mode
 * defaults only where something inherits them, so a dark row of colored blocks costs no extra CSS. Cached per block
 * object (one render normalizes the design once, so the wrapper and the rows ask about the same objects). Custom (plugin)
 * blocks ask the render's registry (the block objects are the render's own normalized copies, so caching stays per render).
 */
export function inherits(rows: Row[], blocks?: BlockRegistry): Required<InheritedColors> {
  let text = false;
  let link = false;
  for (const r of rows) for (const c of r.columns) for (const b of c.blocks) {
    let v = cache.get(b);
    if (!v) cache.set(b, (v = (getBlockDef(b.type as string) ?? blocks?.get(b.type))?.inheritsColor(b as never) ?? { text: true, link: true }));
    text ||= !!v.text;
    link ||= !!v.link;
  }
  return { text, link };
}

import { blockDefs, getBlockDef } from '../core/blocks/registry.js';
import type { BlockRegistry, CompiledBlock } from '../core/blocks/custom-types.js';
import { createBlock, type BlockLabels } from '../core/defaults.js';
import { uid } from '../core/ids.js';
import { pickText } from '../core/localize.js';
import type { Block, BlockType } from '../core/types.js';
import { locales, type I18n, type MessageKey } from '../i18n/index.js';
import { hasIcon, icon, type IconName } from './icons.js';

/**
 * The block types of ONE editor (Phase 3): the built-ins (core/blocks) plus the custom blocks given as
 * `EditorOptions.blocks` (`defineBlocks`). Every view that lists or names block types (palette, `+` / `/`, list view,
 * canvas tags, panel title, breadcrumb, history labels, announcements) asks this object instead of a fixed table.
 */
export interface EditorBlocks {
  readonly registry: BlockRegistry | undefined;
  /** Insertable types: built-ins, then custom ones in definition order. */
  types(): string[];
  /** A custom (plugin) type, registered here or not. */
  isCustom(type: string): boolean;
  custom(type: string): CompiledBlock | undefined;
  /** Why a block of this type cannot be edited here: its plugin is not loaded, or a newer version made it ('' = it can). */
  missing(type: string): '' | 'plugin' | 'newer';
  /** Display name in the editor language. Unknown types show their type id. */
  name(type: string): string;
  /** Names in every built-in language (search). */
  names(type: string): string[];
  description(type: string): string;
  keywords(type: string): readonly string[];
  /** Icon element (built-in name or the plugin's allow-listed SVG shapes). */
  icon(type: string, size?: number): HTMLElement;
  /** A new block (null for an unknown type). */
  create(type: string, labels?: BlockLabels): Block | null;
}

const SVG = 'http://www.w3.org/2000/svg';

export function createEditorBlocks(registry: BlockRegistry | undefined, getI18n: () => I18n): EditorBlocks {
  const builtin = new Set<string>(blockDefs().map((d) => d.type));
  const isCustom = (type: string) => !builtin.has(type) && type.includes('/');
  const custom = (type: string) => registry?.get(type);
  const label = (type: string): MessageKey | undefined => getBlockDef(type)?.label;
  return {
    registry,
    types: () => [...builtin, ...(registry?.types() ?? [])],
    isCustom,
    custom,
    missing: (type) => (builtin.has(type) || custom(type) ? '' : isCustom(type) ? 'plugin' : 'newer'),
    name(type) {
      const i18n = getI18n();
      const k = label(type);
      if (k) return i18n.t(k);
      const c = custom(type);
      const n = c ? pickText(c.title, i18n.locale) : '';
      return n || type;
    },
    names(type) {
      const k = label(type);
      if (k) return Object.values(locales).map((m) => m[k]).filter(Boolean);
      const c = custom(type);
      return c ? (typeof c.title === 'string' ? [c.title] : Object.values(c.title)) : [type];
    },
    description(type) {
      const c = custom(type);
      return c ? pickText(c.description, getI18n().locale) : '';
    },
    keywords: (type) => custom(type)?.keywords ?? [],
    icon(type, size = 18) {
      const def = getBlockDef(type);
      if (def) return icon(def.icon as IconName, size);
      const c = custom(type);
      if (!c) return icon('warn', size);
      if (typeof c.icon === 'string') return icon(hasIcon(c.icon) ? c.icon : 'sparkle', size);
      // allow-listed shapes (core parseIcon), built as DOM nodes: never through innerHTML
      const wrap = document.createElement('span');
      wrap.className = 'mc-ico-wrap';
      const svg = document.createElementNS(SVG, 'svg');
      for (const [k, v] of Object.entries({ class: 'mc-ico', viewBox: '0 0 24 24', width: String(size), height: String(size), fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
      for (const s of c.icon) {
        const el = document.createElementNS(SVG, s.tag);
        for (const [k, v] of Object.entries(s.attrs)) el.setAttribute(k, v);
        svg.append(el);
      }
      wrap.append(svg);
      return wrap;
    },
    create(type, labels = {}) {
      if (getBlockDef(type)) return createBlock(type as BlockType, labels);
      return custom(type)?.create(uid('blk')) ?? null;
    },
  };
}

import type { EditorStore } from '../core/store.js';
import type { BlockType, CustomBlockType } from '../core/types.js';
import type { EditorBlocks } from './blocks.js';
import type { I18n, MessageKey } from '../i18n/index.js';
import type { EditorOptions } from './editor.js';

/** What is being dragged (palette tile, block / row handle, or OS files -> `new-block` image). */
export type Payload =
  | { kind: 'new-block'; type: BlockType | CustomBlockType }
  | { kind: 'move-block'; id: string }
  | { kind: 'new-row'; ratios: number[] }
  | { kind: 'move-row'; id: string };

/** `block-row`: a block dropped between rows / outside any column becomes a new 1-column row. */
export type DropTarget = { type: 'col'; colId: string; index: number } | { type: 'row'; index: number } | { type: 'block-row'; index: number } | { type: 'noop' };

export type ItemKind = 'block' | 'row';

/** The editor's DOM skeleton. Built once by `createEditor`; the elements themselves are never replaced (only their children). */
export interface EditorDom {
  root: HTMLElement;
  toolbar: HTMLElement;
  sidebar: HTMLElement;
  panel: HTMLElement;
  canvasWrap: HTMLElement;
  page: HTMLElement;
  canvas: HTMLElement;
  /** Drop indicator, moved around the canvas while dragging. */
  indicator: HTMLElement;
  notices: HTMLElement;
  live: HTMLElement;
}

/** UI state shared by several modules. Never part of the design or the undo history. */
export interface EditorState {
  device: 'desktop' | 'mobile';
  preview: boolean;
  /** A text block whose editable should take focus after the next render (set when it is selected). */
  focusTextId: string | null;
  /** Focus key (see focus.ts) where focus should land after the next render; consumed by `restoreFocus`. */
  focusOverride: string | null;
  /** Image URLs the canvas could not load (img error): shown as a note on the block, reported by the checks. */
  unloadedImages: Set<string>;
}

/**
 * Shared context handed to every editor module (see docs/ARCHITECTURE.md "エディタのモジュール構成").
 * Modules are factories `createX(ctx, deps)`; cross-module calls go through the explicit `deps` objects, not through ctx.
 */
export interface EditorCtx {
  readonly store: EditorStore;
  readonly options: EditorOptions;
  readonly dom: EditorDom;
  readonly state: EditorState;
  /** Current UI dictionary (replaced by `setLocale`). */
  /** Block types of this editor: built-ins + `options.blocks` (names, icons, creation). */
  readonly blocks: EditorBlocks;
  i18n: I18n;
  /** Translate with the current dictionary. */
  t: (k: MessageKey, p?: Record<string, string | number>) => string; // (a property: modules destructure / alias it)
}

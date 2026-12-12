/**
 * Content locking helpers for editor flows (core/lock.ts). The store's guard refuses a change that breaks a lock; these
 * let a flow avoid writing what a lock keeps (an image's width when only its content may change) instead of having the
 * whole change refused.
 */
import { CONTENT_KEYS, effectiveEdit } from '../core/lock.js';
import { findBlock } from '../core/ops.js';
import type { EditorCtx } from './context.js';

/** True when the lock of block `id` keeps its field `key` as it is ('enforce' mode, a content-only / frozen block). */
export function keepsField(ctx: Pick<EditorCtx, 'store' | 'options'>, id: string, key: string): boolean {
  if (ctx.options.locking === 'author') return false;
  const loc = findBlock(ctx.store.design, id);
  if (!loc) return false;
  const edit = effectiveEdit(loc.block, loc.row);
  return edit === 'none' || (edit === 'content' && !(CONTENT_KEYS[loc.block.type] ?? ['attrs']).includes(key));
}

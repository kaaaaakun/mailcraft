import type { Padding } from './types.js';

export function uid(prefix = 'mc'): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${rnd}`;
}

export const pad = (top = 10, right = 20, bottom = 10, left = 20): Padding => ({ top, right, bottom, left });

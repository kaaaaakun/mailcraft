/**
 * Scaling checks that hold on a loaded machine (#124, PR #126 review): instead of a wall-clock budget, the run time at
 * n is compared with the run time at n/4, as a growth exponent k = log(t(n) / t(n/4)) / log 4 (`time ≈ c·n^k`).
 * Linear code measures k ≈ 1.0-1.1; a quadratic term (even one that is only a part of the cost) pushes k toward 2.
 * The default bound 1.3 (= a 6x slower run for 4x the input) sits between.
 *
 * Why n/4 → n and not a single doubling: with a linear part, a quadratic part only raises a doubling ratio from 2x to
 * somewhere under 4x, which timer noise covers; over a 4x span the same injection shows (review of PR #126).
 *
 * Noise handling:
 * - inputs are built before any timing;
 * - a warm-up call on the largest input (JIT, and the heap grown to its final size, so GC does not favour one size);
 * - fast runs are repeated so the smallest size takes ~20 ms per timing (a 4 ms run is mostly timer / scheduler noise);
 * - each size is measured `runs` times, interleaved (ascending, then descending, ...) so a burst of load or a GC pause
 *   hits every size alike, and the fastest time per size is kept (pauses only ever add time);
 * - a near miss (threshold <= k < threshold + 0.2) is measured again from scratch before it counts (`attempts`); a
 *   clear failure counts at once.
 */
import { expect } from 'vitest';

export interface ScalingOptions {
  /** Measurements per size; the fastest counts (default 3). */
  runs?: number;
  /** Largest accepted growth exponent from n/4 to n (default 1.3, i.e. at most ~6x the time for 4x the input). */
  maxExponent?: number;
  /** Measurement rounds before a near miss counts (default 2; a k of threshold + 0.2 or more fails at once). */
  attempts?: number;
}

export interface ScalingResult {
  /** n/4, n/2, n */
  sizes: number[];
  /** Fastest time per size (ms). */
  ms: number[];
  /** Growth exponent from n/4 to n. */
  exponent: number;
  ok: boolean;
  message: string;
}

/** Measure `run(input(size))` at n/4, n/2 and n (see the top of this file). */
export function measureScaling<T>(input: (n: number) => T, run: (x: T) => void, n: number, opts: ScalingOptions = {}): ScalingResult {
  const { runs = 3, maxExponent = 1.3, attempts = 2 } = opts;
  const sizes = [Math.round(n / 4), Math.round(n / 2), n];
  const inputs = sizes.map((s) => input(s));
  run(inputs[2]); // warm-up on the largest input
  // a fast run (a few ms) is mostly timer and scheduler noise: repeat each timed call so the smallest size takes ~20 ms
  const t0 = performance.now();
  run(inputs[0]);
  const reps = Math.min(1000, Math.max(1, Math.ceil(20 / Math.max(performance.now() - t0, 0.01))));
  const measure = (attempt: number): ScalingResult => {
    const best = sizes.map(() => Infinity);
    for (let r = 0; r < runs; r++) {
      const order = r % 2 ? [2, 1, 0] : [0, 1, 2];
      for (const i of order) {
        const start = performance.now();
        for (let k = 0; k < reps; k++) run(inputs[i]);
        best[i] = Math.min(best[i], (performance.now() - start) / reps);
      }
    }
    const exponent = Math.log(Math.max(best[2], 0.05) / Math.max(best[0], 0.05)) / Math.log(4);
    const ok = exponent < maxExponent;
    return { sizes, ms: best, exponent, ok, message: `growth exponent ${exponent.toFixed(2)} from n/4 to n (limit ${maxExponent}; ${sizes.map((s, i) => `${s}: ${best[i].toFixed(1)} ms`).join(', ')}; attempt ${attempt} of ${attempts})` };
  };
  let result = measure(1);
  // repeat only a near miss (threshold <= k < threshold + 0.2): a load burst can push a linear run just over the bound,
  // while a clear failure is a regression and counts at once (PR #126 review: a retry hid a k of 1.90)
  for (let a = 2; a <= attempts && !result.ok && result.exponent < maxExponent + 0.2; a++) result = measure(a);
  return result;
}

/** `measureScaling` as an assertion: the run time grows (about) linearly with the input size. */
export function expectLinear<T>(input: (n: number) => T, run: (x: T) => void, n: number, opts?: ScalingOptions): ScalingResult {
  const r = measureScaling(input, run, n, opts);
  expect(r.ok, r.message).toBe(true);
  return r;
}

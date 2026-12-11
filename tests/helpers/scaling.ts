/**
 * Timing checks that hold on a loaded machine (#124): compare the time at n and at 2n instead of a wall-clock budget.
 * Linear code takes about 2x, quadratic about 4x, so "under 3x, plus a little slack for timer noise" catches a
 * regression to quadratic without failing when the whole test run is slowed down.
 */

/** The fastest of `runs` calls of `fn`, in ms (the minimum filters out pauses from GC and other processes). */
export function bestMs(fn: () => void, runs = 3): number {
  let ms = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    ms = Math.min(ms, performance.now() - t0);
  }
  return ms;
}

export interface Doubling {
  /** Best time at n and at 2n (ms). */
  half: number;
  full: number;
  /** full < half * factor + slackMs */
  ok: boolean;
  /** For the assertion message. */
  message: string;
}

/**
 * Time `run(input(n))` against `run(input(2n))` (inputs built outside the timing, best of `runs` each).
 * Use as `const r = doubling(...); expect(r.ok, r.message).toBe(true)`.
 */
export function doubling<T>(input: (n: number) => T, run: (x: T) => void, n: number, opts: { runs?: number; factor?: number; slackMs?: number } = {}): Doubling {
  const { runs = 3, factor = 3, slackMs = 50 } = opts;
  const a = input(n);
  const b = input(2 * n);
  const half = bestMs(() => run(a), runs);
  const full = bestMs(() => run(b), runs);
  return { half, full, ok: full < half * factor + slackMs, message: `${full.toFixed(1)} ms at 2n vs ${half.toFixed(1)} ms at n (limit ${factor}x + ${slackMs} ms)` };
}

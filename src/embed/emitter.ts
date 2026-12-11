/** Minimal typed event emitter. A throwing listener never breaks the others (errors are reported via `console.error`). */
export class Emitter<M extends object> {
  private map = new Map<keyof M, Set<(d: never) => void>>();

  on<K extends keyof M>(event: K, fn: (data: M[K]) => void): () => void {
    let set = this.map.get(event);
    if (!set) this.map.set(event, (set = new Set()));
    set.add(fn);
    return () => this.off(event, fn);
  }

  off<K extends keyof M>(event: K, fn: (data: M[K]) => void): void {
    this.map.get(event)?.delete(fn);
  }

  emit<K extends keyof M>(event: K, data: M[K]): void {
    for (const fn of [...(this.map.get(event) ?? [])]) {
      try { (fn as (d: M[K]) => void)(data); } catch (e) {
        // eslint-disable-next-line no-console -- a host listener threw: reported, and the other listeners still run
        console.error('[mailcraft] listener error', e);
      }
    }
  }

  clear(): void { this.map.clear(); }
}

/** Trailing debounce. `ms <= 0` still defers to a microtask so listeners never run inside the editor's render. */
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): { call: (...a: A) => void; cancel: () => void; flush: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queued = false;
  let last: A;
  return {
    call: (...a: A) => {
      last = a;
      if (ms <= 0) {
        if (!queued) { queued = true; queueMicrotask(() => { if (!queued) return; queued = false; fn(...last); }); }
        return;
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => { timer = undefined; fn(...last); }, ms);
    },
    cancel: () => { queued = false; if (timer !== undefined) clearTimeout(timer); timer = undefined; },
    /** Run a pending call now. */
    flush: () => {
      const pending = queued || timer !== undefined;
      queued = false;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (pending) fn(...last);
    },
  };
}

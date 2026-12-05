/**
 * Resolve with `fallback` if `work` has not settled within `ms`.
 *
 * Library timeouts (axios, urlopen) are idle timeouts: a server that keeps
 * trickling bytes never trips them. On 5 Dec 2026 a fresh Intel sweep started
 * running past Vercel's 60 s limit, so every step that waits on another
 * server gets a wall clock as well. A rejection also resolves to `fallback`.
 *
 * `onTimeout` lets the caller record which step ran out of time.
 */
export function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  fallback: T,
  onTimeout?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      onTimeout?.();
      resolve(fallback);
    }, ms);
  });
  const settled = work.catch(() => fallback);
  return Promise.race([settled, timeout]).finally(() => clearTimeout(timer));
}

/** Milliseconds per named step, for the response's stats. */
export class StageClock {
  private readonly started = Date.now();
  private last = this.started;
  readonly stages: Record<string, number> = {};
  readonly timedOut: string[] = [];

  mark(name: string): void {
    const now = Date.now();
    this.stages[name] = now - this.last;
    this.last = now;
  }

  timeout(name: string): () => void {
    return () => { this.timedOut.push(name); };
  }
}

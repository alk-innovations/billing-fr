/** Exponential backoff settings. */
export interface BackoffOptions {
  /** Delay before the second attempt, in milliseconds. */
  readonly baseMs: number;
  /** Longest delay, in milliseconds. */
  readonly maxMs: number;
  /** Source of randomness in [0, 1). Replace it in tests. */
  readonly random?: () => number;
}

/**
 * Delay before the next attempt: exponential, capped, with equal jitter (half fixed, half random)
 * so that workers that failed together do not all come back together.
 */
export function backoffDelay(attempt: number, options: BackoffOptions): number {
  const ceiling = Math.min(options.maxMs, options.baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(ceiling / 2 + (options.random ?? Math.random)() * (ceiling / 2));
}

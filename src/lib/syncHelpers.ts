export interface ConcurrencyLimiter {
  tryAcquire: () => boolean;
  release: () => void;
  activeCount: () => number;
  maxConcurrent: number;
}

/**
 * Simple non-blocking concurrency limiter for heavy file operations.
 */
export function createConcurrencyLimiter(maxConcurrent: number): ConcurrencyLimiter {
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let active = 0;
  return {
    maxConcurrent: limit,
    activeCount: () => active,
    tryAcquire: () => {
      if (active >= limit) return false;
      active++;
      return true;
    },
    release: () => {
      active = Math.max(0, active - 1);
    },
  };
}

/**
 * Computes the next persisted retry attempt count for a failed sync queue entry.
 */
export function nextSyncAttemptCount(existingAttempts: number | undefined | null): number {
  const current =
    typeof existingAttempts === 'number' && Number.isFinite(existingAttempts) && existingAttempts > 0
      ? Math.floor(existingAttempts)
      : 0;
  return current + 1;
}

/**
 * Evaluates whether a cloud backup batch + server verify endpoint genuinely succeeded.
 * Checks the server's exact `failedCount` field (not `failed`).
 */
export function didBackupVerifySucceed(
  uploadFailCount: number,
  verifyResponseOk: boolean,
  verifyBody: { ok?: boolean; failedCount?: number } | null | undefined,
): boolean {
  if (uploadFailCount > 0) return false;
  if (!verifyResponseOk) return false;
  if (!verifyBody) return false;
  if (verifyBody.ok === false) return false;
  if (typeof verifyBody.failedCount !== 'number') return false;
  return verifyBody.failedCount === 0;
}

/**
 * Executes async work over items with a bounded concurrency limit while preserving result order.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  maxConcurrent: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

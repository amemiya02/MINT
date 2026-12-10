/** Run `fn` over `items` with at most `limit` in flight, preserving input order. */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  shouldContinue?: () => boolean,
): Promise<(R | undefined)[]> {
  const results = new Array<R | undefined>(items.length);
  if (items.length === 0) return results;
  let next = 0;
  let failed: unknown;
  let hasFailed = false;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  async function worker() {
    while (!hasFailed) {
      if (shouldContinue && !shouldContinue()) return;
      const index = next++;
      if (index >= items.length) return;
      try {
        results[index] = await fn(items[index] as T, index);
      } catch (error) {
        if (!hasFailed) {
          hasFailed = true;
          failed = error;
        }
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (hasFailed) throw failed;
  return results;
}

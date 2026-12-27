/**
 * Map inputs with a fixed worker limit while keeping input order. On failure,
 * reject promptly and skip queued work; already-started mappers may finish.
 */
export async function mapBounded<T, R>(
  items: readonly T[],
  mapper: (item: T, index: number) => R | PromiseLike<R>,
): Promise<R[]> {
  const results = Array.from<R>({ length: items.length });
  let nextIndex = 0;
  let failed = false;

  async function worker(): Promise<void> {
    while (!failed) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await mapper(items[index] as T, index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(8, items.length) }, () => worker()));
  return results;
}

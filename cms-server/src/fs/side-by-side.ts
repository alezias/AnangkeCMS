// Work on many files at once, with a cap: a request that reads one file per document would otherwise take as long as
// all of the reads one after another, or start one git process per file all together.

/** The most items worked on at once. */
export const AT_ONCE = 8;

/**
 * `work` for each of `items`, at most `AT_ONCE` at a time. The answers are in the order of the items. It rejects with
 * the first failure, and starts no more items after one.
 */
export async function sideBySide<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const answers = new Array<R>(items.length);
  const queue = items.entries();
  let failed = false;
  const worker = async (): Promise<void> => {
    // The workers share one iterator, so each item is taken once.
    for (const [at, item] of queue) {
      if (failed) return;
      try {
        answers[at] = await work(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, worker),
  );
  return answers;
}

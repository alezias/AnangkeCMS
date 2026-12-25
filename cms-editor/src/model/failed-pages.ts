// The pages whose last render failed, each with what it had read: document keys and collection names, none when that is
// not known. The warning beside Save and Publish and the publish's build check read them. Pure.

export type FailedPages = ReadonlyMap<string, readonly string[]>;

/** The first failed page that reads one of the changed documents. A page whose reads are not known reads any of them. */
export function failedPageOf(
  failed: FailedPages,
  changed: readonly string[],
): string | undefined {
  for (const [page, reads] of failed) {
    const read = new Set(reads);
    if (
      changed.some(
        (key) =>
          read.size === 0 ||
          read.has(key) ||
          read.has(key.split('/')[0] ?? key),
      )
    )
      return page;
  }
  return undefined;
}

/** What the publish is told: the reads of the failed pages, empty when one's are not known, undefined when none failed. */
export function failedReadsOf(
  failed: FailedPages,
): readonly string[] | undefined {
  if (failed.size === 0) return undefined;
  const reads = [...failed.values()];
  return reads.some((page) => page.length === 0)
    ? []
    : [...new Set(reads.flat())];
}

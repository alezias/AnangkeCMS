// Stored drafts whose document no longer exists. Such a draft is not
// restored into a form: it is listed under "Unsaved changes for documents that no longer exist", with "copy as JSON" and "discard".
// Identity is the path, so a renamed or deleted document has no draft to restore.

/** Splits drafts by whether their document is in the server's document list. Keeps the order of the input.
 *  Pure: the caller reads the list from the server. */
export function partitionStoredDrafts<
  T extends { readonly documentKey: string },
>(
  drafts: readonly T[],
  documentKeys: Iterable<string>,
): { present: T[]; missing: T[] } {
  const known = new Set(documentKeys);
  const present: T[] = [];
  const missing: T[] = [];
  for (const draft of drafts)
    (known.has(draft.documentKey) ? present : missing).push(draft);
  return { present, missing };
}

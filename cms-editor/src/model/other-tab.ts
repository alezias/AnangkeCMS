// Two tabs on one document. There is no locking: the drafts in localStorage are shared, so the last tab to write a draft
// keeps it there, and a Save refused over the other tab's saved work joins the two (see merge.ts). A tab that gets a `storage` event for a document it holds as dirty marks
// that form "this document is being edited in another tab".

import { draftStorageKey } from './persist.ts';

/** The document key whose draft a `storage` event touches, when this tab holds that document as dirty.
 *  Undefined when the event is for another site, another document, another format, or a clear (key null).
 *  The key is compared as a whole (`draftStorageKey`), so a colon in a document key cannot mislead it. */
export function editedInAnotherTab(
  event: { readonly key: string | null },
  site: string,
  dirtyKeys: Iterable<string>,
): string | undefined {
  // `storage.clear()` (key null) is ignored on purpose: it names no document, and a clear is not an edit.
  if (event.key === null) return undefined;
  for (const documentKey of dirtyKeys)
    if (draftStorageKey(site, documentKey) === event.key) return documentKey;
  return undefined;
}

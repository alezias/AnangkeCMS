// "This page lists every post" (WORKPLAN 3.10i). The render's read log is a list of document keys: it does not say whether a
// page read a collection as a whole. So a collection counts as read whole when the page's reads include every document of its
// list, and that list holds at least two (a page that reads the only document of a collection read one document). The protocol
// is not changed.

import type { DocumentListBody } from 'cms-contract';
import type { ApiResult } from '../api/api.ts';

/** The collection a document key belongs to: what comes before its first slash, or undefined for a key with none. */
function collectionOf(key: string): string | undefined {
  const slash = key.indexOf('/');
  return slash > 0 ? key.slice(0, slash) : undefined;
}

/** The collections the page read whole, in the order the page first read them. `list` reads the documents of a collection; a
 *  collection it cannot read is not reported. */
export async function wholeCollectionsOf(
  reads: readonly string[],
  list: (collection: string) => Promise<ApiResult<DocumentListBody>>,
): Promise<readonly string[]> {
  const read = new Set(reads);
  const collections = new Set<string>();
  for (const key of reads) {
    const collection = collectionOf(key);
    if (collection !== undefined) collections.add(collection);
  }
  const answers = await Promise.all(
    [...collections].map(async (collection) => ({
      collection,
      answer: await list(collection).catch(() => undefined),
    })),
  );
  return answers.flatMap(({ collection, answer }) =>
    answer?.ok === true &&
    answer.body.documents.length >= 2 &&
    answer.body.documents.every((item) => read.has(item.key))
      ? [collection]
      : [],
  );
}

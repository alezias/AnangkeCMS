// The side panel's split of the documents the page read. A document the page shows stays in the main list. A document
// the probe found only in the page's head, or allocated tokens for but did not find in the body, goes into a collapsed
// group, but only with evidence: a complete probe that allocated tokens for it. Without a complete probe nothing is
// collapsed, and neither is a document with a field the probe knows nothing about. A document in `pinned` (the page's own, or the open one) is always listed. Pure.
import type { ShownFields } from './field-map.ts';

/** The side panel's documents in three groups, each in the order the page read them. */
export interface DocumentSplit {
  /** The documents the page shows, and those without evidence. */
  readonly listed: readonly string[];
  /** The documents whose only locators are in the page's head: used in its metadata, not shown. */
  readonly metadata: readonly string[];
  /** The documents the probe allocated tokens for, and did not find in the body or the head: read, not shown. */
  readonly notShown: readonly string[];
}

/** Splits `documents` by the evidence of the page's probe. */
export function splitDocuments(
  documents: readonly string[],
  evidence: ShownFields | undefined,
  pinned: ReadonlySet<string>,
): DocumentSplit {
  const listed: string[] = [];
  const metadata: string[] = [];
  const notShown: string[] = [];
  for (const key of documents) {
    const found =
      evidence?.complete === true ? evidence.documents.get(key) : undefined;
    if (
      found === undefined ||
      found.allocated.length === 0 ||
      found.skipped.length > 0 ||
      pinned.has(key)
    )
      listed.push(key);
    else if (found.body.length > 0) listed.push(key);
    else if (found.head.length > 0) metadata.push(key);
    else notShown.push(key);
  }
  return { listed, metadata, notShown };
}

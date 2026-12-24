// The groups of the side panel's document list for one page: the collection entries the page shows (its own entry first), the
// data documents it shows, the two collapsed groups of the documents it reads but does not show, and the unsaved changes of
// every page. A document can be in a page group and in the unsaved changes at once; the page groups never decide a save.
// Pure: the split of the page's documents is `splitDocuments`, pinned by the own entry, the open document and the drafts.

import { splitDocuments } from './document-split.ts';
import type { ShownFields } from './field-map.ts';

/** The side panel's documents, grouped. Each group is in the order the page read them, the own entry first. */
export interface PageGroups {
  /** The collection entries the page shows, with its own entry first. */
  readonly thisPage: readonly string[];
  /** The data documents the page shows. */
  readonly shared: readonly string[];
  /** The documents the page only has in its head: used in its metadata, not shown. */
  readonly metadata: readonly string[];
  /** The documents the page reads and does not show. */
  readonly notShown: readonly string[];
  /** Every document with a draft, on any page, in the order of the drafts. */
  readonly unsaved: readonly string[];
}

export interface PageGroupsInput {
  /** The documents the page read. */
  readonly documents: readonly string[];
  /** The documents with a draft, on any page. */
  readonly dirtyDocuments: readonly string[];
  /** The probe's evidence for the page, if it has one. */
  readonly evidence: ShownFields | undefined;
  /** The open document, which is always listed. */
  readonly openDocument: string | undefined;
  /** The page's own document, which is always listed and comes first. */
  readonly own: string | undefined;
}

export function pageGroupsOf(input: PageGroupsInput): PageGroups {
  const pinned = new Set(input.dirtyDocuments);
  if (input.openDocument !== undefined) pinned.add(input.openDocument);
  if (input.own !== undefined) pinned.add(input.own);
  const split = splitDocuments(input.documents, input.evidence, pinned);
  const entries = split.listed.filter((key) => !isData(key));
  const own = input.own;
  const thisPage =
    own !== undefined && entries.includes(own)
      ? [own, ...entries.filter((key) => key !== own)]
      : entries;
  return {
    thisPage,
    shared: split.listed.filter(isData),
    metadata: split.metadata,
    notShown: split.notShown,
    unsaved: input.dirtyDocuments,
  };
}

function isData(key: string): boolean {
  return key.startsWith('data:');
}

// The groups of the side panel's document list for one page. "This page" holds the page's own entry first, then the entries it
// reads by name while it renders; a collection with more than 12 of those folds into one line. "Shared across the site" holds
// the data documents it shows. "Only looked through" holds the entries it reads without naming them (a whole collection's
// read): a collection of more than 8 of them is one line. The two collapsed groups hold the documents the page reads and does
// not show. Without the render's `named` (a bundle from before it), every entry is "This page", as it was. The page groups
// never decide a save.
// Pure: the split of the page's documents is `splitDocuments`, pinned by the own entry, the open document and the drafts.

import { collectionOfKey } from 'cms-contract';
import { splitDocuments } from './document-split.ts';
import type { ShownFields } from './field-map.ts';

/** More named entries of one collection than this fold into that collection's line under "This page". */
export const NAMED_FOLD_ABOVE = 12;

/** More entries of one collection read whole than this fold into that collection's line under "Only looked through". */
export const LOOKED_FOLD_ABOVE = 8;

/** A line that stands for the entries of one collection: its name and how many entries it stands for. */
export interface CollectionLine {
  readonly collection: string;
  readonly count: number;
}

/** The side panel's documents, grouped. Each group is in the order the page read them, the own entry first. */
export interface PageGroups {
  /** The collection entries the page shows, with its own entry first, then the entries it names. */
  readonly thisPage: readonly string[];
  /** The collections of named entries that fold into a line, with more than `NAMED_FOLD_ABOVE` entries each. */
  readonly thisPageLines: readonly CollectionLine[];
  /** The data documents the page shows. */
  readonly shared: readonly string[];
  /** The entries the page reads without naming them, in the collections of `LOOKED_FOLD_ABOVE` entries or fewer. */
  readonly lookedThrough: readonly string[];
  /** The collections read without naming, with more than `LOOKED_FOLD_ABOVE` entries each, one line each. */
  readonly lookedThroughLines: readonly CollectionLine[];
  /** The documents the page only has in its head: used in its metadata, not shown. */
  readonly metadata: readonly string[];
  /** The documents the page reads and does not show. */
  readonly notShown: readonly string[];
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
  /** The entries the page read by name while it rendered. Undefined from a bundle built before the render sent them. */
  readonly named?: readonly string[] | undefined;
  /** The documents that are the own document of another page of the site, such as the home page a footer reads everywhere.
   *  The page reads them and does not show them. */
  readonly elsewhere?: ReadonlySet<string> | undefined;
}

/** Where a document of the page goes. The probe's evidence decides the entries the page named, its own entry and the data
 *  documents. An entry the page did not name is shown only when the evidence shows it, and only looked through otherwise. */
type Role = 'evidence' | 'unnamed' | 'elsewhere' | 'looked';

const NO_KEYS: ReadonlySet<string> = new Set();

export function pageGroupsOf(input: PageGroupsInput): PageGroups {
  const pinned = new Set(input.dirtyDocuments);
  if (input.openDocument !== undefined) pinned.add(input.openDocument);
  if (input.own !== undefined) pinned.add(input.own);
  const named = input.named === undefined ? undefined : new Set(input.named);
  const elsewhere = input.elsewhere ?? NO_KEYS;
  const roleOf = (key: string): Role => {
    if (key === input.own || isData(key)) return 'evidence';
    if (elsewhere.has(key)) return pinned.has(key) ? 'looked' : 'elsewhere';
    if (named === undefined || named.has(key)) return 'evidence';
    return 'unnamed';
  };
  const roles = new Map<string, Role>(
    input.documents.map((key) => [key, roleOf(key)] as const),
  );
  // Without the probe's evidence, an entry the page did not name is not shown: it is only looked through.
  const probed = input.documents.filter((key) => {
    const role = roles.get(key);
    return (
      role === 'evidence' ||
      (role === 'unnamed' && input.evidence !== undefined)
    );
  });
  const split = splitDocuments(probed, input.evidence, pinned);
  const listed = new Set(split.listed);
  const metadata = new Set(split.metadata);
  const own = input.own;
  const shown = split.listed.filter((key) => !isData(key));
  const entries =
    own !== undefined && shown.includes(own)
      ? [own, ...shown.filter((key) => key !== own)]
      : shown;
  // A bundle that sends no names keeps every entry as a row, as it did before the names were sent.
  const foldedNamed = foldOf(
    named === undefined ? [] : entries.filter((key) => key !== own),
    pinned,
    NAMED_FOLD_ABOVE,
  );
  const looked = input.documents.filter((key) => {
    if (roles.get(key) === 'looked') return true;
    return (
      roles.get(key) === 'unnamed' && !listed.has(key) && !metadata.has(key)
    );
  });
  const foldedLooked = foldOf(looked, pinned, LOOKED_FOLD_ABOVE);
  // An entry the page did not name and the probe does not show is looked through, not listed as not shown.
  const collapsed = new Set([
    ...split.notShown.filter((key) => roles.get(key) !== 'unnamed'),
    ...input.documents.filter((key) => roles.get(key) === 'elsewhere'),
  ]);
  return {
    thisPage: entries.filter((key) => !foldedNamed.hidden.has(key)),
    thisPageLines: foldedNamed.lines,
    shared: split.listed.filter(isData),
    lookedThrough: looked.filter((key) => !foldedLooked.hidden.has(key)),
    lookedThroughLines: foldedLooked.lines,
    metadata: split.metadata,
    notShown: input.documents.filter((key) => collapsed.has(key)),
  };
}

/**
 * The keys of a group that a line stands for: every key of a collection with more than `limit` of them, except the pinned
 * ones, which always stay rows. `lines` are the collections of more than `limit`, in the order they first appear.
 */
function foldOf(
  keys: readonly string[],
  pinned: ReadonlySet<string>,
  limit: number,
): { readonly hidden: ReadonlySet<string>; readonly lines: CollectionLine[] } {
  const byCollection = new Map<string, string[]>();
  for (const key of keys) {
    const collection = collectionOfKey(key) ?? '';
    byCollection.set(collection, [
      ...(byCollection.get(collection) ?? []),
      key,
    ]);
  }
  const hidden = new Set<string>();
  const lines: CollectionLine[] = [];
  for (const [collection, group] of byCollection) {
    if (group.length <= limit) continue;
    lines.push({ collection, count: group.length });
    for (const key of group) if (!pinned.has(key)) hidden.add(key);
  }
  return { hidden, lines };
}

function isData(key: string): boolean {
  return key.startsWith('data:');
}

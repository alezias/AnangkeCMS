// The groups of the side panel's document list for one page. "This page" holds the page's own entry first, then the entries it
// reads by name while it renders; a collection with more than 12 of those folds into one line. Without a complete probe, the
// entries it reads without a name are one line per collection, whatever its size, until the probe shows which of them it shows.
// "Shared across the site" holds the data documents it shows, the documents of the collections the site shares, and another
// page's document the markers show in the header, navigation or footer. "In the page's information" holds the documents only the
// page's head uses. A document the page reads and does not show is not listed, unless it is open; unsaved changes add none, and
// a changed document the page is known to show is a row where a line would stand for it. Without
// the render's `named` (a bundle from before it), every entry is "This page", as it was. The page groups never decide a save.
// Pure: the split of the page's documents is `splitDocuments`, pinned by the own entry and the open document.

import { collectionOfKey } from 'cms-contract';
import type { Landmark } from 'preview-protocol';
import { splitDocuments } from './document-split.ts';
import type { ShownFields } from './field-map.ts';

/** More named entries of one collection than this fold into that collection's line under "This page". */
export const NAMED_FOLD_ABOVE = 12;

/** A line that stands for the entries of one collection: its name and how many entries it stands for. */
export interface CollectionLine {
  readonly collection: string;
  readonly count: number;
}

/** The side panel's documents, grouped. Each group is in the order the page read them, the own entry first. */
export interface PageGroups {
  /** The collection entries the page shows, with its own entry first, then the entries it names. */
  readonly thisPage: readonly string[];
  /** The lines under "This page" that stand for entries: the named collections of more than `NAMED_FOLD_ABOVE` entries, and
   *  each collection the page reads without naming its entries, while the probe has not shown which of them it shows. */
  readonly thisPageLines: readonly CollectionLine[];
  /** The data documents the page shows. */
  readonly shared: readonly string[];
  /** The documents the page only has in its head: used in its metadata, not shown. */
  readonly metadata: readonly string[];
}

export interface PageGroupsInput {
  /** The documents the page read. */
  readonly documents: readonly string[];
  /** The documents with a draft, on any page. A draft puts no document in the list. */
  readonly dirtyDocuments: readonly string[];
  /** The probe's evidence for the page, if it has one. Only a complete probe decides the entries read without a name. */
  readonly evidence: ShownFields | undefined;
  /** The open document, which is always listed. */
  readonly openDocument: string | undefined;
  /** The page's own document, which is always listed and comes first. */
  readonly own: string | undefined;
  /** The entries the page read by name while it rendered. Undefined from a bundle built before the render sent them. */
  readonly named?: readonly string[] | undefined;
  /** The documents that are the own document of another page of the site: a fixed page's, such as the home page a footer reads
   *  everywhere, or one the settings file's pages name for another address. The page reads them and does not show them, and a
   *  collection the site shares does not list them. */
  readonly elsewhere?: ReadonlySet<string> | undefined;
  /** The collections the site shares (the settings file's `shared`): their documents are shared across the site. */
  readonly sharedCollections?: ReadonlySet<string> | undefined;
}

/** Where a document of the page is decided. The probe's evidence decides the entries the page named, its own entry, the data
 *  documents and the documents of the collections the site shares. An entry the page did not name is decided by the evidence
 *  too, once the probe is complete. Another page's own document is shown only when the markers show it on this page. */
type Role = 'evidence' | 'unnamed' | 'elsewhere';

/** The group a document of the page is listed in. A document in no group is not listed. */
type Group = 'shared' | 'thisPage' | 'metadata';

const NO_KEYS: ReadonlySet<string> = new Set();

/** The landmarks a document shows in when it is shared across the site: the header, the navigation and the footer. */
function isChrome(place: Landmark): boolean {
  return place === 'header' || place === 'nav' || place === 'footer';
}

export function pageGroupsOf(input: PageGroupsInput): PageGroups {
  const pinned = new Set<string>();
  if (input.openDocument !== undefined) pinned.add(input.openDocument);
  if (input.own !== undefined) pinned.add(input.own);
  const named = input.named === undefined ? undefined : new Set(input.named);
  const elsewhere = input.elsewhere ?? NO_KEYS;
  const sharedCollections = input.sharedCollections ?? NO_KEYS;
  const complete =
    input.evidence?.complete === true ? input.evidence : undefined;
  const isShared = (key: string): boolean =>
    isData(key) || sharedCollections.has(collectionOfKey(key) ?? '');
  const roleOf = (key: string): Role => {
    if (key === input.own) return 'evidence';
    // Another page's own document is placed by the markers alone, even in a collection the site shares.
    if (elsewhere.has(key)) return 'elsewhere';
    if (isShared(key)) return 'evidence';
    if (named === undefined || named.has(key)) return 'evidence';
    return 'unnamed';
  };
  const roles = new Map<string, Role>(
    input.documents.map((key) => [key, roleOf(key)] as const),
  );
  const probed = input.documents.filter((key) => {
    const role = roles.get(key);
    return (
      role === 'evidence' || (role === 'unnamed' && complete !== undefined)
    );
  });
  const split = splitDocuments(probed, input.evidence, pinned);
  const listed = new Set(split.listed);
  const metadata = new Set(split.metadata);
  const probedSet = new Set(probed);
  // Without a complete probe, an entry read without a name is a line of its collection, unless it is pinned: then it is a row.
  const unprobed = input.documents.filter(
    (key) => roles.get(key) === 'unnamed' && complete === undefined,
  );
  // Another fixed page's own document: listed where the markers show it or it is pinned; not listed otherwise.
  const elsewhereGroupOf = (key: string): Group | undefined => {
    const found = complete?.documents.get(key);
    if (pinned.has(key) || (found?.body.length ?? 0) > 0) {
      const places = found?.places ?? [];
      // Body text in no landmark element (a site without a main or a footer element) is the page's own text.
      if (places.length === 0) return 'thisPage';
      return places.every(isChrome) ? 'shared' : 'thisPage';
    }
    return (found?.head.length ?? 0) > 0 ? 'metadata' : undefined;
  };
  const groupOf = (key: string): Group | undefined => {
    if (roles.get(key) === 'elsewhere') return elsewhereGroupOf(key);
    if (!probedSet.has(key)) return pinned.has(key) ? 'thisPage' : undefined;
    // The page's own document is its first entry under "This page", even when its collection is shared or it is a data file.
    if (listed.has(key))
      return isShared(key) && key !== input.own ? 'shared' : 'thisPage';
    return metadata.has(key) ? 'metadata' : undefined;
  };
  const groupOfKey = new Map<string, Group>();
  for (const key of input.documents) {
    const group = groupOf(key);
    if (group !== undefined) groupOfKey.set(key, group);
  }
  const keysIn = (group: Group): string[] =>
    input.documents.filter((key) => groupOfKey.get(key) === group);
  const own = input.own;
  const thisPageKeys = keysIn('thisPage');
  const entries =
    own !== undefined && thisPageKeys.includes(own)
      ? [own, ...thisPageKeys.filter((key) => key !== own)]
      : thisPageKeys;
  // A changed entry the page shows stays a row, with its mark. Only a complete probe says that it is shown: a row made before
  // one could leave again with it.
  const rows = new Set([
    ...pinned,
    ...(complete === undefined ? [] : input.dirtyDocuments),
  ]);
  // A bundle that sends no names keeps every entry as a row, as it did before the names were sent.
  const folded = foldOf(
    named === undefined ? [] : entries.filter((key) => key !== own),
    rows,
    NAMED_FOLD_ABOVE,
  );
  return {
    thisPage: entries.filter((key) => !folded.hidden.has(key)),
    thisPageLines: [...folded.lines, ...linesOf(unprobed)],
    shared: keysIn('shared'),
    metadata: keysIn('metadata'),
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
  const hidden = new Set<string>();
  const lines: CollectionLine[] = [];
  for (const [collection, group] of byCollection(keys)) {
    if (group.length <= limit) continue;
    lines.push({ collection, count: group.length });
    for (const key of group) if (!pinned.has(key)) hidden.add(key);
  }
  return { hidden, lines };
}

/** One line per collection of `keys`, whatever its size, in the order the collections first appear. */
function linesOf(keys: readonly string[]): CollectionLine[] {
  return [...byCollection(keys)].map(([collection, group]) => ({
    collection,
    count: group.length,
  }));
}

function byCollection(keys: readonly string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const key of keys) {
    const collection = collectionOfKey(key) ?? '';
    const group = groups.get(collection);
    if (group === undefined) groups.set(collection, [key]);
    else group.push(key);
  }
  return groups;
}

function isData(key: string): boolean {
  return key.startsWith('data:');
}

// The groups of the side panel's document list for one page. "This page" holds the page's own entry first, then the entries it
// reads by name while it renders; a collection with more than 12 of those folds into one line. "Shared across the site" holds
// the data documents it shows, the documents of the collections the site shares, and another page's document the markers
// show only in the header, navigation or footer. "Also read by this page" holds the documents the page reads and does not show,
// and the entries it reads whole without naming them (a whole collection's read): a collection of more than 8 of them is one
// line. "In the page's information" holds the documents only the page's head uses. Without the render's `named` (a bundle from
// before it), every entry is "This page", as it was. The page groups never decide a save.
// Pure: the split of the page's documents is `splitDocuments`, pinned by the own entry, the open document and the drafts.

import { collectionOfKey } from 'cms-contract';
import type { Landmark } from 'preview-protocol';
import { splitDocuments } from './document-split.ts';
import type { ShownFields } from './field-map.ts';

/** More named entries of one collection than this fold into that collection's line under "This page". */
export const NAMED_FOLD_ABOVE = 12;

/** More documents of one collection in "Also read by this page" than this fold into that collection's line. */
export const ALSO_READ_FOLD_ABOVE = 8;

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
  /** The documents the page only has in its head: used in its metadata, not shown. */
  readonly metadata: readonly string[];
  /** The documents the page reads and does not show, and the entries it reads whole without naming them, in the order the
   *  page read them. The collections of more than `ALSO_READ_FOLD_ABOVE` of them are in `alsoReadLines` instead. */
  readonly alsoRead: readonly string[];
  /** The collections of `alsoRead` with more than `ALSO_READ_FOLD_ABOVE` documents each, one line each. */
  readonly alsoReadLines: readonly CollectionLine[];
  /** Every document of "Also read by this page", folded into a line or not: the number its heading shows. */
  readonly alsoReadCount: number;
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
  /** The collections the site shares (the settings file's `shared`): their documents are shared across the site. */
  readonly sharedCollections?: ReadonlySet<string> | undefined;
}

/** Where a document of the page goes. The probe's evidence decides the entries the page named, its own entry, the data
 *  documents and the documents of the collections the site shares. An entry the page did not name is shown only when the
 *  evidence shows it, and only read, under "Also read by this page", otherwise. Another fixed page's own document is shown only when the markers
 *  show it on this page. */
type Role = 'evidence' | 'unnamed' | 'elsewhere';

/** The group a document of the page is listed in. */
type Group = 'shared' | 'thisPage' | 'metadata' | 'alsoRead';

const NO_KEYS: ReadonlySet<string> = new Set();

/** The landmarks a document shows in when it is shared across the site: the header, the navigation and the footer. */
function isChrome(place: Landmark): boolean {
  return place === 'header' || place === 'nav' || place === 'footer';
}

export function pageGroupsOf(input: PageGroupsInput): PageGroups {
  const pinned = new Set(input.dirtyDocuments);
  if (input.openDocument !== undefined) pinned.add(input.openDocument);
  if (input.own !== undefined) pinned.add(input.own);
  const named = input.named === undefined ? undefined : new Set(input.named);
  const elsewhere = input.elsewhere ?? NO_KEYS;
  const sharedCollections = input.sharedCollections ?? NO_KEYS;
  const isShared = (key: string): boolean =>
    isData(key) || sharedCollections.has(collectionOfKey(key) ?? '');
  const roleOf = (key: string): Role => {
    if (key === input.own || isShared(key)) return 'evidence';
    if (elsewhere.has(key)) return 'elsewhere';
    if (named === undefined || named.has(key)) return 'evidence';
    return 'unnamed';
  };
  const roles = new Map<string, Role>(
    input.documents.map((key) => [key, roleOf(key)] as const),
  );
  // Without the probe's evidence, an entry the page did not name is not shown: it is only read, under "Also read by this page".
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
  const probedSet = new Set(probed);
  // Another fixed page's own document: listed only where the markers show it, else closed with the documents not shown.
  const elsewhereGroupOf = (key: string): Group => {
    const found =
      input.evidence?.complete === true
        ? input.evidence.documents.get(key)
        : undefined;
    if (pinned.has(key) || (found?.body.length ?? 0) > 0) {
      const places = found?.places ?? [];
      if (places.length === 0) return 'alsoRead';
      return places.every(isChrome) ? 'shared' : 'thisPage';
    }
    return (found?.head.length ?? 0) > 0 ? 'metadata' : 'alsoRead';
  };
  const groupOf = (key: string): Group => {
    const role = roles.get(key);
    if (role === 'elsewhere') return elsewhereGroupOf(key);
    if (!probedSet.has(key)) return 'alsoRead';
    if (listed.has(key)) return isShared(key) ? 'shared' : 'thisPage';
    if (metadata.has(key)) return 'metadata';
    return 'alsoRead';
  };
  const groupOfKey = new Map<string, Group>(
    input.documents.map((key) => [key, groupOf(key)] as const),
  );
  const keysIn = (group: Group): string[] =>
    input.documents.filter((key) => groupOfKey.get(key) === group);
  const own = input.own;
  const thisPageKeys = keysIn('thisPage');
  const entries =
    own !== undefined && thisPageKeys.includes(own)
      ? [own, ...thisPageKeys.filter((key) => key !== own)]
      : thisPageKeys;
  // A bundle that sends no names keeps every entry as a row, as it did before the names were sent.
  const foldedNamed = foldOf(
    named === undefined ? [] : entries.filter((key) => key !== own),
    pinned,
    NAMED_FOLD_ABOVE,
  );
  const alsoRead = keysIn('alsoRead');
  const foldedAlsoRead = foldOf(alsoRead, pinned, ALSO_READ_FOLD_ABOVE);
  return {
    thisPage: entries.filter((key) => !foldedNamed.hidden.has(key)),
    thisPageLines: foldedNamed.lines,
    shared: keysIn('shared'),
    metadata: keysIn('metadata'),
    alsoRead: alsoRead.filter((key) => !foldedAlsoRead.hidden.has(key)),
    alsoReadLines: foldedAlsoRead.lines,
    alsoReadCount: alsoRead.length,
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
    const group = byCollection.get(collection);
    if (group === undefined) byCollection.set(collection, [key]);
    else group.push(key);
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

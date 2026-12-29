// The document that is a page, and the name of a page. A page is a path on the site; its own document is the collection entry
// the path shows, found by the first rule that has exactly one match among the entries the page read. Rule 1: the entry whose
// permalink gives the path. Rule 2, for the home page: the index entry of a home collection (homepage, home or index), the
// only entry of such a collection when it has no index entry, or an entry whose id is home or homepage. Rule 3, for another
// path: the index entry of the collection named like the last segment, or an entry whose id ends in that segment. A path of
// several segments also needs the collection to be one of the earlier segments, or the id to be the whole path. Rules 2 and
// 3 skip an entry, other than an index entry, whose permalink gives another path. A rule with two matches decides nothing.
// Pure: it reads only the path, the keys and the permalinks.
import { collectionOfKey } from 'cms-contract';
import type { OwnDocument } from 'preview-protocol';
import { pagePathOfKey } from './permalink.ts';

/** The collections whose index entry is the home page. */
const HOME_COLLECTIONS: readonly string[] = ['homepage', 'home', 'index'];

/** The entry ids that are the home page in any collection. */
const HOME_IDS: ReadonlySet<string> = new Set(['home', 'homepage']);

/**
 * A path with each segment decoded and its empty segments (trailing slashes) dropped, so `/blog/` and `/blog` compare as the
 * same page, and an encoded accented letter compares as the letter itself: the escaped form of `/café` compares as `/café`. A
 * segment that is not a valid escape is kept as it is. The home page is `/`.
 */
export function normalizePagePath(path: string): string {
  const segments = path
    .split('/')
    .filter((segment) => segment !== '')
    .map(decodeSegment);
  return segments.length === 0 ? '/' : `/${segments.join('/')}`;
}

/** Whether two paths are one page of the site: a query or a fragment does not make another page. */
export function samePage(left: string, right: string): boolean {
  const page = (path: string) =>
    normalizePagePath(path.replace(/[?#].*$/s, ''));
  return page(left) === page(right);
}

export function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * The document the page at `path` shows, or undefined when no rule finds exactly one of `documents` for it. `documents` are
 * the keys the page read; data documents are not collection entries and are never a page's own document.
 */
export function ownDocumentOf(
  path: string,
  documents: readonly string[],
  permalinks: ReadonlyMap<string, string>,
): string | undefined {
  const page = normalizePagePath(path);
  const entries = documents.filter(isCollectionEntry);
  const candidates = entries.filter((key) =>
    isCandidate(key, permalinks, page),
  );
  const rules: readonly (readonly string[])[] = [
    entries.filter((key) => pagePathOf(permalinks, key) === page),
    page === '/' ? homeMatches(candidates) : segmentMatches(candidates, page),
  ];
  for (const matches of rules) {
    const unique = [...new Set(matches)];
    if (unique.length === 1) return unique[0];
  }
  return undefined;
}

/**
 * The document the page at `path` shows: the one its render named, when it named one, else what `ownDocumentOf` finds from
 * the names. An answer from a bundle without the field gets the names' answer, as it always did.
 */
export function pageOwnOf(
  rendered: OwnDocument | undefined,
  path: string,
  documents: readonly string[],
  permalinks: ReadonlyMap<string, string>,
): string | undefined {
  return rendered?.document ?? ownDocumentOf(path, documents, permalinks);
}

/**
 * The title of a page: the home name for `/`; for another page the name its own document has in the list; otherwise the
 * page's address. The key of a document is never shown.
 */
export function pageTitleOf(
  path: string,
  own: string | undefined,
  nameOf: (key: string) => string | undefined,
  home: string,
): string {
  const page = normalizePagePath(path);
  if (page === '/') return home;
  const name = own === undefined ? undefined : nameOf(own);
  return name ?? page;
}

function isCollectionEntry(key: string): boolean {
  return !key.startsWith('data:') && collectionOfKey(key) !== undefined;
}

function pagePathOf(
  permalinks: ReadonlyMap<string, string>,
  key: string,
): string | undefined {
  const path = pagePathOfKey(permalinks, key);
  return path === undefined ? undefined : normalizePagePath(path);
}

/**
 * Whether an entry may be the page's document by rules 2 and 3. An entry whose permalink gives another path is the document
 * of that path, not this one. An index entry always may: its permalink template fills its id, so the listing of a collection
 * with a template would otherwise give `/blog/-index` instead of `/blog`.
 */
function isCandidate(
  key: string,
  permalinks: ReadonlyMap<string, string>,
  page: string,
): boolean {
  if (isIndexId(idOf(key))) return true;
  const own = pagePathOf(permalinks, key);
  return own === undefined || own === page;
}

/** The id of a collection entry: the part of its key after the collection. */
function idOf(key: string): string {
  return key.slice(key.indexOf('/') + 1);
}

/** The last `/`-separated part of an id. */
function lastPartOf(id: string): string {
  return id.slice(id.lastIndexOf('/') + 1);
}

function isIndexId(id: string): boolean {
  const last = lastPartOf(id);
  return last === 'index' || last.endsWith('-index') || last.endsWith('_index');
}

/** The entries that are the home page: the index of a home collection, its only entry, or an entry whose id is home. */
function homeMatches(entries: readonly string[]): string[] {
  const matches: string[] = [];
  for (const collection of HOME_COLLECTIONS) {
    const inCollection = entries.filter(
      (key) => collectionOfKey(key) === collection,
    );
    const indexes = inCollection.filter((key) => isIndexId(idOf(key)));
    if (indexes.length === 1) matches.push(...indexes);
    else if (indexes.length === 0 && inCollection.length === 1)
      matches.push(...inCollection);
  }
  for (const key of entries) if (HOME_IDS.has(idOf(key))) matches.push(key);
  return matches;
}

/**
 * The entries of a path's last segment: the index of the collection of that name, or an entry whose id ends in it. A path of
 * one segment takes any such entry. A path of several segments takes it only when its collection is one of the earlier
 * segments or its id is the whole path, so `/categories/design` does not take `authors/design`.
 */
function segmentMatches(entries: readonly string[], page: string): string[] {
  const whole = page.slice(1);
  const segments = whole.split('/');
  const segment = segments[segments.length - 1] ?? '';
  const earlier = segments.slice(0, -1);
  return entries.filter((key) => {
    const id = idOf(key);
    if (collectionOfKey(key) === segment && isIndexId(id)) return true;
    if (lastPartOf(id) !== segment) return false;
    if (segments.length === 1) return true;
    return earlier.includes(collectionOfKey(key) ?? '') || id === whole;
  });
}

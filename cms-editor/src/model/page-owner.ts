// The document that is a page, and the name of a page. A page is a path on the site; its own document is the collection entry
// the path shows, found by the first rule that has exactly one match among the entries the page read: the entry whose
// permalink gives the path; for the home page, the entry of a home collection or an entry whose id is home; for another
// path, the index entry of the collection named like its last segment, or an entry whose id ends in that segment. A rule
// with two matches decides nothing. Pure: it reads only the path, the keys and the permalinks.
import { collectionOfKey } from 'cms-contract';
import { pagePathOfKey } from './permalink.ts';

/** The collections whose index entry is the home page. */
const HOME_COLLECTIONS: readonly string[] = ['homepage', 'home', 'index'];

/** The entry ids that are the home page in any collection. */
const HOME_IDS: ReadonlySet<string> = new Set(['home', 'homepage']);

/**
 * A path with each segment decoded and its empty segments (trailing slashes) dropped, so `/blog/`, `/blog` and `/blog%20`
 * compare with the page's permalink as the same page. A segment that is not a valid escape is kept as it is. The home page
 * is `/`.
 */
export function normalizePagePath(path: string): string {
  const segments = path
    .split('/')
    .filter((segment) => segment !== '')
    .map(decodeSegment);
  return segments.length === 0 ? '/' : `/${segments.join('/')}`;
}

function decodeSegment(segment: string): string {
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
  const rules: readonly (readonly string[])[] = [
    entries.filter((key) => pagePathOf(permalinks, key) === page),
    page === '/'
      ? homeMatches(entries)
      : segmentMatches(entries, page.slice(page.lastIndexOf('/') + 1)),
  ];
  for (const matches of rules) {
    const unique = [...new Set(matches)];
    if (unique.length === 1) return unique[0];
  }
  return undefined;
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

/** The entries of a path's last segment: the index of the collection of that name, or an entry whose id ends in it. */
function segmentMatches(entries: readonly string[], segment: string): string[] {
  return entries.filter(
    (key) =>
      (collectionOfKey(key) === segment && isIndexId(idOf(key))) ||
      lastPartOf(idOf(key)) === segment,
  );
}

// The page of the site that shows a document, by the first rule that finds one: its own page (the settings file's `pages`,
// its permalink, the address book, the name rules of the fixed pages); a page that shows it; the own page of a document that
// refers to it. A page that only read it does not count. When none is found the answer says whether that is known: a book
// that is not there yet, or that could not look at every page, never says that a document has no page.
import {
  type DocumentPageBody,
  normalizePagePath,
  ownDocumentOf,
  pagePathOfKey,
  withoutBase,
} from 'cms-contract';
import type { AddressBook, KnownBooks } from './address-book.ts';

/** How many pages of a route the node samples, at most: `sampleOf` in preview-render-server/src/book/address-book.ts picks them. */
const SAMPLES = 3;

type Page = Extract<DocumentPageBody, { state: 'page' }>;

export interface DocumentPageInput {
  readonly key: string;
  readonly books: KnownBooks;
  /** The bundle that the CMS reads now. */
  readonly bundleId: string;
  /** The documents of that bundle: a book has no say on another one, which a save created. */
  readonly built: { has(key: string): boolean };
  readonly base: string | undefined;
  /** The settings file's `pages`: each address, without the base, to the document it shows. */
  readonly pages: ReadonlyMap<string, string>;
  readonly permalinks: ReadonlyMap<string, string>;
  /** The patterns of the routes whose pages are rendered on demand: a book never lists their addresses. */
  readonly onDemand: readonly string[];
  /** The documents with a field that names `key`. Asked only when no page is found before. */
  readonly referrers: () => Promise<readonly string[]>;
}

/** Whether a route could answer a page: parameters take any text, and a rest parameter any number of segments. */
export function mayAnswer(pattern: string, path: string): boolean {
  const source = pattern
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) =>
      /^\[\.{3}[^\]]+\]$/.test(segment)
        ? '(?:/.+)?'
        : `/${segment
            .split(/\[[^\]]+\]/)
            .map((text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))
            .join('[^/]+')}`,
    )
    .join('');
  const page = normalizePagePath(path);
  return new RegExp(`^${source}$`).test(page === '/' ? '' : page);
}

/** The samples of a book in the order a page is chosen: the home page, the other pages at a fixed address, the rest. */
function samplesOf(book: AddressBook) {
  const rank = (route: string) =>
    route === '/' ? 0 : route.includes('[') ? 2 : 1;
  return book.routes
    .flatMap(({ route, samples }) =>
      samples.map((sample) => ({ ...sample, route })),
    )
    .sort((a, b) => rank(a.route) - rank(b.route));
}

/**
 * Whether a book has looked at every page that could show the document, so that finding none means there is none.
 * `unlisted` are the routes whose pages are not in the book.
 */
function lookedEverywhere(
  book: AddressBook,
  unlisted: readonly string[],
  key: string,
): boolean {
  return (
    book.searched === true &&
    unlisted.length === 0 &&
    book.routes.every(
      ({ pages, samples }) =>
        // A page that did not render has no sample.
        samples.length >= Math.min(pages, SAMPLES) &&
        samples.every(
          ({ read, shows, partial }) =>
            read !== undefined &&
            (!read.includes(key) || (shows !== undefined && !partial)),
        ),
    )
  );
}

export async function pageOfDocument({
  key,
  books,
  bundleId,
  built,
  base,
  pages,
  permalinks,
  onDemand,
  referrers,
}: DocumentPageInput): Promise<DocumentPageBody> {
  const { now, complete, searched } = books;
  const found = (path: string): Page => ({
    state: 'page',
    path: withoutBase(base, path),
  });
  // By page, the address as the site writes it.
  const listed = new Map(
    (complete?.addresses ?? []).map(({ path }) => [
      normalizePagePath(withoutBase(base, path)),
      path,
    ]),
  );
  const undecided = [...(complete?.failed ?? []), ...onDemand];
  const samples = complete === undefined ? [] : samplesOf(complete);

  /** The addresses the settings file and the permalink give a document, whether or not they are pages. */
  const declaredOf = (document: string): string[] => {
    const permalink = pagePathOfKey(permalinks, document);
    return [
      ...[...pages].flatMap(([path, named]) =>
        named === document ? [path] : [],
      ),
      ...(permalink === undefined ? [] : [permalink]),
    ];
  };

  function ownPageOf(document: string): Page | undefined {
    for (const path of declaredOf(document)) {
      const address = listed.get(normalizePagePath(path));
      if (address !== undefined) return found(address);
      // Not in the book, and the book cannot tell: the route was not listed, or never is.
      if (undecided.some((pattern) => mayAnswer(pattern, path)))
        return { state: 'page', path };
    }
    const own = complete?.addresses.find(
      (address) => address.own?.document === document,
    );
    if (own !== undefined) return found(own.path);
    const named = samples.find(
      ({ path, route, read = [] }) =>
        !route.includes('[') &&
        // A page whose document is known is not guessed from the names.
        !complete?.addresses.some(
          (address) => address.path === path && address.own !== undefined,
        ) &&
        ownDocumentOf(withoutBase(base, path), read, permalinks) === document,
    );
    return named && found(named.path);
  }

  const own = ownPageOf(key);
  if (own !== undefined) return { ...own, own: true };

  // While the pages are looked at again after a publish, the book before it still says which one shows the document.
  for (const book of [complete, searched]) {
    const shown = (book === undefined ? [] : samplesOf(book)).find(
      ({ path, shows }) =>
        shows?.includes(key) &&
        listed.has(normalizePagePath(withoutBase(base, path))),
    );
    if (shown !== undefined) return found(shown.path);
  }

  const current =
    now?.book.state === 'complete' &&
    now.bundleId === bundleId &&
    built.has(key);
  const [declared] = declaredOf(key);
  // No book of the document yet: its declared page opens, as it does without a book.
  if (!current && declared !== undefined)
    return { state: 'page', path: declared, own: true };

  if (searched !== undefined)
    for (const referrer of await referrers()) {
      const page = ownPageOf(referrer);
      if (page !== undefined) return page;
    }

  if (now?.book.state === 'unavailable' || !built.has(key))
    return { state: 'unknown' };
  if (!current || !now.book.searched) return { state: 'pending' };
  const unlisted = [...now.book.failed, ...onDemand];
  return {
    state: lookedEverywhere(now.book, unlisted, key) ? 'none' : 'unknown',
  };
}

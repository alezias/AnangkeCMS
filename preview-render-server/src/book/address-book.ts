// Builds the address book and samples the pages, one job at a time, whenever the pool finds the time (pool/pool.ts,
// `background`). First every page route is listed; then the addresses that need a render, and up to three pages of each
// route, are rendered, the pages at a fixed address first. Then the pages that read a document that no address is about
// are rendered again, to see which of what they read they show. The node serves one bundle, so the book is built once.
import { isObject, isOwnRule, type OwnDocument } from 'preview-protocol';
import type { RouteRecord } from '../manifest/types.ts';
import type { BackgroundWork, RenderJob } from '../pool/pool.ts';
import { byRoute, dropParamClaims, pageRoutes } from './claims.ts';
import type {
  AddressBook,
  ListedAddress,
  PageSample,
  RouteSample,
} from './types.ts';

export interface AddressBookBuilder extends BackgroundWork {
  read(): AddressBook;
}

function jobOf(
  page: string,
  url: string,
  kept: ReadonlySet<string> = new Set(),
  more: { probe?: true; shows?: true; only?: Record<string, unknown> } = {},
): RenderJob {
  return {
    page,
    url,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      documents: {},
      media: {},
      ...(kept.size === 0 ? {} : { kept: [...kept] }),
      ...more,
    }),
    ...(more.shows === undefined ? {} : { alone: true }),
  };
}

function jsonOf(body: Uint8Array): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(body));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const stringsOf = (values: unknown[]): string[] =>
  values.filter((value) => typeof value === 'string');

const renderUrl = (path: string) =>
  `/__preview/render?path=${encodeURIComponent(path)}`;

function ownOf(value: unknown): OwnDocument | undefined {
  if (!isObject(value) || typeof value.document !== 'string') return undefined;
  const { rule } = value;
  return isOwnRule(rule) ? { document: value.document, rule } : undefined;
}

function listedOf(value: unknown): ListedAddress | undefined {
  if (!isObject(value) || typeof value.path !== 'string') return undefined;
  const own = ownOf(value.own);
  return {
    path: value.path,
    ...(own === undefined ? {} : { own }),
    render: value.render === true,
  };
}

/**
 * The first, the middle and the last: at most three pages of a route, as far apart as its list allows.
 * `SAMPLES` in cms-server/src/preview/document-page.ts repeats the three, to tell when a sample is missing.
 */
function sampleOf<T>(pages: readonly T[]): T[] {
  const last = pages.length - 1;
  return [...new Set([0, Math.floor(last / 2), last])].flatMap(
    (index) => pages[index] ?? [],
  );
}

export function createAddressBook(
  routes: readonly RouteRecord[],
  base = '/',
  /** False when the node has no memory for the book's worker. */
  room = true,
): AddressBookBuilder {
  const listing = pageRoutes(routes);
  const lists = new Map<string, ListedAddress[]>();
  const samples = new Map<string, RouteSample>();
  const sampled = new Set<string>();
  // What the listings read whole, for the renders: the book has it even when its worker is replaced.
  const kept = new Set<string>();
  let entries: (ListedAddress & { route: string })[] = [];
  let toRender: typeof entries = [];
  let listed = 0;
  let unavailable = !room;
  const failed: string[] = [];
  // The sampled pages in the order they were rendered, until each needs no further look.
  const unsearched: PageSample[] = [];
  // The documents an address is about, and those a page is known to show.
  const found = new Set<string>();
  // Set when the page in turn is searched for the values themselves: all of them when its markers failed or ran out, else
  // only those of the fields that got no marker, by document.
  let byValues: true | Record<string, unknown> | undefined;

  const complete = () => listed === listing.length && toRender.length === 0;

  /** Passes over the pages that read no document without a page. */
  function seek(): void {
    while (unsearched[0]?.read?.every((document) => found.has(document)))
      unsearched.shift();
  }

  /** What a marker render of a page says nothing of. All its values when it failed or ran out of markers; else the fields
   *  that got none, of the documents still looked for: a field that never gets one, or one left out so that the page
   *  renders. */
  function leftOut(
    sample: PageSample,
    answer: Record<string, unknown> | undefined,
  ): typeof byValues {
    const probe = isObject(answer?.probe) ? answer.probe : {};
    if (!Array.isArray(answer?.shows) || probe.capped === true) return true;
    const read = new Set(sample.read);
    const fields = Object.entries(
      isObject(probe.skipped) ? probe.skipped : {},
    ).filter(([key]) => read.has(key) && !found.has(key));
    return fields.length === 0 ? undefined : Object.fromEntries(fields);
  }

  /** Once every render is in: which documents have a page of their own, and which pages are left to look at. */
  function search(): void {
    for (const { own } of dropParamClaims(entries))
      if (own !== undefined) found.add(own.document);
    seek();
  }

  /** Once every route is listed: which address is whose, what to render, and which pages to sample. */
  function plan(): void {
    entries = byRoute(lists, listing, { base, trailingSlash: 'ignore' });
    for (const { pattern } of listing) {
      const pages = entries.filter((entry) => entry.route === pattern);
      if (pages.length === 0) continue;
      samples.set(pattern, {
        route: pattern,
        pages: pages.length,
        samples: [],
      });
      for (const { path } of sampleOf(pages)) sampled.add(path);
    }
    // The pages at a fixed address first, the home page before them: what they show is known early.
    const fixed = new Set(
      listing.flatMap(({ pattern, dynamic }) => (dynamic ? [] : [pattern])),
    );
    const rank = ({ route }: { route: string }) =>
      route === '/' ? 0 : fixed.has(route) ? 1 : 2;
    toRender = entries
      .filter((entry) => entry.render || sampled.has(entry.path))
      .sort((a, b) => rank(a) - rank(b));
  }

  return {
    next() {
      if (unavailable) return undefined;
      const route = listing[listed];
      if (route !== undefined) {
        return jobOf(
          route.pattern,
          `/__preview/addresses?route=${encodeURIComponent(route.pattern)}`,
        );
      }
      const entry = toRender[0];
      if (entry !== undefined) {
        return jobOf(entry.path, renderUrl(entry.path), kept);
      }
      const sample = unsearched[0];
      return sample === undefined
        ? undefined
        : jobOf(sample.path, renderUrl(sample.path), kept, {
            ...(byValues === undefined ? { probe: true } : {}),
            shows: true,
            ...(typeof byValues === 'object' ? { only: byValues } : {}),
          });
    },

    done(reply) {
      const answer = reply?.status === 200 ? jsonOf(reply.body) : undefined;
      const route = listing[listed];
      if (route !== undefined) {
        // The worker's adapter answers 404 for a route the bundle does not have.
        if (reply?.status === 404) {
          unavailable = true;
          return;
        }
        const addresses = answer?.addresses;
        if (Array.isArray(addresses)) {
          lists.set(
            route.pattern,
            addresses.flatMap((value) => listedOf(value) ?? []),
          );
        } else failed.push(route.pattern);
        // A bundle built before this gives no names.
        const read = answer?.collections;
        if (Array.isArray(read)) {
          for (const name of stringsOf(read)) kept.add(name);
        }
        listed += 1;
        if (listed === listing.length) plan();
        return;
      }
      const entry = toRender.shift();
      if (entry === undefined) {
        const sample = unsearched[0];
        if (sample === undefined) return;
        const shows = answer?.shows;
        if (Array.isArray(shows)) {
          const read = new Set(sample.read);
          const shown = stringsOf(shows).filter((key) => read.has(key));
          sample.shows = [...new Set([...(sample.shows ?? []), ...shown])];
          sample.shows.sort();
          for (const key of shown) found.add(key);
        }
        if (byValues === undefined) {
          byValues = leftOut(sample, answer);
          if (byValues !== undefined) return;
        } else if (!Array.isArray(shows) && sample.shows !== undefined) {
          sample.partial = true;
        }
        byValues = undefined;
        unsearched.shift();
        seek();
        return;
      }
      const own = ownOf(answer?.own);
      if (entry.render && own !== undefined) entry.own = own;
      const named = answer?.named;
      if (sampled.has(entry.path) && Array.isArray(named)) {
        const documents = answer?.documents;
        const sample: PageSample = {
          path: entry.path,
          named: stringsOf(named),
          ...(Array.isArray(documents) ? { read: stringsOf(documents) } : {}),
        };
        samples.get(entry.route)?.samples.push(sample);
        if (sample.read !== undefined) unsearched.push(sample);
      }
      if (toRender.length === 0) search();
    },

    read() {
      const done = complete();
      return {
        state: unavailable ? 'unavailable' : done ? 'complete' : 'building',
        addresses: dropParamClaims(entries).map(
          ({ render: _, ...address }) => address,
        ),
        routes: [...samples.values()],
        failed: [...failed],
        ...(done && unsearched.length === 0 ? { searched: true } : {}),
      };
    },
  };
}

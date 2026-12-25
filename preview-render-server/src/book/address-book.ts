// Builds the address book and samples the pages, one job at a time, whenever the pool finds the time (pool/pool.ts,
// `background`). First every page route is listed; then the addresses that need a render, and up to three pages of each
// route, are rendered. The node serves one bundle, so the book is built once.
import { isObject, type OwnDocument } from 'preview-protocol';
import type { RouteRecord } from '../manifest/types.ts';
import type { BackgroundWork, RenderJob } from '../pool/pool.ts';
import { byRoute, dropParamClaims, pageRoutes } from './claims.ts';
import type { AddressBook, ListedAddress, RouteSample } from './types.ts';

const RULES = new Set<OwnDocument['rule']>(['pages', 'props', 'read', 'param']);

export interface AddressBookBuilder extends BackgroundWork {
  read(): AddressBook;
}

function jobOf(
  page: string,
  url: string,
  kept: ReadonlySet<string> = new Set(),
): RenderJob {
  return {
    page,
    url,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      documents: {},
      media: {},
      ...(kept.size === 0 ? {} : { kept: [...kept] }),
    }),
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

function ownOf(value: unknown): OwnDocument | undefined {
  if (!isObject(value) || typeof value.document !== 'string') return undefined;
  const rule = value.rule as OwnDocument['rule'];
  return RULES.has(rule) ? { document: value.document, rule } : undefined;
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

/** The first, the middle and the last: at most three pages of a route, as far apart as its list allows. */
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
    toRender = entries.filter(
      (entry) => entry.render || sampled.has(entry.path),
    );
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
      return entry === undefined
        ? undefined
        : jobOf(
            entry.path,
            `/__preview/render?path=${encodeURIComponent(entry.path)}`,
            kept,
          );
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
          for (const name of read) if (typeof name === 'string') kept.add(name);
        }
        listed += 1;
        if (listed === listing.length) plan();
        return;
      }
      const entry = toRender.shift();
      if (entry === undefined || answer === undefined) return;
      const own = ownOf(answer.own);
      if (entry.render && own !== undefined) entry.own = own;
      const { named } = answer;
      if (sampled.has(entry.path) && Array.isArray(named)) {
        samples.get(entry.route)?.samples.push({
          path: entry.path,
          named: named.filter((key) => typeof key === 'string'),
        });
      }
    },

    read() {
      const complete = listed === listing.length && toRender.length === 0;
      return {
        state: unavailable ? 'unavailable' : complete ? 'complete' : 'building',
        addresses: dropParamClaims(entries).map(
          ({ render: _, ...address }) => address,
        ),
        routes: [...samples.values()],
        failed: [...failed],
      };
    },
  };
}

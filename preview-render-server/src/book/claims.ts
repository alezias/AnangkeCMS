// Which route answers each listed address.
import type { RouteRecord } from '../manifest/types.ts';
import { matchRoutes, type UrlRules } from '../render/match-route.ts';
import type { Address, ListedAddress } from './types.ts';

/** The routes whose addresses are pages of the site. */
export function pageRoutes(routes: readonly RouteRecord[]): RouteRecord[] {
  return routes.filter(
    (route) =>
      route.type === 'page' &&
      !route.pattern.startsWith('/__') &&
      route.pattern !== '/404' &&
      route.pattern !== '/500',
  );
}

/** The addresses without the own document that only a parameter gave one of them while the props or a read by name give
 *  it to another: the entry of a tag is the page of the tag, not of every page that carries its id in the URL. */
export function dropParamClaims<T extends Address>(
  addresses: readonly T[],
): T[] {
  const stronger = new Set(
    addresses.flatMap(({ own }) =>
      own && own.rule !== 'param' ? [own.document] : [],
    ),
  );
  return addresses.map((address) => {
    if (address.own?.rule !== 'param' || !stronger.has(address.own.document))
      return address;
    const { own: _, ...rest } = address;
    return rest as T;
  });
}

/** The addresses of every route (by its pattern), each once: two routes can write one path, and it is the page of the
 *  route that a render of it would take. */
export function byRoute(
  lists: ReadonlyMap<string, readonly ListedAddress[]>,
  routes: RouteRecord[],
  rules: UrlRules,
): (ListedAddress & { route: string })[] {
  const paths = new Map(
    [...lists].map(([pattern, list]) => [
      pattern,
      new Map(list.map((address) => [address.path, address])),
    ]),
  );
  return [...paths].flatMap(([pattern, list]) =>
    [...list.values()]
      .filter(
        ({ path }) =>
          matchRoutes(routes, path, rules).find(({ route }) =>
            paths.get(route.pattern)?.has(path),
          )?.route.pattern === pattern,
      )
      .map((address) => ({ ...address, route: pattern })),
  );
}

// Which route answers each listed address.
import type { RouteRecord } from '../manifest/types.ts';
import { matchRoutes, type UrlRules } from '../render/match-route.ts';
import type { ListedAddress } from './types.ts';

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

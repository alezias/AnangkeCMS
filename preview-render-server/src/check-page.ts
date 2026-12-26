// The page that the render isolation check of `auto` renders (pool/pool.ts). It is the home address under the site's base
// when a page route matches that address, a catch-all page included. A catch-all that does not list the home answers 404,
// and the session stays in fresh workers, as it does with no check page. Else the first page with a fixed address: a
// redirect, an endpoint or a page with a parameter is no page for the check. With neither, the home address under the base
// (the root with no base). The address is the one the site's own listing gives the page (render/addresses.ts), so the check
// renders what the site serves.
import { pageRoutes } from './book/claims.ts';
import type { RouteRecord } from './manifest/types.ts';
import { CHECK_JOB, type RenderJob } from './pool/pool.ts';
import {
  encodePath,
  matchRoutes,
  routeUrl,
  type UrlRules,
} from './render/match-route.ts';

/** The render job of the check: the page the routes give it (see the top of this file). */
export function checkJobOf(
  routes: readonly RouteRecord[],
  rules: UrlRules,
): RenderJob {
  const pages = pageRoutes(routes);
  const home = routeUrl('/', {}, rules);
  const fixed = pages.find((route) => !route.dynamic);
  const address =
    matchRoutes(pages, home, rules).length > 0 || fixed === undefined
      ? home
      : routeUrl(fixed.pattern, {}, rules);
  const path = encodePath(address);
  return {
    ...CHECK_JOB,
    page: path,
    url: `/__preview/render?path=${encodeURIComponent(path)}`,
  };
}

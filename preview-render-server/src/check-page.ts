// The page that the render isolation check of `auto` renders (pool/pool.ts): the site's home page under its base, else the
// first page with a fixed address. A redirect, an endpoint or a page with a parameter is no page for the check. The address
// is the one the site's own listing gives the page (render/addresses.ts), so the check renders what the site serves.
import { pageRoutes } from './book/claims.ts';
import type { RouteRecord } from './manifest/types.ts';
import { CHECK_JOB, type RenderJob } from './pool/pool.ts';
import { encodePath, routeUrl, type UrlRules } from './render/match-route.ts';

/** The render job of the check: the page the routes give it. A site with neither a home page nor a page with a fixed
 *  address keeps the root (CHECK_JOB). */
export function checkJobOf(
  routes: readonly RouteRecord[],
  rules: UrlRules,
): RenderJob {
  const fixed = pageRoutes(routes).filter((route) => !route.dynamic);
  const page = fixed.find((route) => route.pattern === '/') ?? fixed[0];
  if (page === undefined) return CHECK_JOB;
  const path = encodePath(routeUrl(page.pattern, {}, rules));
  return {
    ...CHECK_JOB,
    page: path,
    url: `/__preview/render?path=${encodeURIComponent(path)}`,
  };
}

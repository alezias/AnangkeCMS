// An image the build does not hold, such as one uploaded or added since: the CMS has it in its working copy or still
// staged, and answers it by the same public path. The node holds no copy and no list of such files; it only sends the
// browser there. The CMS's address is the editor's origin.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RouteRecord } from '../manifest/types.ts';
import { matchRoutes } from '../render/match-route.ts';

/** A path that ends in an image extension, the ones the CMS serves. */
const IMAGE_PATH = /\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/i;

/** Answers a GET for an image path with a redirect to the CMS and returns true; false, writing nothing, otherwise. */
type MissingImageRedirect = (
  req: IncomingMessage,
  res: ServerResponse,
) => boolean;

interface MissingImageOptions {
  /** The origin of the CMS. Without one there is no redirect. */
  readonly cmsOrigin: string | undefined;
  /** The routes of the build. */
  readonly routes: readonly RouteRecord[];
  /** The site's `base`, when it is not at the root. */
  readonly base?: string | undefined;
}

/** The pathname of a request target, as URL normalizes it, or undefined when URL cannot read it. */
function pathnameOf(url: string): string | undefined {
  try {
    return new URL(url, 'http://localhost').pathname;
  } catch {
    return undefined;
  }
}

/**
 * The redirect for the images the build lacks. `ownRoute` says whether the site has a route of its own that makes this
 * file (an endpoint such as `og/[slug].png`, a redirect, or a page whose pattern ends in an image extension, such as
 * `badge.svg.astro`): such a request is the site's to answer. Any other page is not one, since it makes HTML.
 */
export function createMissingImageRedirect({
  cmsOrigin,
  routes,
  base,
}: MissingImageOptions): {
  redirect: MissingImageRedirect;
  ownRoute: (req: IncomingMessage) => boolean;
} {
  // matchRoutes looks at pages only, so the other routes are asked for as pages.
  const own = routes
    .filter((route) => route.type !== 'page' || IMAGE_PATH.test(route.pattern))
    .map((route): RouteRecord => ({ ...route, type: 'page' }));
  return {
    redirect(req, res) {
      // An answer that has begun cannot become a redirect.
      if (res.headersSent || cmsOrigin === undefined || req.method !== 'GET')
        return false;
      const pathname = pathnameOf(req.url ?? '/');
      if (pathname === undefined || !IMAGE_PATH.test(pathname)) return false;
      res.writeHead(302, {
        location: `${cmsOrigin}/media/public${pathname}`,
        'cache-control': 'no-store',
      });
      res.end();
      return true;
    },
    ownRoute(req) {
      const pathname = pathnameOf(req.url ?? '/');
      return (
        pathname !== undefined &&
        matchRoutes(own, pathname, {
          base: base ?? '/',
          trailingSlash: 'ignore',
        }).length > 0
      );
    },
  };
}

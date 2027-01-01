// Renders one page of the site for a URL path: match the route, run the
// page's getStaticPaths to find its props, render with the Container. The caller has already put the
// request's overlay in place, so every read here sees the drafts. Written
// against small interfaces so tests can hand it fakes.
import type { RouteRecord } from '../manifest/types.ts';
import { runStaticPaths } from '../overlay/context.ts';
import type { UrlRules } from './match-route.ts';
import { matchRoutes, pathSegments } from './match-route.ts';
import type { PageEvidence } from './own-document.ts';
import { createPaginate } from './paginate.ts';

type Params = Record<string, string | undefined>;

export interface StaticPath {
  params: Record<string, string | number | undefined>;
  props?: Record<string, unknown>;
}

export interface PageModule {
  default: unknown;
  getStaticPaths?: (args: {
    paginate: ReturnType<typeof createPaginate>;
    /** The pattern of the route, as Astro passes it in a build. */
    routePattern: string;
  }) => StaticPath[] | Promise<StaticPath[]>;
}

export interface RenderPageDeps {
  routes: RouteRecord[];
  rules: UrlRules;
  /** The page's module, or undefined if the build has none for this route. */
  loadPage(route: RouteRecord): Promise<PageModule> | undefined;
  renderToString(
    component: unknown,
    options: {
      params: Params;
      props: Record<string, unknown>;
      request: Request;
      partial: false;
    },
  ): Promise<string>;
}

/** No page matches the path. */
export class NotFoundError extends Error {
  /** The values in the `params` of the paths that getStaticPaths gave the routes of this address. */
  readonly pathValues: readonly string[];

  constructor(pathname: string, pathValues: readonly string[] = []) {
    super(`No page matches "${pathname}"`);
    this.name = 'NotFoundError';
    this.pathValues = pathValues;
  }
}

export interface RenderedPage {
  html: string;
  route: string;
  evidence: PageEvidence;
  /** Milliseconds spent in getStaticPaths and in the render itself. */
  pathsMs: number;
  renderMs: number;
}

const same = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');

/** The params of a path of getStaticPaths as a URL writes them. */
export const stringParams = (params: StaticPath['params']): Params =>
  Object.fromEntries(
    Object.entries(params).map(([name, value]) => [
      name,
      value === undefined ? undefined : String(value),
    ]),
  );

/** Runs a page's getStaticPaths. Undefined for a page that has none. `pathCollections` takes the collections it reads
 *  whole. */
export async function staticPathsOf(
  page: PageModule,
  route: RouteRecord,
  rules: UrlRules,
  pathCollections: Set<string>,
): Promise<StaticPath[] | undefined> {
  const { getStaticPaths } = page;
  if (typeof getStaticPaths !== 'function') return undefined;
  return runStaticPaths(pathCollections, async () =>
    getStaticPaths({
      paginate: createPaginate(route, rules),
      routePattern: route.pattern,
    }),
  );
}

/** `kept` names the collections that stand for what getStaticPaths does not read on this render. */
export async function renderPage(
  deps: RenderPageDeps,
  url: URL,
  kept?: readonly string[],
): Promise<RenderedPage> {
  let pathsMs = 0;
  const unmatched: StaticPath[] = [];
  for (const { route, params } of matchRoutes(
    deps.routes,
    url.pathname,
    deps.rules,
  )) {
    const page = await deps.loadPage(route);
    if (!page) continue;

    let props: Record<string, unknown> = {};
    const pathCollections = new Set<string>();
    const pathsStarted = performance.now();
    const paths = await staticPathsOf(page, route, deps.rules, pathCollections);
    if (paths !== undefined) {
      pathsMs += performance.now() - pathsStarted;
      // A rename or a new draft shows up here: the overlay is already active.
      // routes.json lists a rest parameter as "...name"; the params object uses "name".
      const names = route.params.map((name) => name.replace(/^\.\.\./, ''));
      const found = paths.find((path) =>
        names.every((name) => same(path.params[name], params[name])),
      );
      if (!found) {
        // Not spread into one call: a site can have more paths than a call takes arguments.
        for (const path of paths) unmatched.push(path);
        continue;
      }
      props = found.props ?? {};
    }

    const started = performance.now();
    const html = await deps.renderToString(page.default, {
      params,
      props,
      request: new Request(url),
      partial: false,
    });
    return {
      html,
      route: route.pattern,
      evidence: {
        // A route matched, so the path is under the base.
        address: pathSegments(url.pathname, deps.rules.base) as string[],
        params,
        props,
        pathCollections: [...pathCollections],
        // A site that keeps a collection in a variable of a module reads it once, so a later getStaticPaths reads
        // nothing.
        ...(paths !== undefined && pathCollections.size === 0 && kept
          ? {
              kept: {
                collections: [...kept],
                routeParams: paths.map((path) => stringParams(path.params)),
              },
            }
          : {}),
      },
      pathsMs,
      renderMs: performance.now() - started,
    };
  }
  throw new NotFoundError(
    url.pathname,
    unmatched.flatMap((path) =>
      Object.values(path.params).map((value) => String(value ?? '')),
    ),
  );
}

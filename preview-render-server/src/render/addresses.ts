// The logic of POST /__preview/addresses: the addresses the site's own getStaticPaths lists, with the document that
// the props of each one name. With `?route=` it lists one route, for the address book. Without it, it answers where the
// overlay's documents are shown, so a new or renamed one gets its address from the site's code.
import { byRoute, dropParamClaims, pageRoutes } from '../book/claims.ts';
import type { Address, ListedAddress } from '../book/types.ts';
import { safeErrorLine } from '../error-line.ts';
import { errorMessage } from '../error-message.ts';
import type { RouteRecord } from '../manifest/types.ts';
import { createOverlayContext, runWithOverlay } from '../overlay/context.ts';
import type { DraftError } from '../overlay/errors.ts';
import { splitKey } from '../overlay/keys.ts';
import type { Envelope } from './envelope.ts';
import {
  findDraftError,
  type HandlerDeps,
  json,
  readEnvelope,
  validationFailure,
} from './handlers.ts';
import { pathSegments, routeUrl, type UrlRules } from './match-route.ts';
import {
  idForms,
  isPaginated,
  ownDocumentOf,
  paramsShow,
} from './own-document.ts';
import { type PageModule, staticPathsOf } from './render-page.ts';

export interface AddressDeps extends HandlerDeps {
  /** The build's routes, its URL rules and its page modules. */
  site(): {
    routes: RouteRecord[];
    rules: UrlRules;
    /** RenderPageDeps reads it; the listing of a route fills it. */
    readByPaths?: Set<string>;
    loadPage(route: RouteRecord): Promise<PageModule> | undefined;
  };
}

/** A route URL as a request writes it: `?` and `#` are part of the path here, not the start of a query. */
const encodePath = (path: string): string =>
  encodeURI(path).replaceAll('?', '%3F').replaceAll('#', '%23');

const contextOf = (envelope: Envelope) =>
  createOverlayContext({
    documents: envelope.documents,
    media: envelope.media,
    imagePlaceholders: true,
  });

/** The addresses of one route with the overlay in place. `forms` are the ids an address has to show for a render of it
 *  to be worth it. A dynamic route with no getStaticPaths has none: its pages are rendered on demand. `pathCollections`
 *  takes the collections that getStaticPaths reads whole. */
async function addressesOf(
  route: RouteRecord,
  deps: AddressDeps,
  envelope: Envelope,
  forms: ReadonlySet<string>,
  pathCollections = new Set<string>(),
): Promise<ListedAddress[]> {
  const { rules, loadPage } = deps.site();
  const page = await loadPage(route);
  if (!page) return [];
  const paths = await runWithOverlay(contextOf(envelope), () =>
    staticPathsOf(page, route, rules, pathCollections),
  );
  const built = deps.builtDocuments();
  const pages = deps.declaredPages();
  // The base is written as the path is, so one that a request escapes is still found in it.
  const addressOf = (path: string): string[] =>
    pathSegments(path, encodePath(rules.base)) ?? [];
  if (paths === undefined) {
    if (route.dynamic) return [];
    const path = encodePath(routeUrl(route.pattern, {}, rules));
    // No getStaticPaths and no param: only the settings file names its document.
    const own = ownDocumentOf({
      evidence: {
        address: addressOf(path),
        params: {},
        props: {},
        pathCollections: [],
      },
      pages,
      named: [],
      built,
      overlay: envelope.documents,
    });
    return [{ path, ...(own === undefined ? {} : { own }), render: false }];
  }
  return paths.map(({ params: raw, props = {} }) => {
    const params = Object.fromEntries(
      Object.entries(raw).map(([name, value]) => [
        name,
        value === undefined ? undefined : String(value),
      ]),
    );
    const path = encodePath(routeUrl(route.pattern, params, rules));
    // The settings file and the props: the two other rules need a render of the address.
    const own = ownDocumentOf({
      evidence: {
        address: addressOf(path),
        params,
        props,
        pathCollections: [],
      },
      pages,
      named: [],
      built,
      overlay: envelope.documents,
    });
    return own === undefined
      ? { path, render: !isPaginated(props) && paramsShow(params, forms) }
      : { path, own, render: false };
  });
}

/** POST /__preview/addresses */
export async function handleAddresses(
  request: Request,
  deps: AddressDeps,
): Promise<Response> {
  const envelope = await readEnvelope(request);
  if (envelope instanceof Response) return envelope;
  const pattern = new URL(request.url).searchParams.get('route');
  return pattern === null
    ? shownAt(request, deps, envelope)
    : listRoute(pattern, deps, envelope);
}

async function listRoute(
  pattern: string,
  deps: AddressDeps,
  envelope: Envelope,
): Promise<Response> {
  const route = pageRoutes(deps.site().routes).find(
    (candidate) => candidate.pattern === pattern,
  );
  const keys = [
    ...(deps.builtDocuments() ?? []).map((document) => document.key),
    ...Object.keys(envelope.documents),
  ];
  try {
    return json({
      addresses: route
        ? await addressesOf(
            route,
            deps,
            envelope,
            idForms(keys),
            // The address book lists every route before it renders in the same worker.
            deps.site().readByPaths,
          )
        : [],
    });
  } catch (error) {
    console.error(`[preview] addresses of "${pattern}" failed:`, error);
    return new Response(
      `Listing failed: ${safeErrorLine(errorMessage(error))}`,
      { status: 500 },
    );
  }
}

/** The addresses at which the overlay's entries are a page's own document. */
async function shownAt(
  request: Request,
  deps: AddressDeps,
  envelope: Envelope,
): Promise<Response> {
  // Entries, and a data file only when the settings file names it for an address.
  const declared = new Set(deps.declaredPages().values());
  const wanted = new Set(
    Object.keys(envelope.documents).filter(
      (key) =>
        envelope.documents[key] !== null &&
        (splitKey(key) !== undefined || declared.has(key)),
    ),
  );
  const forms = idForms(wanted);
  const { routes: all, rules } = deps.site();
  const routes = pageRoutes(all);
  const lists = new Map<string, ListedAddress[]>();
  for (const route of routes) {
    try {
      lists.set(route.pattern, await addressesOf(route, deps, envelope, forms));
    } catch (error) {
      const draft = findDraftError(error);
      if (draft) return draftFailure(draft, deps, envelope);
      console.error(`[preview] addresses of "${route.pattern}" failed:`, error);
    }
  }

  const built = deps.builtDocuments();
  const found: Address[] = [];
  for (const { path, own, render } of byRoute(lists, routes, rules)) {
    if (own !== undefined) found.push({ path, own });
    if (!render) continue;
    const context = contextOf(envelope);
    try {
      const page = await runWithOverlay(context, () =>
        deps.renderPage(new URL(path, request.url)),
      );
      const rendered = ownDocumentOf({
        evidence: page.evidence,
        pages: deps.declaredPages(),
        named: context.named,
        built,
        overlay: envelope.documents,
      });
      if (rendered !== undefined) found.push({ path, own: rendered });
    } catch (error) {
      console.error(`[preview] render of "${path}" failed:`, error);
    }
  }
  return json({
    addresses: dropParamClaims(found).filter(
      ({ own }) => own !== undefined && wanted.has(own.document),
    ),
  });
}

/** The 422 of a draft that does not fit its schema, with every failing field, as a render answers it. */
async function draftFailure(
  draft: DraftError,
  deps: AddressDeps,
  envelope: Envelope,
): Promise<Response> {
  const context = createOverlayContext(envelope);
  const all = await runWithOverlay(context, () => deps.validate(context)).catch(
    () => [],
  );
  return validationFailure(
    all.length > 0
      ? all
      : draft.issues.map((issue) => ({ key: draft.key, ...issue })),
  );
}

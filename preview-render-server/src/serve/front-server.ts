import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressBook } from '../book/types.ts';
import { safeErrorLine } from '../error-line.ts';
import { errorMessage } from '../error-message.ts';
import type { RouteRecord } from '../manifest/types.ts';
import type { AdapterHandler } from '../own-routes.ts';
import { handlePoolRoute } from '../pool/front.ts';
import type { RenderPool } from '../pool/pool.ts';
import type { ReloadMarks } from '../reload/marks.ts';
import { RENDER_ERROR } from '../render-error.ts';
import { answerEmptyFailure, failedPageHtml } from './failed-page.ts';
import type { Gate } from './gate.ts';
import { createMissingImageRedirect } from './missing-image.ts';
import { missingPageHtml } from './missing-page.ts';
import { serveStatic } from './static.ts';

interface FrontServerOptions {
  readonly clientDir: string;
  readonly handler: AdapterHandler;
  readonly csp: string;
  readonly gate: Gate;
  /** The origins that may frame the preview: the 404 and 500 pages tell them that there is no page to show. */
  readonly editorOrigins?: readonly string[];
  /** The site's `base`, when it is not at the root. */
  readonly base?: string | undefined;
  /** The routes of the build. An image path the build has no file for goes to the CMS, the first editor origin, unless
   *  one of the site's endpoints or redirects takes it. */
  readonly routes?: readonly RouteRecord[];
  /** The render pool: when set, `/__preview/render` and `/__preview/warm` go to it, not to the handler. */
  readonly pool?: RenderPool;
  /** The pages that reload instead of patch, and those with no built file: their renders are marked, and their GETs
   *  answered (reload/marks.ts). */
  readonly reload?: ReloadMarks;
  /** The answer of GET /__preview/addresses (book/address-book.ts). Served with the pool only. */
  readonly addressBook?: () => AddressBook;
}

// Order per: the CSP header on every response, the gate, static
// files, the render pool's routes, then the adapter's routes.
export function createFrontServer(options: FrontServerOptions): Server {
  const images = createMissingImageRedirect({
    cmsOrigin: options.editorOrigins?.[0],
    routes: options.routes ?? [],
    base: options.base,
  });
  return createServer((req, res) => {
    void respond(options, images, req, res);
  });
}

async function respond(
  options: FrontServerOptions,
  images: ReturnType<typeof createMissingImageRedirect>,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  res.setHeader('Content-Security-Policy', options.csp);
  try {
    const decision = options.gate.check(req);
    if (decision.action === 'deny') {
      res.writeHead(401, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end('Unauthorized');
      return;
    }
    if (decision.action === 'redirect') {
      // The token exchange: the cookie is set here and the token leaves the URL.
      res.writeHead(303, {
        location: decision.location,
        'set-cookie': decision.setCookie,
        'cache-control': 'no-store',
      });
      res.end();
      return;
    }
    if (options.reload?.serve(req, res)) return;
    if (serveStatic(options.clientDir, req, res, options.base)) return;
    if (
      options.pool &&
      (await handlePoolRoute(
        options.pool,
        req,
        res,
        options.reload,
        options.addressBook,
      ))
    ) {
      return;
    }
    // Asked before the site's pages: a catch-all page would answer the path of a picture with a page of its own.
    if (
      !isNavigation(req) &&
      !images.ownRoute(req) &&
      images.redirect(req, res)
    )
      return;
    const editorOrigins = options.editorOrigins ?? [];
    const locals: { [RENDER_ERROR]?: unknown } = {};
    if (isNavigation(req)) {
      answerEmptyFailure(res, (error) =>
        failedPageHtml(editorOrigins, lineOf(error ?? locals[RENDER_ERROR])),
      );
    }
    await options.handler(
      req,
      res,
      () => {
        if (!images.redirect(req, res))
          notFound(req, res, editorOrigins, options.reload);
      },
      locals,
    );
  } catch (error) {
    console.error(error);
    // A response the handler already started is ended as it is: a second status line would throw.
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
}

/** A browser loading a page, as opposed to a request for data or a file. */
function isNavigation(req: IncomingMessage): boolean {
  return (
    req.method === 'GET' && req.headers.accept?.includes('text/html') === true
  );
}

function lineOf(error: unknown): string {
  return error === undefined ? '' : safeErrorLine(errorMessage(error));
}

function notFound(
  req: IncomingMessage,
  res: ServerResponse,
  editorOrigins: readonly string[],
  reload: ReloadMarks | undefined,
): void {
  // A navigation gets a page that reports itself to the editor; any other request gets the plain text.
  const page = !res.headersSent && isNavigation(req);
  if (page) {
    // In the editor's frame, the page of an entry that is not built yet starts empty, and its render fills it.
    if (req.headers['sec-fetch-dest'] === 'iframe' && reload?.start(req, res)) {
      return;
    }
    res.writeHead(404, {
      'content-type': 'text/html; charset=utf-8',
      // The next build may have a page at this address.
      'cache-control': 'no-store',
    });
    res.end(missingPageHtml(editorOrigins));
    return;
  }
  if (!res.headersSent) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  }
  res.end('Not Found');
}

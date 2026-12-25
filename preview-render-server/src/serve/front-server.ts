import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressBook } from '../book/types.ts';
import { safeErrorLine } from '../error-line.ts';
import { errorMessage } from '../error-message.ts';
import { handlePoolRoute } from '../pool/front.ts';
import type { RenderPool } from '../pool/pool.ts';
import type { ReloadMarks } from '../reload/marks.ts';
import { RENDER_ERROR } from '../render-error.ts';
import { answerEmptyFailure, failedPageHtml } from './failed-page.ts';
import type { Gate } from './gate.ts';
import { missingPageHtml } from './missing-page.ts';
import { serveStatic } from './static.ts';

// The adapter's handler in middleware mode (`handler` from the built entry).
// It calls `next` when no route matches.
export type AdapterHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
  locals?: object,
) => Promise<void> | void;

interface FrontServerOptions {
  readonly clientDir: string;
  readonly handler: AdapterHandler;
  readonly csp: string;
  readonly gate: Gate;
  /** The origins that may frame the preview: the 404 and 500 pages tell them that there is no page to show. */
  readonly editorOrigins?: readonly string[];
  /** The site's `base`, when it is not at the root. */
  readonly base?: string | undefined;
  /** The render pool: when set, `/__preview/render` and `/__preview/warm` go to it, not to the handler. */
  readonly pool?: RenderPool;
  /** The pages that reload instead of patch: their renders are marked, and their GETs answered (reload/marks.ts). */
  readonly reload?: ReloadMarks;
  /** The answer of GET /__preview/addresses (book/address-book.ts). Served with the pool only. */
  readonly addressBook?: () => AddressBook;
}

// Order per: the CSP header on every response, the gate, static
// files, the render pool's routes, then the adapter's routes.
export function createFrontServer(options: FrontServerOptions): Server {
  return createServer((req, res) => {
    void respond(options, req, res);
  });
}

async function respond(
  options: FrontServerOptions,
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
      () => notFound(req, res, editorOrigins),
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
): void {
  // A navigation gets a page that reports itself to the editor; any other request gets the plain text.
  const page = !res.headersSent && isNavigation(req);
  if (page) {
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

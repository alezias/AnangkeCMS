import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from 'node:http';
import { Readable } from 'node:stream';
import { apiError } from 'cms-contract';
import { type AppDeps, createApp } from './http/app.ts';
import { discardBody } from './http/discard-body.ts';
import { createHostRouter, refuseTunnels } from './http/host-router.ts';
import { createPreviewProxy } from './http/preview-proxy.ts';
import {
  createRequests,
  type Requests,
  type TrackedRequest,
} from './http/requests.ts';
import { logUnexpected } from './http/unexpected-errors.ts';
import { logger } from './log.ts';

// Without a sign-in anyone who reaches the server can edit and publish, so it listens on loopback only.
// There is deliberately no host setting: only an app that asks for a session is reached from elsewhere.
const LOOPBACK = '127.0.0.1';

type Report = (thrown: unknown, request: TrackedRequest) => void;

interface FetchApp {
  fetch: (request: Request, env?: object) => Response | Promise<Response>;
}

/** The preview side of hosted mode: the public origin of the preview, and the loopback port of its node. */
export interface PreviewSide {
  readonly origin: string;
  readonly nodePort: number;
}

/**
 * Listens on `port` with the app: on every address when the app has a sign-in, else on loopback. With `preview`, the
 * port serves both public hosts: the CMS origin gets the app, and the preview origin is passed on to the preview node.
 * After an answer, up to `discardLimit` bytes of a body that no route read are thrown away (the largest upload if unset).
 */
export function startServer(
  deps: AppDeps,
  port: number,
  preview?: PreviewSide,
  discardLimit?: number,
): Promise<Server> {
  const app: FetchApp = createApp(deps);
  const requests = deps.requests ?? createRequests();
  // For what fails outside the app's own handling: before a route, or while the answer is sent.
  const report: Report = (thrown, { id, route }) =>
    logUnexpected(
      deps.requestLog ?? logger,
      thrown,
      { requestId: id, route },
      deps.diagnostics?.secrets ?? [],
    );
  const cms: RequestListener = (req, res) => {
    requests.track(req.method ?? 'GET', res, (request) =>
      handle(app, request, req, res, discardLimit, report),
    );
  };
  const listener =
    preview === undefined
      ? cms
      : createHostRouter({
          cmsOrigin: deps.cmsOrigin,
          previewOrigin: preview.origin,
          cms,
          discardLimit,
          preview: trackPreview(requests, preview.nodePort),
        });
  // RFC 9112 section 3.2 says a server answers 400 to an HTTP/1.1 request with no Host, and Node does so before the app
  // sees it. requireHostHeader is off on purpose: the app's Host check answers such a request 421, as it does any other
  // Host the spec refuses. This departs from RFC 9112 for this case.
  const server = createServer({ requireHostHeader: false }, listener);
  if (preview !== undefined) refuseTunnels(server);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    // With no host Node takes every IPv6 and IPv4 address, or the IPv4 ones on a system without IPv6.
    const host = deps.signIn === undefined ? LOOPBACK : undefined;
    server.listen({ port, host }, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

// The preview's requests are waited for at a stop too, except an event stream of a page, which has no end.
function trackPreview(requests: Requests, port: number): RequestListener {
  const proxy = createPreviewProxy({
    port,
    onStream: (res) => requests.stream(res),
  });
  return (req, res) => {
    requests.track(req.method ?? 'GET', res, (request) => {
      request.route = 'preview';
      proxy(req, res);
    });
  };
}

async function handle(
  app: FetchApp,
  request: TrackedRequest,
  req: IncomingMessage,
  res: ServerResponse,
  discardLimit: number | undefined,
  report: Report,
): Promise<void> {
  try {
    const response = await app.fetch(toRequest(req), { request });
    discardBody(req, discardLimit);
    res.writeHead(response.status, [...response.headers].flat());
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    report(error, request);
    discardBody(req, discardLimit);
    // The status is sent, so no other answer can follow: a cut connection says that this one is not whole.
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const answer = apiError('internal_error', {});
    res.writeHead(answer.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(answer.body));
  }
}

// Builds a web Request from a Node request. The URL base is the fixed loopback
// address, never the Host header, so a client cannot change the origin the app sees.
// The body is streamed, not buffered: a route reads it through readBody (http/body.ts),
// which enforces its cap while the bytes arrive.
function toRequest(req: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else if (value !== undefined) {
      headers.set(name, value);
    }
  }
  const url = new URL(req.url ?? '/', `http://${LOOPBACK}`);
  const method = req.method ?? 'GET';
  if (method === 'GET' || method === 'HEAD') {
    return new Request(url, { method, headers });
  }
  // Node needs `duplex: 'half'` for a stream body; the DOM RequestInit type does not declare it.
  const init = {
    method,
    headers,
    body: Readable.toWeb(req) as ReadableStream<Uint8Array>,
    duplex: 'half',
  } as RequestInit;
  return new Request(url, init);
}

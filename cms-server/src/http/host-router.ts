// Hosted mode serves the two public hosts on one port: the `Host` header says which of the two a request is
// for. A loopback name reaches the health routes and nothing else. Any other request is misdirected (421), and
// no connection is turned into a tunnel.
import type { RequestListener, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { apiError } from 'cms-contract';
import { discardBody } from './discard-body.ts';
import { isLoopbackHealthRequest } from './health-routes.ts';

/** A host name without the dot that may end a full name. */
function withoutDot(name: string): string {
  return name.replace(/\.$/, '');
}

/**
 * Whether the `Host` header value names the host of `origin`: the same name whatever its letter case, with or
 * without the dot of a full name, and either no port or the port of the origin.
 */
export function namesOrigin(host: string, origin: string): boolean {
  const { hostname, port, protocol } = new URL(origin);
  const match = /^([^:]+)(?::(\d+))?$/.exec(host.toLowerCase());
  if (match === null) return false;
  const [, name = '', given] = match;
  const expected = port || (protocol === 'https:' ? '443' : '80');
  return (
    withoutDot(name) === withoutDot(hostname) &&
    (given === undefined || given === expected)
  );
}

function misdirected(res: ServerResponse): void {
  const { status, body } = apiError('misdirected', {
    message: 'The Host header is not an address of this CMS.',
  });
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

/**
 * The request listener of the one public port. `cms` gets the requests for `cmsOrigin`, with the `Host` header
 * written the way the origin writes it, so its own checks read one spelling; so
 * does a health check under a loopback name. `preview` gets the requests for
 * `previewOrigin` as they came.
 */
export function createHostRouter({
  cmsOrigin,
  previewOrigin,
  cms,
  preview,
  discardLimit,
}: {
  readonly cmsOrigin: string;
  readonly previewOrigin: string;
  readonly cms: RequestListener;
  readonly preview: RequestListener;
  readonly discardLimit?: number | undefined;
}): RequestListener {
  return (req, res) => {
    const [host, ...more] = req.headersDistinct.host ?? [];
    if (host !== undefined && more.length === 0) {
      if (namesOrigin(host, previewOrigin)) {
        preview(req, res);
        return;
      }
      if (
        namesOrigin(host, cmsOrigin) ||
        isLoopbackHealthRequest(host, req.url ?? '')
      ) {
        req.headers.host = new URL(cmsOrigin).host;
        cms(req, res);
        return;
      }
    }
    discardBody(req, discardLimit);
    misdirected(res);
  };
}

/** Refuses every upgrade request and every CONNECT on `server`. */
export function refuseTunnels(server: Server): void {
  const refuse = (_req: unknown, socket: Duplex): void => {
    // A client that resets the connection must not take the server down.
    socket.on('error', () => socket.destroy());
    socket.end(
      'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      () => socket.destroy(),
    );
  };
  server.on('upgrade', refuse);
  server.on('connect', refuse);
}

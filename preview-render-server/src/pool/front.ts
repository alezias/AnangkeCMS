// The front server's part of the render pool: POST /__preview/render goes to the pool instead of the main
// thread's adapter, and POST /__preview/warm is answered here (under `fresh` without warming the node's own renderer).
// A path with a `__preview` segment goes on only when it is exactly one of the node's own routes; any other writing
// of it is answered 404 here, since the adapter would run it in this process.
// Every `/__preview/` answer carries `x-avc-render-mode` once the mode is known, so cms-server can show it.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isObject } from 'preview-protocol';
import type { AddressBook } from '../book/types.ts';
import { OWN_ROUTES } from '../own-routes.ts';
import type { ReloadMarks } from '../reload/marks.ts';
import { parseEnvelope } from '../render/envelope.ts';
import { MAX_BODY_BYTES } from '../render/handlers.ts';
import { pathSegments } from '../render/match-route.ts';
import { rejectCrossSite, rejectUnlessContentType } from '../request-guard.ts';
import { errorResponse, PoolError } from './errors.ts';
import type { RenderPool } from './pool.ts';

export const MODE_HEADER = 'x-avc-render-mode';
/** The header a bridge sends its frame id in, on a render request (see reload/marks.ts). */
const FRAME_HEADER = 'x-preview-frame';
/** The warm spares the pool keeps, after the memory cap: it goes with the mode, once the mode is known. */
export const SPARES_HEADER = 'x-avc-render-spares';

/** How often a path is percent-decoded: one encoded deeper than this is no page of a site. */
const MAX_DECODES = 8;

/** Whether a path has a `__preview` segment, however it is written: percent-decoded until nothing changes, split at
 *  `/` or `\`, in any letter case. A path encoded too deep to read counts as one. */
function namesPreview(path: string): boolean {
  let decoded = path;
  for (let round = 0; round < MAX_DECODES; round += 1) {
    const next = decoded.replace(/%([\da-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    if (next === decoded) {
      return decoded
        .toLowerCase()
        .split(/[/\\?#]/)
        .includes('__preview');
    }
    decoded = next;
  }
  return true;
}

/** A request body as a worker may have it, and the JSON it holds. `booked` is this server's own word to its workers, so
 *  one the request sent is taken out. A body that is not JSON goes as it is: the worker answers it 400. */
function workerBody(sent: string): { body: string; json: unknown } {
  let json: unknown;
  try {
    json = JSON.parse(sent);
  } catch {
    return { body: sent, json: undefined };
  }
  if (!isObject(json) || !Object.hasOwn(json, 'booked'))
    return { body: sent, json };
  const { booked: _, ...rest } = json;
  return { body: JSON.stringify(rest), json: rest };
}

/** A URL path as two writings of it compare: no query, no slash at the end, escaped letters read. */
const addressOf = (path: string): string =>
  // Every path is under the root.
  (pathSegments(path.split(/[?#]/, 1)[0] as string, '/') as string[]).join('/');

/** The body of an envelope with what a complete address book holds for the page, for a render that finds no own
 *  document. A book that is not complete says nothing, and neither does it about a route it could not list. */
function withBooked(body: string, page: string, book: AddressBook): string {
  if (book.state !== 'complete') return body;
  const address = addressOf(page);
  const found = book.addresses.find(({ path }) => addressOf(path) === address);
  if (found?.own === undefined) return body;
  const booked = JSON.stringify({ route: found.route, ...found.own });
  const added = `${body.slice(0, body.lastIndexOf('}'))},"booked":${booked}}`;
  // The worker refuses a body over the cap.
  return Buffer.byteLength(added) > MAX_BODY_BYTES ? body : added;
}

/** The request headers the site's render route reads: all a worker is given of the request. */
const FORWARDED = ['host', 'content-type', 'sec-fetch-site'] as const;

function forwardedHeaders(req: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of FORWARDED) {
    const value = req.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  return headers;
}

/** The request as a `Request` with the forwarded headers, for the guards of request-guard.ts. */
function guardRequest(req: IncomingMessage): Request {
  return new Request('http://localhost/', {
    method: 'POST',
    headers: forwardedHeaders(req),
  });
}

async function writeResponse(
  res: ServerResponse,
  response: Response,
): Promise<void> {
  const body = Buffer.from(await response.arrayBuffer());
  res.writeHead(response.status, {
    ...Object.fromEntries(response.headers),
    'content-length': body.length,
  });
  res.end(body);
}

/** The body as text, or null when it is larger than MAX_BODY_BYTES: the declared length first, then the bytes as they arrive. */
async function readCapped(req: IncomingMessage): Promise<string | null> {
  const declared = req.headers['content-length'];
  if (declared !== undefined && Number(declared) > MAX_BODY_BYTES) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Sets the mode header (the mode that rendered the answer, or the pool's own when none is given) and the spares header, when the
 *  mode is known. */
function advertise(
  pool: RenderPool,
  res: ServerResponse,
  rendered?: string,
): void {
  const mode = rendered ?? pool.mode().effective ?? undefined;
  if (mode === undefined) return;
  res.setHeader(MODE_HEADER, mode);
  res.setHeader(SPARES_HEADER, String(pool.mode().spares));
}

/** Answers a pool error as JSON, with the mode header when the mode is known. */
async function writeError(
  pool: RenderPool,
  res: ServerResponse,
  error: unknown,
): Promise<void> {
  if (!(error instanceof PoolError)) {
    console.error(error);
    await writeResponse(
      res,
      new Response('Internal Server Error', { status: 500 }),
    );
    return;
  }
  advertise(pool, res);
  await writeResponse(res, errorResponse(error));
}

/** The body of a request that renders, or undefined once the request has been answered: the guard, and the cap. */
async function acceptBody(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<string | undefined> {
  const rejection = rejectUnlessContentType(
    guardRequest(req),
    /application\/json/,
  );
  if (rejection) {
    await writeResponse(res, rejection);
    return undefined;
  }
  const body = await readCapped(req).catch(() => undefined);
  if (body === undefined) {
    await writeResponse(
      res,
      new Response('Body must be JSON', { status: 400 }),
    );
  } else if (body === null) {
    await writeResponse(
      res,
      new Response(`Body must be at most ${MAX_BODY_BYTES} bytes`, {
        status: 413,
      }),
    );
  }
  return body ?? undefined;
}

/** POST /__preview/addresses: the listing runs in a render worker, as a render does. */
async function serveAsk(
  pool: RenderPool,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const sent = await acceptBody(req, res);
  if (sent === undefined) return;
  try {
    const answer = await pool.render({
      page: '/__preview/addresses',
      url: '/__preview/addresses',
      headers: forwardedHeaders(req),
      body: workerBody(sent).body,
    });
    advertise(pool, res, answer.mode);
    res.writeHead(answer.status, {
      ...answer.headers,
      'content-length': answer.body.length,
    });
    res.end(answer.body);
  } catch (error) {
    await writeError(pool, res, error);
  }
}

async function serveRender(
  pool: RenderPool,
  req: IncomingMessage,
  res: ServerResponse,
  reload: ReloadMarks | undefined,
  addressBook: (() => AddressBook) | undefined,
): Promise<void> {
  const sent = await acceptBody(req, res);
  if (sent === undefined) return;
  const url = req.url ?? '';
  const page = new URLSearchParams(url.split('?')[1] ?? '').get('path') ?? '';
  // The frame that asked, and the ticket of this request as it is accepted: a completion of an older request keeps nothing.
  const frame = req.headers[FRAME_HEADER];
  const frameId = typeof frame === 'string' ? frame : '';
  // Isolation follows the validated body, not a header: a probe body without the header must still skip the marks.
  const { body, json } = workerBody(sent);
  const envelope = parseEnvelope(json);
  const probe = envelope.ok && envelope.probe !== undefined;
  // A probe render never touches the reload marks: its token-bearing HTML must not replace the kept render.
  const ticket = probe
    ? undefined
    : reload?.begin({
        cookie: req.headers.cookie,
        frame: frameId,
        path: page,
      });
  try {
    const answer = await pool.render({
      page,
      url,
      headers: forwardedHeaders(req),
      body:
        envelope.ok && addressBook
          ? withBooked(body, page, addressBook())
          : body,
    });
    const missing =
      answer.status === 404
        ? reload?.missing({
            ticket,
            cookie: req.headers.cookie,
            frame: frameId,
            path: page,
          })
        : undefined;
    if (missing !== undefined) {
      advertise(pool, res, answer.mode);
      res.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'content-length': missing.length,
      });
      res.end(missing);
      return;
    }
    // A page the site marks to reload gets its mode in the answer (reload/marks.ts); any other answer goes as it is.
    const reply = probe
      ? answer.body
      : (reload?.mark({
          ticket,
          cookie: req.headers.cookie,
          frame: frameId,
          path: page,
          request: sent,
          status: answer.status,
          body: answer.body,
        }) ?? answer.body);
    advertise(pool, res, answer.mode);
    res.writeHead(answer.status, {
      ...answer.headers,
      'content-length': reply.length,
    });
    res.end(reply);
  } catch (error) {
    await writeError(pool, res, error);
  }
}

async function serveWarm(
  pool: RenderPool,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const rejection = rejectCrossSite(guardRequest(req));
  if (rejection) return writeResponse(res, rejection);
  try {
    await pool.warm();
  } catch (error) {
    return writeError(pool, res, error);
  }
  advertise(pool, res);
  res.writeHead(204).end();
}

/**
 * Handles the requests the pool owns, and answers 404 to a path under `__preview` that is not one of OWN_ROUTES as
 * written. Returns false for any other request, which goes on to the adapter (a GET of the render route, for one, gets
 * its 405 there). A `/__preview/` request that goes on carries the mode header when the mode is known.
 */
export async function handlePoolRoute(
  pool: RenderPool,
  req: IncomingMessage,
  res: ServerResponse,
  reload?: ReloadMarks,
  addressBook?: () => AddressBook,
): Promise<boolean> {
  const [pathname = ''] = (req.url ?? '').split('?', 1);
  if (!namesPreview(pathname)) return false;
  if (!OWN_ROUTES.has(pathname)) {
    advertise(pool, res);
    await writeResponse(res, new Response('Not Found', { status: 404 }));
    return true;
  }
  if (req.method === 'POST' && pathname === '/__preview/render') {
    await serveRender(pool, req, res, reload, addressBook);
    return true;
  }
  if (req.method === 'POST' && pathname === '/__preview/addresses') {
    await serveAsk(pool, req, res);
    return true;
  }
  if (
    req.method === 'GET' &&
    pathname === '/__preview/addresses' &&
    addressBook
  ) {
    advertise(pool, res);
    await writeResponse(
      res,
      new Response(JSON.stringify(addressBook()), {
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        },
      }),
    );
    return true;
  }
  if (req.method === 'POST' && pathname === '/__preview/warm') {
    await serveWarm(pool, req, res);
    return true;
  }
  advertise(pool, res);
  return false;
}

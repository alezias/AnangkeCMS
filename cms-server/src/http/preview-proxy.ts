// The preview host of hosted mode: a request is passed on to the preview node on loopback, both bodies as
// streams. The node's internal bearer opens every path of the node, so no Authorization header of a client
// reaches it, and of its own routes under `/__preview/` only the two the previewed page calls are passed on.
import {
  type ClientRequest,
  request as httpRequest,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from 'node:http';
import { pipeline } from 'node:stream';

/** The routes of the node's own that the previewed page calls. */
const OPEN_ROUTES: ReadonlySet<string> = new Set([
  '/__preview/render',
  '/__preview/config',
]);
/** How often a path is percent-decoded before it is refused: a path encoded that deep is no page of a site. */
const MAX_DECODES = 8;
// RFC 9110 section 7.6.1: the fields that belong to one connection.
const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];
// The node is addressed and the body framed by these, so a `Connection` header cannot take them away.
const ALWAYS_KEPT: ReadonlySet<string> = new Set(['host', 'content-length']);
const RETRY_AFTER_SECONDS = 5;
/** How long the node may stay silent before its answer starts. The first page of a large site is slow to render. */
const ANSWER_LIMIT_MS = 60_000;
const EVENT_STREAM = /^text\/event-stream\s*(;|$)/i;

/**
 * Whether a request target may reach the node. A target must be a path (not an absolute URL or `*`). Of the
 * paths, one with a `__preview` segment passes only when it is exactly one of the open routes. The segments are
 * read after percent-decoding, with `/` or `\` between them, so no other spelling of such a path passes.
 */
export function isPassedPath(target: string): boolean {
  if (!target.startsWith('/')) return false;
  const [path = ''] = target.split('?', 1);
  if (OPEN_ROUTES.has(path)) return true;
  let decoded = path;
  for (let round = 0; round < MAX_DECODES; round += 1) {
    const next = decoded.replace(/%([\da-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    if (next === decoded) {
      return !decoded
        .toLowerCase()
        .split(/[/\\?#]/)
        .includes('__preview');
    }
    decoded = next;
  }
  return false;
}

// The headers of `raw` (name, value, name, value) without the hop-by-hop ones, the ones its `Connection`
// header names and `dropped`. Every copy of a name goes, whatever its letter case, and repeated headers
// that stay are kept apart.
function endToEnd(
  raw: readonly string[],
  dropped: readonly string[] = [],
): string[] {
  const pairs: Array<readonly [string, string]> = [];
  for (let at = 0; at + 1 < raw.length; at += 2)
    pairs.push([raw[at] ?? '', raw[at + 1] ?? '']);
  const named = pairs
    .filter(([name]) => name.toLowerCase() === 'connection')
    .flatMap(([, value]) => value.split(','))
    .map((name) => name.trim().toLowerCase())
    .filter((name) => !ALWAYS_KEPT.has(name));
  const removed = new Set([...HOP_BY_HOP, ...dropped, ...named]);
  return pairs.filter(([name]) => !removed.has(name.toLowerCase())).flat();
}

function answerText(
  res: ServerResponse,
  status: number,
  text: string,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(text);
}

/**
 * The request listener that passes a request on to the preview node on `port` of 127.0.0.1. A node that stays silent
 * for `limitMs` before its answer starts is given up with 504. An answer that has started may take any time.
 */
export function createPreviewProxy({
  port,
  limitMs = ANSWER_LIMIT_MS,
  request = httpRequest,
  onStream,
}: {
  readonly port: number;
  readonly limitMs?: number | undefined;
  readonly request?: typeof httpRequest;
  /** Gets an answer that is an event stream, once it has started. */
  readonly onStream?: ((res: ServerResponse) => void) | undefined;
}): RequestListener {
  return (req: IncomingMessage, res: ServerResponse) => {
    const target = req.url ?? '';
    if (!isPassedPath(target)) {
      answerText(res, 404, 'Not Found');
      return;
    }
    // `Expect` was answered by this server already.
    const headers = endToEnd(req.rawHeaders, ['authorization', 'expect']);
    // The body arrives decoded, so it is framed again. Without this a GET with a body would be sent unframed.
    if (req.headers['transfer-encoding'] !== undefined)
      headers.push('transfer-encoding', 'chunked');
    // Without this the node closes after an answer it gives before reading the body, and the reset can drop it.
    headers.push('connection', 'keep-alive');
    let upstream: ClientRequest;
    try {
      upstream = request({
        host: '127.0.0.1',
        port,
        method: req.method,
        path: target,
        headers,
        setHost: false,
        // One connection for each request: a kept one could be closed by a node that restarts.
        agent: false,
        // Counts from the last byte in either direction, so a slow upload does not use it up.
        timeout: limitMs,
      });
    } catch {
      answerText(res, 400, 'Bad Request');
      return;
    }
    let answered = false;
    upstream.on('response', (answer) => {
      answered = true;
      upstream.setTimeout(0);
      res.writeHead(answer.statusCode ?? 502, endToEnd(answer.rawHeaders));
      // A node that goes away mid-answer destroys the client's answer, so it cannot read as a whole one.
      pipeline(answer, res, () => undefined);
      if (EVENT_STREAM.test(answer.headers['content-type'] ?? ''))
        onStream?.(res);
    });
    upstream.on('timeout', () => {
      // The answer can start in the same turn in which the time runs out.
      if (answered) return;
      answered = true;
      // Ends the connection to the node too, when the client has the answer.
      answerText(res, 504, 'The preview did not answer in time. Try again.');
    });
    upstream.on('error', () => {
      // After an answer began, its own stream ends it. A client that is gone needs none.
      if (answered || res.destroyed) return;
      req.unpipe(upstream);
      req.resume();
      answerText(res, 503, 'The preview is not available yet. Try again.', {
        'retry-after': String(RETRY_AFTER_SECONDS),
      });
    });
    // The exchange is over, answered or left by the client: the connection to the node ends with it, and what
    // is left of the body is read and dropped.
    res.on('close', () => {
      upstream.destroy();
      req.unpipe(upstream);
      req.resume();
    });
    req.pipe(upstream);
  };
}

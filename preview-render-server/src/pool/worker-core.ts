// What a render worker, a child process, does: loads the site's built server entry like start.ts does, serves
// its adapter handler on a loopback port that only this process knows the key of, and answers `render` and `warm` messages by
// calling the site's own routes (POST /__preview/render and POST /__preview/warm) in-process. The site code runs here, so a
// hang or a crash takes this process down and not the node. The entry at the bottom starts it only when this file is the forked
// worker, so the tests import the rest.
import { randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { safeErrorLine } from '../error-line.ts';
import { errorMessage } from '../error-message.ts';
import { type AdapterHandler, ownRoutesHandler } from '../own-routes.ts';
import { builtTrailingSlash } from '../preview-config.ts';
import { timingEnabled, timingFigure } from '../timing.ts';
import { firstLine } from './errors.ts';
import {
  type FromWorker,
  type ToWorker,
  WORKER_KEY_HEADER,
  type WorkerData,
} from './protocol.ts';

/** The channel to the pool, as the worker sees it. */
export interface WorkerPort {
  postMessage(message: FromWorker): void;
  on(event: 'message', listener: (message: ToWorker) => void): unknown;
}

type Reply = Extract<FromWorker, { type: 'reply' }>;

/** Headers that describe the loopback hop only; the front server sets its own. */
const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
]);

/** Loads the build and starts the in-process server on a free loopback port, which only requests carrying `key` may use.
 *  Resolves with the port. Throws the site's own error when its code fails on import. */
export async function startServer(
  outDir: string,
  key: string,
): Promise<number> {
  // A standalone build listens on import unless this is set (start.ts does the same).
  process.env.ASTRO_NODE_AUTOSTART = 'disabled';
  const entry: { handler?: unknown; options?: { mode?: unknown } } =
    await import(pathToFileURL(path.join(outDir, 'server/entry.mjs')).href);
  if (
    typeof entry.handler !== 'function' ||
    entry.options?.mode !== 'middleware'
  ) {
    throw new Error(
      'The build is not in middleware mode: rebuild the preview, since the render worker needs the adapter in mode middleware',
    );
  }
  const handler = ownRoutesHandler(
    entry.handler as AdapterHandler,
    builtTrailingSlash(path.join(outDir, 'manifest')),
  );
  const server = createServer((req, res) => {
    if (req.headers[WORKER_KEY_HEADER] !== key) {
      res.writeHead(403).end();
      return;
    }
    Promise.resolve(
      handler(req, res, () => res.writeHead(404).end('Not Found')),
    ).catch((error: unknown) => {
      if (!res.headersSent) res.writeHead(500);
      // The whole message, not its first line: a secret with a line break is found only whole.
      res.end(`Worker request failed: ${safeErrorLine(errorMessage(error))}`);
    });
  });
  // Nothing keeps the process alive but its IPC channel, and the process's end closes the server.
  server.unref();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

/** The answer's headers without the hop ones. A repeated header (set-cookie) keeps every value. */
export function replyHeaders(
  distinct: Readonly<Record<string, string[] | undefined>>,
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, values] of Object.entries(distinct)) {
    if (values === undefined || HOP_HEADERS.has(name)) continue;
    headers[name] = values.length === 1 ? (values[0] ?? '') : values;
  }
  return headers;
}

/** POSTs to the in-process server and collects the whole answer. */
function post(
  serverPort: number,
  key: string,
  url: string,
  headers: Readonly<Record<string, string>>,
  body: string,
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: serverPort,
        method: 'POST',
        path: url,
        headers: {
          host: `127.0.0.1:${serverPort}`,
          ...headers,
          [WORKER_KEY_HEADER]: key,
          'content-length': Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () =>
          resolve({
            type: 'reply',
            id: 0,
            status: res.statusCode ?? 500,
            headers: replyHeaders(res.headersDistinct),
            body: new Uint8Array(Buffer.concat(chunks)),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

/** The answer of a render the worker could not make: the route's own failure shape (a 500 with a text body). */
function failedReply(id: number, error: unknown): Reply {
  return {
    type: 'reply',
    id,
    status: 500,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: new TextEncoder().encode(
      `Page render failed: ${safeErrorLine(errorMessage(error))}`,
    ),
  };
}

/** The part of `process` a forked worker uses: its IPC channel and its end. */
export interface IpcProcess {
  send?:
    | ((
        message: FromWorker,
        handle: undefined,
        options: undefined,
        callback: (error: Error | null) => void,
      ) => boolean)
    | undefined;
  on(event: 'message', listener: (message: ToWorker) => void): unknown;
  on(event: 'disconnect', listener: () => void): unknown;
  exit(code: number): void;
  /** `[node, entry file, build folder]` of a forked worker. */
  readonly argv: readonly string[];
}

/** Runs the worker of a forked process: the build folder is its one argument, and the channel must exist. */
export function serveForked(proc: IpcProcess): Promise<void> {
  const outDir = proc.argv[2];
  if (outDir === undefined || proc.send === undefined) {
    throw new Error(
      'worker.ts runs only as a forked child, with the build folder as its argument',
    );
  }
  return serveOverIpc(proc, outDir);
}

/** Runs the worker over the IPC channel of its process. The worker ends when the channel closes: a node that dies hard (no
 *  handler runs, as with `taskkill /F`) leaves no orphan behind. */
export function serveOverIpc(proc: IpcProcess, outDir: string): Promise<void> {
  proc.on('disconnect', () => proc.exit(0));
  const port: WorkerPort = {
    // A send on a channel that just closed is reported to the callback, and the disconnect above ends the process.
    postMessage: (message) =>
      void proc.send?.(message, undefined, undefined, () => undefined),
    on: (_event, listener) => proc.on('message', listener),
  };
  return runWorker(
    port,
    { outDir, timing: timingEnabled(process.env) },
    (code) => proc.exit(code),
  );
}

/** Runs the worker: loads the site, tells the pool `ready` (or `failed` with the first error line, then ends the process),
 *  then answers messages until `close`. `exit` ends the process. */
export async function runWorker(
  port: WorkerPort,
  data: WorkerData,
  exit: (code: number) => void = process.exit,
): Promise<void> {
  const key = randomUUID();
  const begun = data.timing === true ? performance.now() : undefined;
  let serverPort: number;
  try {
    serverPort = await startServer(data.outDir, key);
  } catch (error) {
    port.postMessage({ type: 'failed', message: firstLine(error) });
    exit(1);
    return;
  }
  // The worker's own figures, sent only with the dev switch: its resident memory, and for `ready` (given `startedAt`) the
  // time startServer took. A memory that cannot be read leaves the figures out; the message is still sent.
  const figures = (startedAt?: number): { importMs?: number; rss?: number } => {
    if (data.timing !== true) return {};
    const rss = timingFigure(() => process.memoryUsage.rss());
    if (rss === undefined) return {};
    return startedAt === undefined
      ? { rss }
      : { importMs: Math.round(performance.now() - startedAt), rss };
  };
  port.on('message', (message) => {
    if (message.type === 'close') {
      exit(0);
    } else if (message.type === 'warm') {
      // Astro's cross-site check refuses a POST without a content type or Origin in 7.3 (7.4 relaxed it). A JSON
      // content type passes both versions, and the warm-up route reads no body.
      post(
        serverPort,
        key,
        '/__preview/warm',
        { 'content-type': 'application/json' },
        '',
      ).then(
        (reply) =>
          port.postMessage({
            type: 'warmed',
            id: message.id,
            status: reply.status,
            ...figures(),
          }),
        () =>
          port.postMessage({
            type: 'warmed',
            id: message.id,
            status: 500,
            ...figures(),
          }),
      );
    } else {
      post(serverPort, key, message.url, message.headers, message.body).then(
        (reply) => port.postMessage({ ...reply, id: message.id, ...figures() }),
        (error: unknown) => port.postMessage(failedReply(message.id, error)),
      );
    }
  });
  port.postMessage({
    type: 'ready',
    ...figures(begun),
  });
}

// The entry of a forked render worker: this file, run by the pool's fork with the build folder as argument. Under a test run
// (or when imported) it is not the entry, so nothing starts.
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await serveForked(process);
}

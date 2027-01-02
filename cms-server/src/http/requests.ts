// The requests the server is answering: a stop refuses new writes and waits for them, and each gets one line in the log.
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { Logger } from '../log.ts';
import { stoppingStop } from '../save/busy.ts';
import { errorJson } from './errors.ts';

const RETRY_AFTER_SECONDS = '5';
// A container asks the health routes all day, and the editor asks for the status every second.
const HEALTH_ROUTES: ReadonlySet<string> = new Set(['/healthz', '/readyz']);
const STATUS_ROUTE = '/api/status';
// A GET that writes: the sign-in provider sends the browser back here, which starts a session and can link an account.
const WRITING_GET = '/auth/callback';

/** One request, as the log names it. */
export interface TrackedRequest {
  /** Made here: a header of the client never sets it. */
  readonly id: string;
  readonly method: string;
  /** The route's pattern once the app knows it, never the path, which can hold a name that a person typed. */
  route: string;
}

export interface Requests {
  /** True from the moment a stop begins. */
  readonly stopping: boolean;
  /** Holds a request until `handle` has ended and the answer is sent, or the client is gone. */
  track(
    method: string,
    response: ServerResponse,
    handle: (request: TrackedRequest) => unknown,
  ): void;
  /** An answer that goes on for as long as the client listens: a stop closes it and does not wait for it. */
  stream(response: ServerResponse): void;
  /** Begins the stop: closes the streams, and resolves when the requests that run now have ended. */
  stop(): Promise<void>;
  /** The requests that have not ended, each as `METHOD route id`. */
  running(): string[];
}

export function createRequests(): Requests {
  const held = new Map<
    ServerResponse,
    { readonly request: TrackedRequest; readonly ended: Promise<unknown> }
  >();
  const streams = new Set<ServerResponse>();
  let stopping = false;
  return {
    get stopping() {
      return stopping;
    },
    track(method, response, handle) {
      const request: TrackedRequest = { id: randomUUID(), method, route: '' };
      const sent = new Promise<void>((resolve) => {
        response.once('close', () => resolve());
      });
      const ended = Promise.allSettled([sent, handle(request)]).then(() => {
        held.delete(response);
      });
      held.set(response, { request, ended });
    },
    stream(response) {
      if (stopping) {
        response.destroy();
        return;
      }
      held.delete(response);
      streams.add(response);
      response.once('close', () => streams.delete(response));
    },
    async stop() {
      stopping = true;
      for (const response of streams) response.destroy();
      await Promise.all([...held.values()].map(({ ended }) => ended));
    },
    running: () =>
      [...held.values()].map(({ request }) =>
        [request.method, request.route, request.id].filter(Boolean).join(' '),
      ),
  };
}

// The request the server tracks, which it passes in as the app's environment. A test of the app alone passes none.
function trackedIn(env: unknown): TrackedRequest | undefined {
  return (env as { request?: TrackedRequest } | undefined)?.request;
}

declare module 'hono' {
  interface ContextVariableMap {
    /** Set by `requestIdOf`. */
    requestId?: string;
  }
}

/** The pattern of the route that answers, or `none`. */
export function routeOf(c: Context): string {
  return (
    matchedRoutes(c).findLast(({ method }) => method !== 'ALL')?.path ?? 'none'
  );
}

/** The id of the request, the same for each line about it. */
export function requestIdOf(c: Context): string {
  const id = c.get('requestId') ?? trackedIn(c.env)?.id ?? randomUUID();
  c.set('requestId', id);
  return id;
}

/**
 * Writes one line for each request: its id, method, route, status, time in ms, and the signed-in user's id. No health
 * check is written, and no status poll unless it fails with a 500.
 */
export function logRequests(log: Logger): MiddlewareHandler {
  return async (c, next) => {
    const started = performance.now();
    const route = routeOf(c);
    const tracked = trackedIn(c.env);
    if (tracked !== undefined) tracked.route = route;
    await next();
    const { status } = c.res;
    if (HEALTH_ROUTES.has(route) || (route === STATUS_ROUTE && status !== 500))
      return;
    const user = c.get('user')?.id;
    log.info('Request', {
      requestId: requestIdOf(c),
      method: c.req.method,
      route,
      status,
      ms: Math.round(performance.now() - started),
      ...(user === undefined ? {} : { user }),
    });
  };
}

/** While a stop runs, answers every request that could change something with 503 `busy` and `Retry-After`. */
export function refuseWhileStopping(
  requests: Pick<Requests, 'stopping'>,
): MiddlewareHandler {
  return async (c, next) => {
    const { method, path } = c.req;
    const reads =
      (method === 'GET' || method === 'HEAD') && path !== WRITING_GET;
    if (!requests.stopping || reads) return next();
    c.header('Retry-After', RETRY_AFTER_SECONDS);
    return errorJson(c, stoppingStop());
  };
}

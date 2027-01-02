// What each role may do. One table holds every route that needs a session, with who may call it. A route that is not in
// the table is refused to everyone, so a new route answers only once its role has been decided.
import { apiError } from 'cms-contract';
import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { User } from '../auth/store.ts';
import { errorJson } from './errors.ts';
import { signedOut } from './session.ts';

/** The routes of everyone who is signed in, as method and path pattern. A HEAD request counts as its GET. */
const EVERYONE: readonly string[] = [
  'GET /',
  'GET /editor',
  'GET /editor/',
  'GET /editor/:file',
  'POST /sign-out',
  'GET /api/site',
  'GET /api/status',
  'GET /api/diagnostics',
  'GET /api/schema',
  'GET /api/documents',
  'GET /api/documents/usage',
  'GET /api/documents/page',
  'GET /api/documents/page-kinds',
  'POST /api/documents/page-address',
  'GET /api/changes',
  'PUT /api/changes',
  'POST /api/changes/undo',
  'POST /api/changes/settle',
  'POST /api/publish',
  'POST /api/media',
  'GET /api/media/file',
  'GET /api/media/public',
  'GET /api/media/source',
  'GET /api/media/usage',
  'GET /media/public/*',
  'GET /media/source/:hash',
  'GET /media/staging/:file',
  'GET /api/overlay',
  'GET /api/preview-url',
];

/** The routes of an owner: managing who may sign in. */
const OWNER_ONLY: readonly string[] = [
  'GET /api/users',
  'POST /api/users',
  'PATCH /api/users/:id',
  'DELETE /api/users/:id',
  'POST /api/users/:id/invite',
];

/** Who may call each route that needs a session. */
export const ROUTE_ROLES: ReadonlyMap<string, readonly User['role'][]> =
  new Map<string, readonly User['role'][]>([
    ...EVERYONE.map((route) => [route, ['owner', 'editor']] as const),
    ...OWNER_ONLY.map((route) => [route, ['owner']] as const),
  ]);

// `ALL` is a middleware. An address that no route has is allowed, and goes on to its 404.
const allows = (c: Context, role: User['role']): boolean =>
  matchedRoutes(c)
    .filter(({ method }) => method !== 'ALL')
    .every(({ method, path }) =>
      ROUTE_ROLES.get(`${method} ${path}`)?.includes(role),
    );

/** The answer to someone whose role does not allow what they ask for. */
function forbidden(c: Context): Response {
  return errorJson(
    c,
    apiError('forbidden', { message: 'Your role does not allow this.' }),
  );
}

/** Refuses a request to a route that the role of the signed-in user may not call. It runs after `requireSession`. */
export const requireRole: MiddlewareHandler = async (c, next) => {
  const user = c.get('user');
  // `requireSession` lets a request through with no user on an open route only.
  if (user === undefined) return next();
  if (!allows(c, user.role)) return forbidden(c);
  return next();
};

/**
 * Checks the session and the role again, for a route that has read a body: one can take minutes to arrive, and its
 * sender may have been removed since. Undefined when the request may go on, as it always may without a sign-in.
 */
export function refusedSince(c: Context): Response | undefined {
  const readUser = c.get('readUser');
  if (readUser === undefined) return undefined;
  const user = readUser();
  if (user === undefined) return signedOut(c);
  return allows(c, user.role) ? undefined : forbidden(c);
}

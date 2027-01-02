// Who is signed in. With a sign-in, every route is closed to a request that has no session, except the routes of one
// list, so a new route is closed without anyone thinking of it. Where a request comes from opens nothing: the site's
// own code runs beside the server and reaches it on the loopback address.
import { apiError } from 'cms-contract';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthStore, SignInMethod, User } from '../auth/store.ts';
import type { Logger } from '../log.ts';
import { errorJson } from './errors.ts';

declare module 'hono' {
  interface ContextVariableMap {
    /** Who is signed in. Set on every closed route when the server has a sign-in. */
    user?: User;
    /** Reads the user of the session again, for a route whose body took its time. Set where `user` is. */
    readUser?: () => User | undefined;
  }
}

/** The routes that answer without a session, as method and path. A HEAD request counts as its GET. */
export const OPEN_ROUTES: readonly string[] = [
  'GET /healthz',
  'GET /readyz',
  'GET /sign-in',
  'POST /sign-in',
  'POST /sign-in/link',
  'GET /sign-in/link.js',
  'GET /sign-in/page.css',
  'GET /sign-in/google.png',
  'GET /sign-in/start',
  'GET /auth/callback',
  'GET /setup',
  'POST /setup',
  'POST /setup/owner',
];
const OPEN = new Set(OPEN_ROUTES);

/** The addresses of the editor's page: a person opens them, so they lead to the sign-in page. */
const EDITOR_PAGES = new Set(['/', '/editor', '/editor/']);
/** The editor asks for the status all day by itself, so it does not keep a session alive. */
const NOT_USE = '/api/status';

const COOKIE = 'cms_session';
// The name on the wire is `__Host-cms_session`: a browser takes that prefix only from this host itself, over https.
const COOKIE_OPTIONS = {
  prefix: 'host',
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'Lax',
} as const;

export interface SessionDeps {
  readonly store: AuthStore;
  readonly log: Logger;
}

const sessionIdOf = (c: Context): string | undefined =>
  getCookie(c, COOKIE, 'host');

/** The user of the request's session, for an open route: a closed one has it as `c.get('user')`. */
export function sessionUserOf(
  c: Context,
  { store }: Pick<SessionDeps, 'store'>,
): User | undefined {
  const sessionId = sessionIdOf(c);
  return sessionId === undefined ? undefined : store.sessionUser(sessionId);
}

/** The answer to a request whose session is missing or has ended. */
export const signedOut = (c: Context): Response =>
  errorJson(c, apiError('signed-out', { message: 'You are signed out.' }));

/** Refuses a request without a session on every route that is not open. */
export function requireSession({
  store,
}: Pick<SessionDeps, 'store'>): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
    // The path as the router reads it, so no other spelling of a closed route passes as an open one.
    if (OPEN.has(`${method} ${c.req.path}`)) return next();
    const sessionId = sessionIdOf(c);
    const user =
      sessionId === undefined
        ? undefined
        : store.sessionUser(sessionId, { use: c.req.path !== NOT_USE });
    if (user === undefined) {
      c.header('Cache-Control', 'no-store');
      if (method === 'GET' && EDITOR_PAGES.has(c.req.path))
        return c.redirect('/sign-in');
      return signedOut(c);
    }
    c.set('user', user);
    c.set('readUser', () =>
      sessionId === undefined
        ? undefined
        : store.sessionUser(sessionId, { use: false }),
    );
    await next();
    // An answer for one person: no cache on the way may keep it for another.
    const caching = c.res.headers.get('Cache-Control') ?? 'private';
    c.res.headers.set('Cache-Control', caching.replace('public', 'private'));
    return undefined;
  };
}

/**
 * Signs a user in: a new session, and its cookie on the answer. Every way to sign in ends here, and nothing else makes
 * a session.
 */
export function startSession(
  c: Context,
  { store, log }: SessionDeps,
  userId: string,
  method: SignInMethod,
): void {
  const earlier = sessionIdOf(c);
  if (earlier !== undefined) store.endSession(earlier);
  setCookie(c, COOKIE, store.createSession(userId, method), COOKIE_OPTIONS);
  log.info('Signed in', { user: userId, method });
}

/** Ends the session of the request, on the server and in the browser. */
export function endSession(c: Context, { store, log }: SessionDeps): void {
  const sessionId = sessionIdOf(c);
  if (sessionId !== undefined) store.endSession(sessionId);
  deleteCookie(c, COOKIE, COOKIE_OPTIONS);
  log.info('Signed out', { user: c.get('user')?.id ?? 'unknown' });
}

// The actor seam. One middleware sets `actor` on every request; save, undo and publish take the commit author from it.
// With a sign-in it is who is signed in, else the constant `git.author`. The committer is always the clone's identity.
import type { MiddlewareHandler } from 'hono';
import type { User } from '../auth/store.ts';

/** Who a request acts for: the name and email of the commit author. The same shape as the git layer's identity. */
export interface Actor {
  readonly name: string;
  readonly email: string;
}

declare module 'hono' {
  interface ContextVariableMap {
    actor: Actor;
  }
}

// Git drops these at the ends of a name, and refuses a commit whose author has nothing else. A name of characters that
// do not show is none either.
const SHOWS = /[^\p{Z}\p{C}.,:;<>"'\\]/u;

/**
 * The commit author of a signed-in user. The email is a no-reply address made of their id, never their own: a commit is
 * as public as its repository. A name cannot end its line of the commit or hold another address; one with nothing to
 * show gives way to `fallback`.
 */
export function authorOf(
  user: Pick<User, 'id' | 'name'>,
  cmsOrigin: string,
  fallback: string,
): Actor {
  const name = user.name
    .replace(/[\p{Cc}<>]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    name: SHOWS.test(name) ? name : fallback,
    email: `${user.id}@users.noreply.${new URL(cmsOrigin).hostname}`,
  };
}

/** Sets `actor` on the request's context, before the route runs: the signed-in user, or `actor` when there is none. */
export function actorMiddleware(
  actor: Actor,
  cmsOrigin: string,
): MiddlewareHandler {
  return async (c, next) => {
    const user = c.get('user');
    c.set(
      'actor',
      user === undefined ? actor : authorOf(user, cmsOrigin, actor.name),
    );
    await next();
  };
}

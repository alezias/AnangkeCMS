// The actor seam. One middleware sets `actor` on every request; save and publish take
// the commit author from it. For now the actor is the constant `git.author`, so no behaviour changes. A session actor
// will set it later, and only this file and run.ts change then.
import type { MiddlewareHandler } from 'hono';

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

/** Sets `actor` on the request's context, before the route runs. The actor is the same for every request of this start. */
export function actorMiddleware(actor: Actor): MiddlewareHandler {
  return async (c, next) => {
    c.set('actor', actor);
    await next();
  };
}

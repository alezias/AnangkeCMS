// Who may sign in: GET /api/users lists them, POST adds one by email, PATCH /api/users/:id changes a role and DELETE
// removes one. Each answers the list as it is afterwards. They are registered only when the server has a sign-in, and
// roles.ts keeps them for owners. With a sign-in provider, POST /api/users/:id/invite makes the link for a first sign-in.
// The store reads the user at every request, so a new role counts from the next one, and
// a removed user's sessions are gone with them.
import { apiError } from 'cms-contract';
import {
  addUserRequestSchema,
  changeRoleRequestSchema,
  type InviteBody,
  type UsersBody,
} from 'cms-contract/users';
import type { Context, Hono } from 'hono';
import type { z } from 'zod';
import { emailOf } from '../auth/email.ts';
import type { OidcProvider } from '../auth/oidc.ts';
import { parseBody } from '../save/body.ts';
import { writeBody } from './changes-routes.ts';
import { errorJson } from './errors.ts';
import {
  JSON_CONTENT_TYPE,
  rejectCrossSite,
  rejectUnlessContentType,
} from './guard.ts';
import type { SessionDeps } from './session.ts';

/** The id of who asks, for the log. */
const askedBy = (c: Context): string => c.get('user')?.id ?? 'unknown';

const invalidBody = (c: Context, message: string): Response =>
  errorJson(c, apiError('invalid-body', { message }));

interface UsersRouteDeps extends SessionDeps {
  /** The sign-in provider. Without it nobody has an account to link, so there are no invite links. */
  readonly provider?: OidcProvider | undefined;
  /** The address that an invite link begins with. */
  readonly cmsOrigin: string;
}

/** Registers the routes that manage the users on `app`. */
export function registerUsersRoutes(app: Hono, deps: UsersRouteDeps): void {
  const { store, log, provider, cmsOrigin } = deps;

  /** Whether the user has an account of the provider: the list says it, and an invite link is only for one without. */
  const isLinked = (userId: string): boolean =>
    provider !== undefined && store.issuersOf(userId).some(provider.isIssuer);

  const list = (c: Context, status: 200 | 201 = 200): Response => {
    const users = store
      .users()
      .map((user) => ({ ...user, linked: isLinked(user.id) }));
    return c.json({ users } satisfies UsersBody, status);
  };

  /** The answer of a change that the store made or refused. */
  const answer = (
    c: Context,
    outcome: 'done' | 'no-such-user' | 'last-owner',
  ): Response => {
    switch (outcome) {
      case 'no-such-user':
        return errorJson(
          c,
          apiError('unknown-user', { message: 'There is no such user.' }),
        );
      case 'last-owner':
        return errorJson(
          c,
          apiError('last-owner', {
            message: 'The site needs an owner, and this is the only one.',
          }),
        );
      case 'done':
        return list(c);
    }
  };

  /** What the body of a write asks for, or the answer that refuses it. */
  const bodyOf = async <T>(
    c: Context,
    schema: z.ZodType<T>,
  ): Promise<{ readonly data: T } | Response> => {
    const text = await writeBody(c);
    if (typeof text !== 'string') return text;
    const body = parseBody(text, schema);
    return body.ok ? body : invalidBody(c, body.message);
  };

  app.get('/api/users', (c) => list(c));

  app.post('/api/users', async (c) => {
    const body = await bodyOf(c, addUserRequestSchema);
    if (body instanceof Response) return body;
    const { role } = body.data;
    const email = emailOf(body.data.email);
    if (email === undefined)
      return invalidBody(c, 'email: must be an email address');
    if (store.userByEmail(email) !== undefined)
      return errorJson(
        c,
        apiError('user-exists', { message: 'A user has this email already.' }),
      );
    // The first sign-in with the provider gives the name.
    const user = store.createUser({ email, name: '', role });
    log.info('A user was added', { user: user.id, role, by: askedBy(c) });
    return list(c, 201);
  });

  app.patch('/api/users/:id', async (c) => {
    const body = await bodyOf(c, changeRoleRequestSchema);
    if (body instanceof Response) return body;
    const user = c.req.param('id');
    const { role } = body.data;
    const outcome = store.changeRole(user, role);
    if (outcome === 'done')
      log.info("A user's role was set", { user, role, by: askedBy(c) });
    return answer(c, outcome);
  });

  app.delete('/api/users/:id', (c) => {
    const refused = rejectCrossSite(c.req.raw);
    if (refused !== null) return refused;
    const user = c.req.param('id');
    const outcome = store.removeUser(user);
    if (outcome !== 'removed') return answer(c, outcome);
    log.info('A user was removed', { user, by: askedBy(c) });
    return list(c);
  });

  if (provider === undefined) return;
  app.post('/api/users/:id/invite', (c) => {
    const refused = rejectUnlessContentType(c.req.raw, JSON_CONTENT_TYPE);
    if (refused !== null) return refused;
    const user = c.req.param('id');
    if (isLinked(user))
      return errorJson(
        c,
        apiError('account-linked', {
          message: 'This user signs in with an account already.',
        }),
      );
    const token = store.createInviteLink(user);
    if (token === undefined) return answer(c, 'no-such-user');
    log.info('An invite link was made', { user, by: askedBy(c) });
    // The store keeps no token, so this answer is the only place that has the link.
    c.header('Cache-Control', 'no-store');
    // After the `#`, which a browser never sends, so no log on the way holds it.
    const link = `${cmsOrigin}/sign-in#${token}`;
    return c.json({ link } satisfies InviteBody, 201);
  });
}

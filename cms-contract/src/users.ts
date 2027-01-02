// The wire shapes of the routes that manage who may sign in (GET and POST /api/users, PATCH and DELETE /api/users/:id).
// Imported as `cms-contract/users`: the index would put them into the editor's download, which does not use them.
import { z } from 'zod';

const roleSchema = z.enum(['owner', 'editor'], {
  error: 'must be "owner" or "editor"',
});

/** The answer of every users route: everyone who may sign in, by email, as they are after the change. */
export const usersAnswerSchema = z.object({
  users: z.array(
    z.object({
      id: z.string(),
      email: z.string(),
      /** Empty until the first sign-in with the provider, which gives it. */
      name: z.string(),
      role: roleSchema,
      /** Whether an account of the sign-in provider is linked. An invite link is only for a user without one. */
      linked: z.boolean(),
    }),
  ),
});

export type UsersBody = z.infer<typeof usersAnswerSchema>;

/** The answer of POST /api/users/:id/invite: the link, which is shown this once. */
export const inviteAnswerSchema = z.object({ link: z.string() });

export type InviteBody = z.infer<typeof inviteAnswerSchema>;

/** The body of POST /api/users. The server checks the email. */
export const addUserRequestSchema = z.object(
  {
    email: z.string({ error: 'must be a string' }),
    role: roleSchema,
  },
  { error: 'Body must be a JSON object with "email" and "role"' },
);

/** The body of PATCH /api/users/:id. */
export const changeRoleRequestSchema = z.object(
  { role: roleSchema },
  { error: 'Body must be a JSON object with "role"' },
);

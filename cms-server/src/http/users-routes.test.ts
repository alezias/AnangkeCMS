import { join } from 'node:path';
import { usersAnswerSchema } from 'cms-contract/users';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { type AuthStore, openAuthStore, type User } from '../auth/store.ts';

const roots: string[] = [];
const stores: AuthStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

const FORBIDDEN = {
  error: 'forbidden',
  message: 'Your role does not allow this.',
};
const LAST_OWNER = {
  error: 'last-owner',
  message: 'The site needs an owner, and this is the only one.',
};
const UNKNOWN = { error: 'unknown-user', message: 'There is no such user.' };

/** A site with the owner Olive and the editor Ed, and `as`, which sends a request in the session of a user. */
async function rig() {
  const root = await makeTestRoot();
  roots.push(root);
  const store = await openAuthStore(join(root, 'accounts'));
  stores.push(store);
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const app = createTestApp({
    ...fakeAppDeps(),
    signIn: { store, log, siteName: 'Test site' },
  });
  const olive = store.createUser({
    email: 'olive@example.org',
    name: 'Olive',
    role: 'owner',
  });
  const ed = store.createUser({
    email: 'ed@example.org',
    name: 'Ed',
    role: 'editor',
  });
  const as = (user: User) => {
    const session = store.createSession(user.id, 'link');
    return (
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ) =>
      app.request(path, {
        method,
        headers: {
          cookie: `__Host-cms_session=${session}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined
          ? {}
          : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      });
  };
  return { store, log, app, olive, ed, as };
}

describe('GET /api/users', () => {
  it('lists everyone by email, as the contract has it', async () => {
    const { as, olive, ed } = await rig();
    const answer = await as(olive)('GET', '/api/users');
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('private');
    const body: unknown = await answer.json();
    expect(body).toStrictEqual({ users: [ed, olive] });
    expect(usersAnswerSchema.parse(body)).toStrictEqual(body);
  });
});

describe('POST /api/users', () => {
  it('adds a user, whose email is kept in lower case, and logs no email', async () => {
    const { as, store, olive, ed, log } = await rig();
    const answer = await as(olive)('POST', '/api/users', {
      email: ' Ana@Example.org ',
      name: ' Ana ',
      role: 'editor',
    });
    expect(answer.status).toBe(201);
    const ana = store.userByEmail('ana@example.org');
    expect(ana).toMatchObject({
      email: 'ana@example.org',
      name: 'Ana',
      role: 'editor',
    });
    expect(await answer.json()).toStrictEqual({ users: [ana, ed, olive] });
    expect(log.info.mock.calls).toEqual([
      ['A user was added', { user: ana?.id, role: 'editor', by: olive.id }],
    ]);
  });

  it('refuses an email that a user has, however it is written', async () => {
    const { as, store, olive } = await rig();
    const answer = await as(olive)('POST', '/api/users', {
      email: 'ED@example.org',
      name: 'Another',
      role: 'owner',
    });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toStrictEqual({
      error: 'user-exists',
      message: 'A user has this email already.',
    });
    expect(store.users()).toHaveLength(2);
  });

  const good = { email: 'ana@example.org', name: 'Ana', role: 'editor' };
  it.each([
    ['not json', 'The body is not valid JSON'],
    [[], 'Body must be a JSON object with "email", "name" and "role"'],
    [{ ...good, email: 7 }, 'email: must be a string'],
    [{ ...good, email: 'ana' }, 'email: must be an email address'],
    [{ ...good, name: undefined }, 'name: must be a string'],
    [{ ...good, name: '  ' }, 'name: must not be empty'],
    [
      { ...good, name: 'a'.repeat(101) },
      'name: must have at most 100 characters',
    ],
    [{ ...good, role: 'admin' }, 'role: must be "owner" or "editor"'],
  ])('refuses the body %j', async (body, message) => {
    const { as, store, olive } = await rig();
    const answer = await as(olive)('POST', '/api/users', body);
    expect(answer.status).toBe(400);
    expect(await answer.json()).toStrictEqual({
      error: 'invalid-body',
      message,
    });
    expect(store.users()).toHaveLength(2);
  });

  it('takes a name of 100 characters', async () => {
    const { as, olive } = await rig();
    const answer = await as(olive)('POST', '/api/users', {
      ...good,
      name: 'a'.repeat(100),
    });
    expect(answer.status).toBe(201);
  });
});

describe('PATCH /api/users/:id', () => {
  it('changes the role, which counts from the next request of an open session', async () => {
    const { as, olive, ed, log } = await rig();
    const owner = as(olive);
    const editor = as(ed);
    expect((await editor('GET', '/api/users')).status).toBe(403);
    const answer = await owner('PATCH', `/api/users/${ed.id}`, {
      role: 'owner',
    });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toStrictEqual({
      users: [{ ...ed, role: 'owner' }, olive],
    });
    expect((await editor('GET', '/api/users')).status).toBe(200);
    expect(log.info.mock.calls).toEqual([
      ["A user's role was set", { user: ed.id, role: 'owner', by: olive.id }],
    ]);
    await owner('PATCH', `/api/users/${ed.id}`, { role: 'editor' });
    const refused = await editor('GET', '/api/users');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toStrictEqual(FORBIDDEN);
  });

  it('refuses a user who is not there, and a role that is none', async () => {
    const { as, olive, ed } = await rig();
    const owner = as(olive);
    const unknown = await owner('PATCH', '/api/users/no-one', {
      role: 'editor',
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toStrictEqual(UNKNOWN);
    const invalid = await owner('PATCH', `/api/users/${ed.id}`, []);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toStrictEqual({
      error: 'invalid-body',
      message: 'Body must be a JSON object with "role"',
    });
  });
});

describe('DELETE /api/users/:id', () => {
  it('removes the user, whose open session ends at once', async () => {
    const { as, olive, ed, log } = await rig();
    const editor = as(ed);
    expect((await editor('GET', '/')).status).toBe(200);
    const answer = await as(olive)('DELETE', `/api/users/${ed.id}`);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toStrictEqual({ users: [olive] });
    expect((await editor('GET', '/api/site')).status).toBe(401);
    expect(log.info.mock.calls).toEqual([
      ['A user was removed', { user: ed.id, by: olive.id }],
    ]);
  });

  it('refuses a user who is not there', async () => {
    const { as, olive } = await rig();
    const answer = await as(olive)('DELETE', '/api/users/no-one');
    expect(answer.status).toBe(404);
    expect(await answer.json()).toStrictEqual(UNKNOWN);
  });
});

describe('the last owner', () => {
  it('can be neither removed nor made an editor', async () => {
    const { as, olive, store, log } = await rig();
    const owner = as(olive);
    for (const answer of [
      await owner('DELETE', `/api/users/${olive.id}`),
      await owner('PATCH', `/api/users/${olive.id}`, { role: 'editor' }),
    ]) {
      expect(answer.status).toBe(409);
      expect(await answer.json()).toStrictEqual(LAST_OWNER);
    }
    expect(store.owners()).toEqual([olive]);
    expect(log.info).not.toHaveBeenCalled();
  });

  it.each([
    ['DELETE', 'DELETE'],
    ['PATCH', 'PATCH'],
    ['DELETE', 'PATCH'],
  ])(
    'stays when two owners leave at once, by %s and %s',
    async (first, second) => {
      const { as, olive, ed, store } = await rig();
      store.changeRole(ed.id, 'owner');
      const leave = (user: User, method: string) =>
        as(user)(
          method,
          `/api/users/${user.id}`,
          method === 'PATCH' ? { role: 'editor' } : undefined,
        );
      const answers = await Promise.all([
        leave(olive, first),
        leave(ed, second),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(store.owners()).toHaveLength(1);
    },
  );
});

describe('the writes', () => {
  const writes = [
    [
      'POST',
      '/api/users',
      { email: 'a@example.org', name: 'A', role: 'owner' },
    ],
    ['PATCH', '/api/users/ED', { role: 'owner' }],
    ['DELETE', '/api/users/ED', undefined],
  ] as const;

  it.each(writes)(
    'refuses %s %s from another origin or another site',
    async (method, path, body) => {
      const { as, olive, ed, store } = await rig();
      const before = store.users();
      for (const headers of [
        { origin: 'http://preview.localhost:4401' },
        { 'sec-fetch-site': 'cross-site' },
      ] as Record<string, string>[]) {
        const url = path.replace('ED', ed.id);
        const answer = await as(olive)(method, url, body, headers);
        expect(answer.status).toBe(403);
      }
      expect(store.users()).toEqual(before);
    },
  );

  it.each(writes.slice(0, 2))(
    'takes no form for %s %s',
    async (method, path, body) => {
      const { as, olive, ed, store } = await rig();
      const before = store.users();
      const answer = await as(olive)(method, path.replace('ED', ed.id), body, {
        'content-type': 'text/plain',
      });
      expect(answer.status).toBe(404);
      expect(store.users()).toEqual(before);
    },
  );

  it.each(writes.slice(0, 2))(
    'refuses %s %s of someone who stopped being an owner while the body came in',
    async (method, path, body) => {
      const { app, olive, ed, store } = await rig();
      store.changeRole(ed.id, 'owner');
      const session = store.createSession(ed.id, 'link');
      let finish: () => void = () => {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          finish = () => {
            controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
            controller.close();
          };
        },
      });
      const answer = app.request(path.replace('ED', olive.id), {
        method,
        headers: {
          cookie: `__Host-cms_session=${session}`,
          'content-type': 'application/json',
        },
        body: stream,
        duplex: 'half',
      } as RequestInit);
      // The route is waiting for the body by now.
      await new Promise((resolve) => setTimeout(resolve, 20));
      store.changeRole(ed.id, 'editor');
      const before = store.users();
      finish();
      const refused = await answer;
      expect(refused.status).toBe(403);
      expect(await refused.json()).toStrictEqual(FORBIDDEN);
      expect(store.users()).toEqual(before);
    },
  );
});

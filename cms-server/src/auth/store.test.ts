import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import {
  type AuthStore,
  type AuthStoreOptions,
  openAuthStore,
  type User,
} from './store.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse('2026-03-01T00:00:00.000Z');

const roots: string[] = [];
const stores: AuthStore[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

/** A site folder that is not there yet. */
async function newFolder(): Promise<string> {
  const root = await makeTestRoot();
  roots.push(root);
  return join(root, '.cms', 'demo');
}

async function openIn(
  folder: string,
  options?: AuthStoreOptions,
): Promise<AuthStore> {
  const store = await openAuthStore(folder, options);
  stores.push(store);
  return store;
}

interface Clock {
  time: number;
}

async function newStore(): Promise<{
  store: AuthStore;
  folder: string;
  clock: Clock;
}> {
  const folder = await newFolder();
  const clock = { time: START };
  const store = await openIn(folder, { now: () => clock.time });
  return { store, folder, clock };
}

function editor(store: AuthStore, email = 'editor@example.org'): User {
  return store.createUser({ email, name: 'Ed', role: 'editor' });
}

/** The rows of a query, read by a second connection. */
function rowsOf(folder: string, sql: string): unknown[] {
  const database = new DatabaseSync(join(folder, 'auth.db'));
  try {
    return database
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }));
  } finally {
    database.close();
  }
}

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

describe('openAuthStore', () => {
  it('makes the folder and auth.db with its tables at version 1', async () => {
    const { folder } = await newStore();
    expect(rowsOf(folder, 'PRAGMA user_version')).toEqual([
      { user_version: 1 },
    ]);
    expect(
      rowsOf(
        folder,
        "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
      ),
    ).toEqual([
      { name: 'identities' },
      { name: 'sessions' },
      { name: 'sign_in_links' },
      { name: 'users' },
    ]);
  });

  it.skipIf(process.platform === 'win32')(
    'keeps auth.db to its own user, also one that was opened up',
    async () => {
      const { store, folder } = await newStore();
      const file = join(folder, 'auth.db');
      const modeOf = async () => (await stat(file)).mode & 0o777;
      expect(await modeOf()).toBe(0o600);
      store.close();
      await chmod(file, 0o644);
      await openIn(folder);
      expect(await modeOf()).toBe(0o600);
    },
  );

  it('keeps what it holds from one start to the next, and a second close does nothing', async () => {
    const { store, folder, clock } = await newStore();
    const user = editor(store);
    const sessionId = store.createSession(user.id, 'link');
    store.close();
    store.close();
    const again = await openIn(folder, { now: () => clock.time });
    expect(again.sessionUser(sessionId)).toEqual(user);
  });

  it('runs only the migrations the file has not had', async () => {
    const folder = await newFolder();
    const first = 'CREATE TABLE a (x INTEGER)';
    (await openIn(folder, { migrations: [first] })).close();
    await openIn(folder, {
      migrations: [first, 'CREATE TABLE b (x INTEGER)'],
    });
    expect(rowsOf(folder, 'PRAGMA user_version')).toEqual([
      { user_version: 2 },
    ]);
  });

  it('leaves nothing of a migration that fails, and keeps the ones before it', async () => {
    const folder = await newFolder();
    await expect(
      openAuthStore(folder, {
        migrations: [
          'CREATE TABLE a (x INTEGER)',
          'CREATE TABLE b (x INTEGER); not SQL',
        ],
      }),
    ).rejects.toThrow('syntax error');
    expect(rowsOf(folder, 'PRAGMA user_version')).toEqual([
      { user_version: 1 },
    ]);
    expect(rowsOf(folder, 'SELECT name FROM sqlite_schema')).toEqual([
      { name: 'a' },
    ]);
  });

  it('refuses a file of a newer version, naming both, and leaves it as it is', async () => {
    const folder = await newFolder();
    await mkdir(folder, { recursive: true });
    const file = join(folder, 'auth.db');
    const database = new DatabaseSync(file);
    database.exec('PRAGMA user_version = 7');
    database.close();
    const before = await readFile(file);
    await expect(openAuthStore(folder)).rejects.toThrow(
      new Error(
        `${file} has schema version 7, and this version of the CMS knows only up to 1. Start the newer version of the CMS again.`,
      ),
    );
    expect(await readFile(file)).toEqual(before);
  });

  it('rejects a file that is no database', async () => {
    const folder = await newFolder();
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'auth.db'), 'not a database '.repeat(100));
    await expect(openAuthStore(folder)).rejects.toThrow(
      'file is not a database',
    );
  });
});

describe('users', () => {
  it('gives each user an id of its own and keeps the email in lower case', async () => {
    const { store } = await newStore();
    const first = editor(store, '  Ana.Maria@Example.ORG ');
    const second = editor(store, 'bo@example.org');
    expect(first).toEqual({
      id: first.id,
      email: 'ana.maria@example.org',
      name: 'Ed',
      role: 'editor',
    });
    expect(first.id).not.toBe(second.id);
    expect(store.userByEmail('ANA.MARIA@example.org')).toEqual(first);
    expect(store.userByEmail('nobody@example.org')).toBeUndefined();
  });

  it('refuses a second user with the same email', async () => {
    const { store } = await newStore();
    editor(store);
    expect(() => editor(store, 'EDITOR@example.org')).toThrow(
      'UNIQUE constraint failed: users.email',
    );
  });

  it("ends a removed user's sessions and identities at once", async () => {
    const { store } = await newStore();
    const gone = editor(store);
    const kept = editor(store, 'kept@example.org');
    const goneSession = store.createSession(gone.id, 'link');
    const keptSession = store.createSession(kept.id, 'link');
    store.linkIdentity('https://issuer.example', 'g-1', gone.id);
    expect(store.removeUser(gone.id)).toBe(true);
    expect(store.sessionUser(goneSession)).toBeUndefined();
    expect(
      store.userByIdentity('https://issuer.example', 'g-1'),
    ).toBeUndefined();
    expect(store.sessionUser(keptSession)).toEqual(kept);
    expect(store.removeUser(gone.id)).toBe(false);
  });

  it('finds a user by issuer and subject together', async () => {
    const { store } = await newStore();
    const user = editor(store);
    store.linkIdentity('https://one.example', 'abc', user.id);
    expect(store.userByIdentity('https://one.example', 'abc')).toEqual(user);
    expect(store.userByIdentity('https://two.example', 'abc')).toBeUndefined();
    expect(store.userByIdentity('https://one.example', 'abd')).toBeUndefined();
  });

  it('links an identity to one user only, and only to a user that is there', async () => {
    const { store } = await newStore();
    const user = editor(store);
    store.linkIdentity('https://one.example', 'abc', user.id);
    expect(() =>
      store.linkIdentity('https://one.example', 'abc', user.id),
    ).toThrow('UNIQUE constraint failed');
    expect(() =>
      store.linkIdentity('https://one.example', 'x', 'no-one'),
    ).toThrow('FOREIGN KEY constraint failed');
  });
});

describe('sessions', () => {
  it('keeps only the SHA-256 of a session id of 256 random bits', async () => {
    const { store, folder } = await newStore();
    const user = editor(store);
    const first = store.createSession(user.id, 'link');
    const second = store.createSession(user.id, 'link');
    expect(first).toMatch(/^[\w-]{43}$/);
    expect(second).not.toBe(first);
    expect(
      rowsOf(folder, 'SELECT token_hash FROM sessions ORDER BY rowid'),
    ).toEqual([{ token_hash: sha256(first) }, { token_hash: sha256(second) }]);
    store.close();
    const file = await readFile(join(folder, 'auth.db'));
    expect(file.includes(first)).toBe(false);
  });

  it('keeps how the user signed in', async () => {
    const { store, folder } = await newStore();
    const user = editor(store);
    store.createSession(user.id, 'link');
    store.createSession(user.id, 'oidc');
    expect(
      rowsOf(folder, 'SELECT method FROM sessions ORDER BY rowid'),
    ).toEqual([{ method: 'link' }, { method: 'oidc' }]);
  });

  it('opens nothing for a made-up id or the hash of a real one', async () => {
    const { store } = await newStore();
    const sessionId = store.createSession(editor(store).id, 'link');
    expect(store.sessionUser('made-up')).toBeUndefined();
    expect(store.sessionUser('')).toBeUndefined();
    expect(store.sessionUser(sha256(sessionId))).toBeUndefined();
  });

  it('refuses a session for a user that is not there', async () => {
    const { store } = await newStore();
    expect(() => store.createSession('no-one', 'link')).toThrow(
      'FOREIGN KEY constraint failed',
    );
  });

  it.each([
    ['just before 8 idle hours', 8 * HOUR - 1, true],
    ['at 8 idle hours', 8 * HOUR, false],
  ])('ends after 8 hours without use: %s', async (_name, later, open) => {
    const { store, clock } = await newStore();
    const user = editor(store);
    const sessionId = store.createSession(user.id, 'link');
    clock.time += later;
    expect(store.sessionUser(sessionId)).toEqual(open ? user : undefined);
  });

  it('starts the 8 hours again at each use', async () => {
    const { store, clock } = await newStore();
    const user = editor(store);
    const sessionId = store.createSession(user.id, 'link');
    for (let use = 0; use < 3; use++) {
      clock.time += 7 * HOUR;
      expect(store.sessionUser(sessionId)).toEqual(user);
    }
  });

  it('does not count a call with use false', async () => {
    const { store, clock } = await newStore();
    const user = editor(store);
    const sessionId = store.createSession(user.id, 'link');
    clock.time += 7 * HOUR;
    expect(store.sessionUser(sessionId, { use: false })).toEqual(user);
    clock.time += HOUR;
    expect(store.sessionUser(sessionId)).toBeUndefined();
  });

  it.each([
    ['sooner than 5 minutes after', 5 * MINUTE - 1, 0],
    ['5 minutes after', 5 * MINUTE, 5 * MINUTE],
  ])(
    'writes the time of use only 5 minutes after the last one: %s',
    async (_name, later, written) => {
      const { store, folder, clock } = await newStore();
      const sessionId = store.createSession(editor(store).id, 'link');
      clock.time += later;
      store.sessionUser(sessionId);
      expect(rowsOf(folder, 'SELECT used_at FROM sessions')).toEqual([
        { used_at: START + written },
      ]);
    },
  );

  it.each([
    ['just before 14 days', 14 * DAY - 1, true],
    ['at 14 days', 14 * DAY, false],
  ])('ends 14 days after it began, used or not: %s', async (_n, age, open) => {
    const { store, clock } = await newStore();
    const user = editor(store);
    const sessionId = store.createSession(user.id, 'link');
    while (clock.time + 7 * HOUR < START + age) {
      clock.time += 7 * HOUR;
      store.sessionUser(sessionId);
    }
    clock.time = START + age;
    expect(store.sessionUser(sessionId)).toEqual(open ? user : undefined);
  });

  it('clears ended sessions when a new one begins', async () => {
    const { store, folder, clock } = await newStore();
    const user = editor(store);
    store.createSession(user.id, 'link');
    clock.time += HOUR;
    const live = store.createSession(user.id, 'link');
    clock.time = START + 8 * HOUR;
    const newest = store.createSession(user.id, 'link');
    expect(
      rowsOf(folder, 'SELECT token_hash FROM sessions ORDER BY rowid'),
    ).toEqual([{ token_hash: sha256(live) }, { token_hash: sha256(newest) }]);
  });

  it('ends one session, or all of one user', async () => {
    const { store } = await newStore();
    const user = editor(store);
    const other = editor(store, 'other@example.org');
    const first = store.createSession(user.id, 'link');
    const second = store.createSession(user.id, 'link');
    const third = store.createSession(user.id, 'link');
    const others = store.createSession(other.id, 'link');
    store.endSession(first);
    expect(store.sessionUser(first)).toBeUndefined();
    expect(store.sessionUser(second)).toEqual(user);
    store.endSessionsOf(user.id);
    expect(store.sessionUser(second)).toBeUndefined();
    expect(store.sessionUser(third)).toBeUndefined();
    expect(store.sessionUser(others)).toEqual(other);
  });

  it('uses the real time by default', async () => {
    const folder = await newFolder();
    const store = await openIn(folder);
    const before = Date.now();
    store.createSession(editor(store).id, 'link');
    const [row] = rowsOf(folder, 'SELECT created_at FROM sessions') as {
      created_at: number;
    }[];
    expect(row?.created_at).toBeGreaterThanOrEqual(before);
    expect(row?.created_at).toBeLessThanOrEqual(Date.now());
  });
});

describe('sign-in links', () => {
  it.each(['setup', 'emergency'] as const)(
    'uses a %s link once',
    async (purpose) => {
      const { store } = await newStore();
      const token = store.createSignInLink(purpose);
      expect(store.useSignInLink(token, purpose)).toBe(true);
      expect(store.useSignInLink(token, purpose)).toBe(false);
    },
  );

  it('keeps only the SHA-256 of the token', async () => {
    const { store, folder } = await newStore();
    const token = store.createSignInLink('setup');
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(
      rowsOf(folder, 'SELECT token_hash, purpose FROM sign_in_links'),
    ).toEqual([{ token_hash: sha256(token), purpose: 'setup' }]);
  });

  it('opens nothing for a made-up token or the hash of a real one, and keeps the link', async () => {
    const { store } = await newStore();
    const token = store.createSignInLink('setup');
    expect(store.useSignInLink('made-up', 'setup')).toBe(false);
    expect(store.useSignInLink('', 'setup')).toBe(false);
    expect(store.useSignInLink(sha256(token), 'setup')).toBe(false);
    expect(store.useSignInLink(token, 'setup')).toBe(true);
  });

  it('does not take a link for the other purpose, and keeps it', async () => {
    const { store } = await newStore();
    const setup = store.createSignInLink('setup');
    const emergency = store.createSignInLink('emergency');
    expect(store.useSignInLink(setup, 'emergency')).toBe(false);
    expect(store.useSignInLink(emergency, 'setup')).toBe(false);
    expect(store.useSignInLink(setup, 'setup')).toBe(true);
    expect(store.useSignInLink(emergency, 'emergency')).toBe(true);
  });

  it('ends the earlier link of the same purpose with a new one', async () => {
    const { store } = await newStore();
    const other = store.createSignInLink('emergency');
    const first = store.createSignInLink('setup');
    const second = store.createSignInLink('setup');
    expect(store.useSignInLink(first, 'setup')).toBe(false);
    expect(store.useSignInLink(second, 'setup')).toBe(true);
    expect(store.useSignInLink(other, 'emergency')).toBe(true);
  });

  it.each([
    ['setup', 'just before 24 hours', DAY - 1, true],
    ['setup', 'at 24 hours', DAY, false],
    ['emergency', 'just before 15 minutes', 15 * MINUTE - 1, true],
    ['emergency', 'at 15 minutes', 15 * MINUTE, false],
  ] as const)(
    'ends a %s link in time: %s',
    async (purpose, _n, later, good) => {
      const { store, clock } = await newStore();
      const token = store.createSignInLink(purpose);
      clock.time += later;
      expect(store.useSignInLink(token, purpose)).toBe(good);
    },
  );
});

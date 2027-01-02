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

function owner(store: AuthStore, email = 'owner@example.org'): User {
  return store.createUser({ email, name: 'Olive', role: 'owner' });
}

/** Runs a statement through a second connection. */
function runIn(folder: string, sql: string, ...values: string[]): void {
  const database = new DatabaseSync(join(folder, 'auth.db'));
  try {
    database.prepare(sql).run(...values);
  } finally {
    database.close();
  }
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
  it('makes the folder and auth.db with its tables at version 2', async () => {
    const { folder } = await newStore();
    expect(rowsOf(folder, 'PRAGMA user_version')).toEqual([
      { user_version: 2 },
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
        `${file} has schema version 7, and this version of the CMS knows only up to 2. Start the newer version of the CMS again.`,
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

  it('lists the owners by email, and changes an email', async () => {
    const { store } = await newStore();
    expect(store.owners()).toEqual([]);
    editor(store);
    const second = owner(store, 'b@example.org');
    const first = owner(store, 'a@example.org');
    expect(store.owners()).toEqual([first, second]);
    store.changeEmail(first.id, ' C@Example.org');
    expect(store.owners()).toEqual([
      second,
      { ...first, email: 'c@example.org' },
    ]);
  });

  it("drops a user's identities and sessions with their email, all or nothing", async () => {
    const { store } = await newStore();
    const first = owner(store, 'a@example.org');
    const second = owner(store, 'b@example.org');
    for (const user of [first, second])
      store.linkIdentity('https://one.example', user.email, user.id);
    const firstSession = store.createSession(first.id, 'oidc');
    const secondSession = store.createSession(second.id, 'oidc');
    expect(() => store.changeEmail(first.id, second.email)).toThrow(
      'UNIQUE constraint failed: users.email',
    );
    expect(store.sessionUser(firstSession)).toEqual(first);
    expect(store.userByIdentity('https://one.example', first.email)).toEqual(
      first,
    );
    store.changeEmail(first.id, 'c@example.org');
    expect(store.sessionUser(firstSession)).toBeUndefined();
    expect(
      store.userByIdentity('https://one.example', first.email),
    ).toBeUndefined();
    expect(store.sessionUser(secondSession)).toEqual(second);
    expect(store.userByIdentity('https://one.example', second.email)).toEqual(
      second,
    );
  });

  it("ends a removed user's sessions and identities at once", async () => {
    const { store } = await newStore();
    const gone = editor(store);
    const kept = editor(store, 'kept@example.org');
    const goneSession = store.createSession(gone.id, 'link');
    const keptSession = store.createSession(kept.id, 'link');
    store.linkIdentity('https://issuer.example', 'g-1', gone.id);
    expect(store.removeUser(gone.id)).toBe('removed');
    expect(store.sessionUser(goneSession)).toBeUndefined();
    expect(
      store.userByIdentity('https://issuer.example', 'g-1'),
    ).toBeUndefined();
    expect(store.sessionUser(keptSession)).toEqual(kept);
    expect(store.removeUser(gone.id)).toBe('no-such-user');
  });

  it('refuses to remove the last owner, who keeps their session', async () => {
    const { store } = await newStore();
    const first = owner(store);
    const second = owner(store, 'second@example.org');
    const sessionId = store.createSession(second.id, 'link');
    expect(store.removeUser(first.id)).toBe('removed');
    expect(store.removeUser(second.id)).toBe('last-owner');
    expect(store.userByEmail(second.email)).toEqual(second);
    expect(store.sessionUser(sessionId)).toEqual(second);
    expect(store.removeUser('no-one')).toBe('no-such-user');
  });

  it('lists everyone by email', async () => {
    const { store } = await newStore();
    expect(store.users()).toEqual([]);
    const second = owner(store);
    const first = editor(store);
    expect(store.users()).toEqual([first, second]);
  });

  it('changes a role, and the open session has it at its next use', async () => {
    const { store } = await newStore();
    const first = owner(store);
    const user = editor(store);
    const sessionId = store.createSession(user.id, 'link');
    expect(store.changeRole(user.id, 'owner')).toBe('done');
    expect(store.sessionUser(sessionId)).toEqual({ ...user, role: 'owner' });
    expect(store.changeRole(user.id, 'editor')).toBe('done');
    expect(store.sessionUser(sessionId)).toEqual(user);
    // Nobody else changed.
    expect(store.users()).toEqual([user, first]);
  });

  it('refuses to make the last owner an editor', async () => {
    const { store } = await newStore();
    const first = owner(store);
    const second = owner(store, 'second@example.org');
    editor(store);
    expect(store.changeRole(first.id, 'editor')).toBe('done');
    expect(store.changeRole(second.id, 'editor')).toBe('last-owner');
    expect(store.owners()).toEqual([second]);
    expect(store.changeRole(second.id, 'owner')).toBe('done');
    expect(store.changeRole('no-one', 'editor')).toBe('no-such-user');
  });

  it('removes an editor, also when there is one owner or none', async () => {
    const { store } = await newStore();
    expect(store.removeUser(editor(store).id)).toBe('removed');
    owner(store);
    expect(store.removeUser(editor(store).id)).toBe('removed');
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

describe('signInWithProvider', () => {
  const account = (subject: string, email: string, issuer = 'one') => ({
    issuer: `https://${issuer}.example`,
    subject,
    email,
    name: '',
    emailIsCertain: true,
  });

  it('links an email that is not certain only to the user who is signed in', async () => {
    const { store } = await newStore();
    const user = editor(store);
    const other = editor(store, 'other@example.org');
    const mine = { ...account('s', user.email), emailIsCertain: false };
    for (const signedInAs of [undefined, other.id])
      expect(store.signInWithProvider(mine, { signedInAs })).toEqual({
        kind: 'uncertain-email',
        user,
      });
    expect(store.issuersOf(user.id)).toEqual([]);
    expect(store.signInWithProvider(mine, { signedInAs: user.id }).kind).toBe(
      'linked',
    );
    expect(store.signInWithProvider(mine)).toEqual({ kind: 'known', user });
    expect(store.issuersOf(user.id)).toEqual(['https://one.example']);
    expect(store.issuersOf(other.id)).toEqual([]);
  });

  it('gives a user without a name the one of the first account, and replaces no name', async () => {
    const { store } = await newStore();
    const nameless = store.createUser({
      email: 'new@example.org',
      name: '',
      role: 'editor',
    });
    // An account that is refused gives nothing.
    store.signInWithProvider({
      ...account('s', nameless.email),
      name: 'Mallory',
      emailIsCertain: false,
    });
    expect(store.userByEmail(nameless.email)).toEqual(nameless);
    const named = { ...nameless, name: 'Ana Torres' };
    expect(
      store.signInWithProvider({
        ...account('s', nameless.email),
        name: 'Ana Torres',
      }),
    ).toEqual({ kind: 'linked', user: named });
    store.signInWithProvider({
      ...account('t', nameless.email, 'two'),
      name: 'Another',
    });
    expect(store.userByEmail(nameless.email)).toEqual(named);
    const olive = owner(store);
    expect(
      store.signInWithProvider({
        ...account('o', olive.email),
        name: 'O. Torres',
      }),
    ).toEqual({ kind: 'linked', user: olive });
    expect(store.userByEmail(olive.email)).toEqual(olive);
  });

  it('links an account by its email once, and then knows it without', async () => {
    const { store } = await newStore();
    const user = editor(store);
    expect(
      store.signInWithProvider(account('s', 'Editor@Example.org')),
    ).toEqual({ kind: 'linked', user });
    expect(store.signInWithProvider(account('s', 'x@example.org'))).toEqual({
      kind: 'known',
      user,
    });
  });

  it('knows nobody by an email that no user has', async () => {
    const { store } = await newStore();
    editor(store);
    expect(store.signInWithProvider(account('s', 'x@example.org'))).toEqual({
      kind: 'unknown-email',
    });
    expect(store.userByEmail('x@example.org')).toBeUndefined();
  });

  it('links one account of each issuer to a user, and no second one', async () => {
    const { store } = await newStore();
    const user = editor(store);
    const other = editor(store, 'other@example.org');
    expect(store.signInWithProvider(account('s', user.email)).kind).toBe(
      'linked',
    );
    expect(store.signInWithProvider(account('t', user.email))).toEqual({
      kind: 'other-account',
      user,
    });
    expect(store.userByIdentity('https://one.example', 't')).toBeUndefined();
    expect(store.signInWithProvider(account('t', user.email, 'two'))).toEqual({
      kind: 'linked',
      user,
    });
    expect(store.signInWithProvider(account('t', other.email))).toEqual({
      kind: 'linked',
      user: other,
    });
  });

  it('lets a known account in while another connection holds the file', async () => {
    const { store, folder } = await newStore();
    const user = editor(store);
    store.linkIdentity('https://one.example', 's', user.id);
    const holder = new DatabaseSync(join(folder, 'auth.db'));
    try {
      holder.exec('BEGIN IMMEDIATE');
      expect(store.signInWithProvider(account('s', user.email)).kind).toBe(
        'known',
      );
      expect(store.signInWithProvider(account('x', 'x@b.co')).kind).toBe(
        'unknown-email',
      );
    } finally {
      holder.close();
    }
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

  it('gives the user while another connection holds the write lock, and writes the use later', async () => {
    const folder = await newFolder();
    const clock = { time: START };
    const store = await openIn(folder, { now: () => clock.time, busyMs: 20 });
    const user = editor(store);
    const sessionId = store.createSession(user.id, 'link');
    const usedAt = (): unknown[] =>
      rowsOf(folder, 'SELECT used_at FROM sessions');
    clock.time += HOUR;
    const other = new DatabaseSync(join(folder, 'auth.db'));
    try {
      other.exec('BEGIN IMMEDIATE');
      expect(store.sessionUser(sessionId)).toEqual(user);
      expect(usedAt()).toEqual([{ used_at: START }]);
    } finally {
      other.close();
    }
    expect(store.sessionUser(sessionId)).toEqual(user);
    expect(usedAt()).toEqual([{ used_at: START + HOUR }]);
  });

  it('does not wait for the file to write the use, and still waits for other writes', async () => {
    const folder = await newFolder();
    const clock = { time: START };
    const store = await openIn(folder, { now: () => clock.time, busyMs: 400 });
    const user = editor(store);
    const sessionId = store.createSession(user.id, 'link');
    clock.time += HOUR;
    const other = new DatabaseSync(join(folder, 'auth.db'));
    const took = (work: () => unknown): number => {
      const begin = performance.now();
      work();
      return performance.now() - begin;
    };
    try {
      other.exec('BEGIN IMMEDIATE');
      expect(took(() => store.sessionUser(sessionId))).toBeLessThan(200);
      expect(
        took(() =>
          expect(() => store.endSession(sessionId)).toThrow(
            'database is locked',
          ),
        ),
      ).toBeGreaterThan(300);
    } finally {
      other.close();
    }
  });

  it('throws when the session cannot be read', async () => {
    const folder = await newFolder();
    const store = await openIn(folder, { busyMs: 20 });
    const sessionId = store.createSession(editor(store).id, 'link');
    const other = new DatabaseSync(join(folder, 'auth.db'));
    try {
      other.exec('BEGIN EXCLUSIVE');
      expect(() => store.sessionUser(sessionId)).toThrow('database is locked');
    } finally {
      other.close();
    }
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

/** The token of a setup link that the store did make. */
function setupLink(store: AuthStore): string {
  const token = store.createSetupLink();
  if (token === undefined) throw new Error('no link');
  return token;
}

const OLIVE = { email: ' Olive@Example.org', name: 'Olive' };

describe('setup links', () => {
  it('makes the first owner once, and a look does not use the link up', async () => {
    const { store } = await newStore();
    const token = setupLink(store);
    expect(store.setupLinkWorks(token)).toBe(true);
    expect(store.setupLinkWorks(token)).toBe(true);
    const user = store.createFirstOwner(token, OLIVE);
    expect(user).toEqual({
      id: user?.id,
      email: 'olive@example.org',
      name: 'Olive',
      role: 'owner',
    });
    expect(store.setupLinkWorks(token)).toBe(false);
    expect(
      store.createFirstOwner(token, { email: 'b@example.org', name: 'B' }),
    ).toBeUndefined();
    expect(store.owners()).toEqual([user]);
  });

  it('keeps only the SHA-256 of the token, and names no user', async () => {
    const { store, folder } = await newStore();
    const token = setupLink(store);
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(
      rowsOf(folder, 'SELECT token_hash, purpose, user_id FROM sign_in_links'),
    ).toEqual([{ token_hash: sha256(token), purpose: 'setup', user_id: null }]);
  });

  it('opens nothing for a made-up token or the hash of a real one, and keeps the link', async () => {
    const { store } = await newStore();
    const token = setupLink(store);
    for (const wrong of ['made-up', '', sha256(token)]) {
      expect(store.setupLinkWorks(wrong)).toBe(false);
      expect(store.createFirstOwner(wrong, OLIVE)).toBeUndefined();
    }
    expect(store.owners()).toEqual([]);
    expect(store.setupLinkWorks(token)).toBe(true);
  });

  it('ends the earlier link with a new one', async () => {
    const { store } = await newStore();
    const first = setupLink(store);
    const second = setupLink(store);
    expect(store.setupLinkWorks(first)).toBe(false);
    expect(store.setupLinkWorks(second)).toBe(true);
  });

  it('is not made once there is an owner; an editor does not count', async () => {
    const { store, folder } = await newStore();
    editor(store);
    expect(store.createSetupLink()).toBeDefined();
    owner(store);
    const before = rowsOf(folder, 'SELECT * FROM sign_in_links');
    expect(store.createSetupLink()).toBeUndefined();
    expect(rowsOf(folder, 'SELECT * FROM sign_in_links')).toEqual(before);
  });

  it('makes no second owner, and the store goes on working', async () => {
    const { store, folder } = await newStore();
    const token = setupLink(store);
    const first = owner(store);
    expect(store.createFirstOwner(token, OLIVE)).toBeUndefined();
    expect(rowsOf(folder, 'SELECT purpose FROM sign_in_links')).toEqual([
      { purpose: 'setup' },
    ]);
    expect(store.owners()).toEqual([first]);
    expect(editor(store).role).toBe('editor');
  });

  it('stays good when the owner is refused after the link was used, and the next call works', async () => {
    const { store } = await newStore();
    editor(store, 'taken@example.org');
    const token = setupLink(store);
    expect(() =>
      store.createFirstOwner(token, { email: 'taken@example.org', name: 'T' }),
    ).toThrow('UNIQUE constraint failed: users.email');
    expect(store.setupLinkWorks(token)).toBe(true);
    expect(store.createFirstOwner(token, OLIVE)?.role).toBe('owner');
  });

  it.each([
    ['just before 24 hours', DAY - 1, true],
    ['at 24 hours', DAY, false],
  ])('works for 24 hours: %s', async (_name, later, good) => {
    const { store, clock } = await newStore();
    const token = setupLink(store);
    clock.time += later;
    expect(store.setupLinkWorks(token)).toBe(good);
    expect(store.createFirstOwner(token, OLIVE)?.role).toBe(
      good ? 'owner' : undefined,
    );
  });
});

describe('emergency links', () => {
  /** The token of a link that the store did make. */
  function linkFor(store: AuthStore, user: User): string {
    const token = store.createEmergencyLink(user.id);
    if (token === undefined) throw new Error('no link');
    return token;
  }

  it('signs in the owner it names, once', async () => {
    const { store } = await newStore();
    owner(store);
    const named = owner(store, 'second@example.org');
    const token = linkFor(store, named);
    expect(store.emergencyLinkOwner(token)).toEqual(named);
    expect(store.useEmergencyLink(token)).toEqual(named);
    expect(store.emergencyLinkOwner(token)).toBeUndefined();
    expect(store.useEmergencyLink(token)).toBeUndefined();
  });

  it('keeps only the SHA-256 of a token of 256 random bits', async () => {
    const { store, folder } = await newStore();
    const user = owner(store);
    const token = linkFor(store, user);
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(
      rowsOf(folder, 'SELECT token_hash, purpose, user_id FROM sign_in_links'),
    ).toEqual([
      { token_hash: sha256(token), purpose: 'emergency', user_id: user.id },
    ]);
  });

  it('is not made for an editor or an unknown user, and the live link stays', async () => {
    const { store } = await newStore();
    const user = owner(store);
    const token = linkFor(store, user);
    expect(store.createEmergencyLink(editor(store).id)).toBeUndefined();
    expect(store.createEmergencyLink('no-one')).toBeUndefined();
    expect(store.useEmergencyLink(token)).toEqual(user);
  });

  it('gives nothing once its user is no longer an owner', async () => {
    const { store, folder } = await newStore();
    const user = owner(store);
    const token = linkFor(store, user);
    runIn(folder, "UPDATE users SET role = 'editor' WHERE id = ?", user.id);
    expect(store.useEmergencyLink(token)).toBeUndefined();
  });

  it('goes with its user', async () => {
    const { store, folder } = await newStore();
    owner(store);
    const named = owner(store, 'second@example.org');
    const token = linkFor(store, named);
    expect(store.removeUser(named.id)).toBe('removed');
    expect(rowsOf(folder, 'SELECT purpose FROM sign_in_links')).toEqual([]);
    expect(store.useEmergencyLink(token)).toBeUndefined();
  });

  it('is one for the site: a new one ends the earlier one, whoever it named', async () => {
    const { store } = await newStore();
    const first = owner(store);
    const second = owner(store, 'second@example.org');
    const earlier = linkFor(store, first);
    const later = linkFor(store, second);
    expect(store.useEmergencyLink(earlier)).toBeUndefined();
    expect(store.useEmergencyLink(later)).toEqual(second);
  });

  it('is not a setup link, and a setup link is not one', async () => {
    const { store } = await newStore();
    const setup = setupLink(store);
    const user = owner(store);
    const emergency = linkFor(store, user);
    expect(store.useEmergencyLink(setup)).toBeUndefined();
    expect(store.setupLinkWorks(emergency)).toBe(false);
    expect(store.setupLinkWorks(setup)).toBe(true);
    expect(store.useEmergencyLink(emergency)).toEqual(user);
  });

  it.each([
    ['just before 15 minutes', 15 * MINUTE - 1, true],
    ['at 15 minutes', 15 * MINUTE, false],
  ])('works for 15 minutes: %s', async (_name, later, good) => {
    const { store, clock } = await newStore();
    const user = owner(store);
    const token = linkFor(store, user);
    clock.time += later;
    expect(store.useEmergencyLink(token)).toEqual(good ? user : undefined);
  });

  it.each([
    ['an emergency link with no user', 'emergency', false],
    ['a setup link with a user', 'setup', true],
  ])('is refused by the file itself: %s', async (_name, purpose, named) => {
    const { store, folder } = await newStore();
    const user = owner(store);
    const userId = named ? `'${user.id}'` : 'NULL';
    expect(() =>
      runIn(
        folder,
        `INSERT INTO sign_in_links (token_hash, purpose, user_id, expires_at) VALUES ('h', ?, ${userId}, 1)`,
        purpose,
      ),
    ).toThrow('CHECK constraint failed');
  });
});

describe('an invite link', () => {
  function linkFor(store: AuthStore, user: User): string {
    const token = store.createInviteLink(user.id);
    if (token === undefined) throw new Error('no link');
    return token;
  }
  /** An account whose email may have changed hands. */
  const uncertain = (user: User, subject = 's') => ({
    issuer: 'https://one.example',
    subject,
    email: user.email,
    name: '',
    emailIsCertain: false,
  });

  it('lets the account with the email be linked, and is used up by that', async () => {
    const { store, folder } = await newStore();
    const user = editor(store);
    const inviteToken = linkFor(store, user);
    const { kind } = store.signInWithProvider(uncertain(user), { inviteToken });
    expect(kind).toBe('linked');
    expect(store.inviteLinkWorks(inviteToken)).toBe(false);
    expect(rowsOf(folder, 'SELECT * FROM sign_in_links')).toEqual([]);
  });

  it('is good for its own user only, and a refused account leaves it good', async () => {
    const { store } = await newStore();
    const user = editor(store);
    const other = editor(store, 'other@example.org');
    const inviteToken = linkFor(store, user);
    expect(store.signInWithProvider(uncertain(other), { inviteToken })).toEqual(
      { kind: 'uncertain-email', user: other },
    );
    expect(
      store.signInWithProvider(
        { ...uncertain(user), email: 'x@example.org' },
        { inviteToken },
      ).kind,
    ).toBe('unknown-email');
    expect(store.inviteLinkWorks(inviteToken)).toBe(true);
    expect(store.issuersOf(other.id)).toEqual([]);
  });

  it('stays good when the account could not be linked', async () => {
    const { store, folder } = await newStore();
    const user = editor(store);
    const inviteToken = linkFor(store, user);
    runIn(
      folder,
      "CREATE TRIGGER refuse BEFORE DELETE ON sign_in_links BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    expect(() =>
      store.signInWithProvider(uncertain(user), { inviteToken }),
    ).toThrow('refused');
    expect(store.issuersOf(user.id)).toEqual([]);
    expect(store.inviteLinkWorks(inviteToken)).toBe(true);
  });

  it('is used up too when the account needed no link', async () => {
    const { store } = await newStore();
    const user = editor(store);
    const other = editor(store, 'other@example.org');
    const token = linkFor(store, user);
    const others = linkFor(store, other);
    store.signInWithProvider({ ...uncertain(user), emailIsCertain: true });
    expect(store.inviteLinkWorks(token)).toBe(false);
    expect(store.inviteLinkWorks(others)).toBe(true);
  });

  it('keeps only the SHA-256 of a token of 256 random bits', async () => {
    const { store, folder } = await newStore();
    const user = editor(store);
    const token = linkFor(store, user);
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(
      rowsOf(folder, 'SELECT token_hash, purpose, user_id FROM sign_in_links'),
    ).toEqual([
      { token_hash: sha256(token), purpose: 'invite', user_id: user.id },
    ]);
    store.close();
    const file = await readFile(join(folder, 'auth.db'));
    expect(file.includes(token)).toBe(false);
  });

  it('ends the earlier one of the same user, and no other link', async () => {
    const { store } = await newStore();
    const olive = owner(store);
    const user = editor(store);
    const emergency = store.createEmergencyLink(olive.id) ?? '';
    const others = linkFor(store, olive);
    const first = linkFor(store, user);
    const second = linkFor(store, user);
    expect(store.inviteLinkWorks(first)).toBe(false);
    expect(store.inviteLinkWorks(second)).toBe(true);
    expect(store.inviteLinkWorks(others)).toBe(true);
    expect(store.emergencyLinkOwner(emergency)).toEqual(olive);
  });

  it('opens nothing else, also for an owner, and no other link is an invite', async () => {
    const { store } = await newStore();
    const setup = store.createSetupLink() ?? '';
    const olive = owner(store);
    const emergency = store.createEmergencyLink(olive.id) ?? '';
    const invite = linkFor(store, olive);
    expect(store.emergencyLinkOwner(invite)).toBeUndefined();
    expect(store.useEmergencyLink(invite)).toBeUndefined();
    expect(store.setupLinkWorks(invite)).toBe(false);
    for (const other of [setup, emergency, '', 'made-up', sha256(invite)])
      expect(store.inviteLinkWorks(other)).toBe(false);
    expect(store.inviteLinkWorks(invite)).toBe(true);
  });

  it.each([
    ['just before 7 days', 7 * DAY - 1, true],
    ['at 7 days', 7 * DAY, false],
  ])('works for 7 days: %s', async (_name, later, good) => {
    const { store, clock } = await newStore();
    const user = editor(store);
    const inviteToken = linkFor(store, user);
    clock.time += later;
    expect(store.inviteLinkWorks(inviteToken)).toBe(good);
    expect(
      store.signInWithProvider(uncertain(user), { inviteToken }).kind,
    ).toBe(good ? 'linked' : 'uncertain-email');
  });

  it('goes with its user and with their email, and is made for nobody else', async () => {
    const { store } = await newStore();
    const gone = linkFor(store, editor(store));
    store.removeUser(store.userByEmail('editor@example.org')?.id ?? '');
    expect(store.inviteLinkWorks(gone)).toBe(false);
    const user = editor(store);
    const before = linkFor(store, user);
    store.changeEmail(user.id, 'new@example.org');
    expect(store.inviteLinkWorks(before)).toBe(false);
    expect(store.createInviteLink('no-one')).toBeUndefined();
  });

  it('keeps the links of a file that an earlier version wrote', async () => {
    const { store, folder, clock } = await newStore();
    const olive = owner(store);
    const token = store.createEmergencyLink(olive.id) ?? '';
    store.close();
    // The table and the version as they were before invite links.
    const database = new DatabaseSync(join(folder, 'auth.db'));
    database.exec(`
      CREATE TABLE before_links (
        token_hash TEXT PRIMARY KEY,
        purpose TEXT NOT NULL UNIQUE CHECK (purpose IN ('setup', 'emergency')),
        user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        CHECK ((purpose = 'emergency') = (user_id IS NOT NULL))
      ) STRICT;
      INSERT INTO before_links SELECT * FROM sign_in_links;
      DROP TABLE sign_in_links;
      ALTER TABLE before_links RENAME TO sign_in_links;
      PRAGMA user_version = 1;
    `);
    database.close();
    const again = await openIn(folder, { now: () => clock.time });
    expect(again.emergencyLinkOwner(token)).toEqual(olive);
    expect(again.inviteLinkWorks(linkFor(again, olive))).toBe(true);
  });
});

// The accounts of one site and who is signed in: `.cms/<site>/auth.db`, a SQLite file on the server. It holds no
// session id and no link token, only their SHA-256, so a copy of the file opens no session.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

/** The name of the file in the site's folder. */
export const AUTH_FILE = 'auth.db';
// The owner only. Windows ignores the mode, so only POSIX systems enforce it. SQLite gives its journal the same.
const FILE_MODE = 0o600;
// A command run beside the server opens the file too: a write waits this long for the other one.
const BUSY_MS = 5_000;
const TOKEN_BYTES = 32;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const IDLE_MS = 8 * HOUR_MS;
const ABSOLUTE_MS = 14 * 24 * HOUR_MS;
// The time of last use is written at most this often, so that not every request writes the file.
const USE_WRITE_MS = 5 * MINUTE_MS;
const SETUP_LINK_MS = 24 * HOUR_MS;
const EMERGENCY_LINK_MS = 15 * MINUTE_MS;
const INVITE_LINK_MS = 7 * 24 * HOUR_MS;

/**
 * One SQL script per schema version, in order. A released one never changes: a new version is a new entry.
 * `user_version` counts the ones the file has had.
 */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'editor'))
  ) STRICT;
  CREATE TABLE identities (
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (issuer, subject)
  ) STRICT;
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    method TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    used_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE sign_in_links (
    token_hash TEXT PRIMARY KEY,
    purpose TEXT NOT NULL UNIQUE CHECK (purpose IN ('setup', 'emergency')),
    user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    CHECK ((purpose = 'emergency') = (user_id IS NOT NULL))
  ) STRICT;
  `,
  // An invite link for each user, beside the one setup link and the one emergency link.
  `
  ALTER TABLE sign_in_links RENAME TO earlier_links;
  CREATE TABLE sign_in_links (
    token_hash TEXT PRIMARY KEY,
    purpose TEXT NOT NULL CHECK (purpose IN ('setup', 'emergency', 'invite')),
    user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    CHECK ((purpose = 'setup') = (user_id IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX one_link ON sign_in_links (purpose) WHERE purpose <> 'invite';
  CREATE UNIQUE INDEX one_invite ON sign_in_links (user_id) WHERE purpose = 'invite';
  INSERT INTO sign_in_links SELECT token_hash, purpose, user_id, expires_at FROM earlier_links;
  DROP TABLE earlier_links;
  `,
];

const UserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.enum(['owner', 'editor']),
});
const SessionSchema = UserSchema.extend({ used_at: z.number() });
const IssuerSchema = z.object({ issuer: z.string() });
const InviteSchema = z.object({ user_id: z.string() });
const VersionSchema = z.object({ user_version: z.number() });

export type User = Readonly<z.infer<typeof UserSchema>>;

interface NewUser {
  readonly email: string;
  readonly name: string;
  readonly role: User['role'];
}

/** How someone signed in. It is kept for the log: nothing is decided by it. */
export type SignInMethod = 'link' | 'oidc';

/** An account of a sign-in provider whose email the provider has checked. */
export interface ProviderAccount {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  /** What the provider calls the person. Empty when it says nothing. */
  readonly name: string;
  /** Whether the email is still this person's for certain. False when the address may have changed hands since. */
  readonly emailIsCertain: boolean;
}

/** `other-account`: the user with this email already signs in with another account of the same provider. */
type ProviderSignIn =
  | { readonly kind: 'known' | 'linked'; readonly user: User }
  | { readonly kind: 'unknown-email' }
  | { readonly kind: 'other-account'; readonly user: User }
  /** The email is a user's, but it is not certain that it is still this person's. */
  | { readonly kind: 'uncertain-email'; readonly user: User };

/** `owner` is a role, which several users may have. The last one cannot be removed. */
type Removal = 'removed' | 'no-such-user' | 'last-owner';
type RoleChange = 'done' | 'no-such-user' | 'last-owner';

export interface AuthStore {
  /** The email is kept in lower case. Throws when another user has it. */
  createUser(user: NewUser): User;
  userByEmail(email: string): User | undefined;
  /** Everyone, by email. */
  users(): User[];
  /** Every owner, by email. */
  owners(): User[];
  /**
   * Gives the user another email, ends their sessions and drops their linked identities and invite link, all or
   * nothing: the earlier email may have been somebody else's. Throws when another user has the email.
   */
  changeEmail(userId: string, email: string): void;
  /** Gives the user a role, which counts from their next request. The last owner stays one. */
  changeRole(userId: string, role: User['role']): RoleChange;
  /** Removes the user with their identities, sessions and links. The last owner stays. */
  removeUser(userId: string): Removal;
  /** Throws when the identity is already linked, or when there is no such user. */
  linkIdentity(issuer: string, subject: string, userId: string): void;
  userByIdentity(issuer: string, subject: string): User | undefined;
  /**
   * The user of a provider's account. An account that is not linked yet is linked to the user with its email, unless
   * that user has an account of the same provider: an address can be given to another person, so this one may be new.
   * When the email is not certain, it is linked only if the browser shows that it is that user's: by its session, or by
   * the token of the user's invite link. Linking an account uses the invite link up; nothing else does.
   * It also gives a user who has no name the one of the account, and replaces no name.
   */
  signInWithProvider(
    account: ProviderAccount,
    browser?: {
      /** The user of its session. */
      readonly signedInAs?: string | undefined;
      /** The token of the invite link that was opened in it. */
      readonly inviteToken?: string | undefined;
    },
  ): ProviderSignIn;
  /** The issuers of the provider accounts that are linked to the user. */
  issuersOf(userId: string): string[];
  /** A new session of the user, as the id that the cookie carries. It is not kept. */
  createSession(userId: string, method: SignInMethod): string;
  /**
   * The user of a session, or undefined when it has ended, by 8 hours without use or 14 days after it began. The
   * call counts as use unless `use` is false, as for a request that a page repeats by itself.
   */
  sessionUser(
    sessionId: string,
    options?: { readonly use?: boolean },
  ): User | undefined;
  endSession(sessionId: string): void;
  endSessionsOf(userId: string): void;
  /**
   * A new token for the link that sets a site up, good once and for 24 hours. The earlier setup link stops working.
   * Undefined once the site has an owner.
   */
  createSetupLink(): string | undefined;
  /** Whether the token opens the setup. It does not use the link up. */
  setupLinkWorks(token: string): boolean;
  /**
   * Uses up the setup link of the token and makes the first owner, both or neither. Undefined, and nothing changes,
   * when the token opens no setup or the site has an owner. Throws when another user has the email.
   */
  createFirstOwner(
    token: string,
    owner: Pick<NewUser, 'email' | 'name'>,
  ): User | undefined;
  /**
   * A new token for a link that signs this owner in when the usual way does not work, good once and for 15 minutes.
   * The earlier emergency link stops working, whoever it named. Undefined, and nothing changes, for a user who is
   * not an owner.
   */
  createEmergencyLink(userId: string): string | undefined;
  /** The owner whose link the token opens. It does not use the link up. */
  emergencyLinkOwner(token: string): User | undefined;
  /** Uses up the link of the token and returns its owner. Undefined when it opens nothing for an owner. */
  useEmergencyLink(token: string): User | undefined;
  /**
   * A new token for a link that lets this user's first account of the provider be linked, for 7 days. It signs nobody
   * in. The user's earlier invite link stops working. Undefined when there is no such user.
   */
  createInviteLink(userId: string): string | undefined;
  /** Whether the token is of an invite link that is good. It does not use the link up. */
  inviteLinkWorks(token: string): boolean;
  close(): void;
}

export interface AuthStoreOptions {
  /** The time in milliseconds. */
  readonly now?: () => number;
  /** How long a statement waits for another connection that holds the file. */
  readonly busyMs?: number;
  readonly migrations?: readonly string[];
}

/**
 * Opens `auth.db` in `folder`, which it makes when they are missing, and brings it to the current schema. Rejects
 * when a newer version of the CMS has written the file. Open it once in a process.
 */
export async function openAuthStore(
  folder: string,
  {
    now = Date.now,
    busyMs = BUSY_MS,
    migrations = MIGRATIONS,
  }: AuthStoreOptions = {},
): Promise<AuthStore> {
  await mkdir(folder, { recursive: true });
  const file = join(folder, AUTH_FILE);
  // SQLite would make the file readable by every user of the system. Made and closed before SQLite opens it, since
  // on POSIX a close frees the locks of the process on the file.
  await (await open(file, 'a', FILE_MODE)).close();
  await chmod(file, FILE_MODE);
  const database = new DatabaseSync(file, { timeout: busyMs });
  try {
    migrate(database, file, migrations);
    return createStore(database, now, busyMs);
  } catch (error: unknown) {
    database.close();
    throw error;
  }
}

function migrate(
  database: DatabaseSync,
  file: string,
  migrations: readonly string[],
): void {
  const version = (): number =>
    VersionSchema.parse(database.prepare('PRAGMA user_version').get())
      .user_version;
  const found = version();
  if (found > migrations.length)
    throw new Error(
      `${file} has schema version ${found}, and this version of the CMS knows only up to ${migrations.length}. Start the newer version of the CMS again.`,
    );
  for (const [index, script] of migrations.entries()) {
    if (index < found) continue;
    inTransaction(database, () => {
      // Another process may have run it while this one waited for the file.
      if (version() > index) return;
      database.exec(script);
      database.exec(`PRAGMA user_version = ${index + 1}`);
    });
  }
}

function inTransaction<Result>(
  database: DatabaseSync,
  work: () => Result,
): Result {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    database.exec('COMMIT');
    return result;
  } catch (error: unknown) {
    // SQLite ends the transaction itself after some failures.
    if (database.isTransaction) database.exec('ROLLBACK');
    throw error;
  }
}

function createStore(
  database: DatabaseSync,
  now: () => number,
  busyMs: number,
): AuthStore {
  const userOf = (row: unknown): User | undefined =>
    row === undefined ? undefined : UserSchema.parse(row);

  const createUser = ({ email, name, role }: NewUser): User => {
    const user = { id: randomUUID(), email: emailKey(email), name, role };
    database
      .prepare('INSERT INTO users (id, email, name, role) VALUES (?, ?, ?, ?)')
      .run(user.id, user.email, user.name, user.role);
    return user;
  };
  const userByEmail = (email: string): User | undefined =>
    userOf(
      database
        .prepare('SELECT id, email, name, role FROM users WHERE email = ?')
        .get(emailKey(email)),
    );
  const linkIdentity = (
    issuer: string,
    subject: string,
    userId: string,
  ): void => {
    database
      .prepare(
        'INSERT INTO identities (issuer, subject, user_id) VALUES (?, ?, ?)',
      )
      .run(issuer, subject, userId);
  };
  const userByIdentity = (issuer: string, subject: string): User | undefined =>
    userOf(
      database
        .prepare(
          'SELECT id, email, name, role FROM users JOIN identities ON user_id = id WHERE issuer = ? AND subject = ?',
        )
        .get(issuer, subject),
    );
  const endSessionsOf = (userId: string): void => {
    database.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  };
  const owners = (): User[] =>
    database
      .prepare(
        "SELECT id, email, name, role FROM users WHERE role = 'owner' ORDER BY email",
      )
      .all()
      .map((row) => UserSchema.parse(row));
  // Why a change that keeps an owner changed nothing.
  const refusalOf = (userId: string): 'no-such-user' | 'last-owner' =>
    database.prepare('SELECT 1 FROM users WHERE id = ?').get(userId) ===
    undefined
      ? 'no-such-user'
      : 'last-owner';
  const setupLinkWorks = (token: string): boolean =>
    database
      .prepare(
        "SELECT 1 FROM sign_in_links WHERE token_hash = ? AND purpose = 'setup' AND expires_at > ?",
      )
      .get(hashOf(token), now()) !== undefined;
  const emergencyLinkOwner = (token: string): User | undefined =>
    userOf(
      database
        .prepare(
          "SELECT id, email, name, role FROM users JOIN sign_in_links ON user_id = id WHERE token_hash = ? AND purpose = 'emergency' AND expires_at > ? AND role = 'owner'",
        )
        .get(hashOf(token), now()),
    );
  const invitedUserId = (token: string): string | undefined => {
    const row = database
      .prepare(
        "SELECT user_id FROM sign_in_links WHERE token_hash = ? AND purpose = 'invite' AND expires_at > ?",
      )
      .get(hashOf(token), now());
    return row === undefined ? undefined : InviteSchema.parse(row).user_id;
  };
  const deleteInviteOf = (userId: string): void => {
    database
      .prepare(
        "DELETE FROM sign_in_links WHERE purpose = 'invite' AND user_id = ?",
      )
      .run(userId);
  };
  const deleteLink = (token: string): void => {
    database
      .prepare('DELETE FROM sign_in_links WHERE token_hash = ?')
      .run(hashOf(token));
  };
  // A request waits for this write, so it does not wait for another connection that holds the file.
  const writeUse = (hash: string, time: number): void => {
    database.exec('PRAGMA busy_timeout = 0');
    try {
      database
        .prepare('UPDATE sessions SET used_at = ? WHERE token_hash = ?')
        .run(time, hash);
    } catch {
      // The session is good whether or not its use is written: another connection may hold the file, or the disk may
      // be full. A later call writes it.
    } finally {
      database.exec(`PRAGMA busy_timeout = ${busyMs}`);
    }
  };

  return {
    createUser,
    users: () =>
      database
        .prepare('SELECT id, email, name, role FROM users ORDER BY email')
        .all()
        .map((row) => UserSchema.parse(row)),
    owners,
    changeEmail(userId, email) {
      inTransaction(database, () => {
        database
          .prepare('DELETE FROM identities WHERE user_id = ?')
          .run(userId);
        endSessionsOf(userId);
        deleteInviteOf(userId);
        database
          .prepare('UPDATE users SET email = ? WHERE id = ?')
          .run(emailKey(email), userId);
      });
    },
    userByEmail,
    changeRole(userId, role) {
      return inTransaction(database, (): RoleChange => {
        // The rule is part of the update, as it is of the delete below.
        const { changes } = database
          .prepare(
            "UPDATE users SET role = ?1 WHERE id = ?2 AND (?1 = 'owner' OR role <> 'owner' OR EXISTS (SELECT 1 FROM users WHERE role = 'owner' AND id <> ?2))",
          )
          .run(role, userId);
        return changes > 0 ? 'done' : refusalOf(userId);
      });
    },
    removeUser(userId) {
      return inTransaction(database, (): Removal => {
        // The rule is part of the delete, so no other process can make this the last owner in between.
        const { changes } = database
          .prepare(
            "DELETE FROM users WHERE id = ? AND (role <> 'owner' OR EXISTS (SELECT 1 FROM users WHERE role = 'owner' AND id <> ?))",
          )
          .run(userId, userId);
        return changes > 0 ? 'removed' : refusalOf(userId);
      });
    },
    linkIdentity,
    userByIdentity,
    signInWithProvider(
      { issuer, subject, email, name, emailIsCertain },
      { signedInAs, inviteToken } = {},
    ) {
      // Looked at first, so the usual sign-in, and that of a stranger, do not wait for the right to write.
      const known = userByIdentity(issuer, subject);
      if (known !== undefined) return { kind: 'known', user: known };
      if (userByEmail(email) === undefined) return { kind: 'unknown-email' };
      return inTransaction(database, (): ProviderSignIn => {
        // Looked at again: another process may have changed the user since.
        const user = userByEmail(email);
        if (user === undefined) return { kind: 'unknown-email' };
        const other = database
          .prepare('SELECT 1 FROM identities WHERE issuer = ? AND user_id = ?')
          .get(issuer, user.id);
        if (other !== undefined) return { kind: 'other-account', user };
        const theirs =
          signedInAs === user.id ||
          (inviteToken !== undefined && invitedUserId(inviteToken) === user.id);
        if (!emailIsCertain && !theirs)
          return { kind: 'uncertain-email', user };
        linkIdentity(issuer, subject, user.id);
        deleteInviteOf(user.id);
        if (user.name !== '') return { kind: 'linked', user };
        database
          .prepare('UPDATE users SET name = ? WHERE id = ?')
          .run(name, user.id);
        return { kind: 'linked', user: { ...user, name } };
      });
    },
    issuersOf: (userId) =>
      database
        .prepare('SELECT issuer FROM identities WHERE user_id = ?')
        .all(userId)
        .map((row) => IssuerSchema.parse(row).issuer),
    createSession(userId, method) {
      const time = now();
      // Ended sessions are cleared here, so the table does not grow without end.
      database
        .prepare('DELETE FROM sessions WHERE created_at <= ? OR used_at <= ?')
        .run(time - ABSOLUTE_MS, time - IDLE_MS);
      const sessionId = newToken();
      database
        .prepare(
          'INSERT INTO sessions (token_hash, user_id, method, created_at, used_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(hashOf(sessionId), userId, method, time, time);
      return sessionId;
    },
    sessionUser(sessionId, { use = true } = {}) {
      const time = now();
      const hash = hashOf(sessionId);
      const row = database
        .prepare(
          'SELECT id, email, name, role, used_at FROM sessions JOIN users ON user_id = id WHERE token_hash = ? AND created_at > ? AND used_at > ?',
        )
        .get(hash, time - ABSOLUTE_MS, time - IDLE_MS);
      if (row === undefined) return undefined;
      const { used_at, ...user } = SessionSchema.parse(row);
      if (use && time - used_at >= USE_WRITE_MS) writeUse(hash, time);
      return user;
    },
    endSession(sessionId) {
      database
        .prepare('DELETE FROM sessions WHERE token_hash = ?')
        .run(hashOf(sessionId));
    },
    endSessionsOf,
    createSetupLink() {
      const token = newToken();
      // One link for each purpose: the new row takes the place of the old one.
      const { changes } = database
        .prepare(
          "INSERT OR REPLACE INTO sign_in_links (token_hash, purpose, expires_at) SELECT ?, 'setup', ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'owner')",
        )
        .run(hashOf(token), now() + SETUP_LINK_MS);
      return changes > 0 ? token : undefined;
    },
    setupLinkWorks,
    createFirstOwner(token, { email, name }) {
      // Looked at first, so a token that opens nothing does not wait for the right to write.
      if (!setupLinkWorks(token)) return undefined;
      return inTransaction(database, () => {
        // Looked at again: another request may have used the link, or made an owner, since.
        if (!setupLinkWorks(token) || owners().length > 0) return undefined;
        deleteLink(token);
        return createUser({ email, name, role: 'owner' });
      });
    },
    createEmergencyLink(userId) {
      const token = newToken();
      // No row, and so no replaced link, unless the user is an owner.
      const { changes } = database
        .prepare(
          "INSERT OR REPLACE INTO sign_in_links (token_hash, purpose, user_id, expires_at) SELECT ?, 'emergency', id, ? FROM users WHERE id = ? AND role = 'owner'",
        )
        .run(hashOf(token), now() + EMERGENCY_LINK_MS, userId);
      return changes > 0 ? token : undefined;
    },
    emergencyLinkOwner,
    useEmergencyLink(token) {
      if (emergencyLinkOwner(token) === undefined) return undefined;
      return inTransaction(database, () => {
        // Looked at again: another request may have used the link since.
        const user = emergencyLinkOwner(token);
        if (user !== undefined) deleteLink(token);
        return user;
      });
    },
    createInviteLink(userId) {
      const token = newToken();
      // The new row takes the place of the user's earlier one.
      const { changes } = database
        .prepare(
          "INSERT OR REPLACE INTO sign_in_links (token_hash, purpose, user_id, expires_at) SELECT ?, 'invite', id, ? FROM users WHERE id = ?",
        )
        .run(hashOf(token), now() + INVITE_LINK_MS, userId);
      return changes > 0 ? token : undefined;
    },
    inviteLinkWorks: (token) => invitedUserId(token) !== undefined,
    close() {
      if (database.isOpen) database.close();
    },
  };
}

function emailKey(email: string): string {
  return email.trim().toLowerCase();
}

function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

// A fast hash is enough: a token is 256 random bits, so it cannot be guessed from its hash.
function hashOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

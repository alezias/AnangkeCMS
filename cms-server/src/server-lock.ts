// One server per data folder, in hosted mode. The lock is SQLite's own: an exclusive transaction on lock.db, which
// the system frees when the process dies, so a crash leaves no lock behind. Nothing else in the process may open
// lock.db: on POSIX, closing any handle on a file frees the lock.
import { chmod, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

// A deploy can start the new server while the old one is still stopping.
const WAIT_MS = 10_000;
const RETRY_MS = 200;
// SQLite's result code for a locked database. The higher bytes of an extended code say why.
const SQLITE_BUSY = 5;
const HOST_NAME = /^[\w.-]{1,255}$/;
// The databases that hold a lock. One that nothing refers to is closed when memory is collected, which would free
// the lock while the server runs.
const held = new Set<DatabaseSync>();

export interface ServerLockOptions {
  /** How long to wait for another server to stop. */
  readonly waitMs?: number;
  readonly pause?: (ms: number) => Promise<unknown>;
}

/** The lock this server holds. */
export interface ServerLock {
  /** Frees the lock. Later calls do nothing. */
  release(): void;
}

/**
 * Takes the lock of `folder`, which it makes when it is missing, and writes who holds it to `lock.json`. While
 * another process holds the lock it waits, then rejects with a message that names that holder.
 */
export async function lockServer(
  folder: string,
  { waitMs = WAIT_MS, pause = sleep }: ServerLockOptions = {},
): Promise<ServerLock> {
  await mkdir(folder, { recursive: true });
  const file = join(folder, 'lock.db');
  // SQLite makes the file readable by every user of the system, and who can read it can hold up a start with a lock
  // of its own. Made and closed before SQLite opens it, since a close frees the lock.
  await (await open(file, 'a', 0o600)).close();
  await chmod(file, 0o600);
  const database = new DatabaseSync(file);
  const release = (): void => {
    held.delete(database);
    if (database.isOpen) database.close();
  };
  const holderFile = join(folder, 'lock.json');
  try {
    let waited = 0;
    while (!tryLock(database)) {
      if (waited >= waitMs)
        throw new Error(
          `Another CMS server uses ${folder}${await holderOf(holderFile)}. Only one server may use a data folder: stop the other one, then start this one again.`,
        );
      await pause(RETRY_MS);
      waited += RETRY_MS;
    }
    const holder = { startedAt: new Date().toISOString(), host: hostname() };
    await writeFile(holderFile, `${JSON.stringify(holder)}\n`);
  } catch (error: unknown) {
    release();
    throw error;
  }
  held.add(database);
  return { release };
}

// False when another connection holds the lock. Any other failure throws.
function tryLock(database: DatabaseSync): boolean {
  try {
    database.exec('BEGIN EXCLUSIVE');
    return true;
  } catch (error: unknown) {
    const code =
      error instanceof Error && 'errcode' in error ? Number(error.errcode) : 0;
    if ((code & 0xff) === SQLITE_BUSY) return false;
    throw error;
  }
}

// What the message says of the holder, or nothing when lock.json does not tell. It is only for the message.
async function holderOf(file: string): Promise<string> {
  let holder: unknown;
  try {
    holder = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return '';
  }
  if (typeof holder !== 'object' || holder === null) return '';
  const { startedAt, host } = holder as Record<string, unknown>;
  if (typeof startedAt !== 'string' || !isTime(startedAt)) return '';
  const on =
    typeof host === 'string' && HOST_NAME.test(host) ? ` on host ${host}` : '';
  return `: it started at ${startedAt}${on}`;
}

// A time as `toISOString` writes it, so no other text reaches the message.
function isTime(text: string): boolean {
  const time = Date.parse(text);
  return !Number.isNaN(time) && new Date(time).toISOString() === text;
}

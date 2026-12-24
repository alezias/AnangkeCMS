// One heavy run at a time on this machine, over every worktree: two test runs side by side make each other several times
// slower and can run out of memory. The lock is a file in the temp folder with the holder's process id. A lock whose
// process is gone, or that is older than two hours, is taken over.
import {
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LOCK_FILE = join(tmpdir(), 'anangkecms-heavy-run.lock');
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
const POLL_MS = 2000;

export interface LockOptions {
  /** What the holder runs, for the message of the one that waits. */
  readonly what: string;
  /** How long to wait. Without it the wait has no end. */
  readonly waitMs?: number;
  readonly file?: string;
  readonly pollMs?: number;
}

interface Holder {
  readonly pid: number;
  readonly what: string;
  readonly folder: string;
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function holderOf(text: string): Holder | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (
      typeof value === 'object' &&
      value !== null &&
      'pid' in value &&
      typeof value.pid === 'number' &&
      'what' in value &&
      'folder' in value
    )
      return {
        pid: value.pid,
        what: String(value.what),
        folder: String(value.folder),
      };
  } catch {
    // A holder that has not finished writing.
  }
  return undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process is there, and belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The text of the lock file and whether its holder is gone, or undefined when there is no lock. */
function look(
  file: string,
): { text: string; holder: Holder | undefined; stale: boolean } | undefined {
  try {
    const text = readFileSync(file, 'utf8');
    const holder = holderOf(text);
    const age = Date.now() - statSync(file).mtimeMs;
    const stale =
      age > MAX_AGE_MS ||
      (holder === undefined ? age > POLL_MS * 5 : !isAlive(holder.pid));
    return { text, holder, stale };
  } catch {
    return undefined;
  }
}

/** Removes a lock its holder left behind. The file is moved first: when another process took the lock in between, it is
 *  that one's, and it is put back. Returns whether the lock was removed. */
function removeStale(file: string, text: string): boolean {
  const aside = `${file}.${process.pid}`;
  try {
    renameSync(file, aside);
    if (readFileSync(aside, 'utf8') === text) {
      rmSync(aside, { force: true });
      return true;
    }
    renameSync(aside, file);
  } catch {
    // Another process removed it first, or holds it open.
  }
  return false;
}

/** Waits for the lock and takes it. Returns its release, or undefined when `waitMs` passed. */
export function takeMachineLock(
  options: LockOptions,
): (() => void) | undefined {
  const { what, waitMs, file = LOCK_FILE, pollMs = POLL_MS } = options;
  const mine = JSON.stringify({
    pid: process.pid,
    what,
    folder: process.cwd(),
  });
  const started = Date.now();
  let told = false;
  for (;;) {
    try {
      writeFileSync(file, mine, { flag: 'wx' });
      return () => {
        if (look(file)?.text === mine) rmSync(file, { force: true });
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Windows answers EPERM or EBUSY while the file is being removed.
      if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EBUSY')
        throw error;
    }
    const found = look(file);
    if (found?.stale && removeStale(file, found.text)) continue;
    if (waitMs !== undefined && Date.now() - started >= waitMs)
      return undefined;
    if (!told && found?.holder !== undefined) {
      told = true;
      console.log(
        `waiting: ${found.holder.what} runs in ${found.holder.folder} (process ${found.holder.pid})`,
      );
    }
    sleep(pollMs);
  }
}

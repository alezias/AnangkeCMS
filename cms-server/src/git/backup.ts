// The running backup of the saved work (hosted mode). After each call that held the repo lock, the tip of
// `cms/work` is pushed to the backup ref on the remote when it differs from what the remote holds. The push runs
// behind the call it follows, with no repo lock: it only reads commits, so it cannot delay or fail a save, an undo,
// a sync or a publish. It is never forced beyond the lease on the commit the remote is known to hold.
import type { StatusBody } from 'cms-contract';
import type { Logger } from '../log.ts';
import type { CredentialVariable } from './credential.ts';
import { type ExecFn, GitError, realExec, redact, runGit } from './exec.ts';
import type { Clock } from './mutex.ts';
import type { Repo } from './ops.ts';
import { cloneEnv, repoErrorOf, WORK_REF } from './repo.ts';
import { backupRefOf, PUSHED_REF, type RemoteBackup } from './restore.ts';

const FIRST_RETRY_MS = 30_000;
const LAST_RETRY_MS = 5 * 60_000;
const STOP_WAIT_MS = 5_000;
// git's refusal of a push whose lease does not hold: the remote's ref is not at the commit that was expected.
const LEASE_REFUSED = /\(stale info\)/;

// A retry that waits must not keep the process running.
const unrefClock: Clock = {
  setTimeout: (callback, ms) => setTimeout(callback, ms).unref(),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

/** What GET /api/status says of the backup. `since` is when this state began. */
type BackupStatus = NonNullable<StatusBody['backup']>;

export interface BackupOptions {
  readonly repoDir: string;
  readonly site: string;
  readonly remote: string;
  /** What the start found of the backup (`ensureRepo`). */
  readonly found: RemoteBackup;
  readonly log: Logger;
  readonly exec?: ExecFn;
  /** The variable of the credential `exec` carries, which a failed sign-in names. */
  readonly signIn?: CredentialVariable;
  /** The timers of the retries. */
  readonly clock?: Clock;
  readonly now?: () => Date;
  /** How long `stop` waits for a running push. */
  readonly stopWaitMs?: number;
}

export interface Backup {
  /** `repo`, whose locked calls are each followed by a look at what is to back up. */
  over(repo: Repo): Repo;
  /** Begins the pushes, with one for what the start left. */
  start(): void;
  status(): BackupStatus;
  /** Ends the retries, and waits a short time for a running push. False when that push still runs. */
  stop(): Promise<boolean>;
}

export function createBackup({
  repoDir,
  site,
  remote,
  found,
  log,
  exec = realExec,
  signIn,
  clock = unrefClock,
  now = () => new Date(),
  stopWaitMs = STOP_WAIT_MS,
}: BackupOptions): Backup {
  const ref = backupRefOf(site);
  const git = (args: readonly string[]): Promise<string> =>
    runGit(args, { cwd: repoDir, exec, env: cloneEnv(repoDir) });
  // The commit the remote's backup holds, as far as this server knows: the lease of the next push.
  let backed = found.tip;
  let keep = found.keep;
  // The tips sent since the last push that answered: one of them may have landed with its answer lost.
  const sent = new Set<string>();
  let shown: BackupStatus = { state: 'pending', since: now().toISOString() };
  let started = false;
  let stopped = false;
  // Another writer moved the backup, so this server pushes no more.
  let refused = false;
  // A change came while a push ran, so one more follows it.
  let again = false;
  let running: Promise<void> | undefined;
  let retry: unknown;
  let delay = FIRST_RETRY_MS;

  function show(state: BackupStatus['state']): void {
    if (shown.state !== state) shown = { state, since: now().toISOString() };
  }

  function cancelRetry(): void {
    if (retry === undefined) return;
    clock.clearTimeout(retry);
    retry = undefined;
  }

  function changed(): void {
    if (!started || stopped || refused) return;
    if (running !== undefined) {
      again = true;
      return;
    }
    running = drain();
  }

  async function drain(): Promise<void> {
    do {
      again = false;
      await attempt();
    } while (again && !refused);
    // Cleared in the same turn as the last look at `again`, so no change falls between the two.
    running = undefined;
  }

  async function attempt(): Promise<void> {
    cancelRetry();
    try {
      const tip = (await git(['rev-parse', '--verify', WORK_REF])).trim();
      if (keep !== null) await keepBackup(keep);
      // A push with no answer may have landed, so what the remote holds is not known: push even when the tip is
      // the one it held before.
      if (tip !== backed || sent.size > 0) {
        if (shown.state === 'ok') show('pending');
        sent.add(tip);
        await git([
          'push',
          `--force-with-lease=${ref}:${backed ?? ''}`,
          'origin',
          `${tip}:${ref}`,
        ]);
        backed = tip;
        sent.clear();
        await remember(tip);
      }
      delay = FIRST_RETRY_MS;
      if (!again) show('ok');
    } catch (error: unknown) {
      await failed(error);
    }
  }

  // The commit another data folder backed up, under a ref that no later push touches.
  async function keepBackup(commit: string): Promise<void> {
    const kept = backupRefOf(site, `kept-${commit.slice(0, 12)}`);
    await git(['push', 'origin', `${commit}:${kept}`]);
    keep = null;
    log.warn('Kept the earlier backup of the saved work under its own ref', {
      ref: kept,
    });
  }

  // For the next start. The push has landed, so a failure here is only logged.
  async function remember(tip: string): Promise<void> {
    try {
      await git(['update-ref', PUSHED_REF, tip]);
    } catch (error: unknown) {
      log.warn('The backed up commit could not be noted in the clone', {
        error: messageOf(error),
      });
    }
  }

  async function failed(error: unknown): Promise<void> {
    if (error instanceof GitError && LEASE_REFUSED.test(error.stderr)) {
      const held = await remoteTip();
      if (held !== undefined && held !== backed) {
        // A ref that is gone holds nothing to overwrite. The next lease is empty, so a writer in between still wins.
        if (held === null)
          log.warn(
            'The backup of the saved work was gone from the remote, so it is made again',
            { ref },
          );
        if (held === null || sent.has(held)) {
          backed = held;
          again = true;
          return;
        }
        refused = true;
        show('failed');
        log.error(
          'Another writer moved the backup of the saved work, so this server backs up no more until it starts again. Check that no other install uses the same site name on this repository.',
          { ref },
        );
        return;
      }
    }
    show('failed');
    log.warn('The saved work could not be backed up to the remote', {
      ref,
      error: messageOf(error),
    });
    if (stopped) return;
    retry = clock.setTimeout(() => {
      retry = undefined;
      changed();
    }, delay);
    delay = Math.min(delay * 2, LAST_RETRY_MS);
  }

  // What the remote's backup holds now; undefined when the remote cannot be asked.
  async function remoteTip(): Promise<string | null | undefined> {
    try {
      const listed = await git(['ls-remote', 'origin', ref]);
      return listed.split('\t', 1)[0] || null;
    } catch {
      return undefined;
    }
  }

  function messageOf(error: unknown): string {
    if (error instanceof GitError)
      return repoErrorOf(error, remote, signIn).message;
    return redact(error instanceof Error ? error.message : String(error));
  }

  return {
    over: (repo) => ({
      ...repo,
      async locked(holder, work) {
        try {
          return await repo.locked(holder, work);
        } finally {
          changed();
        }
      },
    }),
    start() {
      started = true;
      changed();
    },
    status: () => shown,
    async stop() {
      stopped = true;
      cancelRetry();
      let limit: NodeJS.Timeout | undefined;
      await Promise.race([
        running,
        new Promise<void>((resolve) => {
          limit = setTimeout(resolve, stopWaitMs);
        }),
      ]);
      clearTimeout(limit);
      return running === undefined;
    },
  };
}

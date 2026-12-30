// The backup of the saved work on the remote (hosted mode): where it is kept, and what a start does with it.
// The server pushes `cms/work` to `refs/cms/<site>/work` (git/backup.ts). A start fetches that ref too and compares
// it with what the clone holds, so a lost or an older data folder gets the saves back, and nobody's saves are dropped.
import type { Logger } from '../log.ts';

/** Where a start fetches the remote's backup to. */
const MIRROR = 'refs/cms-backup';
/** The last tip of `cms/work` that this data folder knows the remote's backup held. */
export const PUSHED_REF = 'refs/cms-pushed/work';
// How many former tips of `cms/work` are read from its reflog.
const REFLOG_TIPS = 200;

/** A ref of the backup of `site` on the remote. A site name is a valid part of a ref name. */
export function backupRefOf(site: string, name = 'work'): string {
  return `refs/cms/${site}/${name}`;
}

/** The options before `fetch` that fetch the backup of `site` in the same call as the branches. */
export function backupFetchOptions(site: string): string[] {
  return ['-c', `remote.origin.fetch=+${backupRefOf(site, '*')}:${MIRROR}/*`];
}

/** What a start found of the backup, for the pushes of the running server. */
export interface RemoteBackup {
  /** The commit the remote's backup holds, or null when there is none. */
  readonly tip: string | null;
  /** A commit of the remote's backup that must be kept under its own ref before `cms/work` is pushed over it. */
  readonly keep: string | null;
}

type Git = (args: readonly string[]) => Promise<string>;

/** The commit a ref points to, or null when the ref does not exist. `ref` is a full ref name. */
async function tipOf(git: Git, ref: string): Promise<string | null> {
  const listed = await git(['for-each-ref', '--format=%(objectname)', ref]);
  return listed.trim() || null;
}

/**
 * The commits the clone has of its own, read before the fetch: its refs and the former tips of `workRef`. The
 * fetched copy of the last start is deleted first, so a backup that the remote no longer has does not count.
 */
export async function ownTips(git: Git, workRef: string): Promise<string[]> {
  const stale = await git(['for-each-ref', '--format=%(refname)', MIRROR]);
  for (const ref of stale.split('\n').filter((line) => line !== ''))
    await git(['update-ref', '-d', ref]);
  const refs = await git([
    'for-each-ref',
    '--format=%(objectname)',
    'refs/heads',
    'refs/remotes',
    'refs/cms-pushed',
  ]);
  const former =
    (await tipOf(git, workRef)) === null
      ? ''
      : await git([
          'log',
          '-g',
          '-n',
          String(REFLOG_TIPS),
          '--format=%H',
          workRef,
        ]);
  return [...new Set(`${refs}\n${former}`.split('\n'))].filter(
    (line) => line !== '',
  );
}

interface RestoreOptions {
  /** What `ownTips` answered before the fetch. */
  readonly known: readonly string[];
  readonly workRef: string;
  /** The ref of the site's branch as fetched: what is on it is published, so it is not lost. */
  readonly upstream: string;
  readonly log: Logger;
}

/**
 * Settles `cms/work` against the fetched backup, by moving refs only:
 * a clone with no `cms/work` takes the backup; a clone that already had the backup's commit keeps its own; an older
 * clone, all of whose saves were pushed or are in the backup, takes the backup; and a clone with other saves keeps
 * its own, with the backup's commit to be kept under its own ref.
 */
export async function restoreWork(
  git: Git,
  { known, workRef, upstream, log }: RestoreOptions,
): Promise<RemoteBackup> {
  const backup = await tipOf(git, `${MIRROR}/work`);
  if (backup === null) return { tip: null, keep: null };
  const work = await tipOf(git, workRef);
  const held = async (): Promise<RemoteBackup> => {
    await git(['update-ref', PUSHED_REF, backup]);
    return { tip: backup, keep: null };
  };
  if (work === null) {
    await git(['update-ref', workRef, backup]);
    log.info('Restored the saved work from the backup on the remote', {
      commit: backup,
    });
    return held();
  }
  // Whether `tip` holds a commit that none of `others` holds.
  const hasMore = async (
    tip: string,
    others: readonly string[],
  ): Promise<boolean> =>
    (await git(['rev-list', '--max-count=1', tip, '--not', ...others])) !== '';
  if (backup === work || !(await hasMore(backup, known))) return held();
  const pushed = await tipOf(git, PUSHED_REF);
  // Also the backup's own commits: saves that reached it from this folder after the copy now restored are not lost.
  const unpushed = await hasMore(work, [
    upstream,
    backup,
    ...(pushed === null ? [] : [pushed]),
  ]);
  if (!unpushed) {
    await git(['update-ref', workRef, backup, work]);
    log.warn(
      'The data folder is older than the backup on the remote, so the saved work was taken from the backup',
      { commit: backup, replaced: work },
    );
    return held();
  }
  log.error(
    'The backup on the remote holds work that this data folder does not have, and this folder has saves that were never backed up. The backup is kept under its own ref, and then the saves of this folder are backed up.',
    { backup, saved: work },
  );
  return { tip: backup, keep: backup };
}

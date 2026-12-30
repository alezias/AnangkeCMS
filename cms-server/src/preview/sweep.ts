// The start-up sweep of `.cms/<site>/`. A crash can leave three kinds of
// leftovers: a build worktree `worktrees/build-<bundleId>`, a bundle folder with no bundle.json, and a temporary index
// file in `tmp/`. Nothing else runs at start-up, so all of them are removed before the node starts. The sweep
// never stops the start: what it cannot remove is logged and left out of the result.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { type Logger, logger } from '../log.ts';
import type { WorktreeLock } from './build-commit.ts';
import { removeIncompleteBundles } from './bundles.ts';
import { type DeleteFolder, deleteAsServer } from './site-user.ts';

// build-commit.ts names each build worktree `build-<bundleId>`.
const BUILD_WORKTREE_PREFIX = 'build-';

export interface SweepOptions {
  /** The repo lock. Git forgets the removed worktrees under it. */
  readonly repo: WorktreeLock;
  /** The `.cms` folder. */
  readonly cmsDir: string;
  readonly site: string;
  readonly log?: Logger;
  /** Deletes a folder or file. Default: as the server's user. */
  readonly deleteFolder?: DeleteFolder;
}

/** What the sweep removed, by name. A leftover that could not be removed is not listed. */
export interface SweepResult {
  /** The build worktree folders, `build-<bundleId>`. */
  readonly worktrees: readonly string[];
  /** The bundle ids of folders with no bundle.json. */
  readonly bundles: readonly string[];
  /** The entries of the `tmp` folder: the temporary index files. */
  readonly temp: readonly string[];
}

/**
 * Removes the leftovers of an earlier run from `.cms/<site>/` and returns what it removed. The folder of a build
 * worktree is deleted without git, which would read what the site's code left in it; then git forgets it.
 * A missing folder has nothing to remove.
 */
export async function sweepLeftovers({
  repo,
  cmsDir,
  site,
  log = logger,
  deleteFolder = deleteAsServer,
}: SweepOptions): Promise<SweepResult> {
  const siteRoot = path.join(cmsDir, site);
  const worktreesDir = path.join(siteRoot, 'worktrees');
  const worktrees: string[] = [];
  for (const name of await namesIn(worktreesDir)) {
    if (!name.startsWith(BUILD_WORKTREE_PREFIX)) continue;
    if (
      await deleteEntry(path.join(worktreesDir, name), name, log, deleteFolder)
    )
      worktrees.push(name);
  }
  if (worktrees.length > 0) await pruneWorktrees(repo, log);
  const bundles = await removeIncompleteBundles(
    path.join(siteRoot, 'bundles'),
    { log, deleteFolder },
  );
  const temp = await clearFolder(path.join(siteRoot, 'tmp'), log, deleteFolder);
  return { worktrees, bundles, temp };
}

// A record that stays is only a line in git's list: the next prune takes it.
async function pruneWorktrees(repo: WorktreeLock, log: Logger): Promise<void> {
  try {
    await repo.locked('sweep', (tx) => tx.worktreePrune());
  } catch (error: unknown) {
    log.warn('Git could not forget the removed build worktrees', {
      error: messageOf(error),
    });
  }
}

// Removes every entry of `dir` and returns the names removed.
async function clearFolder(
  dir: string,
  log: Logger,
  deleteFolder: DeleteFolder,
): Promise<string[]> {
  const removed: string[] = [];
  for (const name of await namesIn(dir)) {
    if (await deleteEntry(path.join(dir, name), name, log, deleteFolder))
      removed.push(name);
  }
  return removed;
}

// Deletes one entry. True when it went; a failure is logged with the entry's name and the error.
async function deleteEntry(
  file: string,
  name: string,
  log: Logger,
  deleteFolder: DeleteFolder,
): Promise<boolean> {
  try {
    await deleteFolder(file);
    return true;
  } catch (error: unknown) {
    log.warn('Could not delete a leftover entry', {
      entry: name,
      error: messageOf(error),
    });
    return false;
  }
}

// The names in a folder, sorted, or none when the folder does not exist yet (a first start).
async function namesIn(dir: string): Promise<string[]> {
  return readdir(dir)
    .then((names) => names.sort())
    .catch((error: unknown) => (isMissing(error) ? [] : Promise.reject(error)));
}

// True for the error of a path that does not exist.
function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

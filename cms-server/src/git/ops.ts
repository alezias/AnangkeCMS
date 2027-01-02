// The operations on the CMS clone: commits of saves, the changed paths, reads at a ref, and
// worktrees. Changes run inside `Repo.locked`, one at a time, through the mutex. Reads that only compare commits
// do not lock. Callers pass site-relative paths and get them back site-relative: `siteDir` is joined and stripped
// here and nowhere else.
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import {
  type Bundle,
  BundleError,
  type DocumentEntry,
} from '../bundle/read.ts';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import {
  ASKED_TRAILER,
  type OpenFields,
  parseAsked,
} from '../documents/asked.ts';
import {
  type ChangesetRepo,
  changesetWithTombstones,
} from '../documents/changeset.ts';
import { type FileOp, planWrite } from '../documents/plan-write.ts';
import {
  commitParagraphs,
  planReapply,
  type RenamedDocument,
  renamedDocuments,
  trailersOf,
} from '../documents/reapply.ts';
import { isPublicImage } from '../media/public-images.ts';
import {
  type BlobEntry,
  batchesOf,
  parseCatFileBatch,
  parseLsTree,
} from './blobs.ts';
import type { CredentialVariable } from './credential.ts';
import {
  assertRef,
  assertRelativePath,
  type ExecFn,
  GitError,
  realExec,
  redact,
  runGit,
} from './exec.ts';
import { createKeptBytes, type Reservation } from './kept-bytes.ts';
import { createMutex, type Mutex } from './mutex.ts';
import { isPushRace, type PushResult } from './push.ts';
import {
  cloneEnv,
  type Identity,
  moveWork,
  type RepoErrorKind,
  type RepoState,
  repoErrorOf,
  WORK,
  WORK_NEXT,
  WORK_REF,
} from './repo.ts';
import {
  type ChangedPath,
  type ChangeStatus,
  classifyChange,
  type SyncChange,
  siteScope,
} from './sync.ts';

// Windows cuts a command line off at 32,767 characters. A command that cannot read its paths from a file gets them
// in parts of at most this many characters.
const PATH_CHARACTERS_PER_CALL = 24_000;

// Where a save, an undo, a re-apply or a publish writes its paths and its message for git, relative to the clone.
const PATHS_FILE = '.git/cms-paths';
const MESSAGE_FILE = '.git/cms-message';

function inParts(paths: readonly string[]): string[][] {
  const parts: string[][] = [];
  let length = PATH_CHARACTERS_PER_CALL;
  for (const path of paths) {
    // The quotes and the space around an argument.
    length += path.length + 3;
    if (length > PATH_CHARACTERS_PER_CALL) {
      parts.push([]);
      length = path.length + 3;
    }
    parts.at(-1)?.push(path);
  }
  return parts;
}

// The types live in sync.ts, which this file imports. sync.ts cannot import this file back (a cycle).
export type { ChangedPath } from './sync.ts';

// The author of one commit. Git reads GIT_AUTHOR_NAME and GIT_AUTHOR_EMAIL for `commit` and for `commit-tree`, which
// has no `--author` flag. The committer stays the clone's identity (repo.ts `setConfig`).
function authorEnv(author: Identity): NodeJS.ProcessEnv {
  return { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email };
}

/** Why a fetch failed. The kinds are `ensureRepo`'s `RepoError` kinds, and the message is redacted. */
interface SyncError {
  kind: RepoErrorKind;
  message: string;
}

/**
 * What `tx.fetch` found. `upstream` is `origin/<branch>` after the fetch. `reapply` is true when `cms/work` is not
 * based on it. `change` is what the upstream change means for the build (`sync.ts`). `paths` are the paths
 * that differ from the bundle's commit, repo-relative (a path outside the site folder is listed too); empty when
 * they could not be read.
 */
export type FetchResult =
  | {
      ok: true;
      upstream: string;
      reapply: boolean;
      change: SyncChange;
      paths: readonly ChangedPath[];
    }
  | { ok: false; syncError: SyncError };

/** What `Repo.fetchOrigin` found: the tip of `origin/<branch>` after the fetch, or the failure. */
export type FetchOriginResult =
  | { ok: true; upstream: string }
  | { ok: false; syncError: SyncError };

/**
 * What `tx.reapply` returns. `tip` is the new tip of `cms/work`, `upstream` itself when nothing is saved.
 * `renamed` lists the saved documents whose file upstream renamed. The save still writes the old path, so the list is
 * a warning only (the accepted limit).
 */
export interface ReapplyResult {
  readonly tip: string;
  readonly renamed: readonly RenamedDocument[];
}

export interface OpenRepoOptions {
  /** `collections` and `media` are read by the re-apply: the entry formats and the saved images' folder. */
  config: Pick<
    CmsConfig,
    'site' | 'remote' | 'branch' | 'siteDir' | 'collections' | 'media'
  >;
  /** The `.cms` folder. Worktrees go in `<cmsDir>/<site>/worktrees`. */
  cmsDir: string;
  /** What `ensureRepo` returned for this start. */
  state: RepoState;
  exec?: ExecFn;
  mutex?: Mutex;
  /** The variable of the credential `exec` carries, which a failed sign-in names. */
  signIn?: CredentialVariable;
}

/** The calls that change the clone. They exist only inside `Repo.locked`, so they cannot take the lock again. */
export interface RepoTx {
  /**
   * Stages `paths` and commits those paths alone with `message`, unchanged. Returns the new commit's sha,
   * or `null` when the paths did not change. Refuses an empty list, so nothing else gets staged. The author is
   * `author`; the committer stays the clone's identity. With `allowEmpty` the commit is made even when nothing changed,
   * and the list may be empty: the message then records something by itself.
   */
  commitSave(
    paths: readonly string[],
    message: string,
    author: Identity,
    options?: { readonly allowEmpty?: boolean },
  ): Promise<string | null>;
  /** Adds a detached worktree at `ref`. `dir` is a folder name directly inside the worktrees folder. Returns its path. */
  worktreeAdd(ref: string, dir: string): Promise<string>;
  /** Forgets the worktrees whose folder is gone. A folder goes without git, which would read what a build left in it. */
  worktreePrune(): Promise<void>;
  /**
   * Fetches `origin`, then classifies the change from the current bundle's commit (`siteCommit`) to `origin/<branch>`
   * Never throws: a failed fetch comes back as `{ ok: false, syncError }`. With no bundle, or an unreadable
   * one, the change is `code`. `remote` (default true) runs the network fetch first, under the fetch line. False
   * uses the refs as they are: the sync already fetched them, outside the lock (`fetchOrigin`).
   */
  fetch(
    bundles: BundleStore,
    options?: { readonly remote?: boolean },
  ): Promise<FetchResult>;
  /**
   * Rebuilds `cms/work` as `upstream` plus the saved changeset: one commit on `upstream`, with the saved
   * documents written into the upstream text, each joined with what upstream changed in it. Returns the new tip of
   * `cms/work` (`upstream` itself when nothing is saved) and the saved documents upstream renamed. Built with plumbing, so no worktree changes until the
   * move. Throws when a saved document cannot be read or there is no bundle; the saves then stay on `cms/work`. Read
   * `bundles` once, for the documents of the save.
   */
  reapply(upstream: string, bundles: BundleStore): Promise<ReapplyResult>;
  /**
   * Puts `paths` back as HEAD has them: unstages them, checks out the ones HEAD has, and removes the ones it
   * does not have (files a failed save wrote). Site-relative, as `commitSave`. A path that matches nothing is ignored.
   */
  restore(paths: readonly string[]): Promise<void>;
  /**
   * Makes each site-relative path as it is at `ref`: checked out with the bytes it has there, or removed when `ref`
   * has no file there. `commitSave` with the same paths commits them.
   */
  checkoutFrom(ref: string, paths: readonly string[]): Promise<void>;
  /** Throws when git cannot write the index, as while `.git/index.lock` is there. It changes no content. */
  assertIndexWritable(): Promise<void>;
  /** Whether a file that git tracks in the site folder holds `text`, as the working copy has it now. */
  mentions(text: string): Promise<boolean>;
  /** The full sha that `ref` names (`git rev-parse --verify`). A missing ref throws. The trigger reads `cms/work` this way under the lock. */
  revParse(ref: string): Promise<string>;
  /**
   * Whether `ancestor` is `descendant` or one of its ancestors (a passing build clears the upstream failure only when
   * it holds origin's tip). Exit 1 of `merge-base --is-ancestor` is "no"; any other failure, such as an unknown commit, throws.
   */
  isAncestor(ancestor: string, descendant: string): Promise<boolean>;
  /**
   * Whether the tree of `cms/work` differs from the tree of the commit it sits on (the merge base with
   * `origin/<branch>`), which is what a publish would push. After a sync that base is the origin tip, so a save
   * that was later reverted to the upstream values counts as no change.
   */
  hasSavedChanges(): Promise<boolean>;
  /**
   * The squash of a publish: one commit with `message`, the tree of `cms/work`, and the merge base of `cms/work`
   * and `origin/<branch>` as its only parent. It is built with plumbing, so no branch, index or working copy changes, and
   * the author is `author` (the actor of the request); the committer is the clone's identity. Returns its sha, or
   * `null` when there are no saved changes. The parent is the commit `cms/work` was re-applied on, not the ref's current
   * tip: if a fetch moved the ref since, the push is refused as a non-fast-forward instead of undoing upstream's change.
   */
  squash(message: string, author: Identity): Promise<string | null>;
  /**
   * Pushes `commit` to `refs/heads/<branch>` of `origin`, never forced. A refusal because the remote moved is
   * `race: true`; any other failure is `race: false`. Both carry git's redacted message. Never throws for a git failure.
   */
  push(commit: string): Promise<PushResult>;
  /** Moves `cms/work` and the working copy to `commit` (`reset --hard`), once a publish has pushed it. `cms/work` must be checked out. */
  resetWork(commit: string): Promise<void>;
}

/** The repo operations of one start. */
export interface Repo {
  /** Runs `work` with the lock held. The lock is not re-entrant: do not call `locked` inside `work`. */
  locked<T>(holder: string, work: (tx: RepoTx) => Promise<T>): Promise<T>;
  /**
   * Fetches `origin` with no repo lock held, one fetch at a time, and answers the tip of `origin/<branch>`. A
   * failure comes back as `{ ok: false, syncError }`. Never throws.
   */
  fetchOrigin(): Promise<FetchOriginResult>;
  /**
   * The paths that `cms/work` changes from `origin/<branch>`, site-relative, in path order. With `from`, the paths
   * that differ between that commit and `cms/work`, published saves and pulled commits included. A commit git does
   * not have throws.
   */
  changedPaths(from?: string): Promise<ChangedPath[]>;
  /** The text of `path` at `ref`, or `null` when it is missing there or is a folder. A missing `ref` throws. */
  showAt(ref: string, path: string): Promise<string | null>;
  /** The exact bytes of `path` at `ref`, or `null` as `showAt`. Undecoded, so a hash of them is the file's revision. */
  showAtBytes(ref: string, path: string): Promise<Buffer | null>;
  /** Reads the files `paths` name at `ref` in batches, and keeps them as `showAtBytes` does. Read without the lock. */
  warmAt(ref: string, paths: readonly string[]): Promise<void>;
  /** The commit `cms/work` and `origin/<branch>` share: the base that `changedPaths` compares with. Read without the lock. */
  mergeBase(): Promise<string>;
  /** The full sha that `ref` names. A missing ref throws. Read without the lock. */
  revParse(ref: string): Promise<string>;
  /**
   * The `CMS-Overwrote` trailers of the saves on `cms/work` that origin does not have, as document key to the
   * upstream sha. When a key repeats, the newest save (and the last line of it) wins. Read without the lock.
   */
  overwrittenSince(): Promise<ReadonlyMap<string, string>>;
  /**
   * The open fields of the documents that `overwrittenSince` marks, from the `CMS-Asked` trailers of the same saves. A
   * document whose mark names no fields is left out. Read without the lock.
   */
  askedSince(): Promise<OpenFields>;
  /** The files in the commit of `cms/work`, relative to the site folder (`../` for one outside it). Read without the lock. */
  committedFiles(): Promise<ReadonlySet<string>>;
  /**
   * A changeset reader whose reads all see the origin tip that is current when this is called. A locked save
   * takes it under the lock, so its changeset cannot mix two tips.
   */
  changesetReader(): Promise<ChangesetRepo>;
}

/** The trailer that a re-apply save writes for each document it overwrote. */
const OVERWROTE_TRAILER = 'CMS-Overwrote';
const NO_SHA = '-';

/** The trailer line that cancels the mark of `key`: it goes in the last paragraph of a commit message. */
export function cancelOverwroteTrailer(key: string): string {
  return `${OVERWROTE_TRAILER}: ${key} ${NO_SHA}`;
}

/** What a re-apply writes into the index: the planned file operations, the trailers of the commit, and the renames. */
interface Saves {
  readonly ops: readonly FileOp[];
  readonly trailers: ReadonlyMap<string, string>;
  readonly asked: OpenFields;
  readonly renamed: readonly RenamedDocument[];
}

/** Makes the operations for one start. `exec` and `mutex` default to the real git and a new lock. */
export function openRepo({
  config,
  cmsDir,
  state,
  exec = realExec,
  mutex = createMutex(),
  signIn,
}: OpenRepoOptions): Repo {
  const { site, remote, branch, siteDir } = config;
  // "." for the site at the repo root, and "site" for "./site/" (the trailing slash goes). See `siteScope`.
  const scope = siteScope(siteDir);
  const worktreesDir = join(cmsDir, site, 'worktrees');
  // Runs git in the clone. Every call goes through `runGit`, so the git settings and the timeout are the same everywhere.
  // `env` adds variables to this one call (`GIT_INDEX_FILE` for the temporary index). The clone's variables come
  // last, so a call cannot point git at another repo.
  const cloneVars = cloneEnv(state.repoDir);
  const git = (
    args: readonly string[],
    env?: NodeJS.ProcessEnv,
  ): Promise<string> =>
    runGit(args, { cwd: state.repoDir, exec, env: { ...env, ...cloneVars } });
  // The same, with stdout kept as bytes (a blob's content, which may hold invalid UTF-8 or a BOM). `input` is stdin.
  const gitBytes = (
    args: readonly string[],
    env?: NodeJS.ProcessEnv,
    input?: Buffer,
  ): Promise<Buffer> =>
    runGit(args, {
      cwd: state.repoDir,
      exec,
      env: { ...env, ...cloneVars },
      binary: true,
      ...(input === undefined ? {} : { input }),
    });

  // The files at the merge base, as the last read of the merge base named it.
  const keptBytes = createKeptBytes();

  // The commit `cms/work` and `origin/<branch>` share. `fetch` compares it with `origin/<branch>` for `reapply`.
  // A locked caller passes the upstream it pinned, so origin moving between reads cannot mix two tips.
  async function mergeBase(upstream = `origin/${branch}`): Promise<string> {
    const base = (await git(['merge-base', upstream, WORK])).trim();
    keptBytes.hold(base);
    return base;
  }

  // The full sha that `ref` names. `--verify` makes a missing ref fail rather than print the name back.
  async function revParse(ref: string): Promise<string> {
    assertRef(ref);
    return (await git(['rev-parse', '--verify', ref])).trim();
  }

  // Whether `ancestor` is `descendant` or one of its ancestors. Exit 1 is the answer "no"; any other failure throws.
  async function isAncestor(
    ancestor: string,
    descendant: string,
  ): Promise<boolean> {
    assertRef(ancestor);
    assertRef(descendant);
    try {
      await git(['merge-base', '--is-ancestor', ancestor, descendant]);
      return true;
    } catch (error: unknown) {
      if (error instanceof GitError && error.exitCode === 1) return false;
      throw error;
    }
  }

  // The paths that differ between the bundle's commit and `origin/<branch>`, repo-relative. The whole repo is
  // compared (no site-folder pathspec), so a change outside the site folder shows too. Null when they cannot be
  // read: no commit, a commit that git does not have, or a failed diff.
  async function upstreamChanges(
    siteCommit: string | null,
    upstream: string,
  ): Promise<ChangedPath[] | null> {
    if (siteCommit === null) return null;
    try {
      // Checked as every ref is, so a value that git would read as an option never reaches it.
      assertRef(siteCommit);
      // Three dots: the diff runs from the merge base of `siteCommit` and origin, so only what origin changed since
      // they split counts. Saves on `cms/work` are not on origin, so they never appear in it.
      const output = await git([
        'diff',
        '--name-status',
        '-z',
        '--no-renames',
        `${siteCommit}...${upstream}`,
        '--',
      ]);
      return parseNameStatus(output, '.');
    } catch {
      return null;
    }
  }

  // Compares the two commits with the merge base, so upstream's new commits do not show as reversed edits.
  async function changedPaths(
    upstream = `origin/${branch}`,
  ): Promise<ChangedPath[]> {
    const output = await git([
      'diff',
      '--name-status',
      '-z',
      '--no-renames',
      `${upstream}...${WORK}`,
      '--',
      scope,
    ]);
    return parseNameStatus(output, scope);
  }

  // Compares the two trees as they are, so a file that either side lacks shows, whichever commit is newer.
  async function changedSince(from: string): Promise<ChangedPath[]> {
    assertRef(from);
    const output = await git([
      'diff',
      '--name-status',
      '-z',
      '--no-renames',
      from,
      WORK,
      '--',
      scope,
    ]);
    return parseNameStatus(output, scope);
  }

  // Oldest first, so a later line (a newer save) replaces an earlier one in `parseOverwrote`.
  async function overwrittenSince(
    upstream = `origin/${branch}`,
  ): Promise<Map<string, string>> {
    const output = await git([
      'log',
      '--reverse',
      `--format=%(trailers:key=${OVERWROTE_TRAILER},valueonly)`,
      `${upstream}..${WORK}`,
    ]);
    return parseOverwrote(output);
  }

  // The fields go with the overwrite mark of their document: an undo cancels the mark, and the fields with it.
  async function askedSince(
    upstream = `origin/${branch}`,
  ): Promise<OpenFields> {
    const marked = await overwrittenSince(upstream);
    if (marked.size === 0) return new Map();
    const output = await git([
      'log',
      '--reverse',
      `--format=%(trailers:key=${ASKED_TRAILER},valueonly)`,
      `${upstream}..${WORK}`,
    ]);
    return new Map([...parseAsked(output)].filter(([key]) => marked.has(key)));
  }

  // Makes a commit of `tree` on `parent`. The message goes through a file, since the fields it names can make it longer
  // than a command line may be. The callers hold the repo lock, so one file serves them all.
  async function commitTree(
    tree: string,
    parent: string,
    message: string,
    env?: NodeJS.ProcessEnv,
  ): Promise<string> {
    const file = join(state.repoDir, MESSAGE_FILE);
    // Git keeps the file as it is, so the last line needs its end.
    await writeFile(file, `${message}\n`);
    try {
      return (
        await git(['commit-tree', tree, '-p', parent, '-F', file], env)
      ).trim();
    } finally {
      await rm(file, { force: true });
    }
  }

  // The whole tree, not only the site folder: a document's file can be beside it.
  async function committedFiles(): Promise<ReadonlySet<string>> {
    const output = await git(['ls-tree', '-r', '-z', '--name-only', WORK]);
    return new Set(
      output
        .split('\0')
        .filter((path) => path !== '')
        .map((path) => posix.relative(scope, path)),
    );
  }

  // A changeset reader that reads origin's tip once, now, so its reads cannot mix two tips. A locked save calls it under the lock.
  async function changesetReader(): Promise<ChangesetRepo> {
    return readerAt((await git(['rev-parse', `origin/${branch}`])).trim());
  }

  function readerAt(upstream: string): ChangesetRepo {
    return {
      changedPaths: (from) =>
        from === undefined ? changedPaths(upstream) : changedSince(from),
      mergeBase: () => mergeBase(upstream),
      showAtBytes,
      warmAt,
      overwrittenSince: () => overwrittenSince(upstream),
      committedFiles,
    };
  }

  // The file operations, trailers and renamed documents of the saved changeset, planned on `upstream`.
  // Nothing is planned when no path changed. Reads only, so a save that cannot be planned fails before anything is written.
  async function plannedSaves(
    changed: readonly ChangedPath[],
    upstream: string,
    bundles: BundleStore,
    configured: CmsConfig['collections'],
  ): Promise<Saves> {
    if (changed.length === 0)
      return {
        ops: [],
        trailers: new Map(),
        asked: new Map(),
        renamed: [],
      };
    const bundle = await bundles.current();
    if (bundle === null)
      throw new Error(
        `There is no bundle to re-apply the saves on. The saves stay on ${WORK}.`,
      );
    const older = await overwrittenSince(upstream);
    const { changeset, tombstones } = await changesetWithTombstones({
      bundle,
      repo: readerAt(upstream),
      siteFolder: state.siteFolder,
    });
    const base = await mergeBase(upstream);
    // The renames upstream made since the merge base. Git's rename detection is on by `-M`, not by config, so a
    // rename is found whatever `diff.renames` says. Repo-wide, so a rename into or out of the site folder shows too.
    const renames = parseRenames(
      await git(['diff', '-M', '--name-status', '-z', base, upstream]),
      scope,
    );
    // The bundle's documents, the documents this save created (not in the bundle yet), and the ones it deleted (their
    // tombstones): all have a file.
    const records = new Map<string, DocumentEntry>(bundle.documents);
    for (const record of changeset.createdRecords)
      records.set(record.key, record);
    for (const record of tombstones) records.set(record.key, record);
    const plan = await planReapply(
      changeset,
      records,
      {
        upstream: (path) => showAtBytes(upstream, path),
        base: (path) => showAtBytes(base, path),
      },
      {
        older: await askedSince(upstream),
        collections: bundle.collections,
      },
    );
    for (const key of plan.settled) older.delete(key);
    const ops = await planWrite(plan.changes, {
      // A file the save makes again starts from its blank text; any other file starts from upstream's text.
      readText: async (path) => {
        const blank = plan.blank.get(path);
        if (blank !== undefined) return blank;
        const bytes = await showAtBytes(upstream, path);
        return bytes === null ? null : bytes.toString('utf8');
      },
      documents: records,
      collections: bundle.collections,
      config: { collections: configured },
    });
    return {
      ops,
      trailers: trailersOf(changeset, plan.overwritten, upstream, older),
      asked: plan.asked,
      renamed: renamedDocuments(changeset.documents, records, renames),
    };
  }

  // Rebuilds `cms/work` as `upstream` plus the saved changeset, in one commit. Runs under
  // the lock, with `cms/work` checked out. The commit is built with plumbing: a temporary index in its own folder under
  // `tmp/`, outside the clone's files, so no worktree is touched. `cms/work-next` exists only once the commit is
  // complete, and then `moveWork` makes `cms/work` it. Returns the new tip and the renamed documents.
  async function reapply(
    upstream: string,
    bundles: BundleStore,
  ): Promise<ReapplyResult> {
    assertRef(upstream);
    const { media, collections } = config;
    const head = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    if (head !== WORK)
      throw new Error(
        `HEAD is on ${head}, not ${WORK}. A re-apply needs ${WORK} checked out.`,
      );
    const oldTip = (await git(['rev-parse', WORK_REF])).trim();
    const changed = await changedPaths(upstream);
    const saves = await plannedSaves(changed, upstream, bundles, collections);
    const dir = join(cmsDir, site, 'tmp', `reapply-${randomUUID()}`);
    await mkdir(dir, { recursive: true });
    try {
      // The index starts as upstream's tree, so a path that the save does not change keeps upstream's version.
      const env = { GIT_INDEX_FILE: join(dir, 'index') };
      await git(['read-tree', upstream], env);
      const removals: string[] = [];
      const sets: string[] = [];
      let blobs = 0;
      for (const op of saves.ops) {
        const full = repoPath(scope, op.path);
        if (op.op === 'delete') {
          removals.push(full);
          continue;
        }
        blobs += 1;
        const sha = await blobOf(op.text, join(dir, `blob-${blobs}`));
        sets.push('--cacheinfo', `100644,${sha},${full}`);
      }
      // A saved image is restored from the old tip, and an image the save deleted is removed.
      for (const { path } of changed) {
        if (!path.startsWith(`${media.folder}/`) && !isPublicImage(path))
          continue;
        const full = repoPath(scope, path);
        const blob = await blobAt(oldTip, full);
        if (blob === null) removals.push(full);
        else sets.push('--cacheinfo', `${blob.mode},${blob.sha},${full}`);
      }
      if (removals.length > 0)
        await git(['update-index', '--force-remove', '--', ...removals], env);
      if (sets.length > 0) await git(['update-index', '--add', ...sets], env);
      const tree = (await git(['write-tree'], env)).trim();
      const upstreamTree = (
        await git(['rev-parse', `${upstream}^{tree}`])
      ).trim();
      // No difference from upstream: no commit, and cms/work moves to upstream.
      const next =
        tree === upstreamTree
          ? upstream
          : await commitTree(
              tree,
              upstream,
              commitParagraphs(upstream, saves.trailers, saves.asked).join(
                '\n\n',
              ),
            );
      await git(['update-ref', WORK_NEXT, next]);
      await moveWork(git, oldTip, WORK_NEXT);
      return { tip: next, renamed: saves.renamed };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // Stores `text` as a blob, with its exact bytes (no filters). `git hash-object` reads a file or stdin, and `runGit`
  // gives no stdin, so the text goes through `file`, a file in the re-apply's folder. Returns the blob's sha.
  async function blobOf(text: string, file: string): Promise<string> {
    await writeFile(file, text);
    return (await git(['hash-object', '-w', '--no-filters', file])).trim();
  }

  // The mode and sha of the blob at `full` in `ref`, or null when there is none (a folder is none, as is a missing path).
  async function blobAt(
    ref: string,
    full: string,
  ): Promise<{ mode: string; sha: string } | null> {
    const listed = await git(['ls-tree', '-z', ref, '--', full]);
    const [, mode, sha] = /^(\d{6}) blob ([0-9a-f]+)\t/.exec(listed) ?? [];
    if (mode === undefined || sha === undefined) return null;
    return { mode, sha };
  }

  // The network fetch, one at a time: the sync's probe runs with no repo lock, and publish fetches under it, so
  // they share this line. No auto gc or maintenance: a repack must not start in the middle of a save. A waiter gives up
  // after two minutes, twice the git timeout, so it is not a lock timeout.
  const fetches = createMutex({ timeoutMs: 120_000 });
  const fetchRemote = (): Promise<string> =>
    fetches.run('fetch', () =>
      git(['fetch', '--no-auto-gc', '--no-auto-maintenance', 'origin']),
    );

  // The tree of `cms/work` and the tree of the commit it sits on (the merge base with origin), and that commit.
  async function publishTrees(): Promise<{
    base: string;
    tree: string;
    baseTree: string;
  }> {
    const base = await mergeBase();
    const tree = (await git(['rev-parse', `${WORK_REF}^{tree}`])).trim();
    const baseTree = (await git(['rev-parse', `${base}^{tree}`])).trim();
    return { base, tree, baseTree };
  }

  const tx: RepoTx = {
    reapply,
    revParse,
    isAncestor,
    async hasSavedChanges() {
      const { tree, baseTree } = await publishTrees();
      return tree !== baseTree;
    },
    async squash(message, author) {
      const { base, tree, baseTree } = await publishTrees();
      if (tree === baseTree) return null;
      return commitTree(tree, base, message, authorEnv(author));
    },
    // `origin`, by name, so git updates `origin/<branch>` too. No `+` and no `--force`: a moved remote is refused.
    async push(commit) {
      assertRef(commit);
      try {
        await git(['push', 'origin', `${commit}:refs/heads/${branch}`]);
        return { ok: true };
      } catch (error: unknown) {
        return {
          ok: false,
          race: error instanceof GitError && isPushRace(error.stderr),
          message: syncErrorOf(error, remote, signIn).message,
        };
      }
    },
    async resetWork(commit) {
      assertRef(commit);
      const head = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      if (head !== WORK)
        throw new Error(
          `HEAD is on ${head}, not ${WORK}. A publish needs ${WORK} checked out.`,
        );
      await git(['reset', '--hard', commit]);
    },
    // Fetches `origin`, then classifies the change. Every failure is returned as a sync error, never thrown.
    async fetch(bundles, { remote: fetchFirst = true } = {}) {
      try {
        if (fetchFirst) await fetchRemote();
        const upstream = (await git(['rev-parse', `origin/${branch}`])).trim();
        // Every read below uses the pinned `upstream`, so origin moving mid-call cannot mix two tips.
        const reapply = (await mergeBase(upstream)) !== upstream;
        const bundle = await currentBundle(bundles);
        const changes =
          bundle === null
            ? null
            : await upstreamChanges(bundle.identity.siteCommit, upstream);
        const change = classifyChange({
          changes,
          documents: bundle === null ? null : [...bundle.documents.values()],
          siteDir,
        });
        return { ok: true, upstream, reapply, change, paths: changes ?? [] };
      } catch (error: unknown) {
        return { ok: false, syncError: syncErrorOf(error, remote, signIn) };
      }
    },
    // Unstages first, so a file a failed save added is not kept by the index, then checks out what HEAD has.
    async restore(paths) {
      if (paths.length === 0) return;
      const full = paths.map((path) => repoPath(scope, path));
      await withPaths(full, (from) => git(['reset', '-q', ...from]));
      const inHead = await pathsAt('HEAD', full);
      const tracked = full.filter((path) => inHead.has(path));
      const created = full.filter((path) => !inHead.has(path));
      await withPaths(tracked, (from) => git(['checkout', 'HEAD', ...from]));
      // `-x` also removes an ignored file. `git add` refuses an ignored path, so a save that wrote one fails, and
      // without `-x` clean would leave that file behind.
      for (const part of inParts(created))
        await git(['clean', '-f', '-x', '--', ...part]);
    },
    // The removals come first, so a file never meets the one it takes the place of.
    async checkoutFrom(ref, paths) {
      if (paths.length === 0) return;
      assertRef(ref);
      const full = paths.map((path) => repoPath(scope, path));
      const there = await pathsAt(ref, full);
      for (const path of full)
        if (!there.has(path))
          await rm(join(state.repoDir, path), { force: true });
      const present = full.filter((path) => there.has(path));
      await withPaths(present, (from) => git(['checkout', ref, ...from]));
    },
    async assertIndexWritable() {
      await git(['update-index', '--force-write-index']);
    },
    // `git grep` exits 1 when no file holds the text.
    async mentions(text) {
      try {
        await git(['grep', '-q', '-F', '-e', text, '--', scope]);
        return true;
      } catch (error: unknown) {
        if (error instanceof GitError && error.exitCode === 1) return false;
        throw error;
      }
    },
    // Refuses a save off `cms/work`: committing there would put the save on another branch.
    async commitSave(paths, message, author, { allowEmpty = false } = {}) {
      if (paths.length === 0 && !allowEmpty)
        throw new Error('commitSave needs at least one path');
      const head = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      if (head !== WORK)
        throw new Error(
          `HEAD is on ${head}, not ${WORK}. A save needs ${WORK} checked out.`,
        );
      const full = paths.map((path) => repoPath(scope, path));
      await withPaths(full, (from) => git(['add', '-A', ...from]));
      if (!allowEmpty && !(await isStaged(full))) return null;
      const messageFile = join(state.repoDir, MESSAGE_FILE);
      await writeFile(messageFile, message);
      // `--only` with no paths commits HEAD's tree, so nothing that is staged goes in.
      const empty = allowEmpty ? ['--allow-empty', '--only'] : [];
      const commit = (from: readonly string[]): Promise<string> =>
        git(
          ['commit', ...empty, `--file=${MESSAGE_FILE}`, ...from],
          authorEnv(author),
        );
      try {
        if (full.length === 0) await commit([]);
        else await withPaths(full, commit);
      } finally {
        await rm(messageFile, { force: true });
      }
      return (await git(['rev-parse', 'HEAD'])).trim();
    },
    // Checks the folder, makes the parent folder, then adds the worktree detached at `ref`.
    async worktreeAdd(ref, dir) {
      assertRef(ref);
      const target = worktreePath(worktreesDir, dir);
      await mkdir(worktreesDir, { recursive: true, mode: 0o755 });
      await git(['worktree', 'add', '--detach', target, ref]);
      return target;
    },
    async worktreePrune() {
      await git(['worktree', 'prune']);
    },
  };

  // `cat-file blob` prints the stored bytes. `ls-tree` prints `<mode> <type> <sha>` for a file, and nothing when the path is missing.
  async function blobBytesAt(
    ref: string,
    full: string,
  ): Promise<Buffer | null> {
    const entry = await git(['ls-tree', '-z', ref, '--', full]);
    if (entry.split(' ')[1] !== 'blob') return null;
    return gitBytes(['cat-file', 'blob', `${ref}:${full}`]);
  }

  async function showAtBytes(
    ref: string,
    path: string,
  ): Promise<Buffer | null> {
    assertRef(ref);
    const full = repoPath(scope, path);
    return keptBytes.read(ref, full, () => blobBytesAt(ref, full));
  }

  // Reads the files that `paths` name at `ref` before they are read one by one, and keeps them as `showAtBytes` does. One
  // `ls-tree` per part of the paths tells the blobs and their sizes. `cat-file --batch` reads the blobs the cap has room
  // for, in batches no bigger than `batchBytes`. The rest, and a file bigger than a batch, are read one by one as
  // `showAtBytes` reads them: the cap would drop bytes that a batch read for it. A read that starts meanwhile waits for
  // the one here. A batch that fails fails the call, and the files it had not read yet are read again by the next read.
  async function warmAt(ref: string, paths: readonly string[]): Promise<void> {
    assertRef(ref);
    const reserved = keptBytes.reserve(
      ref,
      paths.map((path) => repoPath(scope, path)),
    );
    // The paths whose reservation is still to be settled, so that a failure fails only those.
    const open = new Set(reserved.keys());
    try {
      if (open.size === 0) return;
      const listed = new Map<string, BlobEntry>();
      for (const part of inParts([...open])) {
        const output = await git([
          'ls-tree',
          '-r',
          '-l',
          '-z',
          ref,
          '--',
          ...part,
        ]);
        for (const [path, entry] of parseLsTree(output))
          listed.set(path, entry);
      }
      const blobs: (BlobEntry & { path: string; settle: Reservation })[] = [];
      for (const [path, settle] of reserved) {
        const entry = listed.get(path);
        // A path that is no blob at `ref` is no file there, as `showAtBytes` answers.
        if (entry === undefined) {
          settle.settle(null);
          open.delete(path);
        } else blobs.push({ ...entry, path, settle });
      }
      // The blobs the cap has room for, in their order. The first one that does not fit ends them.
      const fitting: typeof blobs = [];
      const rest: typeof blobs = [];
      let room = keptBytes.room(ref);
      for (const blob of blobs) {
        if (rest.length === 0 && blob.size <= room) {
          fitting.push(blob);
          room -= blob.size;
        } else rest.push(blob);
      }
      const { batches, alone } = batchesOf(fitting, keptBytes.batchBytes);
      for (const blob of alone) {
        blob.settle.settle(await blobBytesAt(ref, blob.path));
        open.delete(blob.path);
      }
      for (const batch of batches) {
        const shas = batch.map((blob) => blob.sha);
        const bytes = parseCatFileBatch(
          await gitBytes(
            ['cat-file', '--batch'],
            undefined,
            Buffer.from(`${shas.join('\n')}\n`),
          ),
          shas,
        );
        batch.forEach((blob, at) => {
          blob.settle.settle(bytes[at] ?? null);
          open.delete(blob.path);
        });
      }
      // After the batches, so that the bytes read one by one do not take the room the batches were given.
      for (const blob of rest) {
        blob.settle.settle(await blobBytesAt(ref, blob.path));
        open.delete(blob.path);
      }
    } catch (error: unknown) {
      for (const path of open) reserved.get(path)?.fail(error);
      throw error;
    }
  }

  // The ones of the repo paths `full` that `ref` has a file at.
  async function pathsAt(
    ref: string,
    full: readonly string[],
  ): Promise<ReadonlySet<string>> {
    const listed = new Set<string>();
    for (const part of inParts(full)) {
      const output = await git([
        'ls-tree',
        '-z',
        '--name-only',
        ref,
        '--',
        ...part,
      ]);
      for (const path of output.split('\0')) if (path !== '') listed.add(path);
    }
    return listed;
  }

  // Whether the index differs from HEAD at one of the paths.
  async function isStaged(full: readonly string[]): Promise<boolean> {
    for (const part of inParts(full)) {
      const staged = await git([
        'diff',
        '--cached',
        '--name-only',
        '-z',
        '--',
        ...part,
      ]);
      if (staged !== '') return true;
    }
    return false;
  }

  // Runs `work` with the options that give git `paths` in a file, so that no list is too long for a command line. The
  // callers hold the repo lock, so one file serves them all. With no paths `work` does not run: git takes an empty list
  // as no list, so `reset` would take everything and `checkout <ref>` would leave the branch.
  async function withPaths(
    paths: readonly string[],
    work: (from: string[]) => Promise<unknown>,
  ): Promise<void> {
    if (paths.length === 0) return;
    const file = join(state.repoDir, PATHS_FILE);
    await writeFile(file, paths.map((path) => `${path}\0`).join(''));
    try {
      await work([`--pathspec-from-file=${PATHS_FILE}`, '--pathspec-file-nul']);
    } finally {
      await rm(file, { force: true });
    }
  }

  return {
    locked: (holder, work) => mutex.run(holder, () => work(tx)),
    async fetchOrigin() {
      try {
        await fetchRemote();
        const upstream = (await git(['rev-parse', `origin/${branch}`])).trim();
        return { ok: true, upstream };
      } catch (error: unknown) {
        return { ok: false, syncError: syncErrorOf(error, remote, signIn) };
      }
    },
    changedPaths: (from) =>
      from === undefined ? changedPaths() : changedSince(from),
    async showAt(ref, path) {
      const bytes = await showAtBytes(ref, path);
      return bytes === null ? null : bytes.toString('utf8');
    },
    showAtBytes,
    warmAt,
    mergeBase,
    revParse,
    overwrittenSince: () => overwrittenSince(),
    askedSince: () => askedSince(),
    committedFiles,
    changesetReader,
  };
}

// The current bundle, or null when there is none or its files cannot be read. An unreadable bundle counts as none,
// so the change is `code` (a rebuild), not a sync error.
async function currentBundle(bundles: BundleStore): Promise<Bundle | null> {
  try {
    return await bundles.current();
  } catch (error: unknown) {
    if (error instanceof BundleError) return null;
    throw error;
  }
}

// A failed fetch as a sync error. A git failure keeps the `RepoError` kind that `ensureRepo` gives the same failure.
function syncErrorOf(
  error: unknown,
  remote: string,
  signIn: CredentialVariable | undefined,
): SyncError {
  if (error instanceof GitError) {
    const { kind, message } = repoErrorOf(error, remote, signIn);
    return { kind, message };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { kind: 'failed', message: redact(message) };
}

/**
 * Reads the `CMS-Overwrote` values of a `git log` in the order it prints them: oldest first, one value per line, each
 * `<document key> <upstream sha>`. The sha is what follows the last space, so a key may hold spaces (a `file()` id can).
 * A line without a key or a sha is skipped. A later line for a key replaces an earlier one, and a later line with
 * `-` for the sha cancels it (an undo of the document writes one).
 */
export function parseOverwrote(output: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of output.split('\n')) {
    const space = line.lastIndexOf(' ');
    if (space <= 0 || space === line.length - 1) continue;
    const key = line.slice(0, space);
    const sha = line.slice(space + 1);
    if (sha === NO_SHA) found.delete(key);
    else found.set(key, sha);
  }
  return found;
}

/**
 * Reads the output of `git diff --name-status -z --no-renames`: pairs of a status letter and a path, each ending
 * in NUL. Strips the site folder `scope` from each path. Unknown letters throw, rather than guess.
 */
export function parseNameStatus(output: string, scope: string): ChangedPath[] {
  const fields = output.split('\0').filter((field) => field !== '');
  const changes: ChangedPath[] = [];
  for (let index = 0; index < fields.length; index += 2) {
    changes.push({
      path: siteRelative(scope, fields[index + 1] ?? ''),
      status: statusOf(fields[index] ?? ''),
    });
  }
  return changes;
}

/**
 * Reads the renames of `git diff -M --name-status -z`. A rename's status is `R<score>`, followed by its source
 * and its destination paths; every other status has one path. Returns each rename whose source is in the site folder
 * `scope`, as source to destination, both site-relative (see `fromSite`). A rename from outside the folder is left out:
 * no saved document lives there.
 */
export function parseRenames(
  output: string,
  scope: string,
): Map<string, string> {
  const fields = output.split('\0').filter((field) => field !== '');
  const renames = new Map<string, string>();
  let index = 0;
  while (index < fields.length) {
    if ((fields[index] ?? '').startsWith('R')) {
      const source = fields[index + 1] ?? '';
      const destination = fields[index + 2] ?? '';
      if (scope === '.' || source.startsWith(`${scope}/`))
        renames.set(fromSite(scope, source), fromSite(scope, destination));
      index += 3;
    } else index += 2;
  }
  return renames;
}

// A repo path as a path from the site folder. Inside the folder it loses the folder; outside, it goes up with
// `../` once for each folder of the site, so it still reads from the site. With the site at the root, nothing changes.
function fromSite(scope: string, path: string): string {
  if (scope === '.') return path;
  if (path.startsWith(`${scope}/`)) return path.slice(scope.length + 1);
  return `${'../'.repeat(scope.split('/').length)}${path}`;
}

// The git path of a site-relative one. The path is checked first, so `..` or an absolute path never reaches git.
function repoPath(scope: string, path: string): string {
  assertRelativePath(path);
  return posix.join(scope, path);
}

// Removes the site folder from a repo path. At the repo root (`.`) nothing is removed.
function siteRelative(scope: string, path: string): string {
  if (scope === '.') return path;
  return path.slice(`${scope}/`.length);
}

// Maps a `git diff --name-status` letter. A type change (`T`) is a modification of the path.
function statusOf(letter: string): ChangeStatus {
  if (letter === 'A') return 'created';
  if (letter === 'D') return 'deleted';
  if (letter === 'M' || letter === 'T') return 'modified';
  throw new Error(
    `git diff gave an unexpected status ${JSON.stringify(letter)}`,
  );
}

// A worktree is a folder directly inside the worktrees folder. Anything else (`.`, `..`, a nested path) is refused.
function worktreePath(worktreesDir: string, dir: string): string {
  assertRelativePath(dir);
  const target = resolve(worktreesDir, dir);
  if (dirname(target) !== resolve(worktreesDir))
    throw new Error(
      `worktree ${JSON.stringify(dir)} must be one folder directly inside the worktrees folder`,
    );
  return target;
}

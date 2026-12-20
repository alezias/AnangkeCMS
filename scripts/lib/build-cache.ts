// A content-hash cache for build outputs that tests need (the sample-site preview bundle, the editor bundle). The
// key is a hash of everything the build reads, so an unchanged input reuses the previous output and a changed one
// builds again. An entry carries a digest of its files, written last, so a half-written or damaged entry is not served:
// it is removed and built again.
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

/** Written last into an entry; holds the digest of the entry's other files. */
export const MARKER = '.complete';

// Folders that hold tool output, not input. A build writes to some of them while it runs.
const SKIPPED = new Set(['node_modules', '.astro', '.build', 'dist', '.cache']);

export interface KeyInputs {
  /** Folders and files the build reads, as paths. A folder is read recursively. */
  readonly paths: readonly string[];
  /** Other facts the output depends on (the Node version, an environment switch), by name. */
  readonly values: Readonly<Record<string, string>>;
  /** Paths are hashed relative to this folder, so the key does not depend on where the repo is checked out. */
  readonly root: string;
}

/** The files under `path` (or `path` itself), as forward-slash paths relative to `root`, sorted. */
function filesUnder(
  root: string,
  path: string,
  skipped: ReadonlySet<string>,
): string[] {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile())
    return [relative(root, path).split(sep).join('/')];
  const found: string[] = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (skipped.has(entry.name)) continue;
    found.push(...filesUnder(root, join(path, entry.name), skipped));
  }
  return found.sort();
}

function digestFiles(root: string, files: readonly string[]): string {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(
      createHash('sha256')
        .update(readFileSync(join(root, file)))
        .digest(),
    );
  }
  return hash.digest('hex');
}

/** The cache key of a build: a hash of the names and contents of every input file and of the named values. */
export function cacheKey(inputs: KeyInputs): string {
  const files = [
    ...new Set(
      inputs.paths.flatMap((path) => filesUnder(inputs.root, path, SKIPPED)),
    ),
  ].sort();
  const values = Object.entries(inputs.values)
    .map(([name, value]) => `${name}=${value}`)
    .sort();
  return createHash('sha256')
    .update(digestFiles(inputs.root, files))
    .update(`\0${JSON.stringify(values)}`)
    .digest('hex')
    .slice(0, 32);
}

/** True when the environment asks to skip the cache: every build runs, nothing is read or stored. */
export function cacheBypassed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NO_BUNDLE_CACHE === '1';
}

function entryDigest(dir: string): string {
  return digestFiles(dir, filesUnder(dir, dir, new Set([MARKER])));
}

/** True when `dir` is a finished entry whose files still match the digest written with it. */
function isIntact(dir: string): boolean {
  try {
    return readFileSync(join(dir, MARKER), 'utf8') === entryDigest(dir);
  } catch {
    return false;
  }
}

// Entries kept in a cache folder; the least recently stored are removed when a new one is added, except one that a
// build holds a lock on.
const KEEP_ENTRIES = 6;
const LOCK_SUFFIX = '.lock';
// A lock older than this belongs to a run that died; a build takes about a minute.
const STALE_LOCK_MS = 5 * 60_000;

function pruneOldEntries(cacheRoot: string, keep: string): void {
  const entries = readdirSync(cacheRoot, { withFileTypes: true })
    .filter(
      (item) =>
        item.isDirectory() &&
        item.name !== keep &&
        !item.name.endsWith(LOCK_SUFFIX),
    )
    .map((item) => ({
      path: join(cacheRoot, item.name),
      time: statSync(join(cacheRoot, item.name)).mtimeMs,
    }))
    .sort((a, b) => b.time - a.time);
  for (const old of entries.slice(KEEP_ENTRIES - 1)) {
    if (existsSync(`${old.path}${LOCK_SUFFIX}`)) continue;
    rmSync(old.path, { recursive: true, force: true });
  }
}

/**
 * Takes the build lock of one key: a folder made with mkdir, which only one process can make. False when another run
 * holds it. A lock older than STALE_LOCK_MS is taken over.
 */
function takeLock(lock: string): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(lock);
      return true;
    } catch (error) {
      if (
        !(error instanceof Error && 'code' in error && error.code === 'EEXIST')
      )
        throw error;
      let age: number;
      try {
        age = Date.now() - statSync(lock).mtimeMs;
      } catch {
        // Released between the two calls: try again.
        continue;
      }
      if (age < STALE_LOCK_MS) return false;
      rmSync(lock, { recursive: true, force: true });
    }
  }
  return false;
}

/**
 * Removes the folders a build wrote next to its output (`<out>-regions`) and says whether any held a file. Those are
 * not part of the entry, so a build that filled one cannot be served from the cache.
 */
function dropSiblings(output: string): boolean {
  const prefix = `${basename(output)}-`;
  const cacheRoot = join(output, '..');
  let hadFiles = false;
  for (const name of readdirSync(cacheRoot)) {
    if (!name.startsWith(prefix)) continue;
    const sibling = join(cacheRoot, name);
    if (filesUnder(sibling, sibling, new Set()).length > 0) hadFiles = true;
    rmSync(sibling, { recursive: true, force: true });
  }
  return hadFiles;
}

export interface CachedBuild {
  /** Where the cache keeps its entries, one folder per key. */
  readonly cacheRoot: string;
  readonly key: string;
  /** The folder the caller wants the output in. It must not exist or must be empty. */
  readonly target: string;
  /** Builds the output into the folder it is given. */
  readonly build: (dir: string) => void | Promise<void>;
  readonly env?: NodeJS.ProcessEnv;
}

function copyEntry(entry: string, target: string): void {
  cpSync(entry, target, { recursive: true });
  rmSync(join(target, MARKER), { force: true });
}

/**
 * Puts the output of `build` in `target`: a copy of the cached entry for `key` when it is intact, otherwise a fresh
 * build, which is also stored. With NO_BUNDLE_CACHE=1, or when another run is building the same key, the build runs
 * straight into `target` and the cache is left alone. Returns whether the cache served it.
 */
export async function buildThroughCache(job: CachedBuild): Promise<boolean> {
  if (cacheBypassed(job.env)) {
    await job.build(job.target);
    return false;
  }
  const entry = join(job.cacheRoot, job.key);
  if (existsSync(entry) && isIntact(entry)) {
    copyEntry(entry, job.target);
    return true;
  }
  mkdirSync(job.cacheRoot, { recursive: true });
  const lock = `${entry}${LOCK_SUFFIX}`;
  if (!takeLock(lock)) {
    await job.build(job.target);
    return false;
  }
  let outcome: 'hit' | 'built' | 'uncacheable' | undefined;
  try {
    // Another run may have finished this key before the lock was ours.
    if (existsSync(entry)) {
      if (isIntact(entry)) outcome = 'hit';
      else rmSync(entry, { recursive: true, force: true });
    }
    if (outcome === undefined) {
      // Built in place: a build writes its own output path into some files (the preview bundle does), so the path it
      // is built at must be the one the entry keeps. The marker is written last, so an entry cut short is never served.
      try {
        await job.build(entry);
        outcome = dropSiblings(entry) ? 'uncacheable' : 'built';
        if (outcome === 'built')
          writeFileSync(join(entry, MARKER), entryDigest(entry));
      } catch (error) {
        rmSync(entry, { recursive: true, force: true });
        throw error;
      }
      if (outcome === 'built') pruneOldEntries(job.cacheRoot, job.key);
    }
    if (outcome === 'uncacheable')
      rmSync(entry, { recursive: true, force: true });
    else copyEntry(entry, job.target);
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
  // The output does not fit in one folder: build it where the caller wants it, as without a cache.
  if (outcome === 'uncacheable') await job.build(job.target);
  return outcome === 'hit';
}

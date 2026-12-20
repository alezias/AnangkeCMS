// A content-hash cache for build outputs that tests need (the sample-site preview bundle, the editor bundle). The
// key is a hash of everything the build reads, so an unchanged input reuses the previous output and a changed one
// builds again. An entry is written to a temporary folder and renamed into place, and carries a digest of its files,
// so a half-written or damaged entry is not served: it is removed and built again.
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, sep } from 'node:path';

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

// Entries kept in a cache folder; the least recently stored are removed when a new one is added.
const KEEP_ENTRIES = 6;

function pruneOldEntries(cacheRoot: string, keep: string): void {
  const entries = readdirSync(cacheRoot, { withFileTypes: true })
    .filter(
      (item) =>
        item.isDirectory() &&
        item.name !== keep &&
        !item.name.includes('.tmp-'),
    )
    .map((item) => ({
      path: join(cacheRoot, item.name),
      time: statSync(join(cacheRoot, item.name)).mtimeMs,
    }))
    .sort((a, b) => b.time - a.time);
  for (const old of entries.slice(KEEP_ENTRIES - 1))
    rmSync(old.path, { recursive: true, force: true });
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

/**
 * Puts the output of `build` in `target`: a copy of the cached entry for `key` when it is intact, otherwise a fresh
 * build, which is also stored. With NO_BUNDLE_CACHE=1 the build runs straight into `target` and the cache is not
 * touched. Returns whether the cache served it.
 */
export async function buildThroughCache(job: CachedBuild): Promise<boolean> {
  if (cacheBypassed(job.env)) {
    await job.build(job.target);
    return false;
  }
  const entry = join(job.cacheRoot, job.key);
  if (existsSync(entry)) {
    if (isIntact(entry)) {
      cpSync(entry, job.target, { recursive: true });
      rmSync(join(job.target, MARKER), { force: true });
      return true;
    }
    rmSync(entry, { recursive: true, force: true });
  }
  mkdirSync(job.cacheRoot, { recursive: true });
  const temp = join(
    job.cacheRoot,
    `${job.key}.tmp-${process.pid}-${Date.now()}`,
  );
  try {
    await job.build(temp);
    writeFileSync(join(temp, MARKER), entryDigest(temp));
    try {
      renameSync(temp, entry);
    } catch (error) {
      // Another run stored the same key first; its entry is as good as ours.
      if (!existsSync(entry)) throw error;
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  pruneOldEntries(job.cacheRoot, job.key);
  cpSync(entry, job.target, { recursive: true });
  rmSync(join(job.target, MARKER), { force: true });
  return false;
}

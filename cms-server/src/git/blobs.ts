// Reads of many files of one commit, as batches: one `ls-tree` tells which paths are blobs and how big they are, and
// one `cat-file --batch` per batch gives their bytes. One read per file starts two git processes for each file, and a
// request that reads thirty files would start sixty. The parsers here take git's output as it is: `-z` records, and
// sizes read from the headers, never from lines, so a blob's bytes come back exactly.
import { GitError } from './exec.ts';

/** A blob of a commit: its object name and its size in bytes. */
export interface BlobEntry {
  readonly sha: string;
  readonly size: number;
}

// One `ls-tree -r -l -z` record: the mode, the type, the object name, the size (`-` for a tree or a commit), a tab, and
// the path, which is the rest of the record.
const LS_TREE_RECORD = /^\d{6} (\w+) ([0-9a-f]{40,64}) +(\d+|-)\t/;

/**
 * The blobs of `ls-tree -r -l -z` output, by path. A folder, a submodule and a path that is not there are left out, so
 * a path missing from the answer is no blob. A symlink is a blob.
 */
export function parseLsTree(output: string): Map<string, BlobEntry> {
  const blobs = new Map<string, BlobEntry>();
  for (const record of output.split('\0')) {
    if (record === '') continue;
    const match = LS_TREE_RECORD.exec(record);
    if (match === null)
      throw new GitError(
        'failed',
        'git ls-tree printed a record it cannot read',
      );
    const [head, type, sha, size] = match;
    if (type !== 'blob' || size === undefined || sha === undefined) continue;
    blobs.set(record.slice(head?.length ?? 0), { sha, size: Number(size) });
  }
  return blobs;
}

/**
 * The bytes of each blob named by `shas`, in that order, from the output of `cat-file --batch` on them. Each reply is a
 * header line, `<sha> blob <size>`, then exactly `size` bytes and a newline. Each blob is copied out, so the output can be
 * let go. Any other reply, and any output that ends early or has more, is an error: a partial answer is never returned.
 */
export function parseCatFileBatch(
  output: Buffer,
  shas: readonly string[],
): Buffer[] {
  const blobs: Buffer[] = [];
  let at = 0;
  for (const sha of shas) {
    const lineEnd = output.indexOf(0x0a, at);
    const header =
      lineEnd === -1 ? [] : output.toString('latin1', at, lineEnd).split(' ');
    const size = Number(header[2]);
    const start = lineEnd + 1;
    const end = start + size;
    if (
      header.length !== 3 ||
      header[0] !== sha ||
      header[1] !== 'blob' ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      output[end] !== 0x0a
    )
      throw unreadableBatch();
    blobs.push(Buffer.from(output.subarray(start, end)));
    at = end + 1;
  }
  if (at !== output.length) throw unreadableBatch();
  return blobs;
}

function unreadableBatch(): GitError {
  return new GitError(
    'failed',
    'git cat-file --batch printed a reply it cannot read',
  );
}

/**
 * The items in batches whose sizes add up to `limit` bytes at most, in their order. An item over `limit` is in no batch:
 * `alone` holds it, and the caller reads it as one file.
 */
export function batchesOf<T extends { readonly size: number }>(
  items: readonly T[],
  limit: number,
): { batches: T[][]; alone: T[] } {
  const batches: T[][] = [];
  const alone: T[] = [];
  let batch: T[] = [];
  let total = 0;
  for (const item of items) {
    if (item.size > limit) {
      alone.push(item);
      continue;
    }
    if (total + item.size > limit && batch.length > 0) {
      batches.push(batch);
      batch = [];
      total = 0;
    }
    batch.push(item);
    total += item.size;
  }
  if (batch.length > 0) batches.push(batch);
  return { batches, alone };
}

/** The most bytes of paths one `ls-tree` takes on its command line. A longer list lists the whole tree instead. */
const MAX_PATH_ARG_BYTES = 8 * 1024;

/**
 * The paths to give `ls-tree` after `--`, or none when they are too many for one command line. With none, `ls-tree`
 * lists the whole tree, and the caller picks its own paths out of the answer.
 */
export function pathArgsOf(paths: readonly string[]): readonly string[] {
  const bytes = paths.reduce(
    (sum, path) => sum + Buffer.byteLength(path) + 1,
    0,
  );
  return bytes <= MAX_PATH_ARG_BYTES ? paths : [];
}

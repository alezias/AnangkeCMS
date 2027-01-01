// Which documents of the bundle are still there. The bundle is as old as its build, so it can hold a document that was
// removed since: saved and never published, then undone or deleted, or deleted on the remote. The commit of cms/work
// does not have such a file. A file that the commit has and the disk lacks is damage, not a removal: its document stays.
import { realpath } from 'node:fs/promises';
import type { DocumentEntry } from '../bundle/read.ts';
import type { ChangesetRepo } from './changeset.ts';
import {
  entryOf,
  type FileReads,
  readFileOnce,
  realPathInside,
} from './read.ts';

// This runs in every save over the whole bundle. Looking at all documents at once holds that many file requests in
// memory together, which grows the process.
const AT_A_TIME = 8;

/**
 * The documents of `documents` that were not removed, in their order. A document that is on the disk stays, such as one
 * below a linked folder, which the commit does not list. Git is read once, and only when a document is missing.
 */
export async function standingDocuments(
  documents: Iterable<DocumentEntry>,
  {
    repo,
    siteFolder,
  }: { readonly repo: ChangesetRepo; readonly siteFolder: string },
): Promise<DocumentEntry[]> {
  const reads: FileReads = new Map();
  const all = [...documents];
  let real: Promise<string> | undefined;
  const realRoot = (root: string) => (real ??= realpath(root));
  const there: boolean[] = [];
  for (let from = 0; from < all.length; from += AT_A_TIME) {
    const group = all.slice(from, from + AT_A_TIME);
    there.push(
      ...(await Promise.all(
        group.map((document) =>
          isOnDisk(document, siteFolder, reads, realRoot),
        ),
      )),
    );
  }
  if (there.every(Boolean)) return all;
  const committed = await repo.committedFiles();
  const stands = await Promise.all(
    all.map(
      async (document, at) =>
        there[at] === true ||
        (await isDamaged(document, committed, siteFolder, reads)),
    ),
  );
  return all.filter((_, at) => stands[at]);
}

/** Whether the working copy has the document: its file, and for an entry of a shared file the entry. */
async function isOnDisk(
  document: DocumentEntry,
  siteFolder: string,
  reads: FileReads,
  realRoot: (root: string) => Promise<string>,
): Promise<boolean> {
  const { file, format, entryKey } = document;
  if (file === undefined) return true;
  // The entry is only looked up: its revision would hash every entry of the file.
  if (entryKey !== undefined) {
    const read = await readFileOnce(siteFolder, file, format, reads);
    if (read === null) return false;
    const outcome = read.parse();
    // A file that does not read cannot say that the entry was removed.
    if (outcome === null || 'error' in outcome) return true;
    return entryOf(outcome.value, entryKey) !== undefined;
  }
  // The file is not opened: this runs for every document of the bundle. A path that cannot be followed is left to git.
  try {
    return (await realPathInside(siteFolder, file, realRoot)) !== null;
  } catch {
    return false;
  }
}

/** Whether a missing document is damage: the commit has its file and the disk does not. */
async function isDamaged(
  { file, format, entryKey }: DocumentEntry,
  committed: ReadonlySet<string>,
  siteFolder: string,
  reads: FileReads,
): Promise<boolean> {
  if (file === undefined || !committed.has(file)) return false;
  // An entry that is gone from a file that reads was removed.
  return (
    entryKey === undefined ||
    (await readFileOnce(siteFolder, file, format, reads)) === null
  );
}

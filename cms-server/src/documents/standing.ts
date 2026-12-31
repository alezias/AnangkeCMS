// Which documents of the bundle are still there. The bundle is as old as its build, so it can hold a document that was
// removed since: saved and never published, then undone or deleted, or deleted on the remote. The commit of cms/work
// does not have such a file. A file that the commit has and the disk lacks is damage, not a removal: its document stays.
import type { Bundle, DocumentEntry } from '../bundle/read.ts';
import type { ChangesetRepo } from './changeset.ts';
import { type FileReads, readFileOnce } from './read.ts';
import { revisionOfDocument } from './revision.ts';

/**
 * `bundle` without its removed documents. A changeset read with it gives a created record to a document that was made
 * again at the key of a removed one, which it would not do for a key the bundle holds.
 */
export async function standingBundle(
  bundle: Bundle,
  from: { readonly repo: ChangesetRepo; readonly siteFolder: string },
): Promise<Bundle> {
  const standing = await standingDocuments(bundle.documents.values(), from);
  return {
    ...bundle,
    documents: new Map(standing.map((document) => [document.key, document])),
  };
}

/** The documents of `documents` that were not removed, in their order. Git is read once. */
export async function standingDocuments(
  documents: Iterable<DocumentEntry>,
  {
    repo,
    siteFolder,
  }: { readonly repo: ChangesetRepo; readonly siteFolder: string },
): Promise<DocumentEntry[]> {
  const committed = await repo.committedFiles();
  const reads: FileReads = new Map();
  const all = [...documents];
  const stands = await Promise.all(
    all.map((document) => isStanding(document, committed, siteFolder, reads)),
  );
  return all.filter((_, at) => stands[at]);
}

async function isStanding(
  document: DocumentEntry,
  committed: ReadonlySet<string>,
  siteFolder: string,
  reads: FileReads,
): Promise<boolean> {
  const { file, format, entryKey } = document;
  if (file === undefined) return true;
  // The usual case, answered without reading the file. An entry of a shared file needs the file's content.
  if (entryKey === undefined && committed.has(file)) return true;
  // A file the commit lacks can still be there to read, such as one below a linked folder.
  if ((await revisionOfDocument(siteFolder, document, reads, false)) !== null)
    return true;
  // The file or the entry is missing. An entry that is gone from a file that reads was removed.
  return (
    entryKey !== undefined &&
    committed.has(file) &&
    (await readFileOnce(siteFolder, file, format, reads)) === null
  );
}

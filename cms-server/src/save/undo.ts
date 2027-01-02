// The undo of saved changes (POST /api/changes/undo): the named documents, or all of them, go back to the published
// version, which is the merge base of cms/work and origin. It copies the merge base's files back and never writes a
// published value through a codec, so formatting and line endings come back, and so does a value that the schema now
// refuses. A shared `file()` file whose other entries keep their saved changes also starts from the merge base's file,
// and gets those entries applied to it. When the merge base has no such file, the file stays and loses only the undone
// entries. The result is one new commit on cms/work: history is not rewritten.
// Keys come from content and from the request, so they only go into Maps and Sets, and a file path never comes from one:
// every path is one the changeset found.
import { readFile, rm } from 'node:fs/promises';
import { join, posix } from 'node:path';
import {
  apiError,
  type ConflictingDocument,
  type UndoBody,
  type UndoRequest,
} from 'cms-contract';
import type { Bundle, DocumentEntry } from '../bundle/read.ts';
import { codecFor } from '../codecs/by-format.ts';
import { changeEntry, type EntryChange } from '../codecs/file-entries.ts';
import {
  beforeOf,
  type ChangedDocument,
  type ChangesetRepo,
  type ChangesetWithTombstones,
  changesetWithTombstones,
  recordsBundleLacks,
} from '../documents/changeset.ts';
import { formatOfPath } from '../documents/paths.ts';
import {
  entriesOf,
  entryOf,
  type FileReads,
  readFileOnce,
} from '../documents/read.ts';
import { writeFileAtomic } from '../fs/atomic.ts';
import { cancelOverwroteTrailer, type Repo, type RepoTx } from '../git/ops.ts';
import { isPublicImage } from '../media/public-images.ts';
import { revisionConflict, visibleDocuments } from './conflicts.ts';
import type { SaveStop } from './context.ts';
import { checkUndoReferences } from './delete-guard.ts';
import { type SaveInput, underSaveLock } from './pipeline.ts';
import { needsRebuild } from './rebuild.ts';

/** What an undo needs from the outside. */
export interface UndoInput
  extends Pick<
    SaveInput,
    'author' | 'bundles' | 'siteFolder' | 'config' | 'log' | 'guard' | 'gate'
  > {
  readonly request: UndoRequest;
  /** Called after the commit, under the lock, when the undone documents need a new bundle. */
  readonly onRebuild?: (() => void) | undefined;
  /** Called after the commit, under the lock. */
  readonly onCommit?: (() => void) | undefined;
}

/** The answer of an undo: whether a rebuild was asked, or why nothing was done. */
export type UndoAnswer =
  | { readonly status: 200; readonly body: UndoBody }
  | SaveStop;

/** The saved changes as the undo reads them, and the documents it takes back. */
interface Saved extends ChangesetWithTombstones {
  readonly input: UndoInput;
  readonly bundle: Bundle;
  readonly repo: ChangesetRepo;
  /** The documents of the bundle, the ones it lacks, and the ones the saved changes deleted. */
  readonly known: ReadonlyMap<string, DocumentEntry>;
  /** The changes of each changed document. A key has two when a file of another name took its file's place. */
  readonly changes: ReadonlyMap<string, readonly ChangedDocument[]>;
  /** The keys of the documents that go back. */
  readonly undone: ReadonlySet<string>;
  /** The values the undone documents have now, before anything is written. */
  readonly stored: ReadonlyMap<string, unknown>;
  readonly reads: FileReads;
}

/** A shared file that keeps saved changes, and the edits that leave it with them. */
interface KeptFile {
  readonly path: string;
  /**
   * Whether the merge base has the file. The edits are then the saved changes that stay, over the merge base's file.
   * Otherwise they remove the undone entries from the file as it is.
   */
  readonly published: boolean;
  readonly changes: readonly EntryChange[];
}

/** One saved change that stays in a shared file that the undo puts back. */
interface KeptEntry {
  readonly key: string;
  readonly entryId: string;
}

/** Everything the write needs, read and checked before anything is written. */
interface UndoPlan {
  readonly base: string;
  /** The paths that go back to the merge base. */
  readonly paths: readonly string[];
  readonly kept: readonly KeptFile[];
  /** The images added by the saved changes that an undone document uses. Each goes unless a file that stays names it. */
  readonly images: readonly string[];
  readonly message: string;
  readonly rebuild: boolean;
}

/** Takes the documents of `input.request` back to what is published, as one commit, under the lock of a save. */
export async function undoChanges(
  input: UndoInput,
  repo: Repo,
): Promise<UndoAnswer> {
  return underSaveLock(repo, input, async (tx, bundle): Promise<UndoAnswer> => {
    const saved = await readSaved(input, bundle, await repo.changesetReader());
    if ('status' in saved) return saved;
    const plan = await planUndo(saved);
    if ('status' in plan) return plan;
    // Nothing differs from the published version: "all" with nothing saved.
    if (plan.paths.length > 0 || plan.kept.length > 0) {
      const failed = await writeUndo(input, tx, plan);
      if (failed !== undefined) return failed;
      afterCommit(input, plan);
    }
    return { status: 200, body: { rebuild: plan.rebuild } };
  });
}

/**
 * Reads the changeset and checks the revisions the client saw. A named document that has no saved change, and with
 * "all" a changed document that the list leaves out, are conflicts too: the client's list is not current.
 */
async function readSaved(
  input: UndoInput,
  bundle: Bundle,
  repo: ChangesetRepo,
): Promise<Saved | SaveStop> {
  const { siteFolder, request } = input;
  const reading = changesetWithTombstones({ bundle, repo, siteFolder });
  const [found, lacking] = await Promise.all([
    reading,
    recordsBundleLacks(
      { bundle, repo, siteFolder },
      reading.then(({ changeset }) => changeset),
    ),
  ]);
  const changes = new Map<string, ChangedDocument[]>();
  for (const document of found.changeset.documents)
    changes.set(document.key, [...(changes.get(document.key) ?? []), document]);
  // A tombstone comes last, so a document that has a new file keeps the record of that file.
  const known = visibleDocuments(bundle, [...lacking, ...found.tombstones]);
  const seen = new Map(
    request.documents.map(({ document, revision }) => [document, revision]),
  );
  const undone = new Set(request.all === true ? changes.keys() : seen.keys());
  const reads: FileReads = new Map();
  const stored = new Map<string, unknown>();
  const conflicts: ConflictingDocument[] = [];
  for (const key of new Set([...seen.keys(), ...undone])) {
    const { facts, conflict } = await revisionConflict(
      { siteFolder, reads },
      {
        key,
        known: known.get(key),
        seen: changes.has(key) ? seen.get(key) : undefined,
      },
    );
    if (facts?.value !== undefined) stored.set(key, facts.value);
    if (conflict !== undefined) conflicts.push(conflict);
  }
  if (conflicts.length > 0)
    return apiError('conflict', { documents: conflicts });
  return {
    ...found,
    input,
    bundle,
    repo,
    known,
    changes,
    undone,
    stored,
    reads,
  };
}

/** Plans the undo: the paths, what the shared files keep, the images, and every refusal. Writes nothing. */
async function planUndo(saved: Saved): Promise<UndoPlan | SaveStop> {
  const { input, repo, undone } = saved;
  const all = input.request.all === true;
  const changed = await repo.changedPaths();
  const paths = all
    ? changed.map(({ path }) => path)
    : [...new Set([...undone].flatMap((key) => pathsOf(saved, key)))];
  const kept = await keptFiles(saved, new Set(paths));
  if ('status' in kept) return kept;

  // A document that the published version does not have is removed; one that only lost its file comes back.
  const removed = new Set(
    [...undone].filter((key) => isOnly(saved, key, 'created')),
  );
  const published = await publishedValues(saved);
  if (!all) {
    const stop = await checkUndoReferences(
      {
        bundle: saved.bundle,
        siteFolder: input.siteFolder,
        reads: saved.reads,
        documents: saved.known,
        // The known documents hold the removed ones too.
        former: new Map(),
        config: input.config,
        log: input.log,
        undone,
        removed,
        deleted: new Set(
          [...saved.changes.keys()].filter(
            (key) => !undone.has(key) && isOnly(saved, key, 'deleted'),
          ),
        ),
        restored: published,
      },
      input.guard,
    );
    if (stop !== undefined) return stop;
  }

  // A file that stays without having a published copy is only edited: a checkout would remove it.
  const edited = new Set(
    kept.filter((file) => !file.published).map(({ path }) => path),
  );

  return {
    base: await repo.mergeBase(),
    paths: paths.filter((path) => !edited.has(path)),
    kept,
    // "all" puts every added image back anyway: it is one of the paths.
    images: all ? [] : await usedImages(saved, changed),
    message: await commitMessageOf(saved),
    rebuild: rebuildOf(saved, removed, published),
  };
}

/** The changed files of one document. */
function pathsOf(saved: Saved, key: string): string[] {
  return (saved.sources.get(key) ?? []).map(({ path }) => path);
}

/** Whether every saved change of the document has this status. */
function isOnly(
  saved: Saved,
  key: string,
  status: ChangedDocument['status'],
): boolean {
  return (
    saved.changes.get(key)?.every((change) => change.status === status) ?? false
  );
}

/**
 * The shared files among `paths` that also hold a saved change which stays, with that change as an edit of the merge
 * base's file. Such a file must parse, or its entries cannot be told apart and the answer is 422 `unreadable`.
 */
async function keptFiles(
  saved: Saved,
  paths: ReadonlySet<string>,
): Promise<KeptFile[] | SaveStop> {
  const byPath = new Map<string, KeptEntry[]>();
  for (const [key, sources] of saved.sources) {
    if (saved.undone.has(key)) continue;
    for (const { path, entryId } of sources) {
      if (entryId === undefined || !paths.has(path)) continue;
      byPath.set(path, [...(byPath.get(path) ?? []), { key, entryId }]);
    }
  }
  const files: KeptFile[] = [];
  const base = await saved.repo.mergeBase();
  for (const [path, entries] of byPath) {
    const error = entries
      .flatMap(({ key }) => saved.changes.get(key) ?? [])
      .find((change) => change.error !== undefined)?.error;
    if (error !== undefined) {
      const key =
        [...saved.undone].find((undone) =>
          pathsOf(saved, undone).includes(path),
        ) ?? '';
      return apiError('unreadable', {
        key,
        message: `The file holds other saved changes and cannot be read, so only all of its documents can be undone together: ${error.message}`,
        file: path,
      });
    }
    const current = await currentEntries(saved, path);
    if ((await saved.repo.showAtBytes(base, path)) === null) {
      const changes = removalsOf(saved, path, current);
      files.push({ path, published: false, changes });
      continue;
    }
    // New entries are appended, so they are added in the order the file has them now.
    const order = [...current.keys()];
    const changes = entries
      .toSorted((a, b) => order.indexOf(a.entryId) - order.indexOf(b.entryId))
      .map(({ key, entryId }): EntryChange => {
        const value = current.get(entryId);
        if (value === undefined) return { op: 'remove', key: entryId };
        const op = isOnly(saved, key, 'created') ? 'add' : 'replace';
        return { op, key: entryId, value };
      });
    files.push({ path, published: true, changes });
  }
  return files;
}

/** The removal of each undone entry that the shared file at `path` holds. */
function removalsOf(
  saved: Saved,
  path: string,
  current: ReadonlyMap<string, unknown>,
): EntryChange[] {
  return [...saved.undone]
    .flatMap((key) => saved.sources.get(key) ?? [])
    .flatMap(({ path: file, entryId }): EntryChange[] =>
      file === path && entryId !== undefined && current.has(entryId)
        ? [{ op: 'remove', key: entryId }]
        : [],
    );
}

/** The entries of a shared file in the working copy, by id, in the file's order. */
async function currentEntries(
  saved: Saved,
  path: string,
): Promise<ReadonlyMap<string, unknown>> {
  const read = await readFileOnce(
    saved.input.siteFolder,
    path,
    formatOfPath(path),
    saved.reads,
  );
  const outcome = read?.parse();
  if (outcome === undefined || outcome === null || 'error' in outcome)
    return new Map();
  return new Map(entriesOf(outcome.value));
}

/** The published value of each undone document that the merge base has. */
async function publishedValues(saved: Saved): Promise<Map<string, unknown>> {
  return beforeOf({
    bundle: saved.bundle,
    repo: saved.repo,
    changeset: {
      ...saved.changeset,
      documents: saved.changeset.documents.filter(({ key }) =>
        saved.undone.has(key),
      ),
      createdRecords: [...saved.changeset.createdRecords, ...saved.tombstones],
    },
  });
}

/**
 * The files under the media folder and under `public/` that the saved changes added and that an undone document names
 * now. An image is named by its file name, which the CMS makes from the image's bytes.
 */
async function usedImages(
  saved: Saved,
  changed: Awaited<ReturnType<ChangesetRepo['changedPaths']>>,
): Promise<string[]> {
  const folder = posix.join(saved.input.config.media.folder, '/');
  const added = changed
    .filter(
      ({ path, status }) =>
        status === 'created' &&
        (path.startsWith(folder) || isPublicImage(path)),
    )
    .map(({ path }) => path);
  if (added.length === 0) return [];
  const texts: string[] = [];
  for (const key of saved.undone) {
    for (const { path, entryId } of saved.sources.get(key) ?? []) {
      const read = await readFileOnce(
        saved.input.siteFolder,
        path,
        formatOfPath(path),
        saved.reads,
      );
      if (read === null) continue;
      const whole = read.bytes.toString();
      if (entryId === undefined) {
        texts.push(whole);
        continue;
      }
      // Only the text of the undone entry counts, unless the file cannot be parsed.
      const outcome = read.parse();
      texts.push(
        outcome === null || 'error' in outcome
          ? whole
          : (JSON.stringify(entryOf(outcome.value, entryId)) ?? ''),
      );
    }
  }
  return added.filter((image) =>
    texts.some((text) => text.includes(posix.basename(image))),
  );
}

/**
 * The rebuild rule of a save, over the undo as a set of changes, and also when a document comes back that the bundle
 * does not hold: the preview could not show it.
 */
function rebuildOf(
  saved: Saved,
  removed: ReadonlySet<string>,
  published: ReadonlyMap<string, unknown>,
): boolean {
  const changes = [...saved.undone].map((key) => ({
    document: key,
    baseRevision: null,
    deleted: removed.has(key),
    data: published.get(key),
  }));
  return (
    needsRebuild(changes, saved.known, saved.stored) ||
    [...saved.undone].some(
      (key) =>
        isOnly(saved, key, 'deleted') && !saved.bundle.documents.has(key),
    )
  );
}

/**
 * The commit message: a subject, one `undone <key>` line per document, and in the last paragraph a trailer for each
 * overwrite mark that this undo cancels, so the mark does not show again when the document is saved later.
 */
async function commitMessageOf(saved: Saved): Promise<string> {
  const all = saved.input.request.all === true;
  const keys = [...saved.undone].sort();
  const marks = await saved.repo.overwrittenSince();
  const cancelled = all
    ? [...marks.keys()]
    : keys.filter((key) => marks.has(key));
  const subject = all ? 'all saved changes' : `${keys.length} document(s)`;
  return [
    `CMS undo: ${subject}`,
    '',
    ...keys.map((key) => `undone ${key}`),
    ...(cancelled.length === 0
      ? []
      : ['', ...cancelled.map(cancelOverwroteTrailer)]),
  ].join('\n');
}

/** Writes the plan and commits it. A failure at any step restores every path from HEAD, and answers 500. */
async function writeUndo(
  input: UndoInput,
  tx: RepoTx,
  plan: UndoPlan,
): Promise<SaveStop | undefined> {
  const touched = [
    ...new Set([
      ...plan.paths,
      ...plan.kept.map(({ path }) => path),
      ...plan.images,
    ]),
  ];
  try {
    // Files are removed and edited without git, so git must be able to write the index before any of that.
    await tx.assertIndexWritable();
  } catch (error) {
    return apiError('save-failed', {
      message: `Nothing was undone: ${messageOf(error)}`,
    });
  }
  try {
    await tx.checkoutFrom(plan.base, plan.paths);
    for (const file of plan.kept) await applyKept(input.siteFolder, file);
    for (const image of plan.images) {
      // `force`: an image that is already gone from the clone is no failure.
      if (!(await tx.mentions(posix.basename(image))))
        await rm(join(input.siteFolder, image), { force: true });
    }
    await tx.commitSave(touched, plan.message, input.author);
    return undefined;
  } catch (error) {
    let message = `Nothing was undone: ${messageOf(error)}`;
    try {
      await tx.restore(touched);
    } catch (restoreError) {
      input.log.error(
        'the working copy could not be restored after a failed undo',
        { reason: messageOf(restoreError) },
      );
      message = `The undo failed: ${messageOf(error)}; the working copy could not be restored: ${messageOf(restoreError)}`;
    }
    return apiError('save-failed', { message });
  }
}

/** Applies the edits of a shared file that keeps saved changes. */
async function applyKept(siteFolder: string, file: KeptFile): Promise<void> {
  const format = formatOfPath(file.path);
  const codec = codecFor(format);
  if (codec === null) throw new Error(`"${file.path}" cannot be edited`);
  const target = join(siteFolder, file.path);
  let text = await readFile(target, 'utf8');
  for (const change of file.changes)
    text = changeEntry({ name: format, codec }, text, change);
  await writeFileAtomic(target, text);
}

// The index is stale after the commit. A throw of a callback is logged: the undo is committed already.
function afterCommit(input: UndoInput, plan: UndoPlan): void {
  input.guard.invalidate();
  try {
    if (plan.rebuild) input.onRebuild?.();
    input.onCommit?.();
  } catch (error) {
    input.log.error('an after-commit hook of the undo failed', {
      reason: messageOf(error),
    });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The write stage of a save: the planned files are written
// atomically, committed on cms/work, and the after-commit hooks run. A locked git index stops the save before the first
// write. A later failure restores the paths from HEAD, so the
// working copy is as it was before the save. Runs inside the repo lock.
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { apiError } from 'cms-contract';
import type { DocumentEntry } from '../bundle/read.ts';
import { changesetOf } from '../documents/changeset.ts';
import type { FileOp } from '../documents/plan-write.ts';
import type { FileReads } from '../documents/read.ts';
import { revisionOfDocument } from '../documents/revision.ts';
import { errorCode, writeFileAtomic } from '../fs/atomic.ts';
import { linkedPartOf } from '../media/linked.ts';
import type { SaveChange } from './body.ts';
import type { SaveContext, SaveStop } from './context.ts';
import { needsRebuild } from './rebuild.ts';

/** Writes the save's files, commits them, runs the after-commit hooks and sets the revisions and the rebuild flag. */
export async function writeChanges(
  ctx: SaveContext,
): Promise<SaveStop | undefined> {
  ctx.rebuild =
    needsRebuild(ctx.changes, ctx.documents, ctx.stored) || remadeUnbuilt(ctx);
  // The copied images and the text files, each path once. commitSave stages them and restore puts them back.
  const paths = [
    ...new Set([
      ...ctx.copies.map((copy) => copy.to),
      ...ctx.plan.map((op) => op.path),
    ]),
  ];
  // Looked at before any write: a copy through a link would land outside its folder, where no restore reaches.
  for (const { to } of ctx.copies) {
    const link = await linkedPartOf(ctx.siteFolder, to);
    if (link !== undefined)
      return apiError('save-failed', {
        message: `Nothing was saved: "${link}" is a link, and no image is written through a link`,
      });
  }
  try {
    // The files are written without git, so git must be able to write the index before any of that.
    await ctx.tx.assertIndexWritable();
  } catch (error) {
    return apiError('save-failed', {
      message: `Nothing was saved: ${messageOf(error)}`,
    });
  }
  try {
    await copyImages(ctx);
    for (const op of ctx.plan) await applyOp(ctx, op);
    await commit(ctx, paths);
  } catch (error) {
    let message = `The save was not written: ${messageOf(error)}`;
    try {
      await ctx.tx.restore(paths);
    } catch (restoreError) {
      // The working copy may be partly written, so the client is told; the save's own error is kept.
      ctx.log.error(
        'the working copy could not be restored after a failed save',
        {
          reason: messageOf(restoreError),
        },
      );
      message += `; the working copy could not be restored: ${messageOf(restoreError)}`;
    }
    return apiError('save-failed', { message });
  }
  await runAfterCommit(ctx);
  try {
    ctx.revisions = await revisionsAfter(ctx);
  } catch (error) {
    // The save is committed, so this is not a failed save: the client is told to reload, not to resend.
    ctx.log.error('the revisions of a committed save could not be read', {
      reason: messageOf(error),
    });
    return apiError('save-committed', {
      message:
        'The save was committed, but its revisions could not be read. Reload the documents before the next save.',
    });
  }
  return undefined;
}

/** Runs the after-commit hooks. A hook that throws is logged: the commit stands. */
export async function runAfterCommit(ctx: SaveContext): Promise<void> {
  for (const hook of ctx.afterCommit) {
    try {
      await hook(ctx);
    } catch (error) {
      ctx.log.error('an after-commit hook of the save failed', {
        reason: messageOf(error),
      });
    }
  }
}

// The commit of the written files.
async function commit(
  ctx: SaveContext,
  paths: readonly string[],
): Promise<void> {
  if (ctx.commitMessage === undefined)
    await ctx.tx.commitSave(paths, commitMessageOf(ctx.changes), ctx.author);
  else
    await ctx.tx.commitSave(paths, ctx.commitMessage, ctx.author, {
      allowEmpty: true,
    });
}

/** The commit message: a subject with the count, then one `<status> <key>` line per document. */
export function commitMessageOf(changes: readonly SaveChange[]): string {
  const lines = changes.map(
    (change) => `${statusOf(change)} ${change.document}`,
  );
  return [`CMS save: ${changes.length} document(s)`, '', ...lines].join('\n');
}

// The status a change gives its document in the commit message.
function statusOf(change: SaveChange): string {
  if (change.deleted) return 'deleted';
  return change.baseRevision === null ? 'created' : 'modified';
}

/**
 * Copies the bytes of `from` to `to` atomically: the real copier of the save, which a test replaces.
 * The folder of `to` must exist.
 */
export async function copyFileAtomic(from: string, to: string): Promise<void> {
  await writeFileAtomic(to, await readFile(from));
}

// Copies each staged image into the site once per target, before any text file is written. A target listed twice
// is copied once. A new file's folder is made first, as for a text file.
async function copyImages(ctx: SaveContext): Promise<void> {
  const copied = new Set<string>();
  for (const copy of ctx.copies) {
    if (copied.has(copy.to)) continue;
    copied.add(copy.to);
    const target = join(ctx.siteFolder, copy.to);
    // The repo lock holds since the rewrite stage looked, so a file here with other bytes is a bug, not a user error.
    const existing = await readIfExists(target);
    if (existing !== undefined) {
      if (existing.equals(await readFile(copy.from))) continue;
      throw new Error(`"${copy.to}" exists with other bytes than its image`);
    }
    await mkdir(dirname(target), { recursive: true });
    await ctx.copyFile(copy.from, target);
  }
}

// The bytes of a file, or undefined when it does not exist.
async function readIfExists(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

// Whether the save makes something again at the key of a removed document that the bundle no longer holds. With the
// published text nothing is left to publish, so no other build may come. Until one does, it is listed only while git has the
// commit of the bundle.
function remadeUnbuilt({
  changes,
  documents,
  former,
  bundle,
}: SaveContext): boolean {
  return changes.some(
    ({ document, deleted }) =>
      !deleted &&
      !documents.has(document) &&
      former.has(document) &&
      !bundle.documents.has(document),
  );
}

// Writes one planned file, or removes it. A new file's folder is made first.
async function applyOp(ctx: SaveContext, op: FileOp): Promise<void> {
  const target = join(ctx.siteFolder, op.path);
  if (op.op === 'delete') {
    await rm(target);
    return;
  }
  await mkdir(dirname(target), { recursive: true });
  await ctx.writeFile(target, op.text);
}

/**
 * The revision of each created and updated document, read from the working copy after the commit. An update is read
 * from its document, and so is a create that went back to the file of a removed one: with the published text it is no
 * change, so no record. Any other create is in the changeset, which holds the documents cms/work adds to the merge base.
 */
async function revisionsAfter(ctx: SaveContext): Promise<Map<string, string>> {
  const reads: FileReads = new Map();
  let created: ReadonlyMap<string, DocumentEntry> | undefined;
  const revisions = new Map<string, string>();
  for (const change of ctx.changes) {
    if (change.deleted) continue;
    const known =
      ctx.documents.get(change.document) ?? ctx.former.get(change.document);
    let revision: string | null | undefined;
    if (known === undefined) {
      created ??= await createdRecordsOf(ctx);
      revision = created.get(change.document)?.revision;
    } else {
      const facts = await revisionOfDocument(
        ctx.siteFolder,
        known,
        reads,
        false,
      );
      revision = facts?.revision;
    }
    if (revision === undefined || revision === null)
      throw new Error(`"${change.document}" has no revision after the save`);
    revisions.set(change.document, revision);
  }
  return revisions;
}

// The documents that the changeset holds as created, by key.
async function createdRecordsOf(
  ctx: SaveContext,
): Promise<ReadonlyMap<string, DocumentEntry>> {
  const changeset = await changesetOf({
    bundle: ctx.bundle,
    repo: ctx.repo,
    siteFolder: ctx.siteFolder,
  });
  return new Map(
    changeset.createdRecords.map((record) => [record.key, record]),
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

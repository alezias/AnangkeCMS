// The revision check of a save and of an undo: the documents they can see, and
// the check of the revision the client saw against the working copy. A change of a document that is not there yet
// (`baseRevision` null) is a create, and planning decides it.
import { apiError, type ConflictingDocument } from 'cms-contract';
import type { Bundle, DocumentEntry } from '../bundle/read.ts';
import {
  changesetWithTombstones,
  recordsBundleLacks,
} from '../documents/changeset.ts';
import type { FileReads } from '../documents/read.ts';
import {
  type DocumentFacts,
  revisionOfDocument,
} from '../documents/revision.ts';
import { standingDocuments } from '../documents/standing.ts';
import type { SaveContext, SaveStop } from './context.ts';
import { takenElsewhere } from './taken.ts';

/** The documents a save can see: the bundle's, and `created`, the records of the ones it lacks. */
export function visibleDocuments(
  bundle: Pick<Bundle, 'documents'>,
  created: readonly DocumentEntry[],
): Map<string, DocumentEntry> {
  const documents = new Map(bundle.documents);
  for (const record of created) {
    if (!documents.has(record.key)) documents.set(record.key, record);
  }
  return documents;
}

/**
 * The document `key` as the working copy has it now (null facts when it is not there), and the conflict when its
 * revision is not `seen`, the one the client has. `known` is its record, or undefined when the client's key names none.
 */
export async function revisionConflict(
  ctx: { readonly siteFolder: string; readonly reads: FileReads },
  {
    key,
    known,
    seen,
  }: {
    readonly key: string;
    readonly known: DocumentEntry | undefined;
    /** Undefined when the client named no revision for a document, which is always a conflict. */
    readonly seen: string | null | undefined;
  },
): Promise<{
  readonly facts: DocumentFacts | null;
  readonly conflict?: ConflictingDocument;
}> {
  const facts =
    known === undefined
      ? null
      : await revisionOfDocument(
          ctx.siteFolder,
          known,
          ctx.reads,
          known.editable !== false,
        );
  const revision = facts?.revision ?? null;
  if (revision === seen) return { facts };
  return {
    facts,
    conflict: {
      key,
      revision,
      ...(facts?.value === undefined ? {} : { value: facts.value }),
    },
  };
}

/**
 * Sets `ctx.documents`, `ctx.former` and `ctx.stored`, then checks every change's base revision. Any mismatch answers 409 with each
 * mismatched document (`error: 'conflict'`). A missing document has revision null, so an update of one conflicts.
 */
export async function checkRevisions(
  ctx: SaveContext,
): Promise<SaveStop | undefined> {
  // A document that was removed since the build is not there: a change of it with no base revision creates it.
  const standing = new Map(
    (
      await standingDocuments(ctx.bundle.documents.values(), {
        repo: ctx.repo,
        siteFolder: ctx.siteFolder,
      })
    ).map((document) => [document.key, document]),
  );
  const working = {
    bundle: { ...ctx.bundle, documents: standing },
    repo: ctx.repo,
    siteFolder: ctx.siteFolder,
  };
  const reading = changesetWithTombstones(working);
  const [{ tombstones }, lacking] = await Promise.all([
    reading,
    recordsBundleLacks(
      working,
      reading.then(({ changeset }) => changeset),
    ),
  ]);
  ctx.documents = visibleDocuments(working.bundle, lacking);
  // The bundle's record of a removed document comes last. A build since the delete no longer has one: the tombstone does.
  ctx.former = new Map([
    ...tombstones.map((record) => [record.key, record] as const),
    ...[...ctx.bundle.documents].filter(([key]) => !standing.has(key)),
  ]);
  const conflicts: ConflictingDocument[] = [];
  for (const change of ctx.changes) {
    const known = ctx.documents.get(change.document);
    // A create of an id that another file holds is not a conflict: planning refuses it, and says which file has it.
    if (
      change.baseRevision === null &&
      (known === undefined || takenElsewhere(change, known, ctx))
    )
      continue;
    const { facts, conflict } = await revisionConflict(ctx, {
      key: change.document,
      known,
      seen: change.baseRevision,
    });
    if (facts?.value !== undefined)
      ctx.stored.set(change.document, facts.value);
    if (conflict !== undefined) conflicts.push(conflict);
  }
  return conflicts.length === 0
    ? undefined
    : apiError('conflict', { documents: conflicts });
}

// The planning stage of a save: the changes become planWrite's
// changes, and planWrite's file operations go to the context. Nothing is written here.

import { apiError } from 'cms-contract';
import { hiddenBySettings } from 'preview-contract';
import { collectionOf, formatOfPath } from '../documents/paths.ts';
import {
  planWrite,
  type WriteChange,
  WritePlanError,
} from '../documents/plan-write.ts';
import { readFileOnce } from '../documents/read.ts';
import { linkedPartOf } from '../media/linked.ts';
import type { SaveChange } from './body.ts';
import type { SaveContext, SaveStop } from './context.ts';
import { takenElsewhere } from './taken.ts';

/** Plans the writes of the save. A refusal of planWrite answers with its code (the contract's table gives the status), the key and the position. */
export async function planChanges(
  ctx: SaveContext,
): Promise<SaveStop | undefined> {
  const writes: WriteChange[] = [];
  for (const change of ctx.changes) {
    const write = writeOf(change, ctx);
    if (write === undefined)
      return apiError('invalid-body', {
        message: `A new document needs a key of the form collection/id: "${change.document}"`,
      });
    writes.push(write);
  }
  try {
    ctx.plan = await planWrite(writes, {
      readText: async (path) => {
        const read = await readFileOnce(
          ctx.siteFolder,
          path,
          formatOfPath(path),
          ctx.reads,
        );
        return read === null
          ? null
          : new TextDecoder('utf-8', { ignoreBOM: true }).decode(read.bytes);
      },
      documents: ctx.documents,
      former: ctx.former,
      hidden: new Set(
        hiddenBySettings(ctx.bundle.settings?.settings).documents,
      ),
      collections: ctx.bundle.collections,
      config: ctx.config,
    });
  } catch (error) {
    if (!(error instanceof WritePlanError)) throw error;
    return apiError(error.code, {
      key: error.key,
      message: error.message,
      file: error.file,
      line: error.line,
      column: error.column,
    });
  }
  // The planner checked that a named file is a path inside the site; a link on its way would still lead the bytes out.
  for (const { document: key, file } of ctx.changes) {
    if (file === undefined) continue;
    const linked = await linkedPartOf(ctx.siteFolder, file);
    if (linked !== undefined)
      return apiError('outside-site', {
        key,
        message: `"${linked}" is a link: no file is written through it`,
        file,
      });
  }
  return undefined;
}

/**
 * The planWrite change of one save change. A delete is a delete. A change with no base revision of a document nobody has
 * yet, or has in another file (`takenElsewhere`), is a create of `collection/id`. Any other change is an update.
 * Undefined for a create whose key has no collection.
 */
function writeOf(
  change: SaveChange,
  ctx: SaveContext,
): WriteChange | undefined {
  if (change.deleted) return { op: 'delete', key: change.document };
  const known = ctx.documents.get(change.document);
  if (
    change.baseRevision === null &&
    (known === undefined || takenElsewhere(change, known, ctx))
  ) {
    const collection = collectionOf(change.document);
    if (collection === undefined) return undefined;
    return {
      op: 'create',
      collection,
      id: change.document.slice(collection.length + 1),
      value: change.data,
      ...(change.file === undefined ? {} : { file: change.file }),
    };
  }
  return { op: 'update', key: change.document, value: change.data };
}

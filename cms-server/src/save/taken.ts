// Whether a create asks for an id that a document already holds in another file than the one the create would write.
import type { DocumentEntry } from '../bundle/read.ts';
import { collectionOf } from '../documents/paths.ts';
import { holdingFileOfCreate } from '../documents/plan-write.ts';
import type { SaveChange } from './body.ts';
import type { SaveContext } from './context.ts';

/** False too when either file is not known: the revision check then decides, as for any change of a known document. */
export function takenElsewhere(
  change: SaveChange,
  known: DocumentEntry,
  ctx: Pick<SaveContext, 'bundle' | 'config'>,
): boolean {
  const collection = collectionOf(change.document);
  if (known.file === undefined || collection === undefined) return false;
  const target =
    change.file ??
    holdingFileOfCreate(
      collection,
      change.document.slice(collection.length + 1),
      { collections: ctx.bundle.collections, config: ctx.config },
    );
  return target !== undefined && target !== known.file;
}

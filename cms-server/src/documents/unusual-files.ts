// The `files` of a render request: where the documents the build lacks are, when that is not the file their id gives.
// The preview resolves the relative paths of such a document from it.
import { collectionOf } from './paths.ts';
import { holdingFileOfCreate, type PlanContext } from './plan-write.ts';

/** The files to send for `documents`, which the build lacks. Undefined when each is at the usual one. */
export function unusualFiles(
  documents: Iterable<{
    readonly key: string;
    readonly file?: string | undefined;
  }>,
  ctx: Pick<PlanContext, 'collections' | 'config'>,
): Record<string, string> | undefined {
  const files: [string, string][] = [];
  for (const { key, file } of documents) {
    const collection = collectionOf(key);
    if (file === undefined || collection === undefined) continue;
    const id = key.slice(collection.length + 1);
    if (file !== holdingFileOfCreate(collection, id, ctx))
      files.push([key, file]);
  }
  return files.length === 0 ? undefined : Object.fromEntries(files);
}

// What the working copy has beyond the built site, by key. The preview node checks a reference against the built
// documents and the documents of the call, so a check also tells it these.
import type { UnbuiltKeys } from 'preview-contract';

/**
 * `built` holds the documents of the build, `present` those of the working copy, and `deleted` the keys that the change
 * being checked removes. A document that is deleted is not one that was added.
 */
export function unbuiltKeys(
  built: ReadonlyMap<string, unknown>,
  present: ReadonlyMap<string, unknown>,
  deleted: readonly string[] = [],
): UnbuiltKeys {
  const removed = new Set(deleted);
  for (const key of built.keys()) if (!present.has(key)) removed.add(key);
  return {
    added: [...present.keys()].filter(
      (key) => !built.has(key) && !removed.has(key),
    ),
    removed: [...removed],
  };
}

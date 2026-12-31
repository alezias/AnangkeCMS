// The rebuild flag of a save. A save asks for a rebuild when the value
// at a build-time field of a document changed (canonical JSON, so key order does not count), or when a document that
// has build-time fields is deleted. By this rule a create never asks for a rebuild: its record has `buildTime: false`. The build
// check reads the configured fields of a created document itself. The write stage (write.ts) asks for a build on its own
// when something is made again at the key of a removed document that the bundle no longer holds.
import { buildTimePathChanged } from 'cms-contract';
import { canonicalEntryText } from 'preview-contract';
import type { DocumentEntry } from '../bundle/read.ts';
import type { SaveChange } from './body.ts';

/**
 * True when a change touches a build-time field. `documents` are the documents the save sees, and `stored` the values
 * they had before the save. A field path is dotted (`site.base_url`), and `*` is the whole value.
 */
export function needsRebuild(
  changes: readonly SaveChange[],
  documents: ReadonlyMap<string, DocumentEntry>,
  stored: ReadonlyMap<string, unknown>,
): boolean {
  return changes.some((change) =>
    touches(change, documents.get(change.document)?.buildTimeFields, stored),
  );
}

/**
 * True when a change touches one of `fields`: a deletion does when there are fields, and an update does when the value at
 * one of them differs from its stored value. The build check runs it with a document's build-time fields, and with
 * `body` for an MDX document, over the changeset.
 */
export function touches(
  change: Pick<SaveChange, 'document' | 'deleted' | 'data'>,
  fields: readonly string[] | undefined,
  stored: ReadonlyMap<string, unknown>,
): boolean {
  if (fields === undefined || fields.length === 0) return false;
  if (change.deleted) return true;
  const before = stored.get(change.document);
  return fields.some((path) => differs(before, change.data, path));
}

// True when the value at `path` differs between the two values. The path rule is cms-contract's, shared with the editor.
function differs(before: unknown, after: unknown, path: string): boolean {
  return buildTimePathChanged(
    before,
    after,
    path,
    (left, right) => canonicalEntryText(left) === canonicalEntryText(right),
  );
}

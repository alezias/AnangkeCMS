// The open questions of the saved changes: for each overwritten document, the fields where the saved value stands over a
// different upstream one, with both values. The upstream value is the one at the merge base, which the saves sit on. The
// changes answer, a person's answer and the publish message read them here, so the three name the same fields.
import type { FieldSegments, OpenField } from 'cms-contract';
import type { Bundle } from '../bundle/read.ts';
import type { OpenFields } from './asked.ts';
import { beforeOf, type Changeset, type ChangesetRepo } from './changeset.ts';
import { discriminatorsOf, joinSides, outermost, valueAt } from './join.ts';
import { collectionOf } from './paths.ts';

/** What the open fields are read from. `askedSince` is called only when a document is marked as overwritten. */
export interface OpenInput {
  readonly bundle: Pick<Bundle, 'documents' | 'collections'>;
  readonly changeset: Changeset;
  readonly repo: ChangesetRepo;
  readonly askedSince: () => Promise<OpenFields>;
}

/**
 * The open fields of each document whose mark names fields, by key, as the saves have them now: a save after the sync can
 * have put a field back, or moved the items of its list. Such a document with none left has an empty list. A document
 * that was deleted, that one side does not have, or whose mark names no fields, is left out.
 */
export async function openFieldsOf({
  bundle,
  changeset,
  repo,
  askedSince,
}: OpenInput): Promise<ReadonlyMap<string, readonly OpenField[]>> {
  const found = new Map<string, readonly OpenField[]>();
  if (!changeset.documents.some(({ overwritten }) => overwritten)) return found;
  const asked = await askedSince();
  const documents = changeset.documents.filter(
    ({ key, value }) => value !== undefined && asked.has(key),
  );
  const before = await beforeOf({
    bundle,
    repo,
    changeset: { ...changeset, documents },
  });
  for (const { key, value } of documents) {
    if (!before.has(key)) continue;
    const other = before.get(key);
    const schema = bundle.collections.get(collectionOf(key) ?? '')?.schema;
    const { open } = joinSides(
      { base: other, saved: value, upstream: other },
      asked.get(key),
    );
    const discriminators = discriminatorsOf(schema);
    found.set(
      key,
      outermost(
        open.map((path) => answerable(path, value, other, discriminators)),
      ).map((path) => fieldOf(path, value, other)),
    );
  }
  return found;
}

/**
 * The reader with the merge base it has now, for a reader with no repo lock: a sync that lands between two reads cannot
 * give the other values of one commit beside the base revisions of another.
 */
export async function atOneBase(repo: ChangesetRepo): Promise<ChangesetRepo> {
  const base = await repo.mergeBase();
  return {
    changedPaths: (from) => repo.changedPaths(from),
    mergeBase: async () => base,
    showAtBytes: (ref, path) => repo.showAtBytes(ref, path),
    warmAt: (ref, paths) => repo.warmAt?.(ref, paths) ?? Promise.resolve(),
    overwrittenSince: () => repo.overwrittenSince(),
    committedFiles: () => repo.committedFiles(),
  };
}

// The path cut where the two sides stop having the same kind of holder: a list on one side only, a group that one side
// removed, or two blocks of different types. A value from one side can be put into the other only under such a cut.
function answerable(
  path: FieldSegments,
  saved: unknown,
  other: unknown,
  discriminators: ReadonlySet<string>,
): FieldSegments {
  for (const [at, segment] of path.entries()) {
    const holder = path.slice(0, at);
    const one = valueAt(saved, holder);
    const two = valueAt(other, holder);
    const fits =
      typeof segment === 'number'
        ? Array.isArray(one) && Array.isArray(two)
        : isGroup(one) &&
          isGroup(two) &&
          [...discriminators].every(
            (key) => valueAt(one, [key]) === valueAt(two, [key]),
          );
    if (!fits) return holder;
  }
  return path;
}

function fieldOf(
  path: FieldSegments,
  saved: unknown,
  other: unknown,
): OpenField {
  const one = valueAt(saved, path);
  const two = valueAt(other, path);
  return {
    path,
    ...(one === undefined ? {} : { saved: one }),
    ...(two === undefined ? {} : { other: two }),
  };
}

function isGroup(value: unknown): value is object {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

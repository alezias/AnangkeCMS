// The re-apply plan. A sync moves `cms/work` onto the new upstream commit by
// writing each saved document into the upstream text, with `planWrite`. This file turns the saved changeset into the
// changes for `planWrite`: a document that upstream changed too is joined field by field, and the fields where the save
// overwrote upstream are recorded. It reads the repo only through `ReapplyReads` and writes nothing: `git/ops.ts` builds
// the commit from the plan.
import { posix } from 'node:path';
import type { FieldSegments } from 'cms-contract';
import type { CollectionSchemaJson, DocumentRecord } from 'preview-contract';
import { revisionOf } from 'preview-contract';
import type { DocumentEntry } from '../bundle/read.ts';
import { askedLine, type OpenFields } from './asked.ts';
import type { ChangedDocument, Changeset } from './changeset.ts';
import { discriminatorsOf, joinSides } from './join.ts';
import { collectionOf } from './paths.ts';
import type { WriteChange } from './plan-write.ts';
import { entriesOf, entryOf, fileRead } from './read.ts';
import { entryRevision } from './revision.ts';

/** What the plan reads from the repo: a file's bytes at the new upstream commit, or at the merge base. Null when it is missing there. */
export interface ReapplyReads {
  readonly upstream: (path: string) => Promise<Buffer | null>;
  readonly base: (path: string) => Promise<Buffer | null>;
}

/**
 * The plan. `changes` go to `planWrite` in the order of the changeset. `blank` gives the text that a file the upstream
 * commit lacks starts from. `overwritten` holds the keys where the CMS value (or the CMS deletion) won over an upstream
 * change, and the commit records it.
 */
interface ReapplyPlan {
  readonly changes: readonly WriteChange[];
  readonly blank: ReadonlyMap<string, string>;
  readonly overwritten: ReadonlySet<string>;
  /** The fields where the CMS value stands over a different upstream one, by key. */
  readonly asked: OpenFields;
  /** The keys whose open fields all read as upstream has them now, so their older mark ends. */
  readonly settled: ReadonlySet<string>;
  readonly joined: readonly JoinedDocument[];
}

/** A document that upstream changed too: the value that was saved, and the one the join gives. */
export interface JoinedDocument {
  readonly saved: unknown;
  readonly value: unknown;
}

/** What the plan knows besides the saves and the files. */
interface ReapplyContext {
  /** The open fields that earlier re-applies recorded. */
  readonly older?: OpenFields;
  /** The bundle's collections, whose schemas name the keys that tell the types of a block apart. */
  readonly collections?: ReadonlyMap<string, CollectionSchemaJson>;
}

/** The accumulators of one plan, passed to the per-document helpers. */
interface Builder {
  readonly changes: WriteChange[];
  readonly blank: Map<string, string>;
  readonly overwritten: Set<string>;
  readonly asked: Map<string, readonly FieldSegments[]>;
  readonly settled: Set<string>;
  readonly joined: JoinedDocument[];
  readonly context: ReapplyContext;
}

/** One version of a document: its value, or `unknown` when its file is missing or cannot be read. */
type Version = { readonly value: unknown } | 'unknown';

/**
 * Plans the re-apply of `changeset` on the upstream commit. `records` holds the bundle's documents and the created
 * records, so each saved document has its file and format. A saved document or file that cannot be read throws
 * instead of being dropped, since dropping it would lose the save.
 */
export async function planReapply(
  changeset: Changeset,
  records: ReadonlyMap<string, DocumentEntry>,
  reads: ReapplyReads,
  context: ReapplyContext = {},
): Promise<ReapplyPlan> {
  for (const document of changeset.documents) {
    if (document.error !== undefined)
      throw new Error(
        `The saved document "${document.key}" cannot be read, so it cannot be re-applied: ${document.error.message}`,
      );
  }
  const fileError = changeset.fileErrors[0];
  if (fileError !== undefined)
    throw new Error(
      `The saved file "${fileError.path}" cannot be read, so it cannot be re-applied: ${fileError.error.message}`,
    );
  const builder: Builder = {
    changes: [],
    blank: new Map(),
    overwritten: new Set(),
    asked: new Map(),
    settled: new Set(),
    joined: [],
    context,
  };
  for (const document of changeset.documents) {
    const record = records.get(document.key);
    // No record or no file: planWrite refuses the change and names the key.
    if (record?.file === undefined) {
      builder.changes.push(changeOf(document));
      continue;
    }
    const upstream = await reads.upstream(record.file);
    if (record.entryKey === undefined)
      await ownFile(
        document,
        { file: record.file, format: record.format },
        upstream,
        reads,
        builder,
      );
    else
      await sharedEntry(
        document,
        { file: record.file, format: record.format, entryKey: record.entryKey },
        upstream,
        reads,
        builder,
      );
  }
  return {
    changes: builder.changes,
    blank: builder.blank,
    overwritten: builder.overwritten,
    asked: builder.asked,
    settled: builder.settled,
    joined: builder.joined,
  };
}

/** The `planWrite` change of a saved document: a delete, or an update of its value. */
function changeOf(document: ChangedDocument): WriteChange {
  return document.status === 'deleted'
    ? { op: 'delete', key: document.key }
    : { op: 'update', key: document.key, value: document.value };
}

/**
 * The value to write for a saved document that upstream has. When upstream changed it since the base (`moved`), the two
 * are joined field by field. A side that cannot be read leaves nothing to join: the saved value wins whole. The marks of
 * the document go into `builder`.
 */
async function joinedValue(
  document: ChangedDocument,
  moved: boolean,
  readBase: () => Promise<Version>,
  upstream: Version,
  builder: Builder,
): Promise<unknown> {
  const { key, value: saved } = document;
  const { older, collections } = builder.context;
  const before = older?.get(key);
  if (!moved && before === undefined) return saved;
  // With no base revision both sides made the document, so there is no version they started from.
  const base: Version =
    document.baseRevision === null ? { value: undefined } : await readBase();
  if (base === 'unknown' || upstream === 'unknown') {
    if (moved) builder.overwritten.add(key);
    return saved;
  }
  const joined = joinSides(
    { base: base.value, saved, upstream: upstream.value },
    before,
    discriminatorsOf(collections?.get(collectionOf(key) ?? '')?.schema),
  );
  if (joined.clashed) builder.overwritten.add(key);
  if (joined.open.length > 0) builder.asked.set(key, joined.open);
  else if (before !== undefined) builder.settled.add(key);
  if (!moved) return saved;
  builder.joined.push({ saved, value: joined.value });
  return joined.value;
}

/** A file's value, as its format reads it. */
function versionOf(
  bytes: Buffer | null,
  format: DocumentRecord['format'],
): Version {
  const outcome = bytes === null ? null : fileRead(bytes, format).parse();
  return outcome === null || 'error' in outcome
    ? 'unknown'
    : { value: outcome.value };
}

/**
 * A document with a file of its own. Its revision is the file's bytes, as its base revision is. A deleted document the
 * upstream commit no longer has stays deleted with no change. A saved value is joined with the upstream file's and
 * written into it, or into an empty text when upstream lacks the file, so the file is made again.
 */
async function ownFile(
  document: ChangedDocument,
  { file, format }: Pick<DocumentRecord, 'format'> & { readonly file: string },
  upstream: Buffer | null,
  reads: ReapplyReads,
  builder: Builder,
): Promise<void> {
  const revision = upstream === null ? null : revisionOf(upstream);
  if (document.status === 'deleted') {
    if (upstream === null) return;
    builder.changes.push({ op: 'delete', key: document.key });
  } else if (upstream === null) {
    builder.blank.set(file, '');
    builder.changes.push(changeOf(document));
  } else {
    const value = await joinedValue(
      document,
      revision !== document.baseRevision,
      async () => versionOf(await reads.base(file), format),
      versionOf(upstream, format),
      builder,
    );
    builder.changes.push({ op: 'update', key: document.key, value });
    return;
  }
  if (revision !== document.baseRevision) builder.overwritten.add(document.key);
}

/**
 * An entry of a shared `file()` file. Only that entry changes: a saved entry is joined with the upstream one, or is added
 * when upstream lacks it. A file the upstream commit lacks is made again from a blank text, with only the saved entries. A
 * deleted entry the upstream commit no longer has is not touched.
 */
async function sharedEntry(
  document: ChangedDocument,
  record: {
    readonly file: string;
    readonly format: DocumentRecord['format'];
    readonly entryKey: string;
  },
  upstream: Buffer | null,
  reads: ReapplyReads,
  builder: Builder,
): Promise<void> {
  let whole: unknown;
  if (upstream !== null) {
    const outcome = fileRead(upstream, record.format).parse();
    // A file that does not parse, or has no codec, is refused by planWrite, which names the file.
    if (outcome === null || 'error' in outcome) {
      builder.changes.push(changeOf(document));
      return;
    }
    whole = outcome.value;
  }
  const entries =
    whole === undefined ? new Map<string, unknown>() : entriesOf(whole);
  const present = entries.has(record.entryKey);
  const revision = present
    ? entryRevision(whole, entries.get(record.entryKey))
    : null;
  const key = document.key;
  const collection = collectionOf(key);
  if (document.status === 'deleted') {
    if (!present) return;
    builder.changes.push({ op: 'delete', key });
  } else if (present) {
    const value = await joinedValue(
      document,
      revision !== document.baseRevision,
      async () => {
        const file = versionOf(await reads.base(record.file), record.format);
        return file === 'unknown'
          ? file
          : { value: entryOf(file.value, record.entryKey) };
      },
      { value: entries.get(record.entryKey) },
      builder,
    );
    builder.changes.push({ op: 'update', key, value });
    return;
  } else if (collection === undefined) {
    builder.changes.push({ op: 'update', key, value: document.value });
  } else {
    if (upstream === null)
      builder.blank.set(
        record.file,
        await blankOf(record.file, record.format, reads.base),
      );
    builder.changes.push({
      op: 'create',
      collection,
      id: record.entryKey,
      value: document.value,
    });
  }
  if (revision !== document.baseRevision) builder.overwritten.add(key);
}

/**
 * The text a shared file that upstream lacks starts from. It is shaped as the file was at the merge base: an object for
 * a keyed file, otherwise an empty array, so the entries keep their form.
 */
async function blankOf(
  file: string,
  format: DocumentRecord['format'],
  base: ReapplyReads['base'],
): Promise<string> {
  const bytes = await base(file);
  const outcome = bytes === null ? null : fileRead(bytes, format).parse();
  const keyed =
    outcome !== null && !('error' in outcome) && isKeyed(outcome.value);
  return keyed ? '{}' : '[]';
}

/** True for a value that is an object and not an array: the keyed shape of a `file()` file. */
function isKeyed(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A saved document whose file the upstream commit renamed. `from` is the file it was at, `to` the file upstream gave it. */
export interface RenamedDocument {
  readonly key: string;
  readonly from: string;
  readonly to: string;
}

/**
 * The saved documents whose file upstream renamed. `renames` maps each rename source to its destination, both
 * site-relative (`git/ops.ts` reads them). A document is listed when its file, from `records`, is a source; a document
 * with no record is left out. Deleted documents count too: the delete does not reach the renamed file. The save still
 * writes the old path, so this is a warning only (the accepted limit). Keys come in changeset order.
 */
export function renamedDocuments(
  documents: readonly ChangedDocument[],
  records: ReadonlyMap<string, DocumentEntry>,
  renames: ReadonlyMap<string, string>,
): RenamedDocument[] {
  const found: RenamedDocument[] = [];
  for (const document of documents) {
    const from = records.get(document.key)?.file;
    const to = from === undefined ? undefined : renames.get(from);
    if (from !== undefined && to !== undefined)
      found.push({ key: document.key, from, to });
  }
  return found;
}

/**
 * The `CMS-Overwrote` values of the re-applied commit: `upstream` for each document this save
 * overwrote, and for each document still in the changeset, the sha of its older trailer (`older`, read from the commits
 * that origin lacks). So a second sync keeps the first sync's value. Keys come in changeset order.
 */
export function trailersOf(
  changeset: Changeset,
  overwritten: ReadonlySet<string>,
  upstream: string,
  older: ReadonlyMap<string, string>,
): Map<string, string> {
  const trailers = new Map<string, string>();
  for (const document of changeset.documents) {
    const sha = overwritten.has(document.key)
      ? upstream
      : older.get(document.key);
    if (sha !== undefined) trailers.set(document.key, sha);
  }
  return trailers;
}

/**
 * The images among `added` (the ones the saves put in the repo) that a saved value named and the join left out. An image
 * is named by its file name, which the CMS makes from the image's bytes.
 */
export function droppedImages(
  joined: readonly JoinedDocument[],
  added: readonly string[],
): string[] {
  const texts = joined.map(({ saved, value }) => ({
    saved: JSON.stringify(saved) ?? '',
    value: JSON.stringify(value) ?? '',
  }));
  return added.filter((path) => {
    const name = posix.basename(path);
    return texts.some(
      ({ saved, value }) => saved.includes(name) && !value.includes(name),
    );
  });
}

/**
 * The paragraphs of the re-applied commit message: the subject, then the trailer block when there is
 * one. The trailer block is the last paragraph, where git reads trailers (the re-apply code reads them back).
 */
export function commitParagraphs(
  upstream: string,
  trailers: ReadonlyMap<string, string>,
  asked: OpenFields = new Map(),
): string[] {
  const subject = `cms: saved changes (re-applied on ${upstream})`;
  if (trailers.size === 0) return [subject];
  const lines = [
    ...[...trailers].map(([key, sha]) => `CMS-Overwrote: ${key} ${sha}`),
    ...[...asked].map(([key, fields]) => askedLine(key, fields)),
  ];
  return [subject, lines.join('\n')];
}

// The changeset: the documents that differ between the merge base and cms/work. Each one has its
// revision at the merge base, its saved value (absent when deleted or unreadable), its error when it cannot be read,
// and the upstream sha of its newest CMS-Overwrote trailer. A file with a document of its own is one document. A
// `file()` shared file holds documents by entry: its entries are compared by revision, so an upstream change to
// another entry of that file is not a change here. Nothing is refused here: the save pipeline refuses the writes.
import { posix } from 'node:path';
import {
  type CollectionSchemaJson,
  type DocumentRecord,
  hiddenBySettings,
  revisionOf,
} from 'preview-contract';
import type { Bundle, DocumentEntry } from '../bundle/read.ts';
import { sideBySide } from '../fs/side-by-side.ts';
import { GitError } from '../git/exec.ts';
// The types come from sync.ts, not ops.ts: ops.ts imports this file (the re-apply), so importing it back is a cycle.
import type { ChangedPath, ChangeStatus } from '../git/sync.ts';
import {
  collectionOf,
  formatOfPath,
  globIdOf,
  relativeToBase,
  slugOf,
} from './paths.ts';
import {
  entriesOf,
  entryOf,
  type FileRead,
  type FileReads,
  fileRead,
  type ParseOutcome,
  readFileOnce,
} from './read.ts';
import { type DocumentError, entryRevision, errorOf } from './revision.ts';

/**
 * What the changeset and the document list read from the repo: the changed paths, the merge base, bytes at it, the
 * trailers, and the files of cms/work. A `Repo`
 * (git/ops.ts) has these, with the same shapes.
 */
export interface ChangesetRepo {
  /** The paths that cms/work changes from the merge base, or with `from` the paths that differ from that commit. */
  changedPaths(from?: string): Promise<ChangedPath[]>;
  mergeBase(): Promise<string>;
  showAtBytes(ref: string, path: string): Promise<Buffer | null>;
  /**
   * Reads the files `paths` name at `ref` ahead of the reads of the changeset, with fewer git processes. The answers of
   * `showAtBytes` do not change. A reader without it reads each file one at a time.
   */
  warmAt?(ref: string, paths: readonly string[]): Promise<void>;
  overwrittenSince(): Promise<ReadonlyMap<string, string>>;
  /** The files in the commit of cms/work, relative to the site folder. */
  committedFiles(): Promise<ReadonlySet<string>>;
}

/** One document that differs. `value` is absent when it was deleted or cannot be read, and `error` says why it cannot. */
export interface ChangedDocument {
  readonly key: string;
  readonly status: ChangeStatus;
  /** The revision at the merge base, or null when the document was not there. */
  readonly baseRevision: string | null;
  readonly value?: unknown;
  /** The upstream sha of the newest `CMS-Overwrote` trailer for this key. */
  readonly overwritten?: string;
  readonly error?: DocumentError;
}

/** A changed `file()` file whose parse failed and that the bundle holds no document of, so no document can carry the error. */
interface FileError {
  readonly path: string;
  readonly error: DocumentError;
}

/** The changeset: the changed documents, and the documents created on cms/work in the bundle's shape. */
export interface Changeset {
  readonly documents: readonly ChangedDocument[];
  /**
   * A record for each changed document the bundle does not hold. A document the bundle holds has no record, and a
   * document the save deleted has a tombstone instead (`changesetWithTombstones`). A published document has no change, so
   * it is not here while the bundle still lacks it: `recordsBundleLacks` gives both.
   */
  readonly createdRecords: readonly DocumentEntry[];
  /** Changed shared files that fail to parse and hold no bundle document. Without this, a broken new file is not listed. */
  readonly fileErrors: readonly FileError[];
}

export interface ChangesetInput {
  /** The bundle's documents decide which changed documents get a record: those whose key it does not hold. */
  readonly bundle: Pick<Bundle, 'documents' | 'collections'>;
  readonly repo: ChangesetRepo;
  /** The site folder of the working copy, where the files of cms/work are read. */
  readonly siteFolder: string;
}

/**
 * What one file of the changeset gives: its documents, the records of the ones it creates, and the tombstones of the ones
 * it deletes. A deleted document's record never goes into `createdRecords`.
 */
interface Found {
  readonly documents: ChangedDocument[];
  readonly createdRecords: DocumentEntry[];
  readonly tombstones?: DocumentEntry[];
  readonly fileErrors?: readonly FileError[];
  /** For a shared file: the entry id of each of its documents, by key. */
  readonly entryIds?: ReadonlyMap<string, string>;
}

/** Where a changed document is: its file, and for an entry of a shared file its id there. */
interface ChangeSource {
  readonly path: string;
  readonly entryId?: string;
}

/** The changed file, sorted by what names its documents. */
type Unit =
  | {
      readonly kind: 'record';
      readonly path: string;
      readonly record: DocumentEntry;
    }
  | {
      readonly kind: 'glob';
      readonly path: string;
      readonly collection: string;
      readonly relative: string;
    }
  | {
      readonly kind: 'shared';
      readonly path: string;
      readonly collection: string | undefined;
      readonly records: readonly DocumentEntry[];
    };

/** A `file()` shared file as the changeset reads it: missing, parsed, or its parse failed. */
type SharedSide =
  | { readonly kind: 'missing' }
  | { readonly kind: 'value'; readonly whole: unknown }
  | { readonly kind: 'error'; readonly error: DocumentError };

/** One entry of a shared file: its raw value, and its revision as the build hashes it. */
interface EntryRevision {
  readonly entry: unknown;
  readonly revision: string;
}

/** What the changeset reads for one changed-path walk: the merge base, the repo, the working copy and its memo. */
interface Env {
  readonly base: string;
  readonly repo: ChangesetRepo;
  readonly siteFolder: string;
  readonly reads: FileReads;
  /** The bundle's documents, by key: a changed document whose key is here gets no record. */
  readonly bundled: ReadonlyMap<string, DocumentEntry>;
}

/** The changed documents of the save, in the order of the changed paths, with their trailers. */
export async function changesetOf(input: ChangesetInput): Promise<Changeset> {
  return (await changesetWithTombstones(input)).changeset;
}

/** The changeset of a save, and the tombstones of the documents it deletes. */
export interface ChangesetWithTombstones {
  readonly changeset: Changeset;
  /**
   * The records of the documents the save deleted that the bundle does not hold. The re-apply needs their files to delete
   * the upstream copies. They are not in `createdRecords`: a save that saw a deleted document would plan a recreate of its
   * key as an update (save/plan.ts), and the delete guard would count it.
   */
  readonly tombstones: readonly DocumentEntry[];
  /** The changed files of each document, by key. A key has two when a file of another name took its file's place. */
  readonly sources: ReadonlyMap<string, readonly ChangeSource[]>;
  /**
   * The working copy's files as this changeset read them, by path. A revision taken from these reads is the revision of the
   * values above; a file read again could hold a save that came after them.
   */
  readonly reads: FileReads;
}

/** `changesetOf`, with the tombstones of the save and the sources of its documents. The re-apply and the undo read them. */
export async function changesetWithTombstones({
  bundle,
  repo,
  siteFolder,
}: ChangesetInput): Promise<ChangesetWithTombstones> {
  // The three reads do not depend on each other, so their git processes run together.
  const [base, changed, overwritten] = await Promise.all([
    repo.mergeBase(),
    repo.changedPaths(),
    repo.overwrittenSince(),
  ]);
  const env: Env = {
    base,
    repo,
    siteFolder,
    reads: new Map(),
    bundled: bundle.documents,
  };
  const byFile = documentsByFile(bundle.documents.values());
  const documents: ChangedDocument[] = [];
  const createdRecords: DocumentEntry[] = [];
  const tombstones: DocumentEntry[] = [];
  const fileErrors: FileError[] = [];
  const sources = new Map<string, ChangeSource[]>();
  const units = changed.flatMap(
    ({ path }) => unitOf(path, byFile, bundle.collections) ?? [],
  );
  await repo.warmAt?.(
    base,
    units.map((unit) => unit.path),
  );
  const answers = await sideBySide(units, async (unit) => ({
    path: unit.path,
    found: await unitChanges(unit, env),
  }));
  for (const { path, found } of answers) {
    documents.push(...found.documents);
    createdRecords.push(...found.createdRecords);
    tombstones.push(...(found.tombstones ?? []));
    fileErrors.push(...(found.fileErrors ?? []));
    for (const { key } of found.documents) {
      const entryId = found.entryIds?.get(key);
      const list = sources.get(key) ?? [];
      list.push(entryId === undefined ? { path } : { path, entryId });
      sources.set(key, list);
    }
  }
  return {
    changeset: {
      documents: documents.map((document) => {
        const sha = overwritten.get(document.key);
        return sha === undefined ? document : { ...document, overwritten: sha };
      }),
      createdRecords,
      fileErrors,
    },
    tombstones,
    sources,
    reads: env.reads,
  };
}

/**
 * A record for each document of the working copy that the bundle lacks, one per key: those of the saved changes, then
 * those that differ from the commit the bundle was built from. The second ones are published or came from upstream, so
 * they are in no changeset, and no build holds them yet (it runs, or it failed). When git does not have the bundle's
 * commit, the records are those of the saved changes alone. The changeset may still be on its way: the read of the
 * paths since the bundle's commit does not wait for it.
 */
export async function recordsBundleLacks(
  {
    bundle,
    repo,
    siteFolder,
  }: ChangesetInput & {
    readonly bundle: Pick<Bundle, 'identity' | 'settings'>;
  },
  changeset:
    | Pick<Changeset, 'createdRecords'>
    | Promise<Pick<Changeset, 'createdRecords'>>,
): Promise<DocumentEntry[]> {
  const base = bundle.identity.siteCommit;
  const [{ createdRecords }, since] = await Promise.all([
    changeset,
    base === null ? [] : pathsSince(repo, base),
  ]);
  const found = new Map<string, DocumentEntry>();
  // Two changed files can name one key (the same frontmatter slug): the first one has it.
  const hidden = new Set(hiddenBySettings(bundle.settings?.settings).documents);
  const add = (records: readonly DocumentEntry[]): void => {
    for (const record of records)
      if (!found.has(record.key))
        found.set(
          record.key,
          asABuildMarks(record, bundle.collections, hidden),
        );
  };
  add(createdRecords);
  if (base === null) return [...found.values()];
  const env: Env = {
    base,
    repo,
    siteFolder,
    reads: new Map(),
    bundled: bundle.documents,
  };
  const byFile = documentsByFile(bundle.documents.values());
  const units = since.flatMap(({ path, status }) =>
    status === 'deleted'
      ? []
      : (unitOf(path, byFile, bundle.collections) ?? []),
  );
  for (const records of await sideBySide(units, (unit) =>
    addedRecords(unit, env),
  ))
    add(records);
  return [...found.values()];
}

/** The paths that differ from `base`, or none when git does not have that commit. */
async function pathsSince(
  repo: ChangesetRepo,
  base: string,
): Promise<ChangedPath[]> {
  try {
    return await repo.changedPaths(base);
  } catch (error: unknown) {
    if (!(error instanceof GitError)) throw error;
    return [];
  }
}

/**
 * A build marks the documents of a read-only collection, and those the settings file hides. A record for a document it
 * does not hold yet says the same, so that a save of it is refused until then too.
 */
function asABuildMarks(
  record: DocumentEntry,
  collections: ReadonlyMap<string, CollectionSchemaJson>,
  hidden: ReadonlySet<string>,
): DocumentEntry {
  const collection = collectionOf(record.key);
  return hidden.has(record.key) ||
    (collection !== undefined && collections.get(collection)?.readOnly === true)
    ? { ...record, editable: false }
    : record;
}

/** The records of the documents of a file that the bundle lacks. Git is asked only for a shared file with such an entry. */
async function addedRecords(
  unit: Unit,
  env: Env,
): Promise<readonly DocumentEntry[]> {
  if (unit.kind === 'record') return [];
  if (unit.kind === 'glob')
    // A record says nothing of the file's older version, so that one is not read.
    return (await globFile(unit, null, env)).createdRecords;
  const { path, records } = unit;
  const format = records[0]?.format ?? formatOfPath(path);
  const now = sideOf(
    await readFileOnce(env.siteFolder, path, format, env.reads),
    format,
  );
  const held = new Set(records.map(({ entryKey }) => entryKey));
  if ([...revisionsOf(now).keys()].every((id) => held.has(id))) return [];
  return (await sharedFile(unit, env)).createdRecords;
}

/** The documents of each file, by file. A document with no file (a loader that reads no file) is in none. */
function documentsByFile(
  documents: Iterable<DocumentEntry>,
): Map<string, DocumentEntry[]> {
  const byFile = new Map<string, DocumentEntry[]>();
  for (const document of documents) {
    if (document.file === undefined) continue;
    const list = byFile.get(document.file) ?? [];
    list.push(document);
    byFile.set(document.file, list);
  }
  return byFile;
}

/**
 * What a changed path holds: a document the bundle lists by its file, a file that a glob collection would load (a
 * new document, as the bundle does not hold it yet), or a shared `file()` file. Undefined for a file no collection reads.
 */
function unitOf(
  path: string,
  byFile: ReadonlyMap<string, readonly DocumentEntry[]>,
  collections: ReadonlyMap<string, CollectionSchemaJson>,
): Unit | undefined {
  const records = byFile.get(path) ?? [];
  const [first] = records;
  if (first !== undefined && first.entryKey === undefined)
    return { kind: 'record', path, record: first };
  if (first !== undefined)
    return {
      kind: 'shared',
      path,
      collection: collectionOf(first.key),
      records,
    };
  for (const [collection, schema] of collections) {
    const loader = schema.loader;
    if (loader === undefined) continue;
    if (loader.kind === 'file' && loader.pattern === path)
      return { kind: 'shared', path, collection, records: [] };
    // A glob with its own generateId takes its ids from generateId, not from the path, so a file outside the bundle has no key here.
    if (loader.kind === 'glob' && loader.customId === true) continue;
    const relative =
      loader.kind === 'glob' ? relativeToBase(loader.base, path) : undefined;
    if (relative !== undefined && posix.matchesGlob(relative, loader.pattern))
      return { kind: 'glob', path, collection, relative };
  }
  return undefined;
}

async function unitChanges(unit: Unit, env: Env): Promise<Found> {
  if (unit.kind === 'record') {
    // The bundle holds this document, so it is not a created record.
    const found = await ownFile(
      unit.path,
      unit.record.format,
      () => unit.record.key,
      await baseRead(env, unit.path, unit.record.format),
      env,
    );
    return { documents: found.documents, createdRecords: [] };
  }
  if (unit.kind === 'glob')
    return globFile(
      unit,
      await baseRead(env, unit.path, formatOfPath(unit.path)),
      env,
    );
  return sharedFile(unit, env);
}

/** A file that a glob collection would load. `before` is the file at the base, or null when it was not there. */
function globFile(
  unit: Extract<Unit, { kind: 'glob' }>,
  before: FileRead | null,
  env: Env,
): Promise<Found> {
  return ownFile(
    unit.path,
    formatOfPath(unit.path),
    (slug) => `${unit.collection}/${globIdOf(unit.relative, slug)}`,
    before,
    env,
  );
}

/**
 * A file with a document of its own. Its key comes from `keyOf`, which gets the frontmatter slug of the file (or
 * undefined). `before`, the file at the merge base, and the file in cms/work are compared by their bytes.
 */
async function ownFile(
  path: string,
  format: DocumentRecord['format'],
  keyOf: (slug: unknown) => string,
  before: FileRead | null,
  env: Env,
): Promise<Found> {
  const after = await readFileOnce(env.siteFolder, path, format, env.reads);
  const current = after ?? before;
  if (current === null) return { documents: [], createdRecords: [] };
  const key = keyOf(slugOfRead(current, format));
  const baseRevision = before === null ? null : revisionOf(before.bytes);
  if (after === null)
    return {
      documents: [{ key, status: 'deleted', baseRevision }],
      createdRecords: [],
      // The file is gone, so `current` is the merge base's file: its revision is the base revision (the re-apply deletes
      // the upstream file of this record, and only the re-apply reads it).
      tombstones: recordsOf(env, {
        key,
        file: path,
        format,
        buildTime: false,
        revision: revisionOf(current.bytes),
      }),
    };
  const status: ChangeStatus = before === null ? 'created' : 'modified';
  const reading = readingOf(after.parse(), format);
  const document: ChangedDocument = { key, status, baseRevision, ...reading };
  // A document that does not parse has no record: its error is reported by the changeset, and the re-apply refuses it.
  const created =
    'error' in reading
      ? []
      : recordsOf(env, {
          key,
          file: path,
          format,
          buildTime: false,
          revision: revisionOf(after.bytes),
        });
  return { documents: [document], createdRecords: created };
}

/**
 * The records to add for one changed document: the record itself when the bundle does not hold its key, and none
 * when it does, since the bundle's own entry has the file.
 */
function recordsOf(env: Env, record: DocumentEntry): DocumentEntry[] {
  return env.bundled.has(record.key) ? [] : [record];
}

/**
 * A shared `file()` file: its entries are compared by revision, one document per changed entry. A file that cannot be
 * parsed on either side gives each of its documents the error, since the changed entries cannot be told apart.
 */
async function sharedFile(
  unit: Extract<Unit, { kind: 'shared' }>,
  env: Env,
): Promise<Found> {
  const { path, records } = unit;
  const format = records[0]?.format ?? formatOfPath(path);
  const before = sideOf(await baseRead(env, path, format), format);
  const after = sideOf(
    await readFileOnce(env.siteFolder, path, format, env.reads),
    format,
  );
  const wasEntries = revisionsOf(before);
  const nowEntries = revisionsOf(after);
  const failure = errorOfSides(before, after);
  if (failure !== undefined)
    return {
      entryIds: new Map(
        records.flatMap((record): [string, string][] =>
          record.entryKey === undefined ? [] : [[record.key, record.entryKey]],
        ),
      ),
      documents: records.map(
        (record): ChangedDocument => ({
          key: record.key,
          status: 'modified',
          baseRevision:
            record.entryKey === undefined
              ? null
              : (wasEntries.get(record.entryKey)?.revision ?? null),
          error: failure,
        }),
      ),
      createdRecords: [],
      fileErrors: records.length === 0 ? [{ path, error: failure }] : [],
    };
  const documents: ChangedDocument[] = [];
  const createdRecords: DocumentEntry[] = [];
  const tombstones: DocumentEntry[] = [];
  const entryIds = new Map<string, string>();
  const ids = [...new Set([...wasEntries.keys(), ...nowEntries.keys()])].sort();
  for (const id of ids) {
    const was = wasEntries.get(id);
    const now = nowEntries.get(id);
    if (was !== undefined && now !== undefined && was.revision === now.revision)
      continue;
    const record = records.find((candidate) => candidate.entryKey === id);
    const key =
      record?.key ??
      (unit.collection === undefined ? undefined : `${unit.collection}/${id}`);
    if (key === undefined) continue;
    entryIds.set(key, id);
    const baseRevision = was?.revision ?? null;
    if (now === undefined) {
      documents.push({ key, status: 'deleted', baseRevision });
      // A deleted id is one the merge base had, so `was` is set: its revision is the base revision.
      if (was !== undefined)
        tombstones.push(
          ...recordsOf(env, {
            key,
            file: path,
            format,
            entryKey: id,
            buildTime: false,
            revision: was.revision,
          }),
        );
      continue;
    }
    const status: ChangeStatus = was === undefined ? 'created' : 'modified';
    documents.push({ key, status, baseRevision, value: now.entry });
    createdRecords.push(
      ...recordsOf(env, {
        key,
        file: path,
        format,
        entryKey: id,
        buildTime: false,
        revision: now.revision,
      }),
    );
  }
  return { documents, createdRecords, tombstones, entryIds };
}

/** The bytes of `path` at the merge base, read as the format says. Null when the file was not there. */
async function baseRead(
  env: Pick<Env, 'base' | 'repo'>,
  path: string,
  format: DocumentRecord['format'],
): Promise<FileRead | null> {
  const bytes = await env.repo.showAtBytes(env.base, path);
  return bytes === null ? null : fileRead(bytes, format);
}

/**
 * The value of each changed document at the merge base, by key: what the build check compares the changeset
 * with. A key the merge base does not hold is left out, so a created document has no entry. A document's file is the
 * bundle's record of it, or the record the changeset creates for a document the bundle lacks. A `file()` entry's value is
 * its raw entry, as the changeset reports it.
 */
export async function beforeOf({
  bundle,
  repo,
  changeset,
}: {
  readonly bundle: Pick<Bundle, 'documents'>;
  readonly repo: ChangesetRepo;
  readonly changeset: Changeset;
}): Promise<Map<string, unknown>> {
  const base = await repo.mergeBase();
  const records = new Map<string, DocumentEntry>(bundle.documents);
  for (const record of changeset.createdRecords) {
    if (!records.has(record.key)) records.set(record.key, record);
  }
  const values = await sideBySide(
    changeset.documents,
    async ({ key }): Promise<[string, unknown][]> => {
      const record = records.get(key);
      const file = record?.file;
      if (record === undefined || file === undefined) return [];
      const read = await baseRead({ base, repo }, file, record.format);
      const outcome = read === null ? null : read.parse();
      if (outcome === null || 'error' in outcome) return [];
      const value =
        record.entryKey === undefined
          ? outcome.value
          : entryOf(outcome.value, record.entryKey);
      return value === undefined ? [] : [[key, value]];
    },
  );
  return new Map(values.flat());
}

/** The shared file's state on one side. A format with no codec cannot be parsed, so its side is an error. */
function sideOf(
  read: FileRead | null,
  format: DocumentRecord['format'],
): SharedSide {
  if (read === null) return { kind: 'missing' };
  const outcome = read.parse();
  if (outcome === null) return { kind: 'error', error: notEditableOf(format) };
  return 'error' in outcome
    ? { kind: 'error', error: errorOf(outcome.error) }
    : { kind: 'value', whole: outcome.value };
}

/** The error of a shared file that cannot be read on either side. The working copy's error comes first. */
function errorOfSides(
  before: SharedSide,
  after: SharedSide,
): DocumentError | undefined {
  if (after.kind === 'error') return after.error;
  if (before.kind === 'error') return before.error;
  return undefined;
}

/** The revision of each entry of a shared file's value. A missing file or one that cannot be read has none. */
function revisionsOf(side: SharedSide): Map<string, EntryRevision> {
  const found = new Map<string, EntryRevision>();
  if (side.kind !== 'value') return found;
  for (const [id, entry] of entriesOf(side.whole))
    found.set(id, { entry, revision: entryRevision(side.whole, entry) });
  return found;
}

/** The value of a parsed file, or the error that says why it has none. A format with no codec has neither. */
function readingOf(
  outcome: ParseOutcome | null,
  format: DocumentRecord['format'],
): { readonly value: unknown } | { readonly error: DocumentError } {
  if (outcome === null) return { error: notEditableOf(format) };
  return 'error' in outcome
    ? { error: errorOf(outcome.error) }
    : { value: outcome.value };
}

/** The frontmatter slug of a file that parses, which the build uses for its id. Undefined when it does not parse. */
function slugOfRead(read: FileRead, format: DocumentRecord['format']): unknown {
  const outcome = read.parse();
  if (outcome === null || 'error' in outcome) return undefined;
  return slugOf(outcome.value, format);
}

/** The error of a document in a format the CMS does not read (TOML and anything else). */
function notEditableOf(format: DocumentRecord['format']): DocumentError {
  return {
    code: 'not-editable',
    message: `The format "${format}" is read-only in the CMS, so the document cannot be checked`,
  };
}

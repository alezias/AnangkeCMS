// Plans the files one save writes. A save is a list of changes: an update or a
// delete of a document by its key, or a create of `collection/id`. The planner reads the working copy only through
// `ctx.readText` and returns one file operation per path. It writes nothing: joins the paths to the repo root.
import { posix } from 'node:path';
import {
  type CollectionSchemaJson,
  type DocumentRecord,
  SETTINGS_FILE,
} from 'preview-contract';
import type { DocumentEntry } from '../bundle/read.ts';
import { codecFor } from '../codecs/by-format.ts';
import { changeEntry, type EntryChange } from '../codecs/file-entries.ts';
import { CodecError } from '../codecs/types.ts';
import type { CmsConfig } from '../config/schema.ts';
import { withDates } from './dates.ts';
import {
  collectionOf,
  fieldsOf,
  formatOfExtension,
  globIdOf,
  relativeToBase,
  slugOf,
} from './paths.ts';
import { entryOf } from './read.ts';

/** One change in a save: an update or a delete of a document by its key, or a create of `collection/id`. */
export type WriteChange =
  | { readonly op: 'update'; readonly key: string; readonly value: unknown }
  | { readonly op: 'delete'; readonly key: string }
  | {
      readonly op: 'create';
      readonly collection: string;
      readonly id: string;
      readonly value: unknown;
      /** The file to write, when it is not to be the usual one of the id. */
      readonly file?: string;
    };

/** One file operation: write `text` to `path`, or delete the file at `path`. Paths are relative to siteDir. */
export type FileOp =
  | { readonly op: 'write'; readonly path: string; readonly text: string }
  | { readonly op: 'delete'; readonly path: string };

/** What the planner knows: the working copy (through `readText`), the bundle's documents and loaders, and the config. */
export interface PlanContext {
  /** The text of the file at `path` (relative to siteDir), or null when it is missing. May reject. */
  readonly readText: (path: string) => Promise<string | null>;
  /** The bundle's documents by key (documents.json). */
  readonly documents: ReadonlyMap<string, DocumentEntry>;
  /** The records of removed documents, by key. A create at such a key writes the file the record names. */
  readonly former?: ReadonlyMap<string, DocumentEntry>;
  /** The bundle's collections by name (schema.json). A collection without a loader has no `loader`. */
  readonly collections: ReadonlyMap<string, CollectionSchemaJson>;
  /** The config, for `newEntryFormat` of each collection. */
  readonly config: Pick<CmsConfig, 'collections'>;
  /** The keys of the documents the settings file keeps out of the editor. A hidden document is read-only, and none is
   *  created at its key. */
  readonly hidden?: ReadonlySet<string>;
}

/** Why a save is refused. */
export type WritePlanCode =
  | 'read-only'
  | 'fixed-collection'
  | 'unreadable'
  | 'outside-site'
  | 'pattern-mismatch'
  | 'exists'
  | 'file-missing'
  | 'duplicate-key'
  | 'unwritable';

/** A save the planner refuses. `file`, `line` and `column` are set when a CodecError caused the refusal. */
export class WritePlanError extends Error {
  readonly code: WritePlanCode;
  readonly key: string;
  readonly file: string | undefined;
  readonly line: number | undefined;
  readonly column: number | undefined;

  constructor(
    code: WritePlanCode,
    key: string,
    message: string,
    where: {
      file?: string | undefined;
      line?: number | undefined;
      column?: number | undefined;
    } = {},
  ) {
    super(message);
    this.name = 'WritePlanError';
    this.code = code;
    this.key = key;
    this.file = where.file;
    this.line = where.line;
    this.column = where.column;
  }
}

/** The running text of each path the save touches: a string, or null when this save deletes the file. */
type Running = Map<string, string | null>;

/** Plans the file operations of one save. Throws a WritePlanError for the first change that cannot be saved. */
export async function planWrite(
  changes: readonly WriteChange[],
  ctx: PlanContext,
): Promise<FileOp[]> {
  const keys = new Set<string>();
  const running: Running = new Map();
  for (const change of changes) {
    const key =
      change.op === 'create' ? `${change.collection}/${change.id}` : change.key;
    if (keys.has(key))
      throw new WritePlanError(
        'duplicate-key',
        key,
        `More than one change to "${key}" in one save`,
      );
    keys.add(key);
    if (change.op === 'create') await planCreate(change, key, ctx, running);
    else await planExisting(change, ctx, running);
    // Checked on what the change wrote, so no kind of change and no loader can name it.
    if ([...running.keys()].some(isSettingsFile))
      throw new WritePlanError(
        'read-only',
        key,
        `"${SETTINGS_FILE}" is the site's settings file, which the CMS never writes`,
        { file: SETTINGS_FILE },
      );
  }
  return [...running].map(
    ([path, text]): FileOp =>
      text === null ? { op: 'delete', path } : { op: 'write', path, text },
  );
}

/** True for a path naming the settings file at the site root, in any case: some file systems ignore it. */
function isSettingsFile(path: string): boolean {
  return posix.normalize(path).toLowerCase() === SETTINGS_FILE;
}

/** Plans an update or a delete of a document the bundle holds. */
async function planExisting(
  change: Extract<WriteChange, { op: 'update' | 'delete' }>,
  ctx: PlanContext,
  running: Running,
): Promise<void> {
  const { key } = change;
  const record = ctx.documents.get(key);
  if (record === undefined)
    throw new WritePlanError(
      'unwritable',
      key,
      `There is no document "${key}"`,
    );
  if (record.editable === false)
    throw new WritePlanError(
      'read-only',
      key,
      `The document "${key}" is read-only`,
    );
  const fixed = fixedCollectionOf(key, ctx);
  if (fixed !== undefined && change.op === 'delete')
    throw new WritePlanError(
      'fixed-collection',
      key,
      `The documents of the collection "${fixed}" are a fixed set, so "${key}" cannot be deleted`,
    );
  const { file, entryKey } = record;
  if (file === undefined)
    throw new WritePlanError(
      'unwritable',
      key,
      `The document "${key}" has no file`,
    );
  if (!isSafePath(file))
    throw new WritePlanError(
      'outside-site',
      key,
      `"${file}" is outside the site`,
    );
  const codec = codecFor(record.format);
  if (codec === null)
    throw new WritePlanError(
      'unwritable',
      key,
      `The format "${record.format}" cannot be written`,
    );
  if (entryKey !== undefined) {
    // An entry of a `file()` collection: only that entry changes inside the shared file.
    const text = await editableText(file, key, ctx, running);
    const entry: EntryChange =
      change.op === 'delete'
        ? { op: 'remove', key: entryKey }
        : {
            op: 'replace',
            key: entryKey,
            value: writtenValue(change.value, key, record.format, ctx, () =>
              entryOf(codec.parse(text), entryKey),
            ),
          };
    if (fixed !== undefined && entry.op === 'replace')
      guardFixedUpdate(entry.value, record, fixed, ctx, () =>
        codecStep(key, file, () => entryOf(codec.parse(text), entryKey)),
      );
    running.set(
      file,
      codecStep(key, file, () =>
        changeEntry({ name: record.format, codec }, text, entry),
      ),
    );
    return;
  }
  if (change.op === 'delete') {
    // A document that is a file of its own: the file goes.
    await editableText(file, key, ctx, running);
    running.set(file, null);
    return;
  }
  // A document that is a file of its own: its value is written in place of the file's text.
  const text = await editableText(file, key, ctx, running);
  const value = writtenValue(change.value, key, record.format, ctx, () =>
    codec.parse(text),
  );
  if (fixed !== undefined)
    guardFixedUpdate(value, record, fixed, ctx, () =>
      codecStep(key, file, () => codec.parse(text)),
    );
  running.set(
    file,
    codecStep(key, file, () => codec.write(text, value)),
  );
}

/**
 * The value of a document as its codec gets it, with its dates in the form the file has or takes (dates.ts). `current`
 * reads what the file holds. Where it cannot be read there is no form to keep, and the write says what is wrong.
 */
function writtenValue(
  value: unknown,
  key: string,
  format: DocumentRecord['format'],
  ctx: Pick<PlanContext, 'collections'>,
  current: () => unknown,
): unknown {
  const schema = ctx.collections.get(collectionOf(key) ?? '')?.schema;
  return withDates(value, format, schema, () => {
    try {
      return current();
    } catch (error) {
      if (error instanceof CodecError) return undefined;
      throw error;
    }
  });
}

/** The collection of `key` when the bundle marks it as a fixed set, else undefined. */
function fixedCollectionOf(
  key: string,
  ctx: Pick<PlanContext, 'collections'>,
): string | undefined {
  const collection = collectionOf(key);
  return collection !== undefined &&
    ctx.collections.get(collection)?.fixed === true
    ? collection
    : undefined;
}

/**
 * Refuses an update of a document of a fixed collection that would change which document it is: the id the build gives
 * it (a glob file's `slug`), or the discriminator of a schema whose root is a
 * union. `current` reads the document as it is now, and runs only when a check needs it.
 */
function guardFixedUpdate(
  value: unknown,
  record: DocumentEntry,
  collection: string,
  ctx: Pick<PlanContext, 'collections'>,
  current: () => unknown,
): void {
  const { key, file, format } = record;
  const entry = ctx.collections.get(collection);
  const refuse = (what: string): never => {
    throw new WritePlanError(
      'fixed-collection',
      key,
      `The documents of the collection "${collection}" are a fixed set, so "${key}" cannot change its ${what}`,
    );
  };
  // The id of a glob with its own `generateId` is not the file's path, so the planner cannot tell whether an edit keeps
  // it: such an update is refused (a bundle marks the collection read-only, this is the second line of defence).
  if (entry?.loader?.kind === 'glob' && entry.loader.customId === true)
    throw new WritePlanError(
      'fixed-collection',
      key,
      `The documents of the collection "${collection}" are a fixed set, but their ids come from a custom id function, so the id of "${key}" cannot be checked and it cannot be saved`,
    );
  // A `file()` entry keeps its id: the codec refuses a value that names another, so only a glob file is checked.
  if (file !== undefined && entry?.loader?.kind === 'glob') {
    const rel = relativeToBase(entry.loader.base, file);
    const built =
      rel === undefined ? undefined : globIdOf(rel, slugOf(value, format));
    if (built !== undefined && `${collection}/${built}` !== key) refuse('id');
  }
  const discriminator = entry?.schema?.cmsDiscriminator;
  if (typeof discriminator === 'string') {
    const before = discriminatorOf(fieldsOf(current(), format), discriminator);
    const after = discriminatorOf(fieldsOf(value, format), discriminator);
    if (before !== after) refuse(`discriminator "${discriminator}"`);
  }
}

/** The own value of `discriminator` in a document's fields, or undefined when there is none. */
function discriminatorOf(fields: unknown, discriminator: string): unknown {
  return typeof fields === 'object' &&
    fields !== null &&
    Object.hasOwn(fields, discriminator)
    ? Reflect.get(fields, discriminator)
    : undefined;
}

/** Plans a create of `collection/id`: a new file in a glob collection, or a new entry in a `file()` collection. */
async function planCreate(
  change: Extract<WriteChange, { op: 'create' }>,
  key: string,
  ctx: PlanContext,
  running: Running,
): Promise<void> {
  const { collection, id, value } = change;
  if (ctx.hidden?.has(key))
    throw new WritePlanError(
      'read-only',
      key,
      `The document "${key}" is read-only`,
    );
  if (ctx.collections.get(collection)?.readOnly === true)
    throw new WritePlanError(
      'read-only',
      key,
      `The collection "${collection}" is read-only`,
    );
  if (ctx.collections.get(collection)?.fixed === true)
    throw new WritePlanError(
      'fixed-collection',
      key,
      `The documents of the collection "${collection}" are a fixed set, so "${key}" cannot be created`,
    );
  if (!isSafePath(id))
    throw new WritePlanError(
      'outside-site',
      key,
      `The id "${id}" is not a path inside the site`,
    );
  const loader = ctx.collections.get(collection)?.loader;
  if (loader === undefined)
    throw new WritePlanError(
      'unwritable',
      key,
      `The collection "${collection}" has no loader to write into`,
    );
  if (
    change.file !== undefined &&
    (loader.kind === 'file' || loader.customId === true)
  )
    throw new WritePlanError(
      'unwritable',
      key,
      `A file cannot be named for a new document of "${collection}"`,
    );
  if (loader.kind === 'file') {
    // The loader's pattern is the shared file itself, which must exist: the planner never creates it.
    const path = loader.pattern;
    if (!isSafePath(path))
      throw new WritePlanError(
        'outside-site',
        key,
        `"${path}" is outside the site`,
      );
    const format = formatOfExtension(posix.extname(path).slice(1));
    const codec = format === undefined ? null : codecFor(format);
    if (format === undefined || codec === null)
      throw new WritePlanError(
        'unwritable',
        key,
        `The file "${path}" has no format the CMS can write`,
      );
    const text = await currentText(path, key, ctx, running);
    if (text === null)
      throw new WritePlanError(
        'file-missing',
        key,
        `The file "${path}" is missing`,
        { file: path },
      );
    const existing = codecStep(key, path, () => entryOf(codec.parse(text), id));
    if (existing !== undefined)
      throw new WritePlanError(
        'exists',
        key,
        `An entry with the id "${id}" already exists`,
        { file: path },
      );
    running.set(
      path,
      codecStep(key, path, () =>
        changeEntry({ name: format, codec }, text, {
          op: 'add',
          key: id,
          value: writtenValue(value, key, format, ctx, () => undefined),
        }),
      ),
    );
    return;
  }
  // A glob with its own generateId: the id is not a file name, so no file can be named for it.
  if (loader.customId === true)
    throw new WritePlanError(
      'unwritable',
      key,
      `The id "${id}" of "${collection}" cannot be turned into a path: its ids come from generateId`,
    );
  // A glob collection: each entry is a file of its own, and it must match the pattern.
  const { rel, format, codec } = createdFileOf(change, key, loader, ctx);
  if (!posix.matchesGlob(rel, loader.pattern))
    throw new WritePlanError(
      'pattern-mismatch',
      key,
      `"${rel}" does not match the loader pattern "${loader.pattern}"`,
    );
  // The build gives the file its id from its frontmatter slug or its path (paths.ts). A id it would not give is refused,
  // so the saved document has the key that was asked for: a caller's "My Post" is refused, not saved as "my-post".
  const built = globIdOf(rel, slugOf(value, format));
  if (built !== id)
    throw new WritePlanError(
      'pattern-mismatch',
      key,
      `The id "${id}" would be saved as "${built}": the build gives a file its id from its frontmatter slug or its path`,
    );
  const path = globFilePath(loader.base, rel);
  if (!isSafePath(path))
    throw new WritePlanError(
      'outside-site',
      key,
      `"${path}" is outside the site`,
    );
  if ((await currentText(path, key, ctx, running)) !== null)
    throw new WritePlanError(
      'exists',
      key,
      `The file "${path}" already exists`,
      { file: path },
    );
  // A second file for one id would give two documents one address: a document that has the id, or a file beside this one
  // that the build would give it (`new.md` and `new/index.md`).
  const held = ctx.documents.get(key)?.file;
  const refuseTaken = (other: string): never => {
    throw new WritePlanError(
      'exists',
      key,
      `The id "${id}" is taken by "${other}"`,
      { file: other },
    );
  };
  if (
    held !== undefined &&
    (await currentText(held, key, ctx, running)) !== null
  )
    refuseTaken(held);
  for (const other of filesOfId(id, loader)) {
    if (other.file === path) continue;
    const text = await currentText(other.file, key, ctx, running);
    // A `slug` gives a file another id than its path's.
    if (text !== null && mayHaveId(id, other.rel, text))
      refuseTaken(other.file);
  }
  running.set(
    path,
    codecStep(key, path, () =>
      codec.write(
        '',
        writtenValue(value, key, format, ctx, () => undefined),
      ),
    ),
  );
}

/**
 * The file a create in a glob collection writes, relative to the loader's base: the file the change names, else the file
 * that a removed document of this key had, else `id.ext`. A second file for one key would be a second document to everything that reads the changes.
 */
function createdFileOf(
  { collection, id, file }: Extract<WriteChange, { op: 'create' }>,
  key: string,
  loader: { readonly base?: string | undefined; readonly pattern: string },
  ctx: PlanContext,
): {
  readonly rel: string;
  readonly format: DocumentRecord['format'];
  readonly codec: NonNullable<ReturnType<typeof codecFor>>;
} {
  const ext = newFileExtension(collection, loader.pattern, ctx.config);
  const usual = ext === undefined ? undefined : formatOfExtension(ext);
  const former = ctx.former?.get(key);
  if (file !== undefined && file !== former?.file) {
    if (!isSafePath(file))
      throw new WritePlanError(
        'outside-site',
        key,
        `"${file}" is outside the site`,
      );
    const rel = relativeToBase(loader.base, file);
    if (rel === undefined)
      throw new WritePlanError(
        'pattern-mismatch',
        key,
        `"${file}" does not match the loader pattern "${loader.pattern}"`,
      );
    const format = formatOfExtension(posix.extname(rel).slice(1));
    const codec = format === undefined ? null : codecFor(format);
    // A removed document of this key keeps its file: a second one would be a second document to the changes.
    if (former?.file !== undefined || format === undefined || codec === null)
      throw new WritePlanError(
        'unwritable',
        key,
        `"${file}" cannot be written for "${key}"`,
      );
    return { rel, format, codec };
  }
  if (former?.file !== undefined) {
    if (former.editable === false)
      throw new WritePlanError(
        'read-only',
        key,
        `The document "${key}" is read-only`,
      );
    const codec = codecFor(former.format);
    // The value was made for a new file of the collection: Markdown keeps its fields under `data`, other formats do not.
    const otherShape =
      usual !== undefined && isMarkdown(usual) !== isMarkdown(former.format);
    if (codec === null || otherShape)
      throw new WritePlanError(
        'unwritable',
        key,
        `The format "${former.format}" cannot be written`,
      );
    const rel = relativeToBase(loader.base, former.file);
    if (rel === undefined)
      throw new WritePlanError(
        'pattern-mismatch',
        key,
        `"${former.file}" does not match the loader pattern "${loader.pattern}"`,
      );
    return { rel, format: former.format, codec };
  }
  const codec = usual === undefined ? null : codecFor(usual);
  if (ext === undefined || usual === undefined || codec === null)
    throw new WritePlanError(
      'unwritable',
      key,
      `No format the CMS can write for the collection "${collection}"`,
    );
  return { rel: `${id}.${ext}`, format: usual, codec };
}

/** Whether the build gives the file at `rel`, which holds `text`, the id `id`. One that cannot be read may have it. */
function mayHaveId(id: string, rel: string, text: string): boolean {
  const format = formatOfExtension(posix.extname(rel).slice(1));
  const codec = format === undefined ? null : codecFor(format);
  if (format === undefined || codec === null) return true;
  try {
    return globIdOf(rel, slugOf(codec.parse(text), format)) === id;
  } catch {
    return true;
  }
}

/** The files that the build would give the id `id` by their path alone: under the loader's base, and from the site
 *  folder. */
function filesOfId(
  id: string,
  loader: { readonly base?: string | undefined; readonly pattern: string },
): { rel: string; file: string }[] {
  const brace = /\.\{([^}]*)\}$/.exec(loader.pattern)?.[1];
  const first = firstExtension(loader.pattern);
  const extensions = brace?.split(',') ?? (first === undefined ? [] : [first]);
  return extensions
    .flatMap((ext) => [`${id}.${ext.trim()}`, `${id}/index.${ext.trim()}`])
    .filter((rel) => posix.matchesGlob(rel, loader.pattern))
    .map((rel) => ({ rel, file: globFilePath(loader.base, rel) }));
}

/** True for the formats whose value is `{ data, body }`. */
function isMarkdown(format: DocumentRecord['format']): boolean {
  return format === 'md' || format === 'mdx';
}

/** The extension a new file of a glob collection gets: the configured `newEntryFormat`, else the pattern's first. */
function newFileExtension(
  collection: string,
  pattern: string,
  config: Pick<CmsConfig, 'collections'>,
): string | undefined {
  const configured = Object.hasOwn(config.collections, collection)
    ? config.collections[collection]?.newEntryFormat
    : undefined;
  return configured ?? firstExtension(pattern);
}

/** The path (relative to siteDir) of a glob collection's file `rel`, below the loader's base. */
function globFilePath(base: string | undefined, rel: string): string {
  return posix.join(base ?? '.', rel);
}

/**
 * The file that holds a document that a save creates: the shared file of a `file()` collection, or the new file of a
 * glob one. Undefined when the planner would refuse the create for lack of a loader, a custom id or a
 * format. It checks no more than that; planWrite still refuses the rest (a path outside the site, an id that does not
 * match).
 */
export function holdingFileOfCreate(
  collection: string,
  id: string,
  ctx: Pick<PlanContext, 'collections' | 'config'>,
): string | undefined {
  const loader = ctx.collections.get(collection)?.loader;
  if (loader === undefined) return undefined;
  if (loader.kind === 'file') return loader.pattern;
  if (loader.customId === true) return undefined;
  const ext = newFileExtension(collection, loader.pattern, ctx.config);
  return ext === undefined
    ? undefined
    : globFilePath(loader.base, `${id}.${ext}`);
}

/** The running text of `path`, or the working copy's text when no change has touched it yet. Null when the file is missing or deleted. */
async function currentText(
  path: string,
  key: string,
  ctx: PlanContext,
  running: Running,
): Promise<string | null> {
  const known = running.get(path);
  if (known !== undefined) return known;
  try {
    return await ctx.readText(path);
  } catch {
    throw new WritePlanError(
      'unreadable',
      key,
      `The file "${path}" cannot be read`,
      { file: path },
    );
  }
}

/** The running text of `path` for an edit. The file must exist, else the refusal is file-missing. */
async function editableText(
  path: string,
  key: string,
  ctx: PlanContext,
  running: Running,
): Promise<string> {
  const text = await currentText(path, key, ctx, running);
  if (text === null)
    throw new WritePlanError(
      'file-missing',
      key,
      `The file "${path}" is missing`,
      { file: path },
    );
  return text;
}

/** Runs one codec call. A CodecError becomes an `unwritable` WritePlanError that names the file and the position. */
function codecStep<T>(key: string, file: string, step: () => T): T {
  try {
    return step();
  } catch (error) {
    if (error instanceof CodecError)
      throw new WritePlanError('unwritable', key, error.message, {
        file,
        line: error.line,
        column: error.column,
      });
    throw error;
  }
}

/** True for a relative path inside the site: no backslash, not absolute, and no empty, `.` or `..` segment. */
function isSafePath(path: string): boolean {
  if (path.includes('\\') || posix.isAbsolute(path)) return false;
  return path
    .split('/')
    .every((part) => part !== '' && part !== '.' && part !== '..');
}

/** The first extension a glob pattern names: `md` for a brace list such as `*.{md,mdx}`, `json` for `*.json`. Undefined when there is none. */
function firstExtension(pattern: string): string | undefined {
  const brace = /\.\{([^}]*)\}$/.exec(pattern);
  if (brace !== null) return brace[1]?.split(',')[0];
  return /\.([A-Za-z0-9]+)$/.exec(pattern)?.[1];
}

// Reads and parses the files of one bundle folder. Each file goes
// through its contract schema at the trust boundary, so a missing key or a wrong type is refused with
// the file and the field named. Nothing is cast.
import { basename, dirname, join } from 'node:path';
import {
  type BuildTimeFields,
  type BundleJson,
  type CollectionSchemaJson,
  documentRecordSchema,
  type ImageRecord,
  imagesJsonSchema,
  type RouteRecord,
  routeRecordSchema,
  type SettingsManifest,
  schemaJsonSchema,
  settingsManifestSchema,
} from 'preview-contract';
import { z } from 'zod';
import { readInside } from '../fs/read-inside.ts';

// Far more than the largest site needs, and little enough to hold in memory.
const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** build-time.json: every key the site configures, whether or not the bundle holds its document. */
const buildTimeFieldsSchema = z.record(z.string(), z.array(z.string()));

/** One document record as the schema parses it. Its optional keys may hold `undefined`, which the
 *  DocumentRecord interface does not allow under exactOptionalPropertyTypes. */
export type DocumentEntry = z.infer<typeof documentRecordSchema>;

/** The files of a bundle folder. bundle.json names the bundle; the other four are its contents. */
export type BundleFile =
  | 'bundle.json'
  | 'documents.json'
  | 'schema.json'
  | 'routes.json'
  | 'images.json'
  | 'build-time.json'
  | 'settings.json';

/** One bundle, all five files parsed. Documents are keyed by document key in a Map, since keys come from content. */
export interface Bundle {
  readonly identity: BundleJson;
  readonly documents: ReadonlyMap<string, DocumentEntry>;
  readonly collections: ReadonlyMap<string, CollectionSchemaJson>;
  readonly routes: readonly RouteRecord[];
  readonly images: readonly ImageRecord[];
  /** The site's configured build-time fields, when the bundle has build-time.json (a bundle built before it does not). */
  readonly buildTimeFields?: BuildTimeFields;
  /** The settings of the site's anangke.json and the build's warnings about them, when the site has the file. */
  readonly settings?: SettingsManifest;
}

/** A bundle file that is missing, unreadable or invalid. The message names the file and, when there is one, the field. */
export class BundleError extends Error {
  readonly file: BundleFile;

  constructor(file: BundleFile, detail: string, field = '') {
    super(`${file}${field === '' ? '' : ` at ${field}`}: ${detail}`);
    this.name = 'BundleError';
    this.file = file;
  }
}

/** Reads one file that may be absent. Resolves with null when the file does not exist. */
export async function readOptionalFile<T>(
  dir: string,
  file: BundleFile,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const text = await readText(dir, file);
  return text === null ? null : parseText(file, schema, text);
}

/** Reads one file that must exist. A missing file is a BundleError. */
async function readRequiredFile<T>(
  dir: string,
  file: BundleFile,
  schema: z.ZodType<T>,
): Promise<T> {
  const text = await readText(dir, file);
  if (text === null) throw new BundleError(file, 'is missing');
  return parseText(file, schema, text);
}

/** Reads the four files that follow bundle.json, then build-time.json and settings.json when there are such. Each file is parsed in turn, so the first failure names its file. */
export async function readBundle(
  dir: string,
  identity: BundleJson,
): Promise<Bundle> {
  const documents = await readRequiredFile(
    dir,
    'documents.json',
    z.array(documentRecordSchema),
  );
  const collections = await readRequiredFile(
    dir,
    'schema.json',
    schemaJsonSchema,
  );
  // The `data:` prefix names the documents that have no collection: a schema collection may not use it.
  for (const name of Object.keys(collections))
    if (name.startsWith('data:'))
      throw new BundleError(
        'schema.json',
        `names the collection "${name}", and the prefix "data:" is reserved for data documents`,
      );
  const routes = await readRequiredFile(
    dir,
    'routes.json',
    z.array(routeRecordSchema),
  );
  const images = await readRequiredFile(dir, 'images.json', imagesJsonSchema);
  const buildTimeFields = await readOptionalFile(
    dir,
    'build-time.json',
    buildTimeFieldsSchema,
  );
  const settings = await readOptionalFile(
    dir,
    'settings.json',
    settingsManifestSchema,
  );
  return {
    identity,
    documents: documentsByKey(documents),
    collections: new Map(Object.entries(collections)),
    routes,
    images,
    ...(buildTimeFields === null ? {} : { buildTimeFields }),
    ...(settings === null ? {} : { settings }),
  };
}

async function readText(dir: string, file: BundleFile): Promise<string | null> {
  try {
    // From the bundle's folder on: the build made the manifest folder too.
    const bytes = await readInside(
      dirname(dir),
      join(basename(dir), file),
      MAX_FILE_BYTES,
    );
    return bytes.toString('utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw new BundleError(file, `cannot be read: ${String(error)}`);
  }
}

function parseText<T>(file: BundleFile, schema: z.ZodType<T>, text: string): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BundleError(file, 'is not valid JSON');
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new BundleError(
    file,
    issue?.message ?? 'is invalid',
    fieldOf(issue?.path ?? []),
  );
}

/** A Zod path as a field name: `[2].revision`, or `site.name` for a nested key. */
function fieldOf(path: readonly PropertyKey[]): string {
  return path.reduce<string>((field, segment) => {
    if (typeof segment === 'number') return `${field}[${segment}]`;
    return field === '' ? String(segment) : `${field}.${String(segment)}`;
  }, '');
}

/** Builds the Map of documents. A key that appears twice is refused, not overwritten. */
function documentsByKey(
  records: readonly DocumentEntry[],
): Map<string, DocumentEntry> {
  const byKey = new Map<string, DocumentEntry>();
  for (const [index, record] of records.entries()) {
    if (byKey.has(record.key)) {
      throw new BundleError(
        'documents.json',
        `duplicate key "${record.key}"`,
        `[${index}].key`,
      );
    }
    byKey.set(record.key, record);
  }
  return byKey;
}

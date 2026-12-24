// The image usage index: for each image file under the site's `src/` and `public/`, the documents and field paths that
// name it. A field names a file only when that is certain:
// - any string that is a root path (`/images/a.png`) names a file under `public/`;
// - in an `image()` field, any other local path is read from the folder of the file that holds the document, as Astro
//   reads it (a bare `a.png` too; a package alias names no file there, so it matches none).
// A remote address, or a path that leaves the site folder, names no file. Body text of Markdown and MDX is not read.
// The index reads the documents' own values, so no site code runs. Keys and values come from content, so it uses only
// Maps and Sets for them.
import { posix } from 'node:path';
import type { MediaUsageBody } from 'cms-contract';
import type { DocumentEntry } from '../bundle/read.ts';
import { collectionOf, fieldsOf } from '../documents/paths.ts';
import type { FileReads } from '../documents/read.ts';
import { revisionOfDocument } from '../documents/revision.ts';
import { listSiteImages } from '../media/public-images.ts';
import { isRootPath, publicSegmentsOf } from '../media/public-path.ts';
import { type SchemaNode, walkMarkers } from '../schema/walk.ts';

/** How many documents are read at once. */
const READ_CONCURRENCY = 16;

/** A scheme (`https:`, `data:`) or a drive letter, at the start of a text. */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

type PathSegment = string | number;

/** One field that names a file: the file's path from the site folder, and the field's path in the value. */
interface ImageRef {
  readonly file: string;
  readonly path: readonly PathSegment[];
}

type Unread = MediaUsageBody['unread'][number]['reason'];

/**
 * The files that the strings of a document's fields name, in the order of the value. `holdingFile` is the file of the
 * document, from the site folder. Without a schema there are no `image()` fields, so only root paths count.
 * A file named here may not exist.
 * @throws {Error} when the schema cannot be walked (walkMarkers).
 */
export function imageRefsOf(
  fields: unknown,
  schema: SchemaNode | undefined,
  holdingFile: string,
): ImageRef[] {
  const images = new Set<string>();
  if (schema !== undefined) {
    walkMarkers(schema, fields, (hit) => {
      if (hit.marker === 'image') images.add(JSON.stringify(hit.path));
    });
  }
  const refs: ImageRef[] = [];
  forEachString(fields, [], (path, text) => {
    const file = isRootPath(text)
      ? publicFileOf(text)
      : images.has(JSON.stringify(path))
        ? relativeFileOf(text, holdingFile)
        : undefined;
    if (file !== undefined) refs.push({ file, path });
  });
  return refs;
}

/** The file under `public/` that a root path names, or undefined when it climbs out of `public/`. */
function publicFileOf(text: string): string | undefined {
  const segments = publicSegmentsOf(text);
  return segments && ['public', ...segments].join('/');
}

/** The file that a relative `image()` value names, or undefined when it names none inside the site folder. */
function relativeFileOf(text: string, holdingFile: string): string | undefined {
  if (
    text === '' ||
    text.startsWith('/') ||
    text.includes('\\') ||
    SCHEME.test(text)
  )
    return undefined;
  const file = posix.join(posix.dirname(holdingFile), text);
  return file.startsWith('../') ? undefined : file;
}

/** Calls `visit` with the path and the text of each string in `value`, in the order of the value. */
function forEachString(
  value: unknown,
  path: readonly PathSegment[],
  visit: (path: readonly PathSegment[], text: string) => void,
): void {
  if (typeof value === 'string') visit(path, value);
  else if (Array.isArray(value))
    value.forEach((item: unknown, index) => {
      forEachString(item, [...path, index], visit);
    });
  else if (typeof value === 'object' && value !== null)
    for (const [key, item] of Object.entries(value))
      forEachString(item, [...path, key], visit);
}

/** What the index is built from: the site folder, the documents to read, and the bundle's collections. */
interface ImageUsageInput {
  readonly siteFolder: string;
  readonly documents: readonly DocumentEntry[];
  readonly collections: ReadonlyMap<
    string,
    { readonly schema?: SchemaNode | undefined }
  >;
}

/** What one document gives: the files it names, and why it was not read in full, when it was not. */
interface DocumentUsage {
  readonly key: string;
  readonly refs: readonly ImageRef[];
  readonly unread?: Unread;
}

/**
 * Builds the index from the working copy. Every image file is listed, with the fields that name it, by document key.
 * A document that cannot be read or parsed is listed under `unread` and the others still answer. A document whose file or
 * entry is gone names nothing and is not listed.
 */
export async function imageUsageOf(
  input: ImageUsageInput,
): Promise<MediaUsageBody> {
  const files = await listSiteImages(input.siteFolder);
  const usedBy = new Map<
    string,
    { document: string; path: readonly PathSegment[] }[]
  >(files.map((file) => [file, []]));
  const documents = [...input.documents].sort((a, b) =>
    a.key < b.key ? -1 : 1,
  );
  // One memo for the build: a file shared by several entries is read once.
  const reads: FileReads = new Map();
  const unread: MediaUsageBody['unread'][number][] = [];
  for (let at = 0; at < documents.length; at += READ_CONCURRENCY) {
    const read = await Promise.all(
      documents
        .slice(at, at + READ_CONCURRENCY)
        .map((document) => usageOfDocument(input, document, reads)),
    );
    for (const { key, refs, unread: reason } of read) {
      if (reason !== undefined) unread.push({ document: key, reason });
      for (const { file, path } of refs)
        usedBy.get(file)?.push({ document: key, path });
    }
  }
  return {
    images: files.map((file) => ({ file, usedBy: usedBy.get(file) ?? [] })),
    unread,
  };
}

/** Reads one document and finds the files its fields name. It never throws for the document's own content. */
async function usageOfDocument(
  { siteFolder, collections }: ImageUsageInput,
  document: DocumentEntry,
  reads: FileReads,
): Promise<DocumentUsage> {
  const { key, file, format, entryKey } = document;
  const unreadable = { key, refs: [], unread: 'unreadable' } as const;
  if (file === undefined) return unreadable;
  let facts: Awaited<ReturnType<typeof revisionOfDocument>>;
  try {
    facts = await revisionOfDocument(siteFolder, document, reads, true);
  } catch {
    return unreadable;
  }
  if (facts === null) return { key, refs: [] };
  if (facts.error !== undefined)
    return { key, refs: [], unread: 'parse-error' };
  if (facts.value === undefined) return unreadable;
  // An entry of a shared file is a raw value, whatever the format of its file.
  const fields =
    entryKey === undefined ? fieldsOf(facts.value, format) : facts.value;
  // A `data:` document has no schema by design, so it has no image() field to miss.
  const isData = key.startsWith('data:');
  const collection = isData ? undefined : collectionOf(key);
  const schema =
    collection === undefined ? undefined : collections.get(collection)?.schema;
  if (schema !== undefined) {
    try {
      return { key, refs: imageRefsOf(fields, schema, file) };
    } catch {
      // The schema cannot be walked: the root paths below still count.
    }
  }
  const refs = imageRefsOf(fields, undefined, file);
  return isData ? { key, refs } : { key, refs, unread: 'no-schema' };
}

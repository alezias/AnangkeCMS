// The image usage index: for each image file under the site's `src/` and `public/`, the documents and field paths that
// name it. A field names a file only when that is certain:
// - any string that is a root path (`/images/a.png`) names a file under `public/`, and one that starts with `/src/`
//   also the file of that path under `src/`;
// - in an `image()` field, any other local path is read from the folder of the file that holds the document, as Astro
//   reads it (a bare `a.png` too).
// A remote address, or a path that leaves the site folder, names no file. Body text of Markdown and MDX is not read.
// A value that may name an image and matches no rule (a package alias, a relative path in a field that is not an
// `image()` field) is not reported as a use: its document is listed as unread.
// The index reads the documents' own values, so no site code runs. Keys and values come from content, so it uses only
// Maps and Sets for them.
import { stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { MediaUsageBody } from 'cms-contract';
import type { DocumentEntry } from '../bundle/read.ts';
import { collectionOf, fieldsOf } from '../documents/paths.ts';
import type { FileReads } from '../documents/read.ts';
import { revisionOfDocument } from '../documents/revision.ts';
import { listSiteImages } from '../media/public-images.ts';
import {
  cutQueryAndHash,
  isRootPath,
  publicSegmentsOf,
} from '../media/public-path.ts';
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

/** The image files of the site, and what to call for a value that may name one in a way the rules do not read. */
interface Unresolved {
  readonly images: { has(file: string): boolean };
  found(): void;
}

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
  unresolved?: Unresolved,
): ImageRef[] {
  const images = new Set<string>();
  if (schema !== undefined) {
    walkMarkers(schema, fields, (hit) => {
      if (hit.marker === 'image') images.add(JSON.stringify(hit.path));
    });
  }
  const refs: ImageRef[] = [];
  forEachString(fields, [], new Set(), (path, text) => {
    const isImage = images.has(JSON.stringify(path));
    const files = isRootPath(text)
      ? rootFilesOf(text)
      : isImage
        ? relativeFilesOf(text, holdingFile)
        : [];
    for (const file of files) refs.push({ file, path });
    if (unresolved === undefined) return;
    // Outside an image() field a relative path is no sure use, so it only says that one may be there.
    const missed = isImage
      ? isLocalPath(text) && !files.some((file) => unresolved.images.has(file))
      : !isRootPath(text) &&
        [text, ...relativeFilesOf(text, holdingFile)].some((file) =>
          unresolved.images.has(file),
        );
    if (missed) unresolved.found();
  });
  return refs;
}

/**
 * The files a root path can name: the one under `public/`, and for a path into `src/` also that file, as Astro reads
 * it in an `image()` field. None when it climbs out.
 */
function rootFilesOf(text: string): string[] {
  const segments = publicSegmentsOf(text);
  if (segments === undefined) return [];
  const published = ['public', ...segments].join('/');
  return segments[0] === 'src' ? [published, segments.join('/')] : [published];
}

/** Whether a text can be a path to a file of the project: not empty, not a remote address, a `data:` URL or a drive. */
function isLocalPath(text: string): boolean {
  return text !== '' && !text.startsWith('//') && !SCHEME.test(text);
}

/** The file that a relative path names from the holding file, or none when it names none inside the site folder. */
export function relativeFilesOf(text: string, holdingFile: string): string[] {
  const path = cutQueryAndHash(text);
  if (!isLocalPath(path) || path.startsWith('/') || path.includes('\\'))
    return [];
  const file = posix.join(posix.dirname(holdingFile), path);
  return file.startsWith('../') ? [] : [file];
}

/**
 * Calls `visit` with the path and the text of each string in `value`, in the order of the value. `above` holds the
 * arrays and objects that hold `value`, so a YAML alias that holds itself ends the walk.
 */
export function forEachString(
  value: unknown,
  path: readonly PathSegment[],
  above: Set<object>,
  visit: (path: readonly PathSegment[], text: string) => void,
): void {
  if (typeof value === 'string') visit(path, value);
  if (typeof value !== 'object' || value === null || above.has(value)) return;
  above.add(value);
  const items: Iterable<[PathSegment, unknown]> = Array.isArray(value)
    ? value.entries()
    : Object.entries(value);
  for (const [key, item] of items)
    forEachString(item, [...path, key], above, visit);
  above.delete(value);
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
): Promise<Omit<MediaUsageBody, 'complete'>> {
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
        .map((document) => usageOfDocument(input, document, reads, usedBy)),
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
  images: Unresolved['images'],
): Promise<DocumentUsage> {
  const { key, file, format, entryKey } = document;
  const unreadable = { key, refs: [], unread: 'unreadable' } as const;
  if (file === undefined) return unreadable;
  try {
    const facts = await revisionOfDocument(siteFolder, document, reads, true);
    // Null is a file that is gone, or one the read refuses because a link takes it out of the site folder.
    if (facts === null)
      return (await isThere(join(siteFolder, file)))
        ? unreadable
        : { key, refs: [] };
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
      collection === undefined
        ? undefined
        : collections.get(collection)?.schema;
    let missed = false;
    const unresolved: Unresolved = {
      images,
      found: () => {
        missed = true;
      },
    };
    const answer = (refs: ImageRef[]): DocumentUsage =>
      missed ? { key, refs, unread: 'unresolved-image' } : { key, refs };
    if (schema !== undefined) {
      try {
        return answer(imageRefsOf(fields, schema, file, unresolved));
      } catch {
        // The schema cannot be walked: the root paths below still count.
      }
    }
    const refs = imageRefsOf(fields, undefined, file, unresolved);
    return isData ? answer(refs) : { key, refs, unread: 'no-schema' };
  } catch {
    return unreadable;
  }
}

/** Whether anything is at `path`, following links. */
async function isThere(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

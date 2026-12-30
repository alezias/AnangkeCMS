// The warnings stage of a save: a new or changed string of a created or updated
// document that looks like an image path under `<siteFolder>/public/`, and whose file is not there, adds a
// `public-image-missing` warning. A warning never blocks a save, so the stage always passes. Only the strings that
// differ from the stored value are checked. A Markdown document is checked by its `data`, never its body. The image()
// fields are skipped because the stage copies their staged images. A `data:` document has no schema, so all its strings are
// checked. Keys and values come from content, so the stage uses Maps and Sets for them, never a plain object lookup.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { collectionOf } from '../documents/paths.ts';
import {
  cutQueryAndHash,
  isRootPath,
  publicSegmentsOf,
} from '../media/public-path.ts';
import { publicFileOf } from '../media/public-uploads.ts';
import { type SchemaNode, walkMarkers } from '../schema/walk.ts';
import type { SaveChange } from './body.ts';
import type { SaveContext, SaveStage } from './context.ts';
import { dataOf, isMarkdownDocument } from './markdown.ts';

/** The code of the warning of a missing image. */
const PUBLIC_IMAGE_MISSING = 'public-image-missing';

/** An image extension at the end of a path, in any case. The dot is required. */
const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/i;

/** One step of a field path: an object key or an array index, as walkMarkers gives it. */
type PathSegment = string | number;

/**
 * The warnings stage. Appends one warning for each missing `public/` image among the new or changed
 * strings of the created and updated documents, and passes, so that no warning blocks the save.
 */
export const collectWarnings: SaveStage = async (ctx) => {
  for (const change of ctx.changes) {
    if (change.deleted) continue;
    for (const path of await missingImagesOf(change, ctx)) {
      ctx.warnings.push({
        key: change.document,
        path,
        code: PUBLIC_IMAGE_MISSING,
      });
    }
  }
  return undefined;
};

/** The paths of the missing images among the new or changed strings of one change. */
async function missingImagesOf(
  change: SaveChange,
  ctx: SaveContext,
): Promise<PathSegment[][]> {
  const missing: PathSegment[][] = [];
  for (const { path, text } of newImagePathsOf(change, ctx)) {
    if (await isMissingImage(text, ctx)) missing.push(path);
  }
  return missing;
}

/** A string that looks like the path of a public image, and its place in the document's data. */
interface ImagePath {
  readonly path: PathSegment[];
  readonly text: string;
}

/**
 * The new or changed image paths of one change. A document whose collection has no
 * schema is skipped, as its image() fields are unknown. A schema that cannot be walked is logged and skipped, so that a
 * broken schema never fails the save. With `unknownImages: 'include'` neither is skipped, and every string is read: a
 * staged file must reach `public/` whatever the schema says.
 *
 * A string counts as unchanged only when the stored value has the same text at the same path. So an array item that
 * moves, or a new item inserted before it, counts as new and can warn again on the same save. That is accepted.
 * The image() marks are read from each side: a path that is an image() in the stored value and a plain
 * string in the new one is checked.
 */
export function newImagePathsOf(
  change: SaveChange,
  ctx: SaveContext,
  { unknownImages = 'skip' }: { unknownImages?: 'skip' | 'include' } = {},
): ImagePath[] {
  const { document } = change;
  const isData = document.startsWith('data:');
  const schema = isData ? undefined : schemaOf(document, ctx);
  if (!isData && schema === undefined && unknownImages === 'skip') return [];
  const markdown = isMarkdownDocument(document, ctx);
  const fields = markdown ? dataOf(change.data) : change.data;
  const stored = ctx.stored.get(document);
  const storedFields =
    stored === undefined ? undefined : markdown ? dataOf(stored) : stored;
  let newImages: ReadonlySet<string> = new Set();
  let storedImages: ReadonlySet<string> = new Set();
  try {
    newImages = imagePathKeysOf(schema, fields);
    storedImages = imagePathKeysOf(schema, storedFields);
  } catch (error) {
    if (unknownImages === 'skip') {
      ctx.log.warn(
        'the image check of a document is skipped: its schema cannot be walked',
        {
          document,
          reason: error instanceof Error ? error.message : String(error),
        },
      );
      return [];
    }
    newImages = new Set();
    storedImages = new Set();
  }
  const before = stringsByPath(storedFields, storedImages);
  const candidates: ImagePath[] = [];
  forEachString(fields, (path, text) => {
    const key = pathKeyOf(path);
    if (newImages.has(key) || before.get(key) === text) return;
    if (looksLikeImagePath(text)) candidates.push({ path, text });
  });
  return candidates;
}

/** The schema of a document's collection, or undefined when the collection has none. */
export function schemaOf(
  document: string,
  ctx: SaveContext,
): SchemaNode | undefined {
  const collection = collectionOf(document);
  if (collection === undefined) return undefined;
  return ctx.bundle.collections.get(collection)?.schema;
}

/**
 * The paths of the values that the schema marks `image()`, in this value. walkMarkers throws when a `$ref` names no
 * `$defs` entry, so the caller catches it. Without a schema or a value there are no image fields.
 */
function imagePathKeysOf(
  schema: SchemaNode | undefined,
  value: unknown,
): ReadonlySet<string> {
  const keys = new Set<string>();
  if (schema === undefined || value === undefined) return keys;
  walkMarkers(schema, value, (hit) => {
    if (hit.marker === 'image') keys.add(pathKeyOf(hit.path));
  });
  return keys;
}

/** Calls `visit` with the path and the text of each string in `value`, in document order. */
function forEachString(
  value: unknown,
  visit: (path: PathSegment[], text: string) => void,
  path: PathSegment[] = [],
): void {
  if (typeof value === 'string') {
    visit(path, value);
  } else if (Array.isArray(value)) {
    value.forEach((item: unknown, index: number) => {
      forEachString(item, visit, [...path, index]);
    });
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      forEachString(item, visit, [...path, key]);
    }
  }
}

/** A path as a Map key. JSON keeps an index (a number) and a key of the same text (a string) apart. */
function pathKeyOf(path: readonly PathSegment[]): string {
  return JSON.stringify(path);
}

/**
 * The strings of `value` by path key, except the paths in `skip`. A changed string is one whose path is missing here
 * or holds another text. `skip` holds the image() paths of the same side, which are checked by their own rules.
 */
function stringsByPath(
  value: unknown,
  skip: ReadonlySet<string>,
): Map<string, string> {
  const strings = new Map<string, string>();
  forEachString(value, (path, text) => {
    const key = pathKeyOf(path);
    if (!skip.has(key)) strings.set(key, text);
  });
  return strings;
}

/** Whether a string looks like the path of an image: a root path with an image extension before any `?` or `#`. */
function looksLikeImagePath(text: string): boolean {
  return isRootPath(text) && IMAGE_EXTENSION.test(cutQueryAndHash(text));
}

/**
 * Whether the image that `text` names is missing from `<siteFolder>/public/`. A path that leaves it is missing. A file
 * that this save copies in is not, and a path written with the site's base names the file without it.
 */
async function isMissingImage(
  text: string,
  ctx: SaveContext,
): Promise<boolean> {
  const segments = publicSegmentsOf(text);
  if (segments === undefined) return true;
  if (await isFile(join(ctx.siteFolder, 'public', ...segments))) return false;
  const file = publicFileOf(text, ctx.bundle.identity.base);
  if (file === undefined) return true;
  const to = ['public', ...file].join('/');
  if (ctx.copies.some((copy) => copy.to === to)) return false;
  return !(await isFile(join(ctx.siteFolder, to)));
}

/** Whether `path` is a file. A path that cannot be looked up is not a file. */
async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

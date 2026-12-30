// The images under the site's `src/` folder that the bundle does not hold, for an `image()` field. images.json leaves
// out what the build did not need (an SVG that no content names, say) and cannot hold what was added after it, so the
// preview would not find such a file. cms-server gives it a media entry, as it does for a staged upload. The path comes
// from content or from a request, so it is hostile: it must name an image file inside `src/` after links are followed.
// The entry's address holds the hash of the file's bytes, which only somebody with the file can know.
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import type { MediaInfo } from 'preview-protocol';
import sharp from 'sharp';
import type { Bundle } from '../bundle/read.ts';
import { collectionOf } from '../documents/paths.ts';
import { realPathInside } from '../documents/read.ts';
import { relativeFilesOf } from '../references/image-usage.ts';
import { dataOf } from '../save/markdown.ts';
import { walkMarkers } from '../schema/walk.ts';
import { MAX_PIXELS } from './measure.ts';
import { SCHEMA_IMAGE_EXTENSION } from './public-images.ts';
import { svgSizeOf } from './svg-size.ts';

/** The content type of each format a source image is measured as. */
export const SOURCE_CONTENT_TYPE = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['gif', 'image/gif'],
  ['tiff', 'image/tiff'],
  ['svg', 'image/svg+xml'],
]);

export interface SourceImage {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** The sha256 of the bytes, in hex. */
  readonly hash: string;
  /** The extension of the file that was read, without its dot, in lower case. */
  readonly extension: string;
}

/**
 * The bytes of the image file `file` (a path from the site folder), or undefined when it is not an image file inside
 * the site's `src/` folder.
 */
export async function readSourceImage(
  siteFolder: string,
  file: string,
): Promise<SourceImage | undefined> {
  // A colon names a drive or, on Windows, an alternate data stream of a file.
  if (!file.startsWith('src/') || /[:\\\0]/.test(file)) return undefined;
  try {
    const real = await realPathInside(siteFolder, file);
    if (real === null || !SCHEMA_IMAGE_EXTENSION.test(real)) return undefined;
    const top = join(await realpath(siteFolder), 'src') + sep;
    if (!real.startsWith(top)) return undefined;
    const bytes = await readFile(real);
    return {
      bytes,
      hash: createHash('sha256').update(bytes).digest('hex'),
      extension: extname(real).slice(1).toLowerCase(),
    };
  } catch {
    // Missing, a folder, a link loop or a name the system refuses.
    return undefined;
  }
}

/** The size and format of a raster image, or undefined when it cannot be read. The size is the one it is shown at. */
async function rasterOf(
  bytes: Uint8Array,
): Promise<Omit<MediaInfo, 'url'> | undefined> {
  try {
    const found = await sharp(bytes, {
      limitInputPixels: MAX_PIXELS,
    }).metadata();
    const name =
      found.format === 'heif' && found.compression === 'av1'
        ? 'avif'
        : found.format === 'jpeg'
          ? 'jpg'
          : found.format;
    const { width, height, orientation = 1 } = found;
    if (name === undefined || name === 'svg' || !width || !height)
      return undefined;
    if (!SOURCE_CONTENT_TYPE.has(name)) return undefined;
    // EXIF orientations 5 to 8 turn the picture on its side.
    return orientation >= 5
      ? { width: height, height: width, format: name }
      : { width, height, format: name };
  } catch {
    return undefined;
  }
}

/** The media entry of the source image `file`, or undefined when it cannot be shown: it is gone, outside `src/`, or
 *  not a readable picture. */
export async function sourceMediaEntry(
  siteFolder: string,
  cmsOrigin: string,
  file: string,
): Promise<MediaInfo | undefined> {
  const image = await readSourceImage(siteFolder, file);
  if (image === undefined) return undefined;
  let measures: Omit<MediaInfo, 'url'> | undefined;
  if (image.extension === 'svg') {
    const size = svgSizeOf(image.bytes);
    measures = size && { ...size, format: 'svg' };
  } else measures = await rasterOf(image.bytes);
  if (measures === undefined) return undefined;
  const url = `${cmsOrigin}/media/source/${image.hash}?path=${encodeURIComponent(file)}`;
  return { url, ...measures };
}

/** The file that an `image()` value names from the file that holds the document, or undefined when it names none. */
function sourceFileOf(value: string, holding: string): string | undefined {
  return value.startsWith('/src/')
    ? relativeFilesOf(value.slice(1), '.')[0]
    : relativeFilesOf(value, holding)[0];
}

/** One document whose values the preview will read. */
export interface NamingDocument {
  readonly key: string;
  readonly value: unknown;
  /** The file that holds the document, from the site folder. */
  readonly file: string | undefined;
  /** The value is `{ data, body }`, and the schema describes its `data`. */
  readonly markdown: boolean;
}

export interface SourceMediaInput {
  readonly siteFolder: string;
  readonly cmsOrigin: string;
  readonly bundle: Pick<Bundle, 'images' | 'collections'>;
  readonly documents: readonly NamingDocument[];
}

/** The `src/` files that the `image()` fields of a document name. A schema that cannot be walked names none. */
function namedBy(
  { key, value, file, markdown }: NamingDocument,
  collections: Bundle['collections'],
): string[] {
  const collection = key.startsWith('data:') ? undefined : collectionOf(key);
  const schema =
    collection === undefined ? undefined : collections.get(collection)?.schema;
  if (schema === undefined || file === undefined) return [];
  const named: string[] = [];
  try {
    walkMarkers(schema, markdown ? dataOf(value) : value, (hit) => {
      if (hit.marker !== 'image' || typeof hit.value !== 'string') return;
      const found = sourceFileOf(hit.value, file);
      if (found !== undefined) named.push(found);
    });
  } catch {
    return [];
  }
  return named;
}

/**
 * The media entries of the `src/` images that the documents name and images.json lacks, each under its path from the
 * site folder, which the renderer looks up. A file that cannot be shown has no entry, so the schema check refuses it.
 */
export async function sourceMediaOf(
  input: SourceMediaInput,
): Promise<Record<string, MediaInfo>> {
  const { siteFolder, cmsOrigin, bundle, documents } = input;
  const bundled = new Set(bundle.images.map((image) => image.path));
  const named = new Set(
    documents.flatMap((document) => namedBy(document, bundle.collections)),
  );
  const media: [string, MediaInfo][] = [];
  for (const file of named) {
    if (bundled.has(file)) continue;
    const entry = await sourceMediaEntry(siteFolder, cmsOrigin, file);
    if (entry !== undefined) media.push([file, entry]);
  }
  return Object.fromEntries(media);
}

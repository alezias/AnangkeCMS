// The picture an `image()` field names, read from the working copy. The path comes from a request, so it is hostile: it
// is read as the image usage index reads it, the file must be inside the site folder after links are followed, and only
// the image types are served, chosen by the extension of the real file (a link may name a file of another type).
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { realPathInside } from '../documents/read.ts';
import { relativeFilesOf } from '../references/image-usage.ts';

/** The image types a site can hold (the extensions of SOURCE_IMAGE_EXTENSION), each with its content type. */
const CONTENT_TYPE_OF = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
  ['.tiff', 'image/tiff'],
]);

export interface SiteImage {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly contentType: string;
}

/**
 * The image that the relative path `path` names from the document file `from` (a path from the site folder), or
 * undefined when it names no image file inside the site folder.
 */
export async function readSiteImage(
  siteFolder: string,
  from: string,
  path: string,
): Promise<SiteImage | undefined> {
  const [file] = relativeFilesOf(path, from);
  // A colon names a drive or, on Windows, an alternate data stream of a file.
  if (file === undefined || file.includes(':')) return undefined;
  try {
    const real = await realPathInside(siteFolder, file);
    if (real === null) return undefined;
    const contentType = CONTENT_TYPE_OF.get(extname(real).toLowerCase());
    if (contentType === undefined) return undefined;
    return { bytes: await readFile(real), contentType };
  } catch {
    // Missing, a folder, a link loop or a name the system refuses: there is no picture to show.
    return undefined;
  }
}

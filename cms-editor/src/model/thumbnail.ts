// The address of a field's thumbnail. A public image's path is a file of the site's `public/` folder or an upload that
// no save has written yet, and the CMS serves both (GET /media/public/<path>). An image field also shows a staged upload, which the CMS serves at `<cms origin>/media/staging/<name>` (cms-server
// media.ts), and the file a relative path names, which the CMS serves from the working copy (GET /api/media/file).
// Any other value has no thumbnail.
import type { FieldNode } from 'cms-contract';
import { kindOf } from './public-images.ts';

/** A staged upload's address: an origin, then `/media/staging/` and one file name, with no query or fragment. */
const STAGED_URL = /^https?:\/\/[^/?#]+\/media\/staging\/[^/?#]+$/;

/** True for the address of an upload that the CMS still holds in its staging folder. */
export function isStagedUpload(value: string): boolean {
  return STAGED_URL.test(value);
}

/** The start of the address of a picture read from the working copy. */
export const SITE_IMAGE = '/api/media/file?';

/** The address of the picture of a public image path, saved or still staged. */
export function publicImageOf(path: string): string {
  return `/media/public${path}`;
}

/** The address of the picture of a file of the working copy, a path from the site folder. */
export function siteImageOf(file: string): string {
  return SITE_IMAGE + new URLSearchParams({ from: '.', path: file });
}

/** The address of the thumbnail of a field whose value is `value`, or undefined for none. `previewOrigin` is the preview's
 *  origin, `file` the file of the document, which a relative path starts from. */
export function thumbnailAddressOf(
  node: FieldNode,
  value: unknown,
  previewOrigin: string | undefined,
  file?: string,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const isImage =
    node.kind === 'image' ||
    (node.kind === 'string' && node.publicImage === true);
  if (!isImage) return undefined;
  // Only an image() field holds a staged upload; a public image never shows one, and never an address of another site.
  if (node.kind === 'image' && isStagedUpload(value)) return value;
  // A `/src/` path starts at the site folder, so it needs no file of a document.
  if (node.kind === 'image' && value.startsWith('/src/'))
    return siteImageOf(value.slice(1));
  if (node.kind === 'image' && value !== '' && !value.startsWith('/'))
    return (
      file && SITE_IMAGE + new URLSearchParams({ from: file, path: value })
    );
  if (kindOf(value) !== 'local') return undefined;
  if (node.kind !== 'image') return publicImageOf(value);
  return previewOrigin && `${previewOrigin}${value}`;
}

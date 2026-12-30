// Removes the hidden data of an uploaded image (EXIF with its place, camera and date, XMP, IPTC) before it is hashed
// and stored. The picture is never encoded again, so no quality is lost. The colour profile and the orientation stay.
import type { MediaFormat } from '../measure.ts';
import { cleanAvif } from './avif.ts';
import { Unparsable } from './bytes.ts';
import { cleanGif } from './gif.ts';
import { cleanJpeg } from './jpeg.ts';
import { cleanPng } from './png.ts';
import { cleanWebp } from './webp.ts';

const CLEANERS: Record<MediaFormat, (data: Buffer) => Buffer> = {
  png: cleanPng,
  jpg: cleanJpeg,
  webp: cleanWebp,
  avif: cleanAvif,
  gif: cleanGif,
};

/** The image without its hidden data, or undefined when the file cannot be parsed and so must not be stored. */
export function stripMetadata(
  bytes: Uint8Array,
  format: MediaFormat,
): Buffer | undefined {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    return CLEANERS[format](data);
  } catch (error) {
    // A RangeError is a read past the end of the file.
    if (error instanceof Unparsable || error instanceof RangeError)
      return undefined;
    throw error;
  }
}

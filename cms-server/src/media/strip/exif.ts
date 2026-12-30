// The one EXIF tag an image keeps: its orientation. It is read from the old EXIF block and written into a new block
// that holds nothing else, so the picture is shown the same way up without being encoded again.

const ORIENTATION = 0x0112;
const SHORT = 3;
const PREFIX = 'Exif\0\0';

/** The orientation (2 to 8) a TIFF block names in its first directory. Undefined when upright, absent or unreadable. */
export function orientationOf(block: Buffer): number | undefined {
  // JPEG puts `Exif\0\0` before the TIFF header, and some writers do so in PNG and WebP too.
  const tiff =
    block.toString('latin1', 0, 6) === PREFIX ? block.subarray(6) : block;
  const order = tiff.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return undefined;
  const little = order === 'II';
  const short = (at: number) =>
    little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const long = (at: number) =>
    little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at);
  try {
    if (short(2) !== 42) return undefined;
    const directory = long(4);
    const entries = short(directory);
    for (let index = 0; index < entries; index += 1) {
      const at = directory + 2 + index * 12;
      if (short(at) !== ORIENTATION) continue;
      if (short(at + 2) !== SHORT) return undefined;
      const value = short(at + 8);
      return value >= 2 && value <= 8 ? value : undefined;
    }
  } catch (error) {
    // A block that points outside itself has no orientation to keep; it is removed all the same.
    if (!(error instanceof RangeError)) throw error;
  }
  return undefined;
}

/** A TIFF block whose only entry is the orientation. */
export function orientationTiff(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(ORIENTATION, 10);
  tiff.writeUInt16BE(SHORT, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  return tiff;
}

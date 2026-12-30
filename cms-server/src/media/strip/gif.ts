// GIF without its hidden data. The frames are copied byte for byte. Kept are the frames, their timing, the loop count
// and the colour profile: comments, plain text, XMP and every other application block go, and so does everything after
// the trailer. A GIF has no orientation. A file that stops between two blocks, or holds something else after a frame,
// ends there, as decoders end it, and gets its trailer.
import { counter, take, Unparsable } from './bytes.ts';

const EXTENSION = 0x21;
const IMAGE = 0x2c;
const TRAILER = 0x3b;
const PLAIN_TEXT = 0x01;
const CONTROL = 0xf9;
const APPLICATION = 0xff;

/** The application blocks that are kept: the two loop counts and the colour profile. */
const KEPT_APPLICATIONS = new Set([
  'NETSCAPE2.0',
  'ANIMEXTS1.0',
  'ICCRGBG1012',
]);

/** The size in bytes of the colour table that a flags byte announces. */
const tableSize = (flags: number) =>
  flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0;

/** Where a run of data sub-blocks ends: after the block of length zero. */
function subBlocksEnd(data: Buffer, start: number): number {
  let at = start;
  for (;;) {
    const length = data.readUInt8(at);
    at += 1 + length;
    if (length === 0) return at;
  }
}

export function cleanGif(data: Buffer): Buffer {
  const signature = data.toString('latin1', 0, 6);
  if (signature !== 'GIF87a' && signature !== 'GIF89a') throw new Unparsable();
  const header = take(data, 0, 13 + tableSize(data.readUInt8(10)));
  const count = counter();
  const parts: Buffer[] = [header];
  // A graphic control block belongs to the next thing drawn, so it waits for it.
  let control: Buffer | undefined;
  let at = header.length;
  let frames = 0;
  while (at < data.length) {
    count();
    const kind = data.readUInt8(at);
    if (kind === TRAILER) break;
    if (kind === IMAGE) {
      // The descriptor, its colour table, one byte of code size, then the data.
      const table = tableSize(data.readUInt8(at + 9));
      const end = subBlocksEnd(data, at + 11 + table);
      if (control !== undefined) parts.push(control);
      control = undefined;
      parts.push(data.subarray(at, end));
      frames += 1;
      at = end;
      continue;
    }
    if (kind !== EXTENSION) {
      if (frames > 0) break;
      throw new Unparsable();
    }
    const label = data.readUInt8(at + 1);
    const end = subBlocksEnd(data, at + 2);
    const block = data.subarray(at, end);
    at = end;
    if (label === CONTROL) control = block;
    else if (label === PLAIN_TEXT) control = undefined;
    else if (
      label === APPLICATION &&
      KEPT_APPLICATIONS.has(block.toString('latin1', 3, 14))
    )
      parts.push(block);
  }
  parts.push(Buffer.from([TRAILER]));
  return Buffer.concat(parts);
}

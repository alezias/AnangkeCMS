// WebP without its hidden data. The image chunks are copied byte for byte. Kept are the chunks of the picture, its
// animation and its colour profile (ICCP): EXIF, XMP and any unknown chunk go, also inside an animation frame, and so
// does everything after the end of the RIFF container. The size the container states may be wrong: whole chunks are
// read whatever it says.
import { counter, hasText, take, Unparsable } from './bytes.ts';
import { orientationOf, orientationTiff } from './exif.ts';

const IMAGE = ['ALPH', 'VP8 ', 'VP8L'];
const KEPT = new Set([...IMAGE, 'VP8X', 'ANIM', 'ANMF', 'ICCP']);
const FRAME_KEPT = new Set(IMAGE);
// The bits of the VP8X flags that say an EXIF or XMP chunk follows.
const EXIF_FLAG = 0x08;
const XMP_FLAG = 0x04;
// The bytes of a frame before its own chunks.
const FRAME_HEADER = 16;

interface Chunk {
  type: string;
  payload: Buffer;
}

/**
 * The chunks of `data`, up to where no further one fits. Before `statedEnd` a chunk that is longer than the file is a
 * broken file; after it, it is not a chunk but bytes that follow the container.
 */
function chunksOf(data: Buffer, statedEnd: number, count: () => void): Chunk[] {
  const chunks: Chunk[] = [];
  let at = 0;
  // Fewer than 8 bytes hold no chunk.
  while (at + 8 <= data.length) {
    count();
    const size = data.readUInt32LE(at + 4);
    if (at + 8 + size > data.length && at >= statedEnd) break;
    chunks.push({
      type: data.toString('latin1', at, at + 4),
      payload: take(data, at + 8, size),
    });
    // A chunk of odd size is followed by one padding byte.
    at += 8 + size + (size % 2);
  }
  return chunks;
}

function written({ type, payload }: Chunk): Buffer {
  const chunk = Buffer.alloc(8 + payload.length + (payload.length % 2));
  chunk.write(type, 0, 'latin1');
  chunk.writeUInt32LE(payload.length, 4);
  payload.copy(chunk, 8);
  return chunk;
}

function cleanFrame(payload: Buffer, count: () => void): Buffer {
  const header = take(payload, 0, FRAME_HEADER);
  const rest = payload.subarray(FRAME_HEADER);
  const inner = chunksOf(rest, rest.length, count).filter((chunk) =>
    FRAME_KEPT.has(chunk.type),
  );
  return Buffer.concat([header, ...inner.map(written)]);
}

export function cleanWebp(data: Buffer): Buffer {
  if (!hasText(data, 0, 'RIFF') || !hasText(data, 8, 'WEBP'))
    throw new Unparsable();
  // The stated size counts the four bytes of `WEBP`.
  const statedEnd = data.readUInt32LE(4) - 4;
  const count = counter();
  const chunks = chunksOf(data.subarray(12), statedEnd, count);
  if (chunks.length === 0) throw new Unparsable();
  const exif = chunks.find((chunk) => chunk.type === 'EXIF')?.payload;
  // Only an extended file (VP8X) may hold EXIF, so only there is there an orientation to keep.
  const extended = chunks.some((chunk) => chunk.type === 'VP8X');
  const orientation =
    exif === undefined || !extended ? undefined : orientationOf(exif);
  const kept = chunks
    .filter((chunk) => KEPT.has(chunk.type))
    .map(({ type, payload }): Chunk => {
      if (type === 'ANMF') return { type, payload: cleanFrame(payload, count) };
      if (type !== 'VP8X') return { type, payload };
      const header = Buffer.from(take(payload, 0, 10));
      const flags = header.readUInt8(0) & ~(EXIF_FLAG | XMP_FLAG);
      header.writeUInt8(
        orientation === undefined ? flags : flags | EXIF_FLAG,
        0,
      );
      return { type, payload: header };
    });
  if (orientation !== undefined)
    kept.push({ type: 'EXIF', payload: orientationTiff(orientation) });
  const body = Buffer.concat([
    Buffer.from('WEBP', 'latin1'),
    ...kept.map(written),
  ]);
  return written({ type: 'RIFF', payload: body });
}

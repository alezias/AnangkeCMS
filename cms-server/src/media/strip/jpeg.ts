// JPEG without its hidden data. The compressed picture is copied byte for byte. Kept are the segments the picture is
// decoded with, the JFIF header (without its thumbnail), the colour profile (APP2 ICC_PROFILE) and Adobe's colour
// transform (APP14). Every other APPn and every comment goes, and so does everything after the end of the image
// (extra pictures, gain maps and videos that a camera appends, each with metadata of its own).
import { counter, hasText, take, Unparsable } from './bytes.ts';
import { orientationOf, orientationTiff } from './exif.ts';

const START = 0xd8;
const END = 0xd9;
const SCAN = 0xda;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;

const isRestart = (marker: number) => marker >= 0xd0 && marker <= 0xd7;
// Frame headers and Huffman and arithmetic tables (C0-CF), then SOS, DQT, DNL, DRI, DHP and EXP (DA-DF).
const isCodec = (marker: number) =>
  (marker >= 0xc0 && marker <= 0xcf) || (marker >= 0xda && marker <= 0xdf);

/** A segment of this marker with this payload. */
function segmentOf(marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** Where the compressed data that starts at `start` ends: at the next marker that is not part of it. */
function scanEnd(data: Buffer, start: number): number {
  let at = data.indexOf(0xff, start);
  while (at >= 0) {
    const next = data.readUInt8(at + 1);
    if (next !== 0 && !isRestart(next)) return at;
    at = data.indexOf(0xff, at + 2);
  }
  throw new Unparsable();
}

/** What is kept of one segment that is not part of the codec: the segment, rebuilt, or nothing. */
function keptApp(marker: number, segment: Buffer): Buffer | undefined {
  const payload = segment.subarray(4);
  if (marker === APP0 && hasText(payload, 0, 'JFIF\0')) {
    // Version and density stay; the two thumbnail sizes are zero, so no thumbnail follows.
    return segmentOf(
      APP0,
      Buffer.concat([take(payload, 0, 12), Buffer.alloc(2)]),
    );
  }
  if (marker === APP2 && hasText(payload, 0, 'ICC_PROFILE\0')) return segment;
  if (marker === APP14 && hasText(payload, 0, 'Adobe'))
    return segmentOf(APP14, take(payload, 0, 12));
  return undefined;
}

export function cleanJpeg(data: Buffer): Buffer {
  if (data.readUInt8(0) !== 0xff || data.readUInt8(1) !== START)
    throw new Unparsable();
  const count = counter();
  const parts: Buffer[] = [];
  let exif: Buffer | undefined;
  let hasJfif = false;
  let at = 2;
  for (;;) {
    if (data.readUInt8(at) !== 0xff) throw new Unparsable();
    const marker = data.readUInt8(at + 1);
    // A fill byte before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === END) break;
    if (marker === 0 || marker === START) throw new Unparsable();
    count();
    // TEM and a restart marker have no length, and mean nothing outside compressed data.
    if (marker === 0x01 || isRestart(marker)) {
      at += 2;
      continue;
    }
    const length = data.readUInt16BE(at + 2);
    if (length < 2) throw new Unparsable();
    const segment = take(data, at, length + 2);
    at += segment.length;
    if (isCodec(marker)) {
      parts.push(segment);
      if (marker === SCAN) {
        const end = scanEnd(data, at);
        parts.push(data.subarray(at, end));
        at = end;
      }
    } else if (marker === APP1 && hasText(segment, 4, 'Exif\0')) {
      // Viewers read the first EXIF block only.
      exif ??= segment.subarray(4);
    } else {
      const kept = keptApp(marker, segment);
      if (kept === undefined) continue;
      // The JFIF header must be the first segment.
      if (marker === APP0 && parts.length === 0) hasJfif = true;
      parts.push(kept);
    }
  }
  const orientation = exif === undefined ? undefined : orientationOf(exif);
  if (orientation !== undefined) {
    const payload = Buffer.concat([
      Buffer.from('Exif\0\0', 'latin1'),
      orientationTiff(orientation),
    ]);
    parts.splice(hasJfif ? 1 : 0, 0, segmentOf(APP1, payload));
  }
  return Buffer.concat([
    Buffer.from([0xff, START]),
    ...parts,
    Buffer.from([0xff, END]),
  ]);
}

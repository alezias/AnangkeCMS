// PNG (and APNG) without its hidden data. Chunks are copied byte for byte. Only the chunks a picture is drawn with are
// kept, colour profile and colour space included: EXIF (eXIf), every text chunk (tEXt, zTXt, iTXt, which is where
// XMP and IPTC live), the time (tIME) and any private chunk go, and so does everything after IEND. A file that stops
// between two chunks without an IEND gets one.
import { crc32 } from 'node:zlib';
import { counter, take, Unparsable } from './bytes.ts';
import { orientationOf, orientationTiff } from './exif.ts';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const KEPT = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  // Transparency, colour and size.
  'tRNS',
  'cHRM',
  'gAMA',
  'iCCP',
  'sBIT',
  'sRGB',
  'cICP',
  'mDCv',
  'cLLi',
  'bKGD',
  'hIST',
  'pHYs',
  'sPLT',
  // Animation.
  'acTL',
  'fcTL',
  'fdAT',
]);

function chunkOf(type: string, payload: Buffer): Buffer {
  const chunk = Buffer.alloc(payload.length + 12);
  chunk.writeUInt32BE(payload.length, 0);
  chunk.write(type, 4, 'latin1');
  payload.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), payload.length + 8);
  return chunk;
}

export function cleanPng(data: Buffer): Buffer {
  if (!take(data, 0, 8).equals(SIGNATURE)) throw new Unparsable();
  const count = counter();
  const chunks: Buffer[] = [];
  let exif: Buffer | undefined;
  let type = '';
  let at = 8;
  while (type !== 'IEND') {
    if (at === data.length && chunks.length > 0) {
      chunks.push(chunkOf('IEND', Buffer.alloc(0)));
      break;
    }
    count();
    const chunk = take(data, at, data.readUInt32BE(at) + 12);
    type = chunk.toString('latin1', 4, 8);
    if (chunks.length === 0 && type !== 'IHDR') throw new Unparsable();
    at += chunk.length;
    if (KEPT.has(type)) chunks.push(chunk);
    else if (type === 'eXIf') exif ??= chunk.subarray(8, -4);
    // A capital first letter marks a chunk the picture cannot be drawn without.
    else if (!/^[a-z]/.test(type)) throw new Unparsable();
  }
  const orientation = exif === undefined ? undefined : orientationOf(exif);
  if (orientation !== undefined)
    chunks.splice(1, 0, chunkOf('eXIf', orientationTiff(orientation)));
  return Buffer.concat([SIGNATURE, ...chunks]);
}

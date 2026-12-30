// AVIF without its hidden data. Nothing is moved: the file keeps its size and every offset in it, and what is removed
// is overwritten with zeros where it lies. A box that is not part of the picture becomes a `free` box. An item that is
// not an image (EXIF, XMP and anything else) has its data zeroed and its type changed, so no reader finds it. The
// colour profile (`colr`) and the rotation and mirroring of the picture (`irot`, `imir`) are properties and stay. An
// EXIF orientation is not kept: in AVIF only `irot` and `imir` turn a picture. Every item loses its name, which can
// be a file name. Bytes after the last box that are not one are cut off. Bytes of `mdat` that no item names stay.
import { counter, take, Unparsable } from './bytes.ts';

/** The item types that are pictures, or make one from other items. */
const IMAGE_ITEMS = new Set(['av01', 'grid', 'iovl', 'iden', 'tmap']);
/** The top-level boxes a picture is made of. */
const PICTURE_BOXES = new Set(['meta', 'mdat', 'moov']);
const META_BOXES = new Set([
  'hdlr',
  'pitm',
  'iloc',
  'iinf',
  'iref',
  'iprp',
  'idat',
  'dinf',
  'grpl',
  'ipro',
]);
/** The properties that hold free text or private data. The others stay, since `ipma` names them by position. */
const TEXT_PROPERTIES = new Set(['uuid', 'udes', 'altt', 'free', 'skip']);
/** The boxes of an image sequence that are kept, at any depth of `moov`. */
const MOVIE_BOXES = new Set([
  'mvhd',
  'trak',
  'tkhd',
  'tref',
  'edts',
  'mdia',
  'mdhd',
  'hdlr',
  'minf',
  'vmhd',
  'dinf',
  'stbl',
  'stsd',
  'stts',
  'stsc',
  'stsz',
  'stz2',
  'stco',
  'co64',
  'stss',
  'ctts',
  'cslg',
  'sdtp',
  'sgpd',
  'sbgp',
]);
/** Which box of `moov` is looked into from which. A fixed table, so nesting cannot go deeper than this. */
const CONTAINERS = new Map([
  ['moov', new Set(['trak'])],
  ['trak', new Set(['mdia'])],
  ['mdia', new Set(['minf'])],
  ['minf', new Set(['stbl'])],
]);
/** The track handlers of an image sequence: the pictures and their alpha. */
const PICTURE_TRACKS = new Set(['pict', 'auxv']);

interface Box {
  type: string;
  start: number;
  payload: number;
  end: number;
}

interface Range {
  start: number;
  end: number;
}

interface File {
  input: Buffer;
  output: Buffer;
  count: () => void;
  /** The payloads of the `mdat` boxes: the only place, besides `idat`, where item data may be zeroed. */
  media: Range[];
  /** Item data to keep, and to zero. */
  kept: Range[];
  removed: Range[];
}

/** The box that starts at `at` and ends by `end`, or undefined when no whole box does. */
function boxAt(data: Buffer, at: number, end: number): Box | undefined {
  if (at + 8 > end) return undefined;
  let size = data.readUInt32BE(at);
  let header = 8;
  if (size === 1) {
    if (at + 16 > end) return undefined;
    size = Number(data.readBigUInt64BE(at + 8));
    header = 16;
  } else if (size === 0) {
    size = end - at;
  }
  if (size < header || at + size > end) return undefined;
  const type = data.toString('latin1', at + 4, at + 8);
  return { type, start: at, payload: at + header, end: at + size };
}

/**
 * The boxes from `start` to `end`. With `loose`, bytes after `meta` that are no box end the list, unless they are
 * a box of the picture that is cut short.
 */
function boxesIn(
  file: Pick<File, 'input' | 'count'>,
  start: number,
  end: number,
  loose = false,
): Box[] {
  const boxes: Box[] = [];
  let at = start;
  while (at < end) {
    file.count();
    const box = boxAt(file.input, at, end);
    if (box === undefined) {
      const type = file.input.toString('latin1', at + 4, at + 8);
      if (
        !loose ||
        PICTURE_BOXES.has(type) ||
        !boxes.some((seen) => seen.type === 'meta')
      )
        throw new Unparsable();
      break;
    }
    boxes.push(box);
    at = box.end;
  }
  return boxes;
}

/** Turns a box into a `free` box of the same size, holding zeros. */
function blank(file: File, box: Box): void {
  file.output.write('free', box.start + 4, 'latin1');
  file.output.fill(0, box.payload, box.end);
}

/** A reader of numbers over one box, which cannot read past its end. */
function readerOf(data: Buffer) {
  let at = 0;
  const read = (size: number): number => {
    if (size === 0) return 0;
    if (size === 8) {
      const value = Number(data.readBigUInt64BE(at));
      at += 8;
      return value;
    }
    const value = data.readUIntBE(at, size);
    at += size;
    return value;
  };
  return read;
}

/** The type of each item. Every item's name and what follows it are zeroed, and the type of one that is no image. */
function itemTypes(file: File, iinf: Box): Map<number, string> {
  const version = file.input.readUInt8(iinf.payload);
  const first = iinf.payload + (version === 0 ? 6 : 8);
  const types = new Map<number, string>();
  for (const infe of boxesIn(file, first, iinf.end)) {
    const data = file.input.subarray(infe.payload, infe.end);
    const read = readerOf(data);
    const itemVersion = read(1);
    read(3);
    // Versions 0 and 1 name no item type; HEIF files use 2 and 3.
    if (itemVersion !== 2 && itemVersion !== 3) throw new Unparsable();
    const id = read(itemVersion === 2 ? 2 : 4);
    read(2);
    const typeAt = infe.payload + (itemVersion === 2 ? 8 : 10);
    const type = take(file.input, typeAt, 4).toString('latin1');
    types.set(id, type);
    if (!IMAGE_ITEMS.has(type)) file.output.write('skip', typeAt, 'latin1');
    file.output.fill(0, typeAt + 4, infe.end);
  }
  return types;
}

/** Sorts each item's extents into those to keep and those to zero. */
function itemExtents(
  file: File,
  iloc: Box,
  types: Map<number, string>,
  idat: Range | undefined,
): void {
  const read = readerOf(file.input.subarray(iloc.payload, iloc.end));
  const version = read(1);
  read(3);
  if (version > 2) throw new Unparsable();
  const sizes = read(1);
  const more = read(1);
  const offsetSize = sizes >> 4;
  const lengthSize = sizes & 0x0f;
  const baseSize = more >> 4;
  const indexSize = version === 0 ? 0 : more & 0x0f;
  for (const size of [offsetSize, lengthSize, baseSize, indexSize])
    if (size !== 0 && size !== 4 && size !== 8) throw new Unparsable();
  const idSize = version === 2 ? 4 : 2;
  const items = read(idSize);
  for (let item = 0; item < items; item += 1) {
    file.count();
    const type = types.get(read(idSize));
    const method = version === 0 ? 0 : read(2) & 0x0f;
    // Data in another file, or built from another item, is not something a still image needs.
    if (type === undefined || method > 1 || read(2) !== 0)
      throw new Unparsable();
    const base = read(baseSize);
    const extents = read(2);
    for (let extent = 0; extent < extents; extent += 1) {
      file.count();
      read(indexSize);
      const offset = base + read(offsetSize);
      const length = read(lengthSize);
      // A length of zero means "all of it".
      if (length === 0) throw new Unparsable();
      const start = method === 1 ? (idat?.start ?? 0) + offset : offset;
      const range = { start, end: start + length };
      const homes =
        method === 0 ? file.media : idat === undefined ? [] : [idat];
      if (!homes.some((home) => start >= home.start && range.end <= home.end))
        throw new Unparsable();
      (IMAGE_ITEMS.has(type) ? file.kept : file.removed).push(range);
    }
  }
}

function cleanMeta(file: File, meta: Box): void {
  const boxes = boxesIn(file, meta.payload + 4, meta.end);
  let iinf: Box | undefined;
  let iloc: Box | undefined;
  let idat: Range | undefined;
  for (const box of boxes) {
    if (!META_BOXES.has(box.type)) blank(file, box);
    else if (box.type === 'iinf') iinf = box;
    else if (box.type === 'iloc') iloc = box;
    else if (box.type === 'idat') idat = { start: box.payload, end: box.end };
    else if (box.type === 'iprp') cleanProperties(file, box);
    else if (box.type === 'hdlr') clearHandlerName(file, box);
    else if (box.type === 'dinf') clearLocations(file, box);
  }
  const types =
    iinf === undefined ? new Map<number, string>() : itemTypes(file, iinf);
  if (iloc !== undefined) itemExtents(file, iloc, types, idat);
}

function cleanProperties(file: File, iprp: Box): void {
  for (const ipco of boxesIn(file, iprp.payload, iprp.end)) {
    if (ipco.type !== 'ipco') continue;
    for (const property of boxesIn(file, ipco.payload, ipco.end))
      if (TEXT_PROPERTIES.has(property.type)) blank(file, property);
  }
}

/** Zeroes the free-text name of a handler box, which follows its type and three reserved words. */
function clearHandlerName(file: File, hdlr: Box): void {
  file.output.fill(0, Math.min(hdlr.payload + 24, hdlr.end), hdlr.end);
}

/** Zeroes the addresses a data reference box states. No kept item or track reads data from another file. */
function clearLocations(file: File, dinf: Box): void {
  for (const dref of boxesIn(file, dinf.payload, dinf.end)) {
    if (dref.type !== 'dref') continue;
    for (const entry of boxesIn(file, dref.payload + 8, dref.end))
      file.output.fill(0, Math.min(entry.payload + 4, entry.end), entry.end);
  }
}

/** Zeroes the creation and modification times of a movie, track or media header. */
function clearTimes(file: File, box: Box): void {
  const width = file.input.readUInt8(box.payload) === 1 ? 8 : 4;
  const start = box.payload + 4;
  take(file.input.subarray(0, box.end), start, width * 2);
  file.output.fill(0, start, start + width * 2);
}

function cleanMovie(file: File, parent: Box): void {
  for (const box of boxesIn(file, parent.payload, parent.end)) {
    if (box.type === 'meta') {
      // The EXIF and XMP of a sequence: zero their data, then drop the box that lists them.
      cleanMeta(file, box);
      blank(file, box);
    } else if (!MOVIE_BOXES.has(box.type)) blank(file, box);
    else if (CONTAINERS.get(parent.type)?.has(box.type)) cleanMovie(file, box);
    else if (['mvhd', 'tkhd', 'mdhd'].includes(box.type)) clearTimes(file, box);
    else if (box.type === 'dinf') clearLocations(file, box);
    else if (box.type === 'hdlr') {
      const handler = take(file.input, box.payload + 8, 4).toString('latin1');
      // A track of timed data can hold the place of each frame.
      if (!PICTURE_TRACKS.has(handler)) throw new Unparsable();
      clearHandlerName(file, box);
    }
  }
}

/** Zeroes the item data that is removed, after checking that none of it is also picture data. */
function zeroRemoved(file: File): void {
  const byStart = (a: Range, b: Range) => a.start - b.start;
  const removed: Range[] = [];
  // Joined first, so that many items over the same bytes are zeroed once.
  for (const { start, end } of file.removed.sort(byStart)) {
    const last = removed.at(-1);
    if (last !== undefined && start <= last.end)
      last.end = Math.max(last.end, end);
    else removed.push({ start, end });
  }
  const kept = file.kept.sort(byStart);
  let next = 0;
  let reach = 0;
  for (const range of removed) {
    for (; (kept[next]?.start ?? range.end) < range.end; next += 1)
      reach = Math.max(reach, kept[next]?.end ?? 0);
    if (reach > range.start) throw new Unparsable();
    file.output.fill(0, range.start, range.end);
  }
}

export function cleanAvif(data: Buffer): Buffer {
  const file: File = {
    input: data,
    output: Buffer.from(data),
    count: counter(),
    media: [],
    kept: [],
    removed: [],
  };
  const boxes = boxesIn(file, 0, data.length, true);
  if (boxes[0]?.type !== 'ftyp' || !boxes.some((box) => box.type === 'meta'))
    throw new Unparsable();
  for (const box of boxes)
    if (box.type === 'mdat')
      file.media.push({ start: box.payload, end: box.end });
  for (const box of boxes) {
    if (box.type === 'meta') cleanMeta(file, box);
    else if (box.type === 'moov') cleanMovie(file, box);
    else if (box.type !== 'ftyp' && box.type !== 'mdat') blank(file, box);
  }
  zeroRemoved(file);
  return file.output.subarray(0, boxes.at(-1)?.end);
}

/**
 * The size the first `ispe` property states: the picture as it is coded, before `irot` turns it. Undefined when there
 * is none to read.
 */
export function avifCodedSize(
  data: Buffer,
): { width: number; height: number } | undefined {
  const file = { input: data, count: counter() };
  const find = (type: string, start: number, end: number) =>
    boxesIn(file, start, end).find((box) => box.type === type);
  try {
    const meta = find('meta', 0, data.length);
    const iprp = meta && find('iprp', meta.payload + 4, meta.end);
    const ipco = iprp && find('ipco', iprp.payload, iprp.end);
    const ispe = ipco && find('ispe', ipco.payload, ipco.end);
    if (ispe === undefined) return undefined;
    const size = take(data.subarray(0, ispe.end), ispe.payload + 4, 8);
    const width = size.readUInt32BE(0);
    const height = size.readUInt32BE(4);
    return width > 0 && height > 0 ? { width, height } : undefined;
  } catch (error) {
    if (error instanceof Unparsable || error instanceof RangeError)
      return undefined;
    throw error;
  }
}

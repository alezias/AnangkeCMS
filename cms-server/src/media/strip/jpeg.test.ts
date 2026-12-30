import { describe, expect, it } from 'vitest';
import { Unparsable } from './bytes.ts';
import { orientationTiff } from './exif.ts';
import { cleanJpeg } from './jpeg.ts';

const segment = (marker: number, payload: Buffer | string) => {
  const body = Buffer.from(payload as string, 'latin1');
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const jpeg = (...parts: Buffer[]) => Buffer.concat([SOI, ...parts, EOI]);
const table = () => segment(0xdb, 'table');
// A scan: its header, then compressed data with a stuffed 0xFF and a restart marker in it.
const scan = () =>
  Buffer.concat([
    segment(0xda, 'scan'),
    Buffer.from([0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33]),
  ]);
const jfif = (thumbnail = '') =>
  segment(
    0xe0,
    `JFIF\0\x01\x02\x01\x00\x48\x00\x48${thumbnail ? '\x01\x01' : '\0\0'}${thumbnail}`,
  );
const exif = (orientation: number) =>
  segment(
    0xe1,
    Buffer.concat([Buffer.from('Exif\0\0'), orientationTiff(orientation)]),
  );

describe('cleanJpeg', () => {
  it('copies a file with nothing to remove byte for byte', () => {
    const file = jpeg(
      jfif(),
      segment(0xe2, 'ICC_PROFILE\0\x01\x01profile'),
      segment(0xee, 'Adobe\0d\0\0\0\0\x01'),
      table(),
      segment(0xc0, 'frame'),
      segment(0xc4, 'huffman'),
      segment(0xdd, '\0\x04'),
      scan(),
      segment(0xc4, 'more'),
      scan(),
    );
    expect(cleanJpeg(file)).toEqual(file);
  });

  it.each([
    ['XMP', 0xe1, 'http://ns.adobe.com/xap/1.0/\0<x/>'],
    ['IPTC', 0xed, 'Photoshop 3.0\0 8BIM'],
    ['a comment', 0xfe, 'taken at home'],
    ['a multi-picture index', 0xe2, 'MPF\0MM'],
    ['a JFIF thumbnail extension', 0xe0, 'JFXX\0thumb'],
    ['content credentials', 0xeb, 'JP'],
    ['a reserved marker', 0xf0, 'data'],
    ['an APP14 that is not Adobe', 0xee, 'Other data here'],
  ])('removes %s', (_name, marker, payload) => {
    expect(cleanJpeg(jpeg(segment(marker, payload), table()))).toEqual(
      jpeg(table()),
    );
  });

  it('removes the thumbnail of the JFIF header', () => {
    expect(cleanJpeg(jpeg(jfif('rgb'), table()))).toEqual(
      jpeg(jfif(), table()),
    );
  });

  it('cuts an Adobe segment to its twelve bytes', () => {
    const file = jpeg(segment(0xee, 'Adobe\0d\0\0\0\0\x01hidden'));
    expect(cleanJpeg(file)).toEqual(
      jpeg(segment(0xee, 'Adobe\0d\0\0\0\0\x01')),
    );
  });

  it('keeps only the orientation of an EXIF block, after the JFIF header', () => {
    const full = segment(
      0xe1,
      Buffer.concat([
        Buffer.from('Exif\0\0'),
        orientationTiff(6),
        Buffer.from('GPS and camera'),
      ]),
    );
    expect(cleanJpeg(jpeg(jfif(), table(), full))).toEqual(
      jpeg(jfif(), exif(6), table()),
    );
  });

  it('puts the orientation first without a JFIF header, and reads the first EXIF block only', () => {
    expect(cleanJpeg(jpeg(table(), exif(8), exif(3)))).toEqual(
      jpeg(exif(8), table()),
    );
    expect(cleanJpeg(jpeg(exif(1), exif(3), table()))).toEqual(jpeg(table()));
  });

  it('removes what follows the end of the image, and fill bytes and stray markers', () => {
    const file = Buffer.concat([
      jpeg(Buffer.from([0xff, 0xff, 0x01, 0xff, 0xd3]), table(), scan()),
      jpeg(exif(6)),
      Buffer.from('motion video'),
    ]);
    expect(cleanJpeg(file)).toEqual(jpeg(table(), scan()));
  });

  it('keeps fill bytes before a restart marker inside compressed data', () => {
    const file = jpeg(
      segment(0xda, 'scan'),
      Buffer.from([0x11, 0xff, 0xff, 0xd0, 0x22, 0xff, 0xff, 0x00, 0x33]),
    );
    expect(cleanJpeg(file)).toEqual(file);
  });

  it('accepts fill bytes after compressed data', () => {
    const file = jpeg(scan(), Buffer.from([0xff]));
    expect(cleanJpeg(file)).toEqual(jpeg(scan()));
  });

  it('drops bytes between segments, and escaped bytes, where a marker should be', () => {
    const file = jpeg(
      Buffer.from('xx'),
      table(),
      Buffer.from([0x00, 0xff, 0x00, 0x41]),
      scan(),
    );
    expect(cleanJpeg(file)).toEqual(jpeg(table(), scan()));
  });

  it.each([
    ['between two segments', [table(), scan()], []],
    ['inside compressed data', [table(), scan()], [0x44, 0x55]],
    ['after a 0xFF inside compressed data', [table(), scan()], [0x44]],
  ])('adds the end marker to a file that stops %s', (_name, parts, more) => {
    const stops = Buffer.concat([SOI, ...parts, Buffer.from(more)]);
    const file = Buffer.concat([
      stops,
      Buffer.from(more.length === 1 ? [0xff] : []),
    ]);
    expect(cleanJpeg(file)).toEqual(Buffer.concat([stops, EOI]));
  });

  it('adds the end marker when the data has no 0xFF at all', () => {
    const file = Buffer.concat([
      SOI,
      segment(0xda, 'scan'),
      Buffer.from('abc'),
    ]);
    expect(cleanJpeg(file)).toEqual(Buffer.concat([file, EOI]));
  });

  it.each([
    ['JFIF header', segment(0xe0, 'JFIF\0\x01\x02')],
    ['Adobe segment', segment(0xee, 'Adobe\0d')],
  ])('drops a %s too short for its fields', (_name, short) => {
    expect(cleanJpeg(jpeg(short, table()))).toEqual(jpeg(table()));
  });

  it('refuses a file that stops inside a segment', () => {
    const whole = Buffer.concat([SOI, jfif(), exif(6), table()]);
    const ends = [SOI, jfif(), exif(6), table()].map(
      (_part, index, all) => Buffer.concat(all.slice(0, index + 1)).length,
    );
    for (let length = 0; length < whole.length; length += 1) {
      // Between two segments, or with no more of the next than its first byte or two.
      const between = ends.some((end) => length === end || length === end + 1);
      const cut = () => cleanJpeg(whole.subarray(0, length));
      if (between) expect(cut).not.toThrow();
      else expect(cut).toThrow();
    }
  });

  it.each([
    ['no start marker', Buffer.from([0xff, 0xd9, 0xff, 0xd9])],
    ['another first byte', Buffer.from([0x00, 0xd8, 0xff, 0xd9])],
    ['a second start marker', jpeg(SOI)],
    ['a length under 2', jpeg(Buffer.from([0xff, 0xdb, 0x00, 0x01]))],
    ['a length past the end', jpeg(Buffer.from([0xff, 0xdb, 0xff, 0xff]))],
  ])('refuses %s', (_name, file) => {
    expect(() => cleanJpeg(file)).toThrow(Unparsable);
  });
});

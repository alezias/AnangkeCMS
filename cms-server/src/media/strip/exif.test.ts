import { describe, expect, it } from 'vitest';
import { orientationOf, orientationTiff } from './exif.ts';

// A TIFF block with one directory of these entries: [tag, type, value].
function tiff(entries: [number, number, number][], little = false): Buffer {
  const block = Buffer.alloc(14 + entries.length * 12);
  const short = (value: number, at: number) =>
    little ? block.writeUInt16LE(value, at) : block.writeUInt16BE(value, at);
  const long = (value: number, at: number) =>
    little ? block.writeUInt32LE(value, at) : block.writeUInt32BE(value, at);
  block.write(little ? 'II' : 'MM', 0, 'latin1');
  short(42, 2);
  long(8, 4);
  short(entries.length, 8);
  entries.forEach(([tag, type, value], index) => {
    const at = 10 + index * 12;
    short(tag, at);
    short(type, at + 2);
    long(1, at + 4);
    short(value, at + 8);
  });
  return block;
}

describe('orientationOf', () => {
  it.each([2, 3, 4, 5, 6, 7, 8])('reads orientation %i', (value) => {
    expect(orientationOf(tiff([[0x0112, 3, value]]))).toBe(value);
  });

  it.each([0, 1, 9])('has nothing to keep for the value %i', (value) => {
    expect(orientationOf(tiff([[0x0112, 3, value]]))).toBeUndefined();
  });

  it('reads a little-endian block, the entry after another, and an Exif prefix', () => {
    const block = tiff(
      [
        [0x010f, 2, 7],
        [0x0112, 3, 6],
      ],
      true,
    );
    expect(orientationOf(block)).toBe(6);
    expect(orientationOf(Buffer.concat([Buffer.from('Exif\0\0'), block]))).toBe(
      6,
    );
  });

  it('ignores an orientation of another type, another tag, and a block that is not TIFF', () => {
    expect(orientationOf(tiff([[0x0112, 4, 6]]))).toBeUndefined();
    expect(orientationOf(tiff([[0x0113, 3, 6]]))).toBeUndefined();
    const wrongOrder = tiff([[0x0112, 3, 6]]);
    wrongOrder.write('XX', 0, 'latin1');
    expect(orientationOf(wrongOrder)).toBeUndefined();
    const wrongMagic = tiff([[0x0112, 3, 6]]);
    wrongMagic.writeUInt16BE(43, 2);
    expect(orientationOf(wrongMagic)).toBeUndefined();
  });

  it.each([0, 2, 4, 9, 12, 19])(
    'has no orientation for a block cut to %i bytes',
    (length) => {
      expect(
        orientationOf(tiff([[0x0112, 3, 6]]).subarray(0, length)),
      ).toBeUndefined();
    },
  );

  it('has no orientation when the directory is outside the block', () => {
    const block = tiff([[0x0112, 3, 6]]);
    block.writeUInt32BE(0xffffffff, 4);
    expect(orientationOf(block)).toBeUndefined();
  });
});

describe('orientationTiff', () => {
  it('writes a block that holds the orientation and nothing else', () => {
    expect(orientationTiff(6).toString('hex')).toBe(
      '4d4d002a000000080001011200030000000100060000' + '00000000',
    );
  });
});

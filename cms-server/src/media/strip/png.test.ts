import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Unparsable } from './bytes.ts';
import { orientationTiff } from './exif.ts';
import { cleanPng } from './png.ts';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const chunk = (type: string, payload: Buffer | string = '') => {
  const body = Buffer.concat([
    Buffer.from(type, 'latin1'),
    Buffer.from(payload as string, 'latin1'),
  ]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(body.length - 4, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
const png = (...chunks: Buffer[]) => Buffer.concat([SIGNATURE, ...chunks]);
const head = () => chunk('IHDR', 'header');
const data = () => chunk('IDAT', 'pixels');
const end = () => chunk('IEND');

describe('cleanPng', () => {
  it('copies a file with nothing to remove byte for byte, colour and animation chunks too', () => {
    const file = png(
      head(),
      ...[
        'PLTE',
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
        'acTL',
        'fcTL',
        'fdAT',
      ].map((type) => chunk(type, type)),
      data(),
      end(),
    );
    expect(cleanPng(file)).toEqual(file);
  });

  it.each(['tEXt', 'zTXt', 'iTXt', 'tIME', 'caBX', 'prVt'])(
    'removes the %s chunk',
    (type) => {
      const file = png(head(), chunk(type, 'hidden'), data(), end());
      expect(cleanPng(file)).toEqual(png(head(), data(), end()));
    },
  );

  it('keeps only the orientation of the first eXIf chunk, right after the header', () => {
    const full = Buffer.concat([orientationTiff(6), Buffer.from('GPS')]);
    const file = png(
      head(),
      data(),
      chunk('eXIf', full),
      chunk('eXIf', orientationTiff(3)),
      end(),
    );
    expect(cleanPng(file)).toEqual(
      png(head(), chunk('eXIf', orientationTiff(6)), data(), end()),
    );
  });

  it('removes an eXIf chunk that says upright', () => {
    const file = png(head(), chunk('eXIf', orientationTiff(1)), data(), end());
    expect(cleanPng(file)).toEqual(png(head(), data(), end()));
  });

  it('removes what follows IEND', () => {
    const file = Buffer.concat([
      png(head(), data(), end()),
      Buffer.from('trailing GPS'),
    ]);
    expect(cleanPng(file)).toEqual(png(head(), data(), end()));
  });

  it('refuses a file cut anywhere', () => {
    const file = png(head(), data(), end());
    for (let length = 0; length < file.length; length += 1)
      expect(() => cleanPng(file.subarray(0, length))).toThrow();
  });

  it.each([
    ['another signature', Buffer.from('GIF89a not a png')],
    ['a first chunk that is not IHDR', png(data(), end())],
    ['an unknown critical chunk', png(head(), chunk('CgBI'), end())],
    ['a chunk type that is not letters', png(head(), chunk('1abc'), end())],
  ])('refuses %s', (_name, file) => {
    expect(() => cleanPng(file)).toThrow(Unparsable);
  });

  it('refuses a chunk that says it is longer than the file', () => {
    const file = png(head(), data(), end());
    file.writeUInt32BE(0xffffffff, 8);
    expect(() => cleanPng(file)).toThrow(Unparsable);
  });
});

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { stripMetadata } from './strip.ts';

// Made-up values: no real place, camera or person.
const EXIF = {
  IFD0: { Make: 'TestMake' },
  IFD2: { DateTimeOriginal: '2001:01:01 00:00:00' },
  IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '1/1 2/1 3/1' },
};
const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><TestXmp/></x:xmpmeta>';
const FORMATS = [
  ['jpg', 'jpeg'],
  ['png', 'png'],
  ['webp', 'webp'],
  ['avif', 'avif'],
] as const;

const picture = () =>
  sharp({
    create: { width: 40, height: 30, channels: 3, background: '#09f' },
  });
const pixels = (bytes: Buffer) => sharp(bytes).rotate().raw().toBuffer();

describe('stripMetadata', () => {
  it.each(FORMATS)(
    'removes the place, camera, date and XMP of a %s and keeps its profile and pixels',
    async (format, encoder) => {
      const source = await picture()
        .withExif(EXIF)
        .withXmp(XMP)
        .withIccProfile('p3')
        [encoder]()
        .toBuffer();
      const before = await sharp(source).metadata();
      expect(before.exif?.includes('TestMake')).toBe(true);
      expect(before.xmp?.includes('TestXmp')).toBe(true);
      const clean = stripMetadata(source, format) as Buffer;
      const after = await sharp(clean).metadata();
      expect(after.exif).toBeUndefined();
      expect(after.xmp).toBeUndefined();
      expect(after.icc).toEqual(before.icc);
      for (const hidden of ['TestMake', 'TestXmp', '2001:01:01'])
        expect(clean.includes(hidden)).toBe(false);
      expect(await pixels(clean)).toEqual(await pixels(source));
    },
  );

  it.each(FORMATS)(
    'leaves a turned %s the same way up',
    async (format, encoder) => {
      const source = await picture()
        .withExif(EXIF)
        .withMetadata({ orientation: 6 })
        [encoder]()
        .toBuffer();
      const clean = stripMetadata(source, format) as Buffer;
      expect(clean.includes('TestMake')).toBe(false);
      const shown = await sharp(clean)
        .rotate()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect([shown.info.width, shown.info.height]).toEqual([30, 40]);
      expect(shown.data).toEqual(await pixels(source));
    },
  );

  const restated = (bytes: Buffer) => {
    const copy = Buffer.from(bytes);
    copy.writeUInt32LE(copy.length + 100, 4);
    return copy;
  };
  const strayed = (bytes: Buffer) => {
    // After the first segment, whose length follows the two markers.
    const at = 4 + bytes.readUInt16BE(4);
    return Buffer.concat([
      bytes.subarray(0, at),
      Buffer.from('stray'),
      bytes.subarray(at),
    ]);
  };

  it.each([
    [
      'a JPEG without its end marker',
      'jpg',
      'jpeg',
      (b: Buffer) => b.subarray(0, -2),
    ],
    ['a JPEG with stray bytes', 'jpg', 'jpeg', strayed],
    ['a PNG without IEND', 'png', 'png', (b: Buffer) => b.subarray(0, -12)],
    [
      'a GIF without its trailer',
      'gif',
      'gif',
      (b: Buffer) => b.subarray(0, -1),
    ],
    ['a WebP with a wrong size', 'webp', 'webp', restated],
    [
      'an AVIF with bytes after it',
      'avif',
      'avif',
      (b: Buffer) => Buffer.concat([b, Buffer.from('end')]),
    ],
  ] as const)('completes %s', async (_name, format, encoder, loosen) => {
    const source = await picture()[encoder]().toBuffer();
    const clean = stripMetadata(loosen(source), format) as Buffer;
    expect(await pixels(clean)).toEqual(await pixels(source));
    expect(clean).toEqual(stripMetadata(source, format));
  });

  it('keeps the frames, timing and loop count of an animated GIF', async () => {
    const frames = Buffer.alloc(8 * 16 * 3, 0).fill(200, 8 * 8 * 3);
    const source = await sharp(frames, {
      raw: { width: 8, height: 16, channels: 3, pageHeight: 8 },
    })
      .gif({ loop: 2, delay: [50, 70] })
      .toBuffer();
    const clean = stripMetadata(source, 'gif') as Buffer;
    const { pages, loop, delay } = await sharp(clean, {
      animated: true,
    }).metadata();
    expect({ pages, loop, delay }).toEqual({
      pages: 2,
      loop: 2,
      delay: [50, 70],
    });
  });

  it('reads a view into a larger buffer, not the whole buffer', async () => {
    const source = await picture().gif().toBuffer();
    const larger = Buffer.concat([Buffer.alloc(3), source, Buffer.alloc(3)]);
    const view = new Uint8Array(
      larger.buffer,
      larger.byteOffset + 3,
      source.length,
    );
    expect(stripMetadata(view, 'gif')).toEqual(stripMetadata(source, 'gif'));
  });

  it.each(['jpg', 'png', 'webp', 'avif', 'gif'] as const)(
    'gives nothing for a %s it cannot parse',
    (format) => {
      expect(stripMetadata(Buffer.from('no image'), format)).toBeUndefined();
      expect(stripMetadata(new Uint8Array(0), format)).toBeUndefined();
    },
  );

  it('lets an error that is not about the bytes through', () => {
    expect(() =>
      stripMetadata(new Uint8Array(1), 'bmp' as unknown as 'png'),
    ).toThrow(TypeError);
  });
});

import { describe, expect, it } from 'vitest';
import { Unparsable } from './bytes.ts';
import { orientationTiff } from './exif.ts';
import { cleanWebp } from './webp.ts';

const chunk = (type: string, payload: Buffer | string = '') => {
  const body = Buffer.from(payload as string, 'latin1');
  const out = Buffer.alloc(8 + body.length + (body.length % 2));
  out.write(type, 0, 'latin1');
  out.writeUInt32LE(body.length, 4);
  body.copy(out, 8);
  return out;
};
const webp = (...chunks: Buffer[]) =>
  chunk('RIFF', Buffer.concat([Buffer.from('WEBP'), ...chunks]));
const header = (flags: number) =>
  chunk('VP8X', Buffer.from([flags, 0, 0, 0, 1, 0, 0, 1, 0, 0]));
const picture = () => chunk('VP8 ', 'odd');
const frame = (...chunks: Buffer[]) =>
  chunk('ANMF', Buffer.concat([Buffer.alloc(16, 7), ...chunks]));

describe('cleanWebp', () => {
  it('copies a file with nothing to remove byte for byte', () => {
    const file = webp(
      header(0x32),
      chunk('ICCP', 'profile'),
      chunk('ANIM', 'loop'),
      frame(chunk('ALPH', 'a'), chunk('VP8L', 'b'), picture()),
      chunk('ALPH', 'alpha'),
      chunk('VP8L', 'lossless'),
      picture(),
    );
    expect(cleanWebp(file)).toEqual(file);
  });

  it('removes EXIF, XMP and unknown chunks, and clears their flags only', () => {
    const file = webp(
      header(0x2c),
      chunk('ICCP', 'profile'),
      picture(),
      chunk('EXIF', orientationTiff(1)),
      chunk('XMP ', '<x/>'),
      chunk('JUNK', 'x'),
    );
    expect(cleanWebp(file)).toEqual(
      webp(header(0x20), chunk('ICCP', 'profile'), picture()),
    );
  });

  it('removes unknown chunks inside an animation frame', () => {
    const file = webp(
      header(0x02),
      frame(picture(), chunk('EXIF', 'GPS'), chunk('XMP ', '<x/>')),
    );
    expect(cleanWebp(file)).toEqual(webp(header(0x02), frame(picture())));
  });

  it('keeps only the orientation of the first EXIF chunk, after the picture', () => {
    const full = Buffer.concat([orientationTiff(6), Buffer.from('GPS')]);
    const file = webp(
      header(0x04),
      picture(),
      chunk('EXIF', full),
      chunk('EXIF', orientationTiff(3)),
    );
    expect(cleanWebp(file)).toEqual(
      webp(header(0x08), picture(), chunk('EXIF', orientationTiff(6))),
    );
  });

  it('keeps no orientation in a simple file, where no reader looks for one', () => {
    const file = webp(picture(), chunk('EXIF', orientationTiff(6)));
    expect(cleanWebp(file)).toEqual(webp(picture()));
  });

  it('removes what follows the container', () => {
    const file = Buffer.concat([webp(picture()), Buffer.from('trailing')]);
    expect(cleanWebp(file)).toEqual(webp(picture()));
  });

  it('writes the padding byte a last chunk of odd size lacks', () => {
    const file = webp(picture()).subarray(0, -1);
    file.writeUInt32LE(file.length - 8, 4);
    expect(cleanWebp(file)).toEqual(webp(picture()));
  });

  const resized = (size: number, ...chunks: Buffer[]) => {
    const file = webp(...chunks);
    file.writeUInt32LE(size, 4);
    return file;
  };

  it.each([0, 3, 4, 12, 1000, 0xffffffff])(
    'reads what is there when the stated size is %i',
    (size) => {
      const file = resized(size, header(0), picture());
      expect(cleanWebp(file)).toEqual(webp(header(0), picture()));
    },
  );

  it('drops fewer bytes than a chunk at the end, whatever the size says', () => {
    const file = resized(1000, picture(), Buffer.from('abc'));
    expect(cleanWebp(file)).toEqual(webp(picture()));
  });

  it('refuses a file that stops inside a chunk', () => {
    const chunks = [header(0x08), chunk('VP8L', 'even'), chunk('EXIF', 'ab')];
    const file = webp(...chunks);
    const whole = chunks.map((_part, index) =>
      Buffer.concat(chunks.slice(0, index + 1)),
    );
    // A file may stop after a chunk, or a few bytes into the next one.
    const readable = whole.flatMap((part) =>
      [0, 1, 2, 3, 4, 5, 6, 7].map((more) => 12 + part.length + more),
    );
    for (let length = 0; length < file.length; length += 1)
      if (!readable.includes(length))
        expect(() => cleanWebp(file.subarray(0, length))).toThrow();
  });

  it.each([
    ['another container', chunk('RIFX', 'WEBP')],
    ['another form', chunk('RIFF', 'WAVE')],
    ['no chunk at all', webp()],
    ['a chunk past the end', webp(chunk('VP8 ', 'abcd').subarray(0, 10))],
    ['a frame shorter than its header', webp(chunk('ANMF', 'short'))],
    [
      'a chunk past the end of its frame',
      webp(frame(picture().subarray(0, 10))),
    ],
    ['a VP8X shorter than 10 bytes', webp(chunk('VP8X', 'short'))],
  ])('refuses %s', (_name, file) => {
    expect(() => cleanWebp(file)).toThrow(Unparsable);
  });
});

import { describe, expect, it } from 'vitest';
import { Unparsable } from './bytes.ts';
import { cleanGif } from './gif.ts';

const bytes = (...values: number[]) => Buffer.from(values);
const blocks = (text: string) =>
  Buffer.concat([bytes(text.length), Buffer.from(text, 'latin1'), bytes(0)]);
const extension = (label: number, ...rest: Buffer[]) =>
  Buffer.concat([bytes(0x21, label), ...rest]);
const application = (name: string, data: string) =>
  extension(0xff, bytes(11), Buffer.from(name, 'latin1'), blocks(data));
const control = (delay = 5) => extension(0xf9, bytes(4, 0, delay, 0, 0, 0));
const comment = () => extension(0xfe, blocks('taken at home'));
const plainText = () =>
  extension(0x01, bytes(12, 0, 0, 0, 0, 1, 0, 1, 0, 8, 8, 1, 0), blocks('hi'));
// A screen of 1x1 with a global table of two colours.
const header = (version = '89a') =>
  Buffer.concat([
    Buffer.from(`GIF${version}`),
    bytes(1, 0, 1, 0, 0x80, 0, 0),
    bytes(0, 0, 0, 255, 255, 255),
  ]);
// A frame, with a local table of two colours when asked.
const image = (local = false) =>
  Buffer.concat([
    bytes(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, local ? 0x80 : 0),
    local ? bytes(1, 2, 3, 4, 5, 6) : bytes(),
    bytes(2, 2, 0x4c, 0x01, 0),
  ]);
const gif = (...parts: Buffer[]) =>
  Buffer.concat([header(), ...parts, bytes(0x3b)]);

describe('cleanGif', () => {
  it('copies a file with nothing to remove byte for byte', () => {
    const file = gif(
      application('NETSCAPE2.0', '\x01\0\0'),
      application('ANIMEXTS1.0', '\x01\0\0'),
      application('ICCRGBG1012', 'profile'),
      control(),
      image(),
      control(9),
      image(true),
    );
    expect(cleanGif(file)).toEqual(file);
  });

  it('takes a GIF87a file without a global colour table', () => {
    const file = Buffer.concat([
      Buffer.from('GIF87a'),
      bytes(1, 0, 1, 0, 0, 0, 0),
      image(true),
      bytes(0x3b),
    ]);
    expect(cleanGif(file)).toEqual(file);
  });

  it.each([
    ['a comment', comment()],
    ['XMP', application('XMP DataXMP', '<x:xmpmeta/>')],
    ['another application block', application('OTHERAPP1.0', 'data')],
    ['plain text', plainText()],
    ['an unknown extension', extension(0x99, blocks('data'))],
  ])('removes %s', (_name, block) => {
    expect(cleanGif(gif(block, image()))).toEqual(gif(image()));
  });

  it('keeps the timing with its frame when a comment comes between them', () => {
    expect(cleanGif(gif(control(), comment(), image()))).toEqual(
      gif(control(), image()),
    );
  });

  it('drops the timing of a removed plain text block', () => {
    expect(cleanGif(gif(control(), plainText(), image()))).toEqual(
      gif(image()),
    );
  });

  it('removes what follows the trailer', () => {
    const file = Buffer.concat([gif(image()), Buffer.from('trailing')]);
    expect(cleanGif(file)).toEqual(gif(image()));
  });

  it('writes the trailer of a file that stops after a block', () => {
    const file = Buffer.concat([header(), image(), comment()]);
    expect(cleanGif(file)).toEqual(gif(image()));
  });

  it('ends a picture at what is no block after a frame, and writes the trailer', () => {
    const file = Buffer.concat([header(), image(), bytes(0, 0x41, 0x42)]);
    expect(cleanGif(file)).toEqual(gif(image()));
  });

  it('refuses a file that stops inside a block', () => {
    const blocksOf = [header(), comment(), control(), image(true)];
    const whole = blocksOf.map(
      (_part, index) => Buffer.concat(blocksOf.slice(0, index + 1)).length,
    );
    const file = Buffer.concat(blocksOf);
    for (let length = 0; length < file.length; length += 1)
      if (!whole.includes(length))
        expect(() => cleanGif(file.subarray(0, length))).toThrow();
  });

  it.each([
    ['another signature', Buffer.from('GIF88a\x01\0\x01\0\0\0\0;')],
    ['an unknown block before any frame', gif(bytes(0x99))],
    ['a colour table past the end', header().subarray(0, 15)],
  ])('refuses %s', (_name, file) => {
    expect(() => cleanGif(file)).toThrow(Unparsable);
  });
});

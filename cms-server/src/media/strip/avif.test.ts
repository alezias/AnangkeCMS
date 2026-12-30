import { describe, expect, it } from 'vitest';
import { avifCodedSize, cleanAvif } from './avif.ts';
import { Unparsable } from './bytes.ts';

const u8 = (value: number) => Buffer.from([value]);
const u16 = (value: number) => {
  const out = Buffer.alloc(2);
  out.writeUInt16BE(value);
  return out;
};
const u32 = (value: number) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
};
const u64 = (value: number) => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(BigInt(value));
  return out;
};
const text = (value: string) => Buffer.from(value, 'latin1');
const box = (type: string, ...payload: Buffer[]) => {
  const body = Buffer.concat(payload);
  return Buffer.concat([u32(body.length + 8), text(type), body]);
};
const full = (type: string, version: number, ...payload: Buffer[]) =>
  box(type, u8(version), Buffer.alloc(3), ...payload);
const zeros = (type: string, length: number) => box(type, Buffer.alloc(length));
const ftyp = () => box('ftyp', text('avif'));
const infe = (id: number, type: string, name = 'name\0') =>
  full('infe', 2, u16(id), u16(0), text(type), text(name));
const iinf = (...entries: Buffer[]) =>
  full('iinf', 0, u16(entries.length), ...entries);
// An entry as it is written back: the name and what follows it are zeros.
const unnamed = (id: number, type: string) => infe(id, type, '\0'.repeat(5));
// An item with one extent, in a version 1 `iloc` with 4-byte offsets and lengths.
const located = (id: number, offset: number, length: number, method = 0) =>
  Buffer.concat([
    u16(id),
    u16(method),
    u16(0),
    u16(1),
    u32(offset),
    u32(length),
  ]);
const iloc = (...items: Buffer[]) =>
  full('iloc', 1, u8(0x44), u8(0), u16(items.length), ...items);

// ftyp, then mdat, so that the offsets do not depend on what `meta` holds.
const DATA = 'pixels..GPS-and-camera';
const PICTURE = ftyp().length + 8;
const EXIF = PICTURE + 8;
const avif = (meta: Buffer[], data = DATA, ...after: Buffer[]) =>
  Buffer.concat([
    ftyp(),
    box('mdat', text(data)),
    full('meta', 0, ...meta),
    ...after,
  ]);
const usual = () => [
  iinf(infe(1, 'av01'), infe(2, 'Exif')),
  iloc(located(1, PICTURE, 8), located(2, EXIF, DATA.length - 8)),
];

describe('cleanAvif', () => {
  it('zeroes the data of an item that is not a picture, renames it, and moves nothing', () => {
    const expected = avif(
      [iinf(unnamed(1, 'av01'), unnamed(2, 'skip')), usual()[1] as Buffer],
      `pixels..${'\0'.repeat(DATA.length - 8)}`,
    );
    const input = avif(usual());
    expect(cleanAvif(input)).toEqual(expected);
    // The input is left as it was.
    expect(input).toEqual(avif(usual()));
  });

  it.each(['av01', 'grid', 'iovl', 'iden', 'tmap'])(
    'keeps the data and type of a %s item, and clears its name',
    (type) => {
      const file = (entry: Buffer) =>
        avif([iinf(entry), iloc(located(1, PICTURE, 8))]);
      expect(cleanAvif(file(infe(1, type, 'me.jpg\0')))).toEqual(
        file(infe(1, type, '\0'.repeat(7))),
      );
    },
  );

  it.each([
    ['fewer bytes than a box header', text('end')],
    ['a box longer than the rest', Buffer.concat([u32(99), text('junk')])],
    ['a box smaller than its header', Buffer.concat([u32(4), text('junk')])],
    ['a cut 64-bit size', Buffer.concat([u32(1), text('junk'), u32(0)])],
  ])('cuts off %s after the last box', (_name, junk) => {
    const whole = avif([]);
    expect(cleanAvif(Buffer.concat([whole, junk]))).toEqual(whole);
  });

  it.each(['meta', 'mdat', 'moov'])(
    'refuses a %s box that is cut short',
    (type) => {
      const file = Buffer.concat([avif([]), u32(99), text(type)]);
      expect(() => cleanAvif(file)).toThrow(Unparsable);
    },
  );

  it('zeroes item data held in idat', () => {
    const meta = (data: string, type: Buffer) =>
      avif([iinf(type), iloc(located(2, 2, 3, 1)), box('idat', text(data))]);
    expect(cleanAvif(meta('abGPScd', infe(2, 'mime')))).toEqual(
      meta('ab\0\0\0cd', unnamed(2, 'skip')),
    );
  });

  it('zeroes extents that overlap each other', () => {
    const meta = [
      iinf(infe(2, 'Exif'), infe(3, 'mime')),
      iloc(located(2, EXIF, 6), located(3, EXIF + 2, DATA.length - 10)),
    ];
    const clean = cleanAvif(avif(meta));
    expect(clean.subarray(PICTURE, PICTURE + DATA.length)).toEqual(
      text(`pixels..${'\0'.repeat(DATA.length - 8)}`),
    );
  });

  it('reads version 0 and 2 item locations, with a base offset, an index and 8-byte numbers', () => {
    const v0 = full(
      'iloc',
      0,
      u8(0x44),
      u8(0x40),
      u16(1),
      Buffer.concat([u16(2), u16(0), u32(EXIF), u16(1), u32(1), u32(3)]),
    );
    const v2 = full(
      'iloc',
      2,
      u8(0x88),
      u8(0x88),
      u32(1),
      Buffer.concat([
        u32(2),
        u16(0),
        u16(0),
        u64(EXIF),
        u16(1),
        u64(99),
        u64(1),
        u64(3),
      ]),
    );
    const entries = [
      iinf(infe(2, 'Exif')),
      full(
        'iinf',
        1,
        u32(1),
        full('infe', 3, u32(2), u16(0), text('Exif'), text('n\0')),
      ),
    ];
    for (const [index, locations] of [v0, v2].entries()) {
      const clean = cleanAvif(avif([entries[index] as Buffer, locations]));
      expect(clean.subarray(PICTURE, PICTURE + DATA.length)).toEqual(
        text('pixels..G\0\0\0and-camera'),
      );
    }
  });

  it.each(['uuid', 'udes', 'altt', 'free', 'skip'])(
    'blanks a %s property and keeps its place',
    (type) => {
      const properties = (second: Buffer) =>
        box(
          'iprp',
          box('ipco', box('colr', text('profile')), second, box('irot', u8(1))),
          box('ipma', text('links')),
        );
      expect(cleanAvif(avif([properties(box(type, text('private')))]))).toEqual(
        avif([properties(zeros('free', 7))]),
      );
    },
  );

  it('keeps the known boxes of meta and blanks the others', () => {
    const known = [
      ...['hdlr', 'pitm', 'iref', 'grpl', 'ipro'].map((type) =>
        box(type, text('data')),
      ),
      box('dinf', full('dref', 0, u32(0))),
    ];
    const file = avif([...known, box('xml ', text('<gps/>'))]);
    expect(cleanAvif(file)).toEqual(avif([...known, zeros('free', 6)]));
  });

  const handler = (name: string) =>
    full('hdlr', 0, u32(0), text('pict'), Buffer.alloc(12), text(name));
  const data = (location: string) =>
    box(
      'dinf',
      box('free', text('kept')),
      full('dref', 0, u32(1), full('url ', 0, text(location))),
    );

  it('clears the name of a handler and the address of a data reference', () => {
    const meta = (name: string, location: string) =>
      avif([handler(name), data(location)]);
    expect(cleanAvif(meta('at home\0', 'file:///me/a\0'))).toEqual(
      meta('\0'.repeat(8), '\0'.repeat(13)),
    );
  });

  it('clears them in the track of a sequence too', () => {
    const track = (name: string, location: string) =>
      avif(
        [],
        DATA,
        box(
          'moov',
          box('trak', box('mdia', handler(name), box('minf', data(location)))),
        ),
      );
    expect(cleanAvif(track('at home\0', 'file:///me/a\0'))).toEqual(
      track('\0'.repeat(8), '\0'.repeat(13)),
    );
  });

  it('blanks top-level boxes that are not part of the picture, a 64-bit and an open size too', () => {
    const long = Buffer.concat([u32(1), text('uuid'), u64(20), text('gps!')]);
    const open = Buffer.concat([u32(0), text('xml '), text('<gps/>')]);
    const expected = Buffer.concat([
      u32(1),
      text('free'),
      u64(20),
      Buffer.alloc(4),
      u32(0),
      text('free'),
      Buffer.alloc(6),
    ]);
    expect(cleanAvif(avif([], DATA, long, open))).toEqual(
      avif([], DATA, expected),
    );
  });

  const movie = (parts: { time: number; handler?: string; extra: Buffer }) => {
    const times = (type: string, version: number) =>
      version === 0
        ? full(type, 0, u32(parts.time), u32(parts.time), u32(600))
        : full(type, 1, u64(parts.time), u64(parts.time), u32(600));
    return box(
      'moov',
      times('mvhd', 0),
      box(
        'trak',
        times('tkhd', 1),
        box(
          'mdia',
          times('mdhd', 0),
          full('hdlr', 0, u32(0), text(parts.handler ?? 'pict')),
          box('minf', box('stbl', box('stco', u32(EXIF)), parts.extra)),
        ),
      ),
      parts.extra,
    );
  };

  it('clears the times of a sequence and blanks its user data', () => {
    const file = avif(
      [],
      DATA,
      movie({ time: 3_000_000, extra: box('udta', text('+12+034/')) }),
    );
    expect(cleanAvif(file)).toEqual(
      avif([], DATA, movie({ time: 0, extra: zeros('free', 8) })),
    );
  });

  it('accepts an alpha track', () => {
    const moov = movie({ time: 0, handler: 'auxv', extra: zeros('free', 0) });
    expect(cleanAvif(avif([], DATA, moov))).toEqual(avif([], DATA, moov));
  });

  it('refuses a track of timed data', () => {
    const moov = movie({ time: 0, handler: 'meta', extra: zeros('free', 0) });
    expect(() => cleanAvif(avif([], DATA, moov))).toThrow(Unparsable);
  });

  it('zeroes the EXIF a track lists, then blanks the list', () => {
    const inner = full('meta', 0, ...usual());
    const file = avif([], DATA, box('moov', box('trak', inner)));
    const clean = cleanAvif(file);
    expect(clean).toEqual(
      avif(
        [],
        `pixels..${'\0'.repeat(DATA.length - 8)}`,
        box('moov', box('trak', zeros('free', inner.length - 8))),
      ),
    );
  });

  it('refuses a file cut anywhere in its boxes', () => {
    const file = avif(usual());
    for (let length = 0; length < file.length; length += 1)
      expect(() => cleanAvif(file.subarray(0, length))).toThrow();
  });

  const items = (location: Buffer, entry = infe(2, 'Exif')) =>
    avif([iinf(entry), location]);

  it.each([
    ['a file that does not start with ftyp', full('meta', 0)],
    ['a file without meta', ftyp()],
    ['a box smaller than its header', Buffer.concat([ftyp(), u32(4), u32(0)])],
    [
      'a box longer than the file',
      Buffer.concat([ftyp(), u32(99), text('meta')]),
    ],
    [
      'an item entry that names no type',
      avif([iinf(full('infe', 1, u16(2), u16(0), text('n\0')))]),
    ],
    [
      'an unknown iloc version',
      items(full('iloc', 3, u8(0x44), u8(0), u16(0))),
    ],
    ['an odd number size', items(full('iloc', 1, u8(0x34), u8(0), u16(0)))],
    ['a location for an unlisted item', items(iloc(located(9, EXIF, 4)))],
    ['data that another item builds', items(iloc(located(2, 0, 4, 2)))],
    [
      'data in another file',
      items(
        iloc(
          Buffer.concat([u16(2), u16(0), u16(1), u16(1), u32(EXIF), u32(4)]),
        ),
      ),
    ],
    ['an extent of no length', items(iloc(located(2, EXIF, 0)))],
    ['an extent outside mdat', items(iloc(located(2, 0, 4)))],
    ['an extent past mdat', items(iloc(located(2, EXIF, DATA.length)))],
    ['an idat extent without idat', items(iloc(located(2, 0, 4, 1)))],
    [
      'removed data that is also picture data',
      avif([
        iinf(infe(1, 'av01'), infe(2, 'Exif')),
        iloc(located(1, PICTURE, 10), located(2, EXIF, 4)),
      ]),
    ],
    [
      'removed data inside a longer picture',
      avif([
        iinf(infe(1, 'av01'), infe(3, 'av01'), infe(2, 'Exif')),
        iloc(
          located(1, PICTURE, DATA.length),
          located(3, PICTURE + 1, 2),
          located(2, EXIF, 4),
        ),
      ]),
    ],
  ])('refuses %s', (_name, file) => {
    expect(() => cleanAvif(file)).toThrow(Unparsable);
  });
});

describe('avifCodedSize', () => {
  const ispe = (width: number, height: number) =>
    full('ispe', 0, u32(width), u32(height));
  const withProperties = (...properties: Buffer[]) =>
    avif([box('iprp', box('ipco', ...properties))]);

  it('reads the first ispe property', () => {
    const file = withProperties(
      box('colr', text('profile')),
      ispe(40, 30),
      ispe(8, 9),
    );
    expect(avifCodedSize(file)).toEqual({ width: 40, height: 30 });
  });

  it.each([
    ['no meta', ftyp()],
    ['no iprp', avif([])],
    ['no ipco', avif([box('iprp')])],
    ['no ispe', withProperties()],
    ['a short ispe', withProperties(box('ispe', u32(0), u32(40)))],
    ['no width', withProperties(ispe(0, 30))],
    ['no height', withProperties(ispe(40, 0))],
    ['bytes that are no boxes', text('not an image')],
    ['nothing', Buffer.alloc(0)],
  ])('has no size for %s', (_name, file) => {
    expect(avifCodedSize(file)).toBeUndefined();
  });
});

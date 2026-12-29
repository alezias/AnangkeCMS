// @vitest-environment happy-dom
import type { PictureField } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { Evidence } from './page-nodes.ts';
import { addressedPictures, isProbePictures } from './page-pictures.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

const DOCUMENT = 'data:src/data/place.json';
const field = (
  value: string,
  path: PictureField['path'] = ['emblem'],
  from = DOCUMENT,
): PictureField => ({ document: from, path, value });

const byId = (id: string) => document.getElementById(id) as Element;
const piece = (
  id: string,
  path: PictureField['path'],
  more: Partial<Evidence> = {},
): Evidence => ({
  document: DOCUMENT,
  path,
  element: byId(id),
  presence: 'text',
  source: 'marker',
  ...more,
});

/** What the page finds, each as the id of its element, the attribute and the field's path. */
const found = (
  fields: readonly PictureField[],
  base?: string,
  evidence: readonly Evidence[] = [],
) =>
  addressedPictures(
    document.body,
    { fields: [...fields], ...(base !== undefined && { base }) },
    evidence,
    (holder) => holder,
  ).map((one) => [one.element.id, one.attribute, one.path.join('.')]);

const page = (html: string): void => {
  document.body.innerHTML = html;
};

describe('isProbePictures', () => {
  it.each([
    [{ fields: [] }],
    [{ base: '/docs', fields: [field('/a.svg', ['logos', 0])] }],
  ])('takes %j', (value) => {
    expect(isProbePictures(value)).toBe(true);
  });

  it.each([
    [undefined],
    [null],
    ['fields'],
    [{}],
    [{ fields: {} }],
    [{ fields: [], base: 1 }],
    [{ fields: [null] }],
    [{ fields: [{ path: [], value: 'a' }] }],
    [{ fields: [{ document: 'd', path: [] }] }],
    [{ fields: [{ document: 'd', value: 'a' }] }],
    [{ fields: [{ document: 'd', value: 'a', path: [true] }] }],
    [{ fields: [field('/a.svg'), { document: 'd' }] }],
  ])('refuses %j', (value) => {
    expect(isProbePictures(value)).toBe(false);
  });
});

describe('addressedPictures', () => {
  it('finds nothing without picture paths', () => {
    page('<img id="a" src="/a.svg">');
    expect(
      addressedPictures(document.body, undefined, [], (holder) => holder),
    ).toEqual([]);
  });

  it('finds every picture of the page whose address is the value', () => {
    page(
      `<header><img id="a" src="/a.svg"></header><footer><img id="b" src="/a.svg"></footer>
       <picture><source id="c" srcset="/a.svg"></picture><video><source id="d" src="/a.svg"></video>
       <video id="e" poster="/a.svg"></video>`,
    );
    expect(found([field('/a.svg')])).toEqual([
      ['a', 'src', 'emblem'],
      ['b', 'src', 'emblem'],
      ['c', 'srcset', 'emblem'],
      ['d', 'src', 'emblem'],
      ['e', 'poster', 'emblem'],
    ]);
  });

  it('gives the field, the element that is seen and the one that has the address', () => {
    page('<picture><source id="s" srcset="/a.svg"><img id="i"></picture>');
    expect(
      addressedPictures(document.body, { fields: [field('/a.svg')] }, [], () =>
        byId('i'),
      ),
    ).toEqual([
      {
        document: DOCUMENT,
        path: ['emblem'],
        element: byId('i'),
        holder: byId('s'),
        attribute: 'srcset',
      },
    ]);
  });

  it.each([
    '<img id="a" src="/a.svg?v=2">',
    '<img id="a" src="/b/a.svg">',
    '<img id="a" src="/a.svg.png">',
    '<img id="a" src="/_astro/a.x1y2.svg">',
    '<img id="a" data-src="/a.svg">',
    '<a id="a" href="/a.svg">a</a>',
    '<div id="a" style="background-image:url(/a.svg)"></div>',
    '<video id="a" src="/a.svg"></video>',
    '<div id="a" src="/a.svg"></div>',
    '<img id="a" poster="/a.svg">',
    '<img id="a" src="https://far.example/_image?href=%2Fa.svg">',
    '<img id="a" src="/_images?href=%2Fa.svg">',
    '<img id="a" src="/x/_image?href=%2Fa.svg">',
    '<img id="a" src="/_image?w=40">',
  ])('finds nothing in %s', (html) => {
    page(html);
    expect(found([field('/a.svg')])).toEqual([]);
  });

  it.each([
    ['/a.svg', '/_image?href=%2Fa.svg&w=40'],
    ['/a.svg', '/_image/?w=40&href=%2Fa.svg'],
    ['/a b.svg', '/a%20b.svg'],
    ['/a%20b.svg', '/a b.svg'],
    ['/a b.svg', '/_image?href=%2Fa%2520b.svg'],
    ['/100%.svg', '/100%.svg'],
    ['  /a.svg ', '/a.svg'],
    ['a.svg', '/a.svg'],
    ['a.svg', 'a.svg'],
    ['https://far.example/a.svg', 'https://far.example/a.svg'],
    [
      'https://far.example/a.svg',
      '/_image?href=https%3A%2F%2Ffar.example%2Fa.svg',
    ],
    ['data:image/png;base64,AAAA', 'data:image/png;base64,AAAA'],
  ])('finds the value %j at %j', (value, address) => {
    page(`<img id="a" src="${address}">`);
    expect(found([field(value)])).toEqual([['a', 'src', 'emblem']]);
  });

  it.each(['/docs', '/docs/'])('puts the base %j before a path', (base) => {
    page(
      `<img id="a" src="/docs/a.svg"><img id="b" src="/a.svg">
       <img id="c" src="/docs/_image?href=%2Fdocs%2Fa.svg">
       <img id="d" src="/_image?href=%2Fdocs%2Fa.svg">`,
    );
    expect(found([field('/a.svg')], base).map(([id]) => id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it.each([
    'https://far.example/a.svg',
    '//far.example/a.svg',
    'data:image/png;base64,AAAA',
  ])('puts no base before %s', (value) => {
    page(`<img id="a" src="/docs/${value.replace(/^\//, '')}">`);
    expect(found([field(value)], '/docs')).toEqual([]);
  });

  it('reads a base and a value written with escapes', () => {
    page('<img id="a" src="/my%20docs/a.svg">');
    expect(found([field('a.svg')], '/my%20docs')).toHaveLength(1);
  });

  it.each([
    '/b.svg 1x, /a.svg 2x',
    '/a.svg, /b.svg 2x',
    ' /b.svg 480w,\n /a.svg 800w ',
    '/a.svg,',
    ',/a.svg 2x',
  ])('reads each address of the srcset %j', (srcset) => {
    page(`<img id="a" srcset="${srcset}">`);
    expect(found([field('/a.svg')])).toEqual([['a', 'srcset', 'emblem']]);
  });

  it('counts a field once for a picture, and each field its picture names', () => {
    page(
      '<img id="a" src="/a.svg" srcset="/a.svg 1x, /b.svg 2x"><img id="b" src="/c.svg">',
    );
    expect(found([field('/a.svg'), field('/b.svg', ['large'])])).toEqual([
      ['a', 'src', 'emblem'],
      ['a', 'srcset', 'large'],
    ]);
  });

  it('leaves a picture that has a field by its position', () => {
    page('<img id="a" src="/a.svg"><img id="b" src="/a.svg">');
    const marked = piece('a', ['hero'], { presence: 'picture' });
    expect(found([field('/a.svg')], undefined, [marked])).toEqual([
      ['b', 'src', 'emblem'],
    ]);
  });

  it('takes a picture that only has a label or a carrier besides', () => {
    page('<img id="a" src="/a.svg" alt="x">');
    expect(
      found([field('/a.svg')], undefined, [
        piece('a', ['words'], { presence: 'label' }),
      ]),
    ).toHaveLength(1);
  });

  it('reads the paths once, however many pictures share one', () => {
    let reads = 0;
    const counted = <Value extends { path: PictureField['path'] }>(
      value: Value,
    ): Value => {
      const { path } = value;
      return Object.defineProperty(value, 'path', {
        get: () => {
          reads += 1;
          return path;
        },
      });
    };
    const readsFor = (count: number): number => {
      page(
        `<main>${'<section><img src="/s.svg"><p></p><p></p></section>'.repeat(count)}</main>`,
      );
      const items = Array.from(document.querySelectorAll('section'));
      const evidence = items.flatMap((item, index) =>
        Array.from(item.querySelectorAll('p'), (element, at) =>
          counted<Evidence>({
            document: DOCUMENT,
            path: ['items', index, `text${at}`],
            element,
            presence: 'text',
            source: 'marker',
          }),
        ),
      );
      const fields = items.map((_, index) =>
        counted(field('/s.svg', ['items', index, 'seal'])),
      );
      reads = 0;
      expect(
        addressedPictures(
          document.body,
          { fields },
          evidence,
          (holder) => holder,
        ),
      ).toHaveLength(count);
      return reads;
    };
    // Four times the items, so about four times the reads: a pass over the fields for each picture or each piece of
    // evidence gives sixteen times or more.
    expect(readsFor(80)).toBeLessThan(5 * readsFor(20));
  });

  describe('of fields with one path', () => {
    const SEALS = [
      field('/s.svg', ['gate', 'seal']),
      field('/s.svg', ['wall', 'seal']),
    ];

    it('takes the one whose part is around the picture', () => {
      page(
        `<main><section><p id="g">a</p><img id="a" src="/s.svg"></section>
         <section><p id="w">b</p><div><img id="b" src="/s.svg"></div></section></main>`,
      );
      expect(
        found(SEALS, undefined, [
          piece('g', ['gate', 'note']),
          piece('w', ['wall', 'note']),
        ]),
      ).toEqual([
        ['a', 'src', 'gate.seal'],
        ['b', 'src', 'wall.seal'],
      ]);
    });

    it('takes none when both parts are around it, or neither', () => {
      page(
        '<div><p id="g">a</p><p id="w">b</p><img id="a" src="/s.svg"></div>',
      );
      expect(
        found(SEALS, undefined, [
          piece('g', ['gate', 'note']),
          piece('w', ['wall', 'note']),
        ]),
      ).toEqual([]);
      expect(found(SEALS)).toEqual([]);
    });

    it('takes none for two fields of one part', () => {
      page('<div><p id="g">a</p><img id="a" src="/s.svg"></div>');
      expect(
        found(
          [
            field('/s.svg', ['gate', 'seal']),
            field('/s.svg', ['gate', 'flag']),
          ],
          undefined,
          [piece('g', ['gate', 'note'])],
        ),
      ).toEqual([]);
    });

    it('reads what the picture itself shows of a part', () => {
      page('<img id="a" src="/s.svg" alt="x">');
      expect(
        found(SEALS, undefined, [
          piece('a', ['wall', 'words'], { presence: 'label' }),
        ]),
      ).toEqual([['a', 'src', 'wall.seal']]);
    });

    it('counts a piece for the deepest part it is in', () => {
      page('<div><p id="g">a</p><img id="a" src="/s.svg"></div>');
      const nested = [
        field('/s.svg', ['seal']),
        field('/s.svg', ['gate', 'seal']),
      ];
      expect(found(nested, undefined, [piece('g', ['gate', 'note'])])).toEqual([
        ['a', 'src', 'gate.seal'],
      ]);
      expect(found(nested, undefined, [piece('g', ['name'])])).toEqual([
        ['a', 'src', 'seal'],
      ]);
    });

    it('takes the field of the part when a part around it holds another', () => {
      page(
        '<main><section><p id="g">a</p><img id="a" src="/s.svg"></section><p id="n">b</p></main>',
      );
      const nested = [
        field('/s.svg', ['seal']),
        field('/s.svg', ['gate', 'seal']),
      ];
      expect(
        found(nested, undefined, [
          piece('n', ['name']),
          piece('g', ['gate', 'note']),
        ]),
      ).toEqual([['a', 'src', 'gate.seal']]);
    });

    it('takes none where two parts are around, whatever order they are read in', () => {
      page(
        '<div><div><p id="g">a</p><p id="h">a</p></div><p id="w">b</p><img id="a" src="/s.svg"></div>',
      );
      const pieces = [
        piece('g', ['gate', 'note']),
        piece('h', ['gate', 'words']),
        piece('w', ['wall', 'note']),
      ];
      expect(found(SEALS, undefined, pieces)).toEqual([]);
      expect(found(SEALS, undefined, [...pieces].reverse())).toEqual([]);
    });

    it('tells documents apart', () => {
      page(
        '<header><p id="h">a</p><img id="a" src="/s.svg"></header><footer><img id="b" src="/s.svg"><p id="f">b</p></footer>',
      );
      const fields = [
        field('/s.svg', ['seal'], 'data:head.json'),
        field('/s.svg', ['seal'], 'data:foot.json'),
      ];
      expect(
        addressedPictures(
          document.body,
          { fields },
          [
            piece('h', ['name'], { document: 'data:head.json' }),
            piece('f', ['name'], { document: 'data:foot.json' }),
          ],
          (holder) => holder,
        ).map((one) => [one.element.id, one.document]),
      ).toEqual([
        ['a', 'data:head.json'],
        ['b', 'data:foot.json'],
      ]);
    });

    it('asks nothing of a carrier, which shows nothing', () => {
      page('<div><p id="g">a</p><img id="a" src="/s.svg"></div>');
      expect(
        found(SEALS, undefined, [
          piece('g', ['gate', 'note'], { presence: 'carrier' }),
        ]),
      ).toEqual([]);
    });

    it.each(['header', 'nav', 'main', 'aside', 'footer'])(
      'looks no further out than the %s around the picture',
      (tag) => {
        page(
          `<div><p id="g">a</p><${tag}><div><img id="a" src="/s.svg"></div></${tag}></div>`,
        );
        expect(found(SEALS, undefined, [piece('g', ['gate', 'note'])])).toEqual(
          [],
        );
      },
    );

    it('looks out to the outermost landmark', () => {
      page(
        '<footer><p id="g">a</p><nav><img id="a" src="/s.svg"></nav></footer>',
      );
      expect(found(SEALS, undefined, [piece('g', ['gate', 'note'])])).toEqual([
        ['a', 'src', 'gate.seal'],
      ]);
    });

    it('takes nothing from what only the whole body holds', () => {
      page('<p id="g">a</p><img id="a" src="/s.svg">');
      expect(found(SEALS, undefined, [piece('g', ['gate', 'note'])])).toEqual(
        [],
      );
    });
  });
});

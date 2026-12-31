import type { FieldNode } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  blockTagOf,
  hasFieldFrame,
  hasRowBody,
  positionNameOf,
  rowCountOf,
  rowNameOf,
  rowTitleOf,
  sameNameOf,
} from './row-title.ts';

/** A visible field of an object, with the kind and the extras a test names. */
function field(
  key: string,
  kind: 'string' | 'text' | 'image' | 'number' | 'markdown',
  extra: Partial<FieldNode> = {},
): FieldNode {
  return {
    path: `items[].${key}`,
    key,
    label: key,
    hidden: false,
    kind,
    ...extra,
  } as FieldNode;
}

function group(fields: readonly FieldNode[]): FieldNode {
  return {
    path: 'items[]',
    label: 'Items',
    hidden: false,
    kind: 'group',
    fields,
  };
}

function union(): FieldNode {
  return {
    path: 'blocks[]',
    label: 'Blocks',
    hidden: false,
    kind: 'union',
    discriminator: 'type',
    branches: [
      {
        type: 'hero',
        fields: [
          field('type', 'string', { hidden: true }),
          field('heading', 'string'),
        ],
      },
      { type: 'empty', fields: [] },
    ],
  };
}

describe('hasRowBody', () => {
  it.each([
    ['group', true],
    ['union', true],
    ['string', false],
    ['number', false],
    ['list', false],
    ['json', false],
  ] as const)('%s: %s', (kind, expected) => {
    const node = { path: 'x', label: 'X', hidden: false, kind } as FieldNode;
    expect(hasRowBody(node)).toBe(expected);
  });
});

describe('hasFieldFrame', () => {
  // A field frame draws the buttons of a row of one value; every kind the form draws without one is a container.
  it.each([
    ['string', true],
    ['text', true],
    ['markdown', true],
    ['enum', true],
    ['number', true],
    ['boolean', true],
    ['date', true],
    ['image', true],
    ['reference', true],
    ['json', true],
    ['list', false],
    ['group', false],
    ['union', false],
  ] as const)('%s: %s', (kind, expected) => {
    const node = { path: 'x', label: 'X', hidden: false, kind } as FieldNode;
    expect(hasFieldFrame(node)).toBe(expected);
  });
});

describe('rowTitleOf of a group item', () => {
  it('is the first non-empty string field in the schema order', () => {
    const item = group([
      field('count', 'number'),
      field('first', 'string'),
      field('second', 'string'),
    ]);
    expect(rowTitleOf(item, { count: 4, first: '', second: 'Two' })).toBe(
      'Two',
    );
    expect(rowTitleOf(item, { count: 4, first: 'One', second: 'Two' })).toBe(
      'One',
    );
  });

  it('uses the first non-blank line of a text, trimmed', () => {
    const item = group([field('body', 'text')]);
    expect(rowTitleOf(item, { body: '  \n \r\n  Hello there \nmore' })).toBe(
      'Hello there',
    );
  });

  it.each([
    ['/images/banner.png', 'banner.png'],
    ['images/a/b.jpg', 'b.jpg'],
    ['C:\\site\\logo.svg', 'logo.svg'],
    ['/images/folder/', 'folder'],
    ['plain.png', 'plain.png'],
  ])('shows an image path %s as its file name', (path, name) => {
    expect(rowTitleOf(group([field('image', 'image')]), { image: path })).toBe(
      name,
    );
    expect(
      rowTitleOf(group([field('image', 'string', { publicImage: true })]), {
        image: path,
      }),
    ).toBe(name);
  });

  it('takes a text before an image that comes first in the schema', () => {
    const item = group([field('image', 'image'), field('alt', 'string')]);
    expect(rowTitleOf(item, { image: '/a/pic.png', alt: 'A red door' })).toBe(
      'A red door',
    );
    expect(rowTitleOf(item, { image: '/a/pic.png', alt: '' })).toBe('pic.png');
  });

  it.each(['title', 'headline', 'heading', 'name'])(
    'takes the field %s before a text that comes first',
    (key) => {
      const item = group([field('kicker', 'string'), field(key, 'string')]);
      expect(rowTitleOf(item, { kicker: 'Small line', [key]: 'Named' })).toBe(
        'Named',
      );
      expect(rowTitleOf(item, { kicker: 'Small line', [key]: ' ' })).toBe(
        'Small line',
      );
    },
  );

  it('takes title, then headline, then heading, then name', () => {
    const item = group(
      ['name', 'heading', 'headline', 'title'].map((key) =>
        field(key, 'string'),
      ),
    );
    const all = { name: 'N', heading: 'G', headline: 'L', title: 'T' };
    expect(rowTitleOf(item, all)).toBe('T');
    expect(rowTitleOf(item, { ...all, title: '' })).toBe('L');
    expect(rowTitleOf(item, { ...all, title: '', headline: 7 })).toBe('G');
    expect(rowTitleOf(item, { name: 'N' })).toBe('N');
  });

  it('takes no hidden, keyless or non-text field for the naming one', () => {
    const item = group([
      field('kicker', 'string'),
      field('title', 'string', { hidden: true }),
      field('headline', 'number'),
      field('heading', 'image'),
      field('name', 'string', { publicImage: true }),
    ]);
    expect(
      rowTitleOf(item, {
        kicker: 'Small line',
        title: 'Hidden',
        headline: 'Not a text field',
        heading: '/a/one.png',
        name: '/a/two.png',
      }),
    ).toBe('Small line');
  });

  it.each([
    '0123456789abcdef.png',
    '3f9a2b1c.jpg',
    '9E107D9D372BB6826BD81D3542A419D6',
    '123e4567-e89b-12d3-a456-426614174000.webp',
  ])('takes no file name that is only a hash (%s)', (name) => {
    expect(rowTitleOf(group([field('image', 'image')]), { image: name })).toBe(
      '',
    );
  });

  it.each([
    'door-3f9a2b1c.jpg',
    '3f9a2b1.jpg',
    '20240101.jpg',
    'deadbeef.png',
    'x0123456789abcdef.png',
    '0123456789abcdefx.png',
  ])('takes the file name %s', (name) => {
    expect(rowTitleOf(group([field('image', 'image')]), { image: name })).toBe(
      name,
    );
  });

  it('takes the next image after one whose name is a hash', () => {
    const item = group([field('image', 'image'), field('other', 'image')]);
    expect(
      rowTitleOf(item, { image: '/a/3f9a2b1c.jpg', other: '/a/door.jpg' }),
    ).toBe('door.jpg');
  });

  it('skips hidden fields, fields with no key and values that are not text', () => {
    const item = group([
      field('secret', 'string', { hidden: true }),
      field('title', 'string', { key: undefined } as never),
      field('markdown', 'markdown'),
      field('name', 'string'),
    ]);
    expect(
      rowTitleOf(item, {
        secret: 'Hidden',
        title: 'Keyless',
        markdown: 'Not a title',
        name: 'Shown',
      }),
    ).toBe('Shown');
    expect(rowTitleOf(group([field('name', 'string')]), { name: 7 })).toBe('');
  });

  it('searches a nested group where it stands, and no list', () => {
    const inner = {
      ...group([field('label', 'string')]),
      key: 'box',
      path: 'items[].box',
    } as FieldNode;
    const list = {
      path: 'items[].tags',
      key: 'tags',
      label: 'Tags',
      hidden: false,
      kind: 'list',
      item: field('tag', 'string'),
    } as FieldNode;
    const item = group([list, inner, field('after', 'string')]);
    expect(
      rowTitleOf(item, {
        tags: ['listed'],
        box: { label: 'Inside' },
        after: 'After',
      }),
    ).toBe('Inside');
    expect(rowTitleOf(item, { box: { label: '' }, after: 'After' })).toBe(
      'After',
    );
  });

  it('is empty for a value that is not an object, or holds no text', () => {
    const item = group([field('title', 'string')]);
    expect(rowTitleOf(item, undefined)).toBe('');
    expect(rowTitleOf(item, null)).toBe('');
    expect(rowTitleOf(item, 'text')).toBe('');
    expect(rowTitleOf(item, ['title'])).toBe('');
    expect(rowTitleOf(item, {})).toBe('');
  });

  it('reads own properties only', () => {
    const item = group([
      field('constructor', 'string'),
      field('toString', 'string'),
      field('__proto__', 'string'),
    ]);
    expect(rowTitleOf(item, {})).toBe('');
    expect(
      rowTitleOf(
        item,
        JSON.parse('{"__proto__":"From the file","constructor":""}'),
      ),
    ).toBe('From the file');
  });

  it('cuts a long title', () => {
    const long = 'x'.repeat(300);
    expect(rowTitleOf(group([field('title', 'string')]), { title: long })).toBe(
      'x'.repeat(120),
    );
    expect(
      rowTitleOf(group([field('image', 'image')]), { image: `/a/${long}` }),
    ).toBe('x'.repeat(120));
  });
});

describe('rowTitleOf of a union item', () => {
  it("reads the fields of the block's own branch", () => {
    expect(rowTitleOf(union(), { type: 'hero', heading: 'Welcome' })).toBe(
      'Welcome',
    );
  });

  it('is empty for a block of no branch, or a branch without text', () => {
    expect(rowTitleOf(union(), { type: 'other', heading: 'Welcome' })).toBe('');
    expect(rowTitleOf(union(), { type: 'empty', heading: 'Welcome' })).toBe('');
    expect(rowTitleOf(union(), { heading: 'Welcome' })).toBe('');
    expect(rowTitleOf(union(), 'hero')).toBe('');
  });
});

describe('rowTitleOf of an item with no fields', () => {
  it('is empty', () => {
    const item = field('title', 'string');
    expect(rowTitleOf(item, 'A title')).toBe('');
  });
});

describe('blockTagOf', () => {
  it('is the title of the block, trimmed, when it has one', () => {
    expect(
      blockTagOf({ type: 'howToOrder', title: ' Precio ', fields: [] }),
    ).toBe('Precio');
  });

  it('is the type as words when the block has no title, or a blank one', () => {
    expect(blockTagOf({ type: 'howToOrder', fields: [] })).toBe('How to order');
    expect(blockTagOf({ type: 'howToOrder', title: '  ', fields: [] })).toBe(
      'How to order',
    );
  });

  it.each([
    ['blog_post', 'Blog post'],
    ['item2Name', 'Item2 name'],
    ['URLPath', 'URL path'],
    ['spacer', 'Spacer'],
  ])('reads the type %s as "%s"', (type, words) => {
    expect(blockTagOf({ type, fields: [] })).toBe(words);
  });

  it('is undefined for no block, and for a type with no words', () => {
    expect(blockTagOf(undefined)).toBeUndefined();
    expect(blockTagOf({ type: '', fields: [] })).toBeUndefined();
    expect(blockTagOf({ type: '', title: ' ', fields: [] })).toBeUndefined();
  });
});

describe('sameNameOf', () => {
  it('reads two names the same when they differ only in case and accents', () => {
    expect(sameNameOf('Precio', 'precio')).toBe(true);
    expect(sameNameOf('Canción', 'CANCION')).toBe(true);
  });

  it('reads two names apart when a letter or a word differs', () => {
    expect(sameNameOf('Precio', 'Precios')).toBe(false);
    expect(sameNameOf('How to order', 'How to ordr')).toBe(false);
    expect(sameNameOf('Item 2', 'Item 3')).toBe(false);
  });
});

describe('rowCountOf', () => {
  it('is the length of the list', () => {
    expect(rowCountOf([1, 2, 3])).toBe(3);
  });

  it('is one for a value that is no list', () => {
    expect(rowCountOf({ length: 3 })).toBe(1);
    expect(rowCountOf(undefined)).toBe(1);
  });
});

describe('positionNameOf', () => {
  const itemTitle = (position: number) => `Item ${position}`;
  const named = () => ({
    ...group([]),
    label: 'Variant',
    named: true as const,
  });

  it('is the label of the item when it is alone', () => {
    expect(positionNameOf(named(), 1, 1, itemTitle)).toBe('Variant');
  });

  it('numbers the label when there are several', () => {
    expect(positionNameOf(named(), 1, 2, itemTitle)).toBe('Variant 1');
    expect(positionNameOf(named(), 2, 2, itemTitle)).toBe('Variant 2');
  });

  it('is the position when the schema gives the item no label', () => {
    expect(positionNameOf(group([]), 1, 1, itemTitle)).toBe('Item 1');
  });
});

describe('rowNameOf', () => {
  const itemTitle = (position: number) => `Item ${position}`;

  it('names a row by its title', () => {
    expect(
      rowNameOf(
        group([field('heading', 'string')]),
        { heading: 'Hi' },
        2,
        3,
        itemTitle,
      ),
    ).toBe('Hi');
  });

  it('names a block row by the words of its block when its title is empty', () => {
    const item = { ...union(), named: true as const };
    expect(
      rowNameOf(item, { type: 'hero', heading: '' }, 1, 1, itemTitle),
    ).toBe('Hero');
  });

  it('names a row with no text and no block after its item', () => {
    const item = { ...group([]), label: 'Variant', named: true as const };
    expect(rowNameOf(item, {}, 3, 4, itemTitle)).toBe('Variant 3');
  });

  it('names a row with no text, block or label by its position', () => {
    expect(rowNameOf(group([]), {}, 3, 4, itemTitle)).toBe('Item 3');
  });
});

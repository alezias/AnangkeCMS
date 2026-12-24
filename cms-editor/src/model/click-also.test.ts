import { type FieldNode, type FieldTree, fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  type AlsoDocument,
  alsoNamesOf,
  alsoOthersOf,
  besideTargetsOf,
  entryOf,
} from './click-also.ts';

const LABELS = {
  item: (position: number) => `Item ${position}`,
  address: 'Address',
};

/** A data file as the editor reads it: with no schema, its fields are inferred from its value. */
function dataDocument(
  value: unknown,
  key = 'data:src/menu.json',
): AlsoDocument {
  return {
    key,
    format: 'json',
    value,
    tree: fieldTree({
      document: { format: 'json' },
      entry: undefined,
      value,
    }),
  };
}

const MENU = {
  main: [{ name: 'Pricing', url: '/pricing' }],
  footer: [
    { name: 'Company', menu: [{ text: 'Pricing', url: '/pricing' }] },
    { name: 'Product', menu: [{ text: '', url: '#' }] },
  ],
};

function pathsOf(document: AlsoDocument, path: readonly (string | number)[]) {
  return besideTargetsOf(document, path, LABELS).map((target) => target.path);
}

describe('besideTargetsOf', () => {
  it('gives the address beside a named text, in its list item only', () => {
    expect(
      besideTargetsOf(dataDocument(MENU), ['main', 0, 'name'], LABELS),
    ).toStrictEqual([
      { document: 'data:src/menu.json', path: ['main', 0, 'url'] },
    ]);
  });

  it('gives the texts beside a named address', () => {
    expect(pathsOf(dataDocument(MENU), ['main', 0, 'url'])).toStrictEqual([
      ['main', 0, 'name'],
    ]);
  });

  it('leaves out an empty text, and a list beside the named field', () => {
    expect(
      pathsOf(dataDocument(MENU), ['footer', 1, 'menu', 0, 'url']),
    ).toStrictEqual([]);
    expect(pathsOf(dataDocument(MENU), ['footer', 0, 'name'])).toStrictEqual(
      [],
    );
  });

  it('keeps to the group of the named field', () => {
    const value = {
      title: 'Hero',
      button: { label: 'Go', link: 'https://example.com' },
    };
    expect(pathsOf(dataDocument(value), ['button', 'label'])).toStrictEqual([
      ['button', 'link'],
    ]);
    expect(pathsOf(dataDocument(value), ['title'])).toStrictEqual([]);
  });

  it('offers a picture for no text, and the texts for a picture', () => {
    const node = (
      key: string,
      kind: 'string' | 'image',
      hidden = false,
    ): FieldNode => ({ kind, key, path: key, label: key, hidden });
    const tree: FieldTree = {
      fields: [
        node('image', 'image'),
        node('alt', 'string'),
        node('secret', 'string', true),
      ],
    };
    const document: AlsoDocument = {
      key: 'pages/one',
      format: 'json',
      value: { image: '../a.png', alt: 'A cat', secret: 'no' },
      tree,
    };
    expect(pathsOf(document, ['image'])).toStrictEqual([['alt']]);
    expect(pathsOf(document, ['alt'])).toStrictEqual([]);
  });

  it('gives the draft paths of a Markdown document', () => {
    const value = { data: { title: 'Post', canonical: '/post' }, body: 'x' };
    const document: AlsoDocument = {
      key: 'blog/a',
      format: 'md',
      value,
      tree: fieldTree({
        document: { format: 'md' },
        entry: undefined,
        value: value.data,
      }),
    };
    expect(pathsOf(document, ['data', 'title'])).toStrictEqual([
      ['data', 'canonical'],
    ]);
    expect(pathsOf(document, ['body'])).toStrictEqual([]);
  });

  it.each([
    [['main']],
    [['main', 0]],
    [['nowhere', 'name']],
    [['__proto__', 'name']],
  ])('gives nothing for %j', (path) => {
    expect(pathsOf(dataDocument(MENU), path)).toStrictEqual([]);
  });
});

describe('entryOf', () => {
  it('builds the trail from labels and item titles, naming a bare url key an address', () => {
    expect(
      entryOf(dataDocument(MENU), ['footer', 0, 'menu', 0, 'url'], LABELS),
    ).toStrictEqual({
      target: {
        document: 'data:src/menu.json',
        path: ['footer', 0, 'menu', 0, 'url'],
      },
      trail: ['Footer', 'Company', 'Menu', 'Pricing', 'Address'],
    });
  });

  it('numbers an item with no title', () => {
    expect(
      entryOf(dataDocument({ tags: ['a', 'b'] }), ['tags', 1], LABELS).trail,
    ).toStrictEqual(['Tags', 'Item 2']);
  });
});

describe('alsoNamesOf', () => {
  const entry = (path: readonly (string | number)[], key?: string) =>
    entryOf(dataDocument(MENU, key), path, LABELS);
  const join = (labels: readonly string[]) => labels.join(' › ');

  it('names a field beside the opened one by its label, others by their trail, and another document first', () => {
    expect(
      alsoNamesOf(
        [
          entry(['main', 0, 'url']),
          entry(['footer', 0, 'name']),
          entry(['main', 0, 'url'], 'data:other.json'),
        ],
        { document: 'data:src/menu.json', path: ['main', 0, 'name'] },
        () => 'Other',
        join,
      ),
    ).toStrictEqual([
      'Address',
      'Footer › Company › Name',
      'Other › Main › Pricing › Address',
    ]);
  });

  it('numbers names that would read the same', () => {
    const same = entry(['footer', 0, 'name']);
    expect(
      alsoNamesOf(
        [same, same],
        { document: 'data:src/menu.json', path: ['main', 0, 'name'] },
        () => 'x',
        join,
      ),
    ).toStrictEqual(['Footer › Company › Name', 'Footer › Company › Name (2)']);
  });
});

describe('alsoOthersOf', () => {
  const at = (index: number) => ({
    target: { document: 'pages/one', path: ['list', index] },
    trail: [`${index}`],
  });
  const entries = [0, 1, 2, 3, 4, 5, 6, 7].map(at);

  it('offers the first five other matches, in the order they were ranked', () => {
    const others = alsoOthersOf(entries, at(0).target);
    expect(others.map((entry) => entry.trail[0])).toStrictEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
  });

  it('offers no further match once one of them is opened', () => {
    const others = alsoOthersOf(entries, at(3).target);
    expect(others.map((entry) => entry.trail[0])).toStrictEqual([
      '0',
      '1',
      '2',
      '4',
      '5',
    ]);
  });

  it('keeps a match of another document at the same path', () => {
    const other = {
      ...at(0),
      target: { document: 'pages/two', path: ['list', 0] },
    };
    expect(alsoOthersOf([at(0), other], at(0).target)).toStrictEqual([other]);
  });
});

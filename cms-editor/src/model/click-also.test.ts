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

/** A node of a hand-written tree, for the shapes an inferred one does not give. */
const leaf = (
  key: string,
  kind: 'string' | 'text' | 'markdown' | 'image' | 'date' = 'string',
  more: Partial<FieldNode> = {},
): FieldNode =>
  ({ kind, key, path: key, label: `${key} label`, ...more }) as FieldNode;

function handDocument(
  fields: readonly FieldNode[],
  value: unknown,
  format = 'json',
  body?: FieldNode,
): AlsoDocument {
  return {
    key: 'pages/one',
    format,
    value,
    tree: { fields, ...(body === undefined ? {} : { body }) } as FieldTree,
  };
}

const BLOCKS = {
  kind: 'list',
  key: 'blocks',
  path: 'blocks',
  label: 'Blocks',
  item: {
    kind: 'union',
    path: 'blocks',
    label: 'Block',
    discriminator: 'type',
    branches: [
      { type: 'banner', fields: [leaf('title'), leaf('link')] },
      { type: 'quote', fields: [leaf('words')] },
    ],
  },
} as unknown as FieldNode;

describe('the trail of a field', () => {
  const trailOf = (
    document: AlsoDocument,
    path: readonly (string | number)[],
  ) => entryOf(document, path, LABELS).trail;
  const body = leaf('body', 'markdown');
  const markdown = handDocument(
    [leaf('title'), leaf('body')],
    { data: { title: 'T', body: 'front' }, body: 'text' },
    'md',
    body,
  );

  it('names the body by its own label, apart from a frontmatter field of that key', () => {
    expect(trailOf(markdown, ['body'])).toStrictEqual(['body label']);
    expect(trailOf(markdown, ['data', 'body'])).toStrictEqual(['body label']);
    expect(trailOf(markdown, ['data', 'title'])).toStrictEqual(['title label']);
    expect(trailOf(markdown, ['other'])).toStrictEqual(['other']);
    expect(trailOf(markdown, ['body', 'x'])).toStrictEqual(['body label', 'x']);
  });

  it('tells the body from a frontmatter field when their labels differ', () => {
    const document = handDocument(
      [leaf('body')],
      { data: { body: 'front' }, body: 'text' },
      'md',
      { ...body, label: 'Content' },
    );
    expect(trailOf(document, ['body'])).toStrictEqual(['Content']);
    expect(trailOf(document, ['data', 'body'])).toStrictEqual(['body label']);
  });

  it('keeps a key named data in a file that is not Markdown', () => {
    const group = leaf('data', 'string', {
      kind: 'group',
      fields: [leaf('title')],
    } as Partial<FieldNode>);
    expect(
      trailOf(handDocument([group], { data: { title: 'T' } }), [
        'data',
        'title',
      ]),
    ).toStrictEqual(['data label', 'title label']);
  });

  it('reads the fields and the title of the block the item is', () => {
    const document = handDocument([BLOCKS], {
      blocks: [
        { type: 'banner', title: 'Hello', link: '/a' },
        { type: 'none' },
      ],
    });
    expect(trailOf(document, ['blocks', 0, 'link'])).toStrictEqual([
      'Blocks',
      'Hello',
      'link label',
    ]);
    expect(trailOf(document, ['blocks', 1, 'link'])).toStrictEqual([
      'Blocks',
      'Item 2',
      'link',
    ]);
  });

  it('goes on by the keys where the tree has no such field', () => {
    const document = handDocument([leaf('title')], { title: 'x' });
    expect(trailOf(document, ['nowhere', 0, 'x'])).toStrictEqual([
      'nowhere',
      'Item 1',
      'x',
    ]);
    expect(trailOf(document, ['title', 'x'])).toStrictEqual([
      'title label',
      'x',
    ]);
  });

  it.each(['Url', 'URL', 'Href'])(
    'calls a field labelled only %s an address, at the end of the trail alone',
    (label) => {
      const group = {
        kind: 'group',
        key: 'g',
        path: 'g',
        label,
        fields: [leaf('k', 'string', { label })],
      } as unknown as FieldNode;
      expect(
        trailOf(handDocument([group], { g: { k: '/a' } }), ['g', 'k']),
      ).toStrictEqual([label, 'Address']);
    },
  );

  it('leaves another label, and a key the tree does not name, as they are', () => {
    const document = handDocument(
      [leaf('url', 'string', { label: 'Link' })],
      {},
    );
    expect(trailOf(document, ['url'])).toStrictEqual(['Link']);
    expect(trailOf(document, ['Url'])).toStrictEqual(['Url']);
  });
});

describe('which fields stand beside a named one', () => {
  const fields = [
    leaf('name'),
    leaf('summary', 'text'),
    leaf('about', 'markdown'),
    leaf('site'),
    leaf('photo', 'image'),
    leaf('icon', 'string', { publicImage: true } as Partial<FieldNode>),
    leaf('day', 'date'),
    leaf('count'),
    leaf('empty'),
    leaf('secret', 'string', { hidden: true }),
  ];
  const value = {
    name: 'Name',
    summary: 'Summary',
    about: 'About',
    site: 'https://example.com',
    photo: 'photo',
    icon: 'icon',
    day: 'Monday',
    count: 3,
    empty: '',
    secret: 'Secret',
  };
  const document = handDocument(fields, value);

  it('are the addresses beside a text, a picture left out', () => {
    expect(pathsOf(document, ['name'])).toStrictEqual([['site'], ['icon']]);
  });

  it.each(['site', 'photo', 'icon'])(
    'are the texts beside %s, which holds an address',
    (key) => {
      expect(pathsOf(document, [key])).toStrictEqual([
        ['name'],
        ['summary'],
        ['about'],
      ]);
    },
  );

  it.each(['day', 'count', 'empty', 'secret'])(
    'are the addresses beside %s, which holds neither',
    (key) => {
      expect(pathsOf(document, [key])).toStrictEqual([['site'], ['icon']]);
    },
  );

  it('are none for a field the group does not have, or for the whole file', () => {
    expect(pathsOf(document, ['missing'])).toStrictEqual([]);
    expect(pathsOf(document, [])).toStrictEqual([]);
  });

  it('are read from the block the item is', () => {
    const blocks = handDocument([BLOCKS], {
      blocks: [{ type: 'banner', title: 'Hello', link: '/a' }],
    });
    expect(pathsOf(blocks, ['blocks', 0, 'title'])).toStrictEqual([
      ['blocks', 0, 'link'],
    ]);
  });

  it('keep the frontmatter step in a group of a Markdown document', () => {
    const group = {
      kind: 'group',
      key: 'seo',
      path: 'seo',
      label: 'Seo',
      fields: [leaf('title'), leaf('link')],
    } as unknown as FieldNode;
    const markdown = handDocument(
      [group],
      { data: { seo: { title: 'T', link: '/t' } }, body: '' },
      'mdx',
    );
    expect(pathsOf(markdown, ['data', 'seo', 'title'])).toStrictEqual([
      ['data', 'seo', 'link'],
    ]);
  });
});

describe('a name in the line', () => {
  const join = (labels: readonly string[]) => labels.join('/');
  const nameOf = (
    path: readonly (string | number)[],
    opened: readonly (string | number)[],
  ) =>
    alsoNamesOf(
      [{ target: { document: 'a', path }, trail: ['One', 'Two'] }],
      { document: 'a', path: opened },
      () => 'Doc',
      join,
    )[0];

  it.each<[string, (string | number)[], (string | number)[], string]>([
    ['beside the opened field', ['l', 0, 'x'], ['l', 0, 'y'], 'Two'],
    ['in another item', ['l', 1, 'x'], ['l', 0, 'y'], 'One/Two'],
    ['less deep', ['l', 'x'], ['l', 0, 'y'], 'One/Two'],
    ['deeper', ['l', 0, 'g', 'x'], ['l', 0, 'y'], 'One/Two'],
    ['in another list', ['m', 0, 'x'], ['l', 0, 'y'], 'One/Two'],
  ])('of a field %s', (_, path, opened, name) => {
    expect(nameOf(path, opened)).toBe(name);
  });

  it('counts each further name that reads the same', () => {
    const same = {
      target: { document: 'b', path: ['x'] },
      trail: ['Two'],
    };
    expect(
      alsoNamesOf(
        [same, same, same],
        { document: 'a', path: ['x'] },
        (key) => `Doc ${key}`,
        join,
      ),
    ).toStrictEqual(['Doc b/Two', 'Doc b/Two (2)', 'Doc b/Two (3)']);
  });
});

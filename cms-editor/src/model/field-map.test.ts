import { type FieldNode, fieldTree } from 'cms-contract';
import type { ShownMessage } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import {
  canShow,
  fieldMarkOf,
  hasBodyLocator,
  isMappableNode,
  locatorsOf,
  placesOf,
  sameFieldPath,
  shownFieldsOf,
  withoutNegativeClaims,
} from './field-map.ts';
import type { FieldPath } from './paths.ts';

function nodeOf(kind: FieldNode['kind']): FieldNode {
  switch (kind) {
    case 'string':
      return { kind: 'string', path: 'a', key: 'a', label: 'A', hidden: false };
    case 'text':
      return { kind: 'text', path: 'a', key: 'a', label: 'A', hidden: false };
    case 'markdown':
      return {
        kind: 'markdown',
        path: 'a',
        key: 'a',
        label: 'A',
        hidden: false,
      };
    case 'image':
      return { kind: 'image', path: 'a', key: 'a', label: 'A', hidden: false };
    case 'number':
      return {
        kind: 'number',
        path: 'a',
        key: 'a',
        label: 'A',
        hidden: false,
      };
    case 'boolean':
      return {
        kind: 'boolean',
        path: 'a',
        key: 'a',
        label: 'A',
        hidden: false,
      };
    case 'date':
      return { kind: 'date', path: 'a', key: 'a', label: 'A', hidden: false };
    case 'json':
      return { kind: 'json', path: 'a', key: 'a', label: 'A', hidden: false };
    case 'enum':
      return {
        kind: 'enum',
        path: 'a',
        key: 'a',
        label: 'A',
        hidden: false,
        options: ['x'],
      };
    case 'reference':
      return {
        kind: 'reference',
        path: 'a',
        key: 'a',
        label: 'A',
        hidden: false,
        collection: 'authors',
      };
    case 'list':
      return {
        kind: 'list',
        path: 'a',
        key: 'a',
        label: 'A',
        hidden: false,
        item: {
          kind: 'string',
          path: 'a[]',
          label: 'A',
          hidden: false,
        },
      };
    case 'group':
      return {
        kind: 'group',
        path: 'a',
        key: 'a',
        label: 'A',
        hidden: false,
        fields: [],
      };
    case 'union':
      return {
        kind: 'union',
        path: 'a',
        key: 'a',
        label: 'A',
        hidden: false,
        discriminator: 'type',
        branches: [],
      };
  }
}

describe('a probe that gave no answer', () => {
  const found = { 'blog/a': { body: [['title']], head: [] } };

  it('is failed, and stays so without its negative claims', () => {
    const shown = shownFieldsOf('/blog', {}, false);
    expect(shown.failed).toBe(true);
    expect(withoutNegativeClaims(shown).failed).toBe(true);
  });

  it.each([
    ['complete with no fields', {}, true],
    ['capped', found, false],
    ['complete', found, true],
  ])('is not one that is %s', (_name, documents, complete) => {
    const shown = shownFieldsOf('/blog', documents, complete);
    expect(shown.failed).toBeUndefined();
    expect(withoutNegativeClaims(shown).failed).toBeUndefined();
  });
});

describe('the shown field map', () => {
  it('copies the paths of a shown message and keeps hostile document keys as keys', () => {
    const message: ShownMessage = {
      type: 'preview:shown',
      path: '/blog',
      documents: Object.fromEntries([
        ['__proto__', { body: [['title'], ['items', 0]], head: [['title']] }],
        ['constructor', { body: [['name']], head: [] }],
      ]),
      complete: true,
    };
    const shown = shownFieldsOf(
      message.path,
      message.documents,
      message.complete,
    );
    expect(shown.path).toBe('/blog');
    expect(shown.complete).toBe(true);
    expect(shown.documents.get('__proto__')).toStrictEqual({
      body: [['title'], ['items', 0]],
      head: [['title']],
      allocated: [],
      relative: [],
      skipped: [],
      places: [],
    });
    expect(shown.documents.get('constructor')).toStrictEqual({
      body: [['name']],
      head: [],
      allocated: [],
      relative: [],
      skipped: [],
      places: [],
    });
    expect(shown.documents.get('toString')).toBeUndefined();
    Object.entries(message.documents)
      .find(([key]) => key === '__proto__')?.[1]
      .body.push(['later']);
    expect(shown.documents.get('__proto__')?.body).toStrictEqual([
      ['title'],
      ['items', 0],
    ]);
  });

  it('compares field paths by length, segment value and type', () => {
    expect(sameFieldPath(['title'], ['title'])).toBe(true);
    expect(sameFieldPath(['a', 0, 'b'], ['a', 0, 'b'])).toBe(true);
    expect(sameFieldPath(['a'], ['a', 'b'])).toBe(false);
    expect(sameFieldPath(['a'], ['b'])).toBe(false);
    expect(sameFieldPath(['1'], [1])).toBe(false);
    expect(sameFieldPath([], [])).toBe(true);
  });
});

describe('the locators of a field', () => {
  const shown = () =>
    shownFieldsOf(
      '/blog',
      {
        'blog/a': {
          body: [['title'], ['items', 0]],
          head: [['meta'], ['title']],
        },
        'blog/b': { body: [], head: [['meta']] },
      },
      true,
    );

  it('finds a field in the body and in the head', () => {
    expect(locatorsOf(shown(), 'blog/a', ['title'])).toStrictEqual({
      body: true,
      head: true,
    });
    expect(locatorsOf(shown(), 'blog/a', ['meta'])).toStrictEqual({
      body: false,
      head: true,
    });
    expect(locatorsOf(shown(), 'blog/a', ['items', 0])).toStrictEqual({
      body: true,
      head: false,
    });
    expect(locatorsOf(shown(), 'blog/a', ['missing'])).toStrictEqual({
      body: false,
      head: false,
    });
    expect(locatorsOf(shown(), 'blog/missing', ['title'])).toStrictEqual({
      body: false,
      head: false,
    });
    expect(locatorsOf(undefined, 'blog/a', ['title'])).toStrictEqual({
      body: false,
      head: false,
    });
  });

  it('has a body locator only when the body lists the exact path', () => {
    expect(hasBodyLocator(shown(), 'blog/a', ['title'])).toBe(true);
    expect(hasBodyLocator(shown(), 'blog/a', ['meta'])).toBe(false);
    expect(hasBodyLocator(shown(), 'blog/b', ['meta'])).toBe(false);
    expect(hasBodyLocator(shown(), 'constructor', ['title'])).toBe(false);
  });
});

describe('the kinds the probe maps', () => {
  it.each([
    ['string', true],
    ['text', true],
    ['markdown', false],
    ['image', false],
    ['number', false],
    ['boolean', false],
    ['date', false],
    ['json', false],
    ['enum', false],
    ['reference', false],
    ['list', false],
    ['group', false],
    ['union', false],
  ] as const)('%s: %s', (kind, expected) => {
    expect(isMappableNode(nodeOf(kind))).toBe(expected);
  });
});

describe('the field mark', () => {
  it('keeps the body locators of a shown map, and drops the marks that say a field is not shown or in metadata', () => {
    const full = shownFieldsOf(
      '/blog',
      {
        'blog/a': {
          body: [['title']],
          head: [['meta']],
          allocated: [['title'], ['meta'], ['missing']],
        },
      },
      true,
    );
    expect(fieldMarkOf(full, 'blog/a', ['meta'], nodeOf('string'))).toBe(
      'metadata',
    );
    expect(fieldMarkOf(full, 'blog/a', ['missing'], nodeOf('string'))).toBe(
      'not-shown',
    );
    const kept = withoutNegativeClaims(full);
    expect(
      fieldMarkOf(kept, 'blog/a', ['meta'], nodeOf('string')),
    ).toBeUndefined();
    expect(
      fieldMarkOf(kept, 'blog/a', ['missing'], nodeOf('string')),
    ).toBeUndefined();
    expect(hasBodyLocator(kept, 'blog/a', ['title'])).toBe(true);
    expect(kept.complete).toBe(false);
    expect(kept.path).toBe('/blog');
  });

  it('offers a field that a nearby one stands for, and never marks it as not shown', () => {
    const answer = shownFieldsOf(
      '/blog',
      {
        'blog/a': {
          body: [['links', 0, 'url']],
          head: [],
          allocated: [
            ['links', 0, 'url'],
            ['links', 0, 'icon'],
            ['links', 1, 'icon'],
          ],
          relative: [['links', 0, 'icon']],
        },
      },
      true,
    );
    const icon = (item: number) => ['links', item, 'icon'];
    expect(hasBodyLocator(answer, 'blog/a', icon(0))).toBe(true);
    expect(hasBodyLocator(answer, 'blog/a', icon(1))).toBe(false);
    expect(hasBodyLocator(answer, 'blog/b', icon(0))).toBe(false);
    expect(
      fieldMarkOf(answer, 'blog/a', icon(0), nodeOf('string')),
    ).toBeUndefined();
    expect(fieldMarkOf(answer, 'blog/a', icon(1), nodeOf('string'))).toBe(
      'not-shown',
    );
    const kept = withoutNegativeClaims(answer);
    expect(hasBodyLocator(kept, 'blog/a', icon(0))).toBe(true);
  });

  const shown = (complete = true) =>
    shownFieldsOf(
      '/blog',
      {
        'blog/a': {
          body: [['title'], ['both']],
          head: [['meta'], ['both']],
          allocated: [['title'], ['both'], ['meta'], ['missing']],
        },
      },
      complete,
    );

  it('gives no mark to a field the body shows, or before any probe answer', () => {
    expect(
      fieldMarkOf(undefined, 'blog/a', ['title'], nodeOf('string')),
    ).toBeUndefined();
    expect(
      fieldMarkOf(shown(), 'blog/a', ['title'], nodeOf('string')),
    ).toBeUndefined();
    expect(
      fieldMarkOf(shown(), 'blog/a', ['both'], nodeOf('text')),
    ).toBeUndefined();
  });

  it('marks a field with only head locators as used in page metadata', () => {
    expect(fieldMarkOf(shown(), 'blog/a', ['meta'], nodeOf('string'))).toBe(
      'metadata',
    );
    expect(
      fieldMarkOf(shown(false), 'blog/a', ['meta'], nodeOf('boolean')),
    ).toBe('metadata');
  });

  it('marks an allocated mappable field as not shown only when the probe was complete', () => {
    for (const kind of ['string', 'text'] as const) {
      expect(fieldMarkOf(shown(), 'blog/a', ['missing'], nodeOf(kind))).toBe(
        'not-shown',
      );
      expect(
        fieldMarkOf(shown(false), 'blog/a', ['missing'], nodeOf(kind)),
      ).toBeUndefined();
    }
  });

  it('leaves a mappable field unmarked without an allocated token for it', () => {
    const unallocated = shownFieldsOf(
      '/blog',
      {
        'blog/a': {
          body: [['title']],
          head: [],
          allocated: [['title']],
        },
      },
      true,
    );
    for (const kind of ['string', 'text', 'markdown'] as const) {
      expect(
        fieldMarkOf(unallocated, 'blog/a', ['missing'], nodeOf(kind)),
      ).toBeUndefined();
    }
    expect(
      fieldMarkOf(
        unallocated,
        'data:src/config/site.json',
        ['title'],
        nodeOf('string'),
      ),
    ).toBeUndefined();
    expect(
      fieldMarkOf(shown(), 'blog/missing', ['title'], nodeOf('string')),
    ).toBeUndefined();
  });

  it('marks a Markdown field as not shown only when the probe allocated a token for it', () => {
    const unallocated = shownFieldsOf(
      '/blog',
      {
        'blog/a': {
          body: [['title']],
          head: [],
          allocated: [['title']],
        },
      },
      true,
    );
    expect(
      fieldMarkOf(unallocated, 'blog/a', ['body'], nodeOf('markdown')),
    ).toBeUndefined();

    const allocated = shownFieldsOf(
      '/blog',
      {
        'blog/a': {
          body: [['title']],
          head: [],
          allocated: [['title'], ['body']],
        },
      },
      true,
    );
    expect(fieldMarkOf(allocated, 'blog/a', ['body'], nodeOf('markdown'))).toBe(
      'not-shown',
    );
    expect(
      fieldMarkOf(
        shownFieldsOf(
          '/blog',
          {
            'blog/a': {
              body: [],
              head: [],
              allocated: [['body']],
            },
          },
          false,
        ),
        'blog/a',
        ['body'],
        nodeOf('markdown'),
      ),
    ).toBeUndefined();
  });

  it('never marks an unknown kind, an image field without a locator, or a missing or hostile document key', () => {
    for (const kind of [
      'boolean',
      'enum',
      'reference',
      'date',
      'json',
      'number',
      'image',
    ] as const) {
      expect(
        fieldMarkOf(shown(), 'blog/a', ['missing'], nodeOf(kind)),
      ).toBeUndefined();
    }
    expect(
      fieldMarkOf(shown(), 'constructor', ['title'], nodeOf('string')),
    ).toBeUndefined();
    expect(fieldMarkOf(shown(), 'toString', ['title'], nodeOf('string'))).toBe(
      undefined,
    );
  });

  it('gives metadata to an image field that is used only in the head', () => {
    expect(fieldMarkOf(shown(), 'blog/a', ['meta'], nodeOf('image'))).toBe(
      'metadata',
    );
  });
});

describe('the mark of each state of a field', () => {
  it.each<
    [
      string,
      ShownMessage['documents'][string],
      ReturnType<typeof fieldMarkOf>,
      FieldPath?,
    ]
  >([
    [
      'located in the body',
      { body: [['f']], head: [], allocated: [['f']] },
      undefined,
    ],
    [
      'a relative of a located field',
      { body: [['g']], head: [], allocated: [['f'], ['g']], relative: [['f']] },
      undefined,
    ],
    [
      'located only in the head',
      { body: [], head: [['f']], allocated: [['f']] },
      'metadata',
    ],
    [
      'allocated, with nothing of it located',
      { body: [], head: [], allocated: [['f']] },
      'not-shown',
    ],
    [
      'allocated, with nothing of its list item located',
      { body: [['items', 0, 'g']], head: [], allocated: [['items', 1, 'f']] },
      'not-shown',
      ['items', 1, 'f'],
    ],
    [
      'skipped by the probe, with no token',
      { body: [], head: [], allocated: [], skipped: [['f']] },
      undefined,
    ],
    [
      'skipped by the probe, and allocated',
      { body: [], head: [], allocated: [['f']], skipped: [['f']] },
      undefined,
    ],
    ['unknown to the probe', { body: [], head: [], allocated: [] }, undefined],
  ])('%s', (_state, found, mark, path = ['f']) => {
    const shown = shownFieldsOf('/blog', { 'blog/a': found }, true);
    expect(fieldMarkOf(shown, 'blog/a', path, nodeOf('string'))).toBe(mark);
  });
});

describe('the field map of a root union', () => {
  it('marks and locates the fields of the branch its document names, by the paths of a group root', () => {
    const tree = fieldTree({
      document: { format: 'yaml' },
      entry: {
        schema: {
          oneOf: [
            {
              type: 'object',
              properties: {
                kind: { type: 'string', const: 'text' },
                title: { type: 'string' },
              },
              required: ['kind', 'title'],
            },
          ],
          cmsDiscriminator: 'kind',
        },
      },
      value: { kind: 'text', title: 'Hi' },
    });
    const title = tree.fields.find((node) => node.key === 'title');
    if (title === undefined) throw new Error('no title field');
    const shown = shownFieldsOf(
      '/',
      {
        'pages/home': { body: [], head: [], allocated: [['title']] },
        'pages/other': { body: [['title']], head: [], allocated: [['title']] },
      },
      true,
    );
    expect(fieldMarkOf(shown, 'pages/home', ['title'], title)).toBe(
      'not-shown',
    );
    expect(hasBodyLocator(shown, 'pages/other', ['title'])).toBe(true);
    expect(fieldMarkOf(shown, 'pages/other', ['title'], title)).toBeUndefined();
  });
});

describe('the places of a document', () => {
  type ShownEntry = ShownMessage['documents'][string];

  it('lists the landmarks that hold a located field, each once, in the order header, nav, main, aside, footer', () => {
    const shown = shownFieldsOf(
      '/',
      {
        'data:src/layout.json': {
          body: [['a'], ['b'], ['c']],
          head: [],
          landmarks: {
            footer: [['a'], ['b']],
            aside: [['c']],
            main: [['c']],
            nav: [['a']],
            header: [['b']],
          },
        },
      },
      true,
    );
    expect(placesOf(shown, 'data:src/layout.json')).toStrictEqual([
      'header',
      'nav',
      'main',
      'aside',
      'footer',
    ]);
  });

  it('skips a landmark with no located field, and keeps the others in order', () => {
    const shown = shownFieldsOf(
      '/',
      {
        'data:src/menu.json': {
          body: [['a']],
          head: [],
          landmarks: { footer: [['a']], nav: [], header: [['a']] },
        },
      },
      true,
    );
    expect(placesOf(shown, 'data:src/menu.json')).toStrictEqual([
      'header',
      'footer',
    ]);
  });

  it.each<[string, ShownEntry]>([
    ['no landmarks', { body: [['a']], head: [] }],
    ['no lists', { body: [['a']], head: [], landmarks: {} }],
    [
      'empty lists',
      { body: [['a']], head: [], landmarks: { footer: [], header: [] } },
    ],
  ])('gives no place to a document with %s', (_, entry) => {
    const shown = shownFieldsOf('/', { 'data:src/x.json': entry }, true);
    expect(placesOf(shown, 'data:src/x.json')).toStrictEqual([]);
  });

  it('gives the places of the document asked for, and none for a key the map does not hold', () => {
    const shown = shownFieldsOf(
      '/',
      {
        'data:src/social.json': {
          body: [['a']],
          head: [],
          landmarks: { footer: [['a']] },
        },
        'data:src/site.json': {
          body: [['b']],
          head: [],
          landmarks: { main: [['b']] },
        },
      },
      true,
    );
    expect(placesOf(shown, 'data:src/social.json')).toStrictEqual(['footer']);
    expect(placesOf(shown, 'data:src/site.json')).toStrictEqual(['main']);
    expect(placesOf(shown, '__proto__')).toStrictEqual([]);
    expect(placesOf(shown, 'constructor')).toStrictEqual([]);
    expect(placesOf(shown, 'data:src/none.json')).toStrictEqual([]);
  });

  it('gives no place before any probe answer', () => {
    expect(placesOf(undefined, 'data:src/social.json')).toStrictEqual([]);
  });

  it('keeps the places when the negative claims are dropped, since the body still holds them', () => {
    const shown = shownFieldsOf(
      '/',
      {
        'data:src/social.json': {
          body: [['a']],
          head: [['b']],
          landmarks: { footer: [['a']] },
        },
      },
      true,
    );
    expect(
      placesOf(withoutNegativeClaims(shown), 'data:src/social.json'),
    ).toStrictEqual(['footer']);
  });
});

describe('canShow', () => {
  const shown = () =>
    shownFieldsOf(
      '/',
      {
        'page/home': {
          body: [
            ['sections', 0, 'title'],
            ['data', 'heading'],
          ],
          head: [],
        },
        'products/a': { body: [['name']], head: [] },
        'products/b': { body: [], head: [['name']] },
      },
      true,
    );

  it.each([
    ['the chosen document', ['sections', 1, 'product'], 'products/a', 0, true],
    [
      'a text of the item the field is in',
      ['sections', 0, 'products', 2],
      'products/z',
      0,
      true,
    ],
    ['another item only', ['sections', 1, 'product'], 'products/z', 0, false],
    ['a document in the head only', ['lead'], 'products/b', 0, false],
    ['a frontmatter with no group', ['data', 'lead'], 'products/z', 1, false],
    ['a group named data', ['data', 'lead'], 'products/z', 0, true],
  ])('%s', (_name, path, chosen, root, expected) => {
    expect(canShow(shown(), 'page/home', path, chosen, root)).toBe(expected);
  });

  it('is the locator of the field itself for a field that names no document', () => {
    expect(
      canShow(shown(), 'page/home', ['sections', 0, 'title'], undefined, 0),
    ).toBe(true);
    expect(
      canShow(shown(), 'page/home', ['sections', 0, 'lead'], undefined, 0),
    ).toBe(false);
    expect(canShow(undefined, 'page/home', ['lead'], 'products/a', 0)).toBe(
      false,
    );
  });
});

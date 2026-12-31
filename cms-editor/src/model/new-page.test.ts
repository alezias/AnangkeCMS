import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  fieldNamesOf,
  isKnownAddress,
  newPageAddress,
  outcomeOf,
  type PageKind,
  type PreviewSeen,
  pageKindsOf,
  unfilledOf,
} from './new-page.ts';

type Entry = Parameters<typeof pageKindsOf>[0][number];

const entry = (name: string, more: Partial<Entry> = {}): Entry => ({
  name,
  loader: { kind: 'glob', pattern: '**/*.md' },
  permalink: `/${name}/{id}`,
  ...more,
});

describe('pageKindsOf', () => {
  it('offers a collection with no permalink whose entries have pages, and no other', () => {
    expect(
      pageKindsOf(
        [
          entry('people', { permalink: undefined }),
          entry('notes', { permalink: undefined }),
          entry('crew', { permalink: undefined, fixed: true }),
          entry('walks'),
        ],
        new Set(['people', 'crew']),
      ).map(({ collection, permalink }) => [collection, permalink]),
    ).toEqual([
      ['people', undefined],
      ['walks', '/walks/{id}'],
    ]);
  });

  it('gives no address before the page exists for a kind with no permalink', () => {
    const kind = { collection: 'people', name: 'People', types: [] };
    expect(
      newPageAddress({ ...kind, permalink: undefined }, 'ana', '/club'),
    ).toBeUndefined();
  });

  it('offers a collection that takes new documents and has a permalink, named by its singular', () => {
    expect(
      pageKindsOf([entry('walks', { singular: 'Walk' }), entry('notices')]),
    ).toEqual([
      {
        collection: 'walks',
        name: 'Walk',
        permalink: '/walks/{id}',
        types: [],
      },
      {
        collection: 'notices',
        name: 'Notices',
        permalink: '/notices/{id}',
        types: [],
      },
    ]);
  });

  it('names a collection with no singular by its label', () => {
    expect(pageKindsOf([entry('walks', { label: 'Routes' })])[0]?.name).toBe(
      'Routes',
    );
  });

  it.each([
    ['no permalink', { permalink: undefined }],
    ['a fixed set', { fixed: true }],
    ['read-only', { readOnly: true }],
    [
      'its own id rule',
      { loader: { kind: 'glob', pattern: '**/*.md', customId: true } },
    ],
    [
      'one file for all its entries',
      { loader: { kind: 'file', pattern: 'a.json' } },
    ],
    [
      'a format that is not written',
      { loader: { kind: 'glob', pattern: '**/*.mdoc' } },
    ],
  ] as const)('leaves out a collection with %s', (_case, more) => {
    expect(pageKindsOf([entry('walks', more as Partial<Entry>)])).toEqual([]);
  });

  it('lists the types of a collection whose root is a union', () => {
    const schema = {
      oneOf: ['talk', 'meal'].map((type) => ({
        type: 'object',
        properties: { kind: { type: 'string', const: type } },
        required: ['kind'],
      })),
      cmsDiscriminator: 'kind',
    };
    expect(pageKindsOf([entry('events', { schema })])[0]?.types).toEqual([
      'talk',
      'meal',
    ]);
  });
});

describe('newPageAddress', () => {
  const kind: PageKind = {
    collection: 'walks',
    name: 'Walk',
    permalink: '/walks/{id}/',
    types: [],
  };
  it('is the permalink filled with the id, under the base', () => {
    expect(newPageAddress(kind, 'long-way', undefined)).toBe(
      '/walks/long-way/',
    );
    expect(newPageAddress(kind, 'long-way', '/club/')).toBe(
      '/club/walks/long-way/',
    );
  });
});

const schema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    place: { type: 'string', title: 'Meeting place' },
    stops: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
    },
  },
  required: ['title', 'place'],
};

const document = (value: unknown) => ({
  key: 'walks/a',
  format: 'md' as const,
  tree: fieldTree({ document: { format: 'md' }, entry: { schema } }),
  value,
});

const labels = {
  item: (position: number) => `Item ${position}`,
  address: 'Address',
  join: (trail: readonly string[]) => trail.join(' > '),
};

describe('unfilledOf and fieldNamesOf', () => {
  it('name each required field that is empty, a row of a list with its place', () => {
    const page = document({
      data: { title: 'A', stops: [{ name: 'x' }, {}] },
      body: '',
    });
    expect(unfilledOf(page)).toEqual([
      ['data', 'place'],
      ['data', 'stops', 1, 'name'],
    ]);
    expect(fieldNamesOf(page, unfilledOf(page), labels)).toEqual([
      'Meeting place',
      'Stops > Item 2 > Name',
    ]);
  });

  it('name a field once, and no path that leads nowhere', () => {
    const page = document({ data: {}, body: '' });
    expect(
      fieldNamesOf(page, [['data', 'place'], ['data', 'place'], []], labels),
    ).toEqual(['Meeting place']);
  });

  it('find nothing to fill in once the fields hold values', () => {
    expect(
      unfilledOf(document({ data: { title: 'A', place: 'Gate' }, body: '' })),
    ).toEqual([]);
  });
});

describe('outcomeOf', () => {
  const loading: PreviewSeen = {
    frameLoads: 2,
    loading: true,
    path: '/',
    lastValid: false,
    unanswered: false,
    pageMissing: false,
  };
  const loaded = { ...loading, loading: false, path: '/walks/a' };
  const of = (seen: PreviewSeen) => outcomeOf(seen, '/walks/a', 1);

  it('is shown once the page at the address is drawn', () => {
    expect(of({ ...loaded, renderedPath: '/walks/a/' })).toBe('shown');
  });

  it('is not shown while the preview keeps the last valid page', () => {
    expect(
      of({ ...loaded, renderedPath: '/walks/a', lastValid: true }),
    ).toBeUndefined();
  });

  it.each([
    ['is loading', loading],
    [
      'has loaded nothing since it was asked',
      { ...loaded, frameLoads: 1, path: '/' },
    ],
    ['has no preview', { ...loaded, path: '/', frameText: 'Starting' }],
    ['has announced no page', { ...loaded, path: undefined }],
    ['is on the page and has not drawn it', loaded],
  ])('is not known while the frame %s', (_case, seen) => {
    expect(of(seen)).toBeUndefined();
  });

  it.each([
    ['another address', { ...loaded, path: '/' }],
    ['a page that is not there', { ...loaded, noPage: true }],
    ['an error', { ...loaded, renderFailure: 'boom' }],
    ['a 404 of the render', { ...loaded, pageMissing: true }],
    ['a page that never answered', { ...loaded, path: '/', unanswered: true }],
    [
      'an unanswered page before any other',
      { ...loaded, path: undefined, unanswered: true },
    ],
  ])('is elsewhere when the load ends on %s', (_case, seen) => {
    expect(of(seen)).toBe('elsewhere');
  });
});

describe('isKnownAddress', () => {
  const known = {
    fixed: ['/', '/about', '/Café'],
    seen: ['/club/people/Ana/?from=menu'],
    base: '/club',
  };

  it.each([
    ['a fixed page', '/club/about'],
    ['a fixed page, with a trailing slash and a capital', '/club/About/'],
    ['a fixed page, with an encoded letter', '/club/caf%C3%A9'],
    ['a page of another collection the preview has shown', '/club/people/ana'],
  ])('knows %s', (_case, address) => {
    expect(isKnownAddress(address, known)).toBe(true);
  });

  it.each([
    ['an address no page has', '/club/contact'],
    ['the name of a fixed page outside the base', '/about'],
  ])('does not know %s', (_case, address) => {
    expect(isKnownAddress(address, known)).toBe(false);
  });
});

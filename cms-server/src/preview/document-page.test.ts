import { describe, expect, it, vi } from 'vitest';
import type { AddressBook, KnownBooks } from './address-book.ts';
import {
  type DocumentPageInput,
  mayAnswer,
  pageOfDocument,
} from './document-page.ts';

type Sample = AddressBook['routes'][number]['samples'][number];

/** The pages of a rowing club: by route, the pages listed with their own document, and what the sampled ones read and show. */
interface Pages {
  [route: string]: {
    own?: Record<string, string>;
    samples?: Record<string, Omit<Sample, 'path'>>;
    pages?: number;
  };
}

function bookOf(pages: Pages, more: Partial<AddressBook> = {}): AddressBook {
  const routes = Object.entries(pages).map(
    ([route, { own = {}, samples = {}, pages: count }]) => {
      const paths = [
        ...new Set([...Object.keys(samples), ...Object.keys(own)]),
      ];
      return {
        addresses: paths.map((path) => ({
          path,
          route,
          ...(own[path] ? { own: { document: own[path] } } : {}),
        })),
        route: {
          route,
          pages: count ?? Object.keys(samples).length,
          samples: Object.entries(samples).map(([path, sample]) => ({
            path,
            ...sample,
          })),
        },
      };
    },
  );
  return {
    state: 'complete',
    addresses: routes.flatMap(({ addresses }) => addresses),
    routes: routes.map(({ route }) => route),
    failed: [],
    searched: true,
    ...more,
  };
}

/** What is known when the node's book is `book`. */
const nowOf = (book: AddressBook, kept?: AddressBook): KnownBooks => {
  const complete = book.state === 'complete' ? book : kept;
  return {
    now: { bundleId: 'b', book },
    complete,
    searched: complete?.searched ? complete : kept,
  };
};
const NOTHING: KnownBooks = {
  now: undefined,
  complete: undefined,
  searched: undefined,
};
const building = bookOf({}, { state: 'building', searched: undefined });
const unavailable = bookOf({}, { state: 'unavailable', searched: undefined });

function ask(
  key: string,
  books: KnownBooks | AddressBook,
  more: Partial<DocumentPageInput> = {},
) {
  return pageOfDocument({
    key,
    books: 'state' in books ? nowOf(books) : books,
    bundleId: 'b',
    built: { has: () => true },
    base: undefined,
    pages: new Map(),
    permalinks: new Map(),
    onDemand: [],
    referrers: async () => [],
    ...more,
  });
}

const page = (path: string) => ({ state: 'page', path });
const ownPage = (path: string) => ({ ...page(path), own: true });
const permalinks = new Map([['notes', '/notes/{id}']]);

describe('mayAnswer', () => {
  it.each([
    ['/', '/', true],
    ['/', '/a', false],
    ['/a', '/a/', true],
    ['/a', '/b', false],
    ['/a', '/a/b', false],
    ['/a', '/x/a', false],
    ['/live/[id]', '/live/one', true],
    ['/live/[id]', '/live/one%20two', true],
    ['/live/[id]', '/live', false],
    ['/live/[id]', '/live/one/two', false],
    ['/live/[id]', '/live/one?x=1', true],
    ['/[lang]/live-[id]', '/en/live-1', true],
    ['/[lang]/live-[id]', '/en/live-', false],
    ['/[lang]/live-[id]', '/en/1', false],
    ['/live/[...rest]', '/live', true],
    ['/live/[...rest]', '/live/a/b', true],
    ['/live/[...rest]', '/lively', false],
    ['/[...rest]', '/', true],
    ['/[...rest]', '/a/b', true],
    ['/a.b/[id]', '/a.b/c', true],
    ['/a.b/[id]', '/axb/c', false],
    ['/a(b)+$^*?|{1}\\/[id]', '/a(b)+$^*%3F|{1}\\/c', true],
  ])('%s and %s: %s', (pattern, path, expected) => {
    expect(mayAnswer(pattern, path)).toBe(expected);
  });
});

describe('pageOfDocument: the own page', () => {
  const notes = bookOf({
    '/notes/[slug]': { own: { '/notes/one': '', '/notes/two': 'notes/zwei' } },
    '/about': { own: { '/about': '' } },
  });

  it('is the address the settings file names, before the permalink', async () => {
    const pages = new Map([
      ['/gone', 'notes/one'],
      ['/contact', 'notes/two'],
      ['/about', 'notes/one'],
    ]);
    expect(await ask('notes/one', notes, { pages, permalinks })).toStrictEqual(
      ownPage('/about'),
    );
  });

  it('is the permalink when the book lists it, as the site writes the address', async () => {
    expect(await ask('notes/one', notes, { permalinks })).toStrictEqual(
      ownPage('/notes/one'),
    );
    const slashed = bookOf({
      '/notes/[slug]': { own: { '/notes/a%20b/': '' } },
    });
    expect(await ask('notes/a b', slashed, { permalinks })).toStrictEqual(
      ownPage('/notes/a%20b/'),
    );
  });

  it('is what the book says when the permalink is no page', async () => {
    expect(await ask('notes/zwei', notes, { permalinks })).toStrictEqual(
      ownPage('/notes/two'),
    );
  });

  it('is the fixed page whose name fits, from what that page read', async () => {
    const book = bookOf({
      '/notes/[slug]': { samples: { '/pier': { read: ['pier/index'] } } },
      '/notes': { samples: { '/notes': { read: ['notes/-index'] } } },
      '/pricing': { samples: { '/pricing': { read: ['home/index'] } } },
      '/crew': { samples: { '/crew': {} } },
      '/': { samples: { '/': { read: ['home/index', 'crew/index'] } } },
      '/taken': {
        own: { '/taken': 'other/x' },
        samples: { '/taken': { read: ['taken/index'] } },
      },
    });
    expect(await ask('home/index', book)).toStrictEqual(ownPage('/'));
    // Its permalink gives an address that is no page.
    expect(await ask('notes/-index', book, { permalinks })).toStrictEqual(
      ownPage('/notes'),
    );
    // Read by another page alone, on a route with a parameter, and by a page that is another document's.
    for (const key of ['crew/index', 'pier/index', 'taken/index'])
      expect((await ask(key, book)).state).not.toBe('page');
  });

  it('is without the base of the site', async () => {
    const book = bookOf({
      '/': { samples: { '/club': { read: ['home/index'], shows: ['q/a'] } } },
      '/notes/[slug]': {
        own: { '/club/notes/one': '', '/club/notes/two': 'notes/zwei' },
      },
      '/pier': { samples: { '/club/pier/': { read: ['pier/index'] } } },
    });
    const more = { base: '/club', permalinks };
    expect(await ask('home/index', book, more)).toStrictEqual(ownPage('/'));
    expect(await ask('q/a', book, more)).toStrictEqual(page('/'));
    expect(await ask('notes/one', book, more)).toStrictEqual(
      ownPage('/notes/one'),
    );
    expect(await ask('notes/zwei', book, more)).toStrictEqual(
      ownPage('/notes/two'),
    );
    expect(await ask('pier/index', book, more)).toStrictEqual(
      ownPage('/pier/'),
    );
  });

  it.each([
    ['a route rendered on demand', notes, ['/notes/[...rest]']],
    [
      'a route that could not be listed',
      { ...notes, failed: ['/notes/[slug]'] },
      [],
    ],
  ])('is the permalink, unseen, for %s', async (_name, book, onDemand) => {
    expect(
      await ask('notes/new', book, { permalinks, onDemand }),
    ).toStrictEqual(ownPage('/notes/new'));
  });

  it('is not a permalink that the complete book does not have', async () => {
    const more = { permalinks, onDemand: ['/live/[id]'] };
    expect(
      await ask('notes/hidden', { ...notes, failed: ['/pier/[id]'] }, more),
    ).toStrictEqual({ state: 'unknown' });
    expect(await ask('notes/hidden', notes, more)).toStrictEqual({
      state: 'unknown',
    });
    expect(await ask('notes/hidden', notes, { permalinks })).toStrictEqual({
      state: 'none',
    });
  });

  it.each([
    ['is building', nowOf(building)],
    ['is unavailable', nowOf(unavailable)],
    ['did not come', NOTHING],
    [
      'is of another bundle',
      { ...nowOf(notes), now: { bundleId: 'a', book: notes } },
    ],
  ])('is the permalink, unseen, when the book %s', async (_name, books) => {
    expect(await ask('notes/new', books, { permalinks })).toStrictEqual(
      ownPage('/notes/new'),
    );
  });

  it('is the permalink, unseen, of a document the bundle does not have', async () => {
    const built = new Set(['notes/one']);
    expect(await ask('notes/new', notes, { permalinks, built })).toStrictEqual(
      ownPage('/notes/new'),
    );
    expect(await ask('spare/new', notes, { permalinks, built })).toStrictEqual({
      state: 'unknown',
    });
  });
});

describe('pageOfDocument: a page that shows it', () => {
  const read = ['quotes/a', 'quotes/b', 'quotes/c', 'quotes/d'];
  const book = bookOf({
    '/notes/[slug]': {
      samples: {
        '/notes/one': { read, shows: ['quotes/a', 'quotes/b', 'quotes/c'] },
      },
    },
    '/pier': {
      samples: { '/pier': { read, shows: ['quotes/a', 'quotes/b'] } },
    },
    '/': { samples: { '/': { read, shows: ['quotes/a'] } } },
  });

  it('is the home page first, then the fixed pages, then the others', async () => {
    expect(await ask('quotes/a', book)).toStrictEqual(page('/'));
    expect(await ask('quotes/b', book)).toStrictEqual(page('/pier'));
    expect(await ask('quotes/c', book)).toStrictEqual(page('/notes/one'));
  });

  it('is no page that only read it', async () => {
    expect(await ask('quotes/d', book)).toStrictEqual({ state: 'none' });
  });

  it('comes from the last searched book while the next is built or its pages are looked at, if the page is still there', async () => {
    expect(await ask('quotes/b', nowOf(building, book))).toStrictEqual(
      page('/pier'),
    );
    const next = bookOf(
      {
        '/': { samples: { '/': { read } } },
        '/pier': { samples: { '/pier': { read } } },
      },
      { searched: undefined },
    );
    expect(await ask('quotes/b', nowOf(next, book))).toStrictEqual(
      page('/pier'),
    );
    expect(await ask('quotes/c', nowOf(next, book))).toStrictEqual({
      state: 'pending',
    });
    const looked = bookOf(
      {
        '/': { samples: { '/': { read, shows: ['quotes/b'] } } },
        '/pier': { samples: { '/pier': { read } } },
      },
      { searched: undefined },
    );
    expect(await ask('quotes/b', nowOf(looked, book))).toStrictEqual(page('/'));
  });

  it('comes before a permalink that the book on the way may still list', async () => {
    const quotes = new Map([['quotes', '/quotes/{id}']]);
    expect(
      await ask('quotes/b', nowOf(building, book), { permalinks: quotes }),
    ).toStrictEqual(page('/pier'));
    expect(
      await ask('quotes/new', nowOf(building, book), { permalinks: quotes }),
    ).toStrictEqual(ownPage('/quotes/new'));
  });
});

describe('pageOfDocument: the page of a document that refers to it', () => {
  const book = bookOf({
    '/notes/[slug]': { own: { '/notes/two': 'notes/two' } },
    '/': { samples: { '/': { read: ['quotes/a'], shows: ['quotes/a'] } } },
  });

  it('is the first own page among them, and no page that shows one', async () => {
    const referrers = async () => ['quotes/a', 'notes/gone', 'notes/two'];
    expect(await ask('people/bo', book, { referrers })).toStrictEqual(
      page('/notes/two'),
    );
    expect(
      await ask('people/bo', book, { referrers: async () => ['quotes/a'] }),
    ).toStrictEqual({ state: 'none' });
  });

  it('is asked for only when nothing came before', async () => {
    const referrers = vi.fn(async () => []);
    await ask('quotes/a', book, { referrers });
    await ask('notes/two', book, { referrers });
    expect(referrers).not.toHaveBeenCalled();
    await ask('people/bo', book, { referrers });
    expect(referrers).toHaveBeenCalledTimes(1);
  });

  it('waits until some book has looked for a page that shows it', async () => {
    const referrers = async () => ['notes/two'];
    const next = { ...book, searched: undefined };
    expect(await ask('people/bo', next, { referrers })).toStrictEqual({
      state: 'pending',
    });
    expect(
      await ask('people/bo', nowOf(building, book), { referrers }),
    ).toStrictEqual(page('/notes/two'));
  });
});

describe('pageOfDocument: no page', () => {
  const read = ['spare/oar', 'quotes/a'];
  const whole: Pages = {
    '/': { samples: { '/': { read, shows: [] } } },
    '/pier': { samples: { '/pier': { read: ['quotes/a'] } } },
  };

  it('is known once every page that read it was looked at', async () => {
    expect(await ask('spare/oar', bookOf(whole))).toStrictEqual({
      state: 'none',
    });
    // Nothing reads it.
    expect(await ask('spare/blade', bookOf(whole))).toStrictEqual({
      state: 'none',
    });
  });

  it.each<[string, KnownBooks]>([
    ['the book is building', nowOf(building)],
    [
      'the book is building and the one before had none',
      nowOf(building, bookOf(whole)),
    ],
    [
      'the pages are not searched yet',
      nowOf(bookOf(whole, { searched: undefined })),
    ],
    ['the node did not answer', NOTHING],
    [
      'the node did not answer and the book before had none',
      { ...nowOf(bookOf(whole)), now: undefined },
    ],
    [
      'the book is of another bundle',
      { ...nowOf(bookOf(whole)), now: { bundleId: 'a', book: bookOf(whole) } },
    ],
  ])('is pending while %s', async (_name, books) => {
    expect(await ask('spare/oar', books)).toStrictEqual({ state: 'pending' });
  });

  const sampled = (sample: Omit<Sample, 'path'>, pages = 1) =>
    nowOf(bookOf({ '/a': { samples: { '/a': sample }, pages } }));

  it.each<[string, KnownBooks]>([
    ['there is no book', nowOf(unavailable)],
    [
      'there is no book and the one before had none',
      nowOf(unavailable, bookOf(whole)),
    ],
    ['a route could not be listed', nowOf(bookOf(whole, { failed: ['/x'] }))],
    ['a page that read it was not looked at', sampled({ read })],
    [
      'a page was looked at in part',
      sampled({ read, shows: [], partial: true }),
    ],
    ['it is not known what a page read', sampled({})],
    ['a page did not render', sampled({ read, shows: [] }, 2)],
  ])('is unknown when %s', async (_name, books) => {
    expect(await ask('spare/oar', books)).toStrictEqual({ state: 'unknown' });
  });

  it('is unknown when the pages of a route are rendered on demand, which no book lists', async () => {
    const onDemand = ['/live/[id]'];
    expect(await ask('spare/oar', bookOf(whole), { onDemand })).toStrictEqual({
      state: 'unknown',
    });
    expect(
      await ask('spare/oar', bookOf(whole, { searched: undefined }), {
        onDemand,
      }),
    ).toStrictEqual({ state: 'pending' });
  });

  it('is known with three samples of a longer route, and with a page in part that did not read it', async () => {
    const three = {
      '/a': { read, shows: [] },
      '/b': { read, shows: [] },
      '/c': { read: ['quotes/a'], shows: [], partial: true as const },
    };
    expect(
      await ask('spare/oar', bookOf({ '/[x]': { samples: three, pages: 9 } })),
    ).toStrictEqual({ state: 'none' });
  });
});

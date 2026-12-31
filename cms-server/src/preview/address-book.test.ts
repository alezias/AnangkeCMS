import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type AddressBook,
  addressBookSchema,
  createAddressBooks,
} from './address-book.ts';

const book = (more: Partial<AddressBook> = {}): AddressBook => ({
  state: 'complete',
  addresses: [],
  routes: [],
  failed: [],
  ...more,
});
const building = book({ state: 'building' });
const unavailable = book({ state: 'unavailable' });
const listed = book({ addresses: [{ path: '/a', route: '/a' }] });
const searched = book({ ...listed, searched: true });

/** The books of a node that gives `answers` one after the other. */
function booksOf(answers: (AddressBook | Error)[]) {
  const node = { bundleId: 'one' as string | null, launches: 1 };
  const ask = vi.fn(async () => {
    const next = answers.shift();
    if (next === undefined || next instanceof Error)
      throw next ?? new Error('no more answers');
    return next;
  });
  return { node, ask, books: createAddressBooks({ ask, node: () => node }) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('addressBookSchema', () => {
  it('reads a book as the node writes it, without what the server has no use for', () => {
    const sample = { path: '/a', read: ['n/a'], shows: [], partial: true };
    const own = { document: 'n/a' };
    expect(
      addressBookSchema.parse({
        state: 'complete',
        addresses: [
          { path: '/a', route: '/a', own: { ...own, rule: 'props' } },
          { path: '/b', route: '/b' },
        ],
        routes: [
          { route: '/a', pages: 1, samples: [{ ...sample, named: [] }] },
        ],
        failed: ['/c'],
        searched: true,
      }),
    ).toStrictEqual({
      state: 'complete',
      addresses: [
        { path: '/a', route: '/a', own: { ...own, rule: 'props' } },
        { path: '/b', route: '/b' },
      ],
      routes: [{ route: '/a', pages: 1, samples: [sample] }],
      failed: ['/c'],
      searched: true,
    });
  });

  it.each([
    ['another state', { ...building, state: 'done' }],
    ['no list of failed routes', { ...building, failed: undefined }],
    ['a sample with no path', book({ routes: [{ samples: [{}] }] as never })],
  ])('refuses %s', (_name, value) => {
    expect(addressBookSchema.safeParse(value).success).toBe(false);
  });
});

describe('createAddressBooks', () => {
  it('knows nothing before the first complete book', async () => {
    const { books } = booksOf([building, unavailable]);
    expect(await books.read()).toStrictEqual({
      now: { bundleId: 'one', book: building },
      complete: undefined,
      searched: undefined,
    });
    expect(await books.read()).toStrictEqual({
      now: { bundleId: 'one', book: unavailable },
      complete: undefined,
      searched: undefined,
    });
  });

  it('asks until the pages were searched, and not again for that node', async () => {
    const { ask, books } = booksOf([listed, searched]);
    expect(await books.read()).toStrictEqual({
      now: { bundleId: 'one', book: listed },
      complete: listed,
      searched: undefined,
    });
    const final = {
      now: { bundleId: 'one', book: searched },
      complete: searched,
      searched,
    };
    expect(await books.read()).toStrictEqual(final);
    expect(await books.read()).toStrictEqual(final);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('keeps the last complete book while the next one is built, and the last searched one while its pages are', async () => {
    const next = book({ addresses: [{ path: '/b', route: '/b' }] });
    const { node, books } = booksOf([searched, building, unavailable, next]);
    await books.read();
    node.bundleId = 'two';
    node.launches = 2;
    for (const now of [building, unavailable]) {
      expect(await books.read()).toStrictEqual({
        now: { bundleId: 'two', book: now },
        complete: searched,
        searched,
      });
    }
    expect(await books.read()).toStrictEqual({
      now: { bundleId: 'two', book: next },
      complete: next,
      searched,
    });
  });

  it.each([
    ['another launch of the same bundle', { launches: 2 }],
    ['another bundle', { bundleId: 'two' }],
    ['no bundle', { bundleId: null }],
  ])('asks again after %s', async (_name, change) => {
    const { node, ask, books } = booksOf([searched, building]);
    await books.read();
    Object.assign(node, change);
    expect((await books.read()).now?.book).toBe(building);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('takes no answer that a change of the node overtook', async () => {
    const node = { bundleId: 'one', launches: 1 };
    const books = createAddressBooks({
      ask: async () => {
        node.launches += 1;
        return searched;
      },
      node: () => node,
    });
    expect(await books.read()).toStrictEqual({
      now: undefined,
      complete: undefined,
      searched: undefined,
    });
  });

  it('shares one question among the requests of one moment', async () => {
    const { ask, books } = booksOf([building, listed]);
    const [first, second] = await Promise.all([books.read(), books.read()]);
    expect(second).toBe(first);
    expect(ask).toHaveBeenCalledTimes(1);
    expect((await books.read()).now?.book).toBe(listed);
  });

  it('keeps what it has when the node does not answer, and logs nothing', async () => {
    const lines = [
      vi.spyOn(process.stdout, 'write').mockReturnValue(true),
      vi.spyOn(process.stderr, 'write').mockReturnValue(true),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
    ];
    const { node, books } = booksOf([
      searched,
      new Error('Bearer secret-word at /a'),
    ]);
    await books.read();
    node.launches = 2;
    const known = await books.read();
    const written = lines.map((line) => line.mock.calls.length);
    vi.restoreAllMocks();
    expect(known).toStrictEqual({
      now: undefined,
      complete: searched,
      searched,
    });
    expect(written).toStrictEqual([0, 0, 0, 0]);
  });
});

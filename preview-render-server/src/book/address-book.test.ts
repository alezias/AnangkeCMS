import { describe, expect, it } from 'vitest';
import type { RouteRecord } from '../manifest/types.ts';
import type { WorkerReply } from '../pool/pool.ts';
import { createAddressBook } from './address-book.ts';

const route = (
  pattern: string,
  type: RouteRecord['type'] = 'page',
): RouteRecord => ({
  pattern,
  component: pattern,
  type,
  dynamic: pattern.includes('['),
  params: pattern.includes('[') ? ['slug'] : [],
  restParams: [],
  hasStaticPaths: pattern.includes('['),
});

const reply = (body: unknown, status = 200): WorkerReply => ({
  status,
  headers: {},
  body: new TextEncoder().encode(
    typeof body === 'string' ? body : JSON.stringify(body),
  ),
});

describe('createAddressBook', () => {
  it('asks for each page route, then for the renders, and gives a job until it is done', () => {
    const book = createAddressBook([
      route('/a'),
      route('/feed', 'endpoint'),
      route('/__preview/render'),
      route('/500'),
    ]);
    const listing = {
      page: '/a',
      url: '/__preview/addresses?route=%2Fa',
      headers: { 'content-type': 'application/json' },
      body: '{"documents":{},"media":{}}',
    };
    expect(book.next()).toStrictEqual(listing);
    expect(book.next()).toStrictEqual(listing);
    expect(book.read()).toStrictEqual({
      state: 'building',
      addresses: [],
      routes: [],
      failed: [],
    });
    book.done(reply({ addresses: [{ path: '/a', render: false }] }));
    expect(book.next()?.url).toBe('/__preview/render?path=%2Fa');
    // A listing answer with no names, as of a bundle built before them, sends none.
    expect(book.next()?.body).toBe('{"documents":{},"media":{}}');
    expect(book.read().state).toBe('building');
    book.done(reply({ named: ['b/c', 3] }));
    expect(book.next()).toBeUndefined();
    expect(book.read()).toStrictEqual({
      state: 'complete',
      addresses: [{ path: '/a', route: '/a' }],
      routes: [
        { route: '/a', pages: 1, samples: [{ path: '/a', named: ['b/c'] }] },
      ],
      failed: [],
      searched: true,
    });
  });

  it('sends what the listings read whole with each render, once each', () => {
    const book = createAddressBook([route('/a'), route('/b')]);
    const bare = '{"documents":{},"media":{}}';
    book.done(
      reply({
        addresses: [{ path: '/a', render: true }],
        collections: ['post', 3, 'tag'],
      }),
    );
    // A listing is sent no names.
    expect(book.next()?.body).toBe(bare);
    book.done(
      reply({
        addresses: [{ path: '/b', render: true }],
        collections: ['post'],
      }),
    );
    const sent = '{"documents":{},"media":{},"kept":["post","tag"]}';
    expect(book.next()?.body).toBe(sent);
    book.done(reply({}));
    expect(book.next()?.body).toBe(sent);
  });

  it('is unavailable with a bundle that has no route that lists addresses', () => {
    const book = createAddressBook([route('/a')]);
    book.done(reply('Not Found', 404));
    expect(book.next()).toBeUndefined();
    expect(book.read()).toStrictEqual({
      state: 'unavailable',
      addresses: [],
      routes: [],
      failed: [],
    });
  });

  it('is unavailable, with no job, on a node with no memory for its worker', () => {
    const book = createAddressBook([route('/a')], '/', false);
    expect(book.next()).toBeUndefined();
    expect(book.read()).toStrictEqual({
      state: 'unavailable',
      addresses: [],
      routes: [],
      failed: [],
    });
  });

  it.each([
    ['no answer', undefined],
    ['a 500', reply('Listing failed', 500)],
    ['text that is not JSON', reply('<html>')],
    ['a list that is not one', reply({ addresses: {} })],
  ])('goes past a route with %s', (_name, answer) => {
    const book = createAddressBook([route('/a'), route('/b')]);
    book.done(answer);
    expect(book.next()?.page).toBe('/b');
    book.done(reply({ addresses: [null, { path: 3 }, { path: '/b' }] }));
    expect(book.read().addresses).toStrictEqual([{ path: '/b', route: '/b' }]);
    expect(book.read().failed).toStrictEqual(['/a']);
  });

  it.each([
    ['no answer', undefined],
    ['a render that failed', reply({ named: ['b/c'] }, 500)],
    ['an answer without the new fields', reply({ html: '', documents: [] })],
  ])('goes on after %s, with no sample of that page', (_name, answer) => {
    const book = createAddressBook([route('/[slug]')]);
    book.done(
      reply({
        addresses: [
          { path: '/x', render: true },
          { path: '/y', render: true },
        ],
      }),
    );
    book.done(answer);
    expect(book.next()?.page).toBe('/y');
    book.done(reply({ own: { document: 'b/y', rule: 'read' }, named: [] }));
    expect(book.read()).toStrictEqual({
      state: 'complete',
      addresses: [
        { path: '/x', route: '/[slug]' },
        {
          path: '/y',
          own: { document: 'b/y', rule: 'read' },
          route: '/[slug]',
        },
      ],
      routes: [
        { route: '/[slug]', pages: 2, samples: [{ path: '/y', named: [] }] },
      ],
      failed: [],
      searched: true,
    });
  });

  it.each([
    ['an unknown rule', { document: 'b/x', rule: 'guess' }],
    ['no document', { rule: 'read' }],
    ['a text', 'b/x'],
  ])('takes no own document with %s', (_name, own) => {
    const book = createAddressBook([route('/[slug]')]);
    book.done(reply({ addresses: [{ path: '/x', own, render: true }] }));
    book.done(reply({ own, named: [] }));
    expect(book.read().addresses).toStrictEqual([
      { path: '/x', route: '/[slug]' },
    ]);
  });

  it('keeps a document the settings file names', () => {
    const book = createAddressBook([route('/x')]);
    const own = { document: 'b/x', rule: 'pages' };
    book.done(reply({ addresses: [{ path: '/x', own, render: false }] }));
    book.done(reply({ named: [] }));
    expect(book.read().addresses).toStrictEqual([
      { path: '/x', own, route: '/x' },
    ]);
  });

  it('keeps the props document of a sampled address over what its render says', () => {
    const book = createAddressBook([route('/[slug]')]);
    const own = { document: 'b/x', rule: 'props' };
    book.done(reply({ addresses: [{ path: '/x', own, render: false }] }));
    book.done(reply({ own: { document: 'b/other', rule: 'read' }, named: [] }));
    expect(book.read().addresses).toStrictEqual([
      { path: '/x', own, route: '/[slug]' },
    ]);
  });

  it('gives a path two routes write to the route a render of it takes', () => {
    const book = createAddressBook([
      route('/blog/[slug]'),
      route('/blog/about'),
    ]);
    book.done(
      reply({
        addresses: [{ path: '/blog/about' }, { path: '/blog/other' }],
      }),
    );
    book.done(reply({ addresses: [{ path: '/blog/about' }] }));
    expect(book.read().addresses).toStrictEqual([
      { path: '/blog/other', route: '/blog/[slug]' },
      { path: '/blog/about', route: '/blog/about' },
    ]);
  });
});

describe('createAddressBook: which documents the sampled pages show', () => {
  const route = (pattern: string): RouteRecord => {
    const dynamic = pattern.includes('[');
    return {
      pattern,
      component: pattern,
      type: 'page',
      dynamic,
      params: dynamic ? ['slug'] : [],
      restParams: [],
      hasStaticPaths: dynamic,
    };
  };
  const bare = { documents: {}, media: {} };
  const body = (book: ReturnType<typeof createAddressBook>) =>
    JSON.parse(book.next()?.body ?? 'null');

  /** A book whose listings and plain renders are done: each route has one address, and its page read `read`. */
  function rendered(
    pages: Record<string, { read?: string[]; own?: string }>,
    base = '/',
    listed: Record<string, string> = {},
  ) {
    const patterns = Object.keys(pages);
    const book = createAddressBook(patterns.map(route), base);
    const pathOf = (pattern: string) =>
      listed[pattern] ?? pattern.replace('[slug]', 'x');
    for (const pattern of patterns) {
      book.done(
        reply({ addresses: [{ path: pathOf(pattern), render: true }] }),
      );
    }
    const order: string[] = [];
    for (let job = book.next(); job?.alone === undefined; job = book.next()) {
      if (job === undefined) break;
      order.push(job.page);
      const pattern = patterns.find((p) => pathOf(p) === job.page) ?? '';
      const { read, own } = pages[pattern] ?? {};
      book.done(
        reply({
          named: [],
          ...(read === undefined ? {} : { documents: read }),
          ...(own === undefined
            ? {}
            : { own: { document: own, rule: 'read' } }),
        }),
      );
    }
    return { book, order };
  }

  const samplesOf = (book: ReturnType<typeof createAddressBook>) =>
    book.read().routes.flatMap(({ samples }) => samples);

  it('renders the fixed pages first, the home page before them', () => {
    const { order } = rendered(
      { '/[slug]': {}, '/about': {}, '/': {}, '/pier': {} },
      '/base/',
      {
        '/[slug]': '/base/x',
        '/about': '/base/about',
        '/': '/base/',
        '/pier': '/base/pier',
      },
    );
    expect(order).toStrictEqual([
      '/base/',
      '/base/about',
      '/base/pier',
      '/base/x',
    ]);
  });

  it('renders a page again with markers when it read a document no page is about, until none is left', () => {
    const { book } = rendered({
      '/': { read: ['quote/a', 'logo/b'] },
      '/pier': { read: ['quote/a', 'note/own'], own: 'note/own' },
      '/list': { read: ['logo/c'] },
      '/last': { read: ['quote/a'] },
    });
    expect(book.read().state).toBe('complete');
    expect(book.read().searched).toBeUndefined();
    const home = {
      page: '/',
      url: '/__preview/render?path=%2F',
      headers: { 'content-type': 'application/json' },
      body: '{"documents":{},"media":{},"probe":true,"shows":true}',
      alone: true,
    };
    expect(book.next()).toStrictEqual(home);
    expect(book.next()).toStrictEqual(home);
    // What the marker render shows of a document the page did not read does not count.
    book.done(reply({ shows: ['quote/a', 'logo/elsewhere', 5] }));
    // `/pier` read only documents that have a page by now.
    expect(book.next()?.page).toBe('/list');
    book.done(reply({ shows: [] }));
    // `logo/b` and `logo/c` are on no page yet, and `/last` read neither.
    expect(book.next()).toBeUndefined();
    expect(book.read().searched).toBe(true);
    expect(samplesOf(book)).toStrictEqual([
      {
        path: '/',
        named: [],
        read: ['quote/a', 'logo/b'],
        shows: ['quote/a'],
      },
      { path: '/pier', named: [], read: ['quote/a', 'note/own'] },
      { path: '/list', named: [], read: ['logo/c'], shows: [] },
      { path: '/last', named: [], read: ['quote/a'] },
    ]);
    // A later answer changes nothing.
    book.done(reply({ shows: ['logo/c'] }));
    expect(samplesOf(book)[2]?.shows).toStrictEqual([]);
  });

  it.each([
    ['no answer', undefined],
    ['a failed marker render', reply('Page render failed', 500)],
    ['an answer without the field', reply({ html: '' })],
  ])('compares the values after %s', (_name, answer) => {
    const { book } = rendered({
      '/': { read: ['quote/a'] },
      '/pier': { read: ['quote/b'] },
    });
    book.done(answer);
    expect(book.next()?.page).toBe('/');
    expect(body(book)).toStrictEqual({ ...bare, shows: true });
    expect(book.next()?.alone).toBe(true);
    book.done(reply({ shows: ['quote/a'] }));
    // The next page is tried with markers again.
    expect(body(book)).toStrictEqual({ ...bare, probe: true, shows: true });
    expect(samplesOf(book)[0]?.shows).toStrictEqual(['quote/a']);
  });

  it.each([
    ['both show', ['quote/c', 'quote/a'], ['quote/a', 'quote/b', 'quote/c']],
    ['only the markers show', undefined, ['quote/b', 'quote/c']],
  ])(
    'compares the values too after a render that ran out of markers: %s',
    (_name, byValue, shows) => {
      const { book } = rendered({
        '/': { read: ['quote/a', 'quote/b', 'quote/c', 'quote/d'] },
        '/pier': { read: ['quote/d'] },
      });
      book.done(
        reply({
          shows: ['quote/c', 'quote/b', 'quote/elsewhere'],
          probe: { capped: true },
        }),
      );
      expect(book.next()?.page).toBe('/');
      expect(body(book)).toStrictEqual({ ...bare, shows: true });
      book.done(byValue === undefined ? undefined : reply({ shows: byValue }));
      expect(samplesOf(book)[0]?.shows).toStrictEqual(shows);
      expect(book.next()?.page).toBe('/pier');
      expect(body(book).probe).toBe(true);
    },
  );

  it('compares the values too after a render that left out a field of a document still looked for', () => {
    const { book } = rendered({ '/': { read: ['quote/a', 'quote/b'] } });
    book.done(
      reply({
        shows: ['quote/b'],
        probe: { capped: false, skipped: { 'quote/a': [['title']] } },
      }),
    );
    expect(body(book)).toStrictEqual({
      ...bare,
      shows: true,
      only: { 'quote/a': [['title']] },
    });
    book.done(reply({ shows: ['quote/a'] }));
    expect(samplesOf(book)[0]).toStrictEqual({
      path: '/',
      named: [],
      read: ['quote/a', 'quote/b'],
      shows: ['quote/a', 'quote/b'],
    });
    expect(book.read().searched).toBe(true);
  });

  it('asks only for the left out fields of documents the page read and no page shows', () => {
    const { book } = rendered({
      '/': { read: ['quote/a', 'quote/b', 'quote/c'] },
      '/pier': { read: ['quote/c'] },
    });
    const skipped = {
      'quote/a': [['title']],
      'quote/b': [['title'], ['list', 0]],
      'quote/elsewhere': [['title']],
    };
    book.done(reply({ shows: ['quote/a'], probe: { capped: false, skipped } }));
    expect(body(book).only).toStrictEqual({
      'quote/b': [['title'], ['list', 0]],
    });
    book.done(reply({ shows: [] }));
    // The next page starts again with its markers.
    expect(book.next()?.page).toBe('/pier');
    expect(body(book)).toStrictEqual({ ...bare, probe: true, shows: true });
  });

  it('compares every value after a render that ran out of markers, whatever it left out', () => {
    const { book } = rendered({ '/': { read: ['quote/a'] } });
    const skipped = { 'quote/a': [['title']] };
    book.done(reply({ shows: [], probe: { capped: true, skipped } }));
    expect(body(book)).toStrictEqual({ ...bare, shows: true });
  });

  it.each([
    ['ran out of markers', { capped: true }],
    [
      'left a field out',
      { capped: false, skipped: { 'quote/a': [['title']] } },
    ],
  ])(
    'flags a page whose marker render %s and whose values could not be compared',
    (_name, probe) => {
      const { book } = rendered({
        '/': { read: ['quote/a'] },
        '/pier': { read: ['quote/a'] },
      });
      book.done(reply({ shows: [], probe }));
      book.done(reply('Page render failed', 500));
      expect(samplesOf(book)[0]).toStrictEqual({
        path: '/',
        named: [],
        read: ['quote/a'],
        shows: [],
        partial: true,
      });
      book.done(reply({ shows: [], probe }));
      book.done(reply({ shows: [] }));
      expect(samplesOf(book)[1]).toStrictEqual({
        path: '/pier',
        named: [],
        read: ['quote/a'],
        shows: [],
      });
    },
  );

  it.each([
    { capped: false },
    // Left out: a field of a document the render shows all the same, and of one the page did not read.
    { capped: false, skipped: { 'quote/a': [['n']], 'quote/z': [['n']] } },
    undefined,
    null,
  ])('compares no values after a marker render whose probe is %j', (probe) => {
    const { book } = rendered({ '/': { read: ['quote/a'] } });
    book.done(reply({ shows: ['quote/a'], probe }));
    expect(book.next()).toBeUndefined();
    expect(book.read().searched).toBe(true);
  });

  it('leaves a page both renders of which fail without the field, and goes on', () => {
    const { book } = rendered({
      '/': { read: ['quote/a'] },
      '/pier': { read: ['quote/a'] },
    });
    book.done(undefined);
    book.done(undefined);
    expect(book.next()?.page).toBe('/pier');
    expect(body(book).probe).toBe(true);
    book.done(reply({ shows: ['quote/a'] }));
    expect(samplesOf(book)[0]).toStrictEqual({
      path: '/',
      named: [],
      read: ['quote/a'],
    });
    expect(book.read().searched).toBe(true);
  });

  it('has nothing to look for when every document has a page, or a render gave none', () => {
    const { book } = rendered({
      '/': { read: ['note/own'] },
      '/pier': { own: 'note/own' },
    });
    expect(book.next()).toBeUndefined();
    expect(book.read().searched).toBe(true);
    expect(samplesOf(book)).toStrictEqual([
      { path: '/', named: [], read: ['note/own'] },
      { path: '/pier', named: [] },
    ]);
  });

  it('sends the marker renders the names the listings read whole', () => {
    const book = createAddressBook([route('/')]);
    book.done(
      reply({
        addresses: [{ path: '/', render: false }],
        collections: ['quote'],
      }),
    );
    book.done(reply({ named: [], documents: ['quote/a'] }));
    expect(body(book).kept).toStrictEqual(['quote']);
  });

  it('looks for a document a parameter alone gave to a page another has by its props', () => {
    const book = createAddressBook([route('/'), route('/[slug]')]);
    book.done(reply({ addresses: [{ path: '/', render: false }] }));
    book.done(
      reply({
        addresses: [
          {
            path: '/x',
            own: { document: 'tag/x', rule: 'param' },
            render: false,
          },
          {
            path: '/y',
            own: { document: 'tag/x', rule: 'props' },
            render: false,
          },
        ],
      }),
    );
    for (let page = 0; page < 3; page++) {
      book.done(reply({ named: [], documents: ['tag/x'] }));
    }
    expect(book.next()).toBeUndefined();
    expect(book.read().searched).toBe(true);
  });

  it('says it has not searched while it lists, and nothing on a node with no room', () => {
    expect(createAddressBook([route('/')]).read().searched).toBeUndefined();
    expect(
      createAddressBook([route('/')], '/', false).read().searched,
    ).toBeUndefined();
  });
});

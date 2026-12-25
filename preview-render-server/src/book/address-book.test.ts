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

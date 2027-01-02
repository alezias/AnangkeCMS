import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { documentPageAnswerSchema, pageKindsAnswerSchema } from 'cms-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  bundleFolder,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { pngWithHeader } from '../../test/helpers/png.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import { GitError } from '../git/exec.ts';
import type { Repo } from '../git/ops.ts';
import type { AddressBook, AddressBooks } from '../preview/address-book.ts';
import { PreviewUnavailableError } from '../preview/client.ts';
import type { AppDeps } from './app.ts';

const BUNDLE_ID = 'club-1';

const collection = (name: string, properties = {}) => ({
  loader: { kind: 'glob', pattern: '**/*.md', base: `src/content/${name}` },
  schema: { type: 'object', properties },
});
const document = (key: string) => ({
  key,
  file: `src/content/${key}.md`,
  format: 'md',
  buildTime: false,
  revision: 'r',
});
const route = (pattern: string, more = {}) => ({
  pattern,
  component: pattern,
  type: 'page',
  dynamic: pattern.includes('['),
  params: [],
  restParams: [],
  hasStaticPaths: false,
  ...more,
});

/** The bundle of a rowing club under a base. `onDemand`: one of its routes is rendered on demand. */
const clubBundle = ({ withSettings = true, onDemand = true } = {}) =>
  bundleFolder({
    'bundle.json': JSON.stringify({
      bundleId: BUNDLE_ID,
      siteCommit: null,
      protocolVersion: 5,
      schemaVersion: 2,
      astroVersion: '7.4.0',
      builtAt: '2026-01-01T00:00:00.000Z',
      base: '/club',
    }),
    'schema.json': JSON.stringify({
      notes: collection('notes', {
        by: { type: 'string', cms: 'reference', collection: 'people' },
      }),
      people: collection('people', {
        photo: { type: 'string', cms: 'image' },
      }),
      events: collection('events'),
      boats: collection('boats'),
      docks: collection('docks'),
      pages: collection('pages'),
    }),
    'documents.json': JSON.stringify(
      [
        'notes/one',
        'people/bo',
        'events/regatta',
        'boats/four',
        'docks/north',
        'pages/about',
      ].map(document),
    ),
    'routes.json': JSON.stringify([
      route('/'),
      route('/events/[id]', { hasStaticPaths: !onDemand }),
      // Fixed, so the book lists it however it is rendered.
      route('/contact'),
      route('/__inner/[id]'),
      route('/_server-islands/[name]'),
      route('/boats/[id]', { hasStaticPaths: true }),
      route('/docks/[id]', { type: 'endpoint' }),
    ]),
    ...(withSettings
      ? {
          'settings.json': JSON.stringify({
            settings: {
              collections: { boats: { permalink: '/boats/{id}' } },
              pages: { '/our-club': 'pages/about' },
            },
            warnings: [],
          }),
        }
      : {}),
  });

const book = (more: Partial<AddressBook> = {}): AddressBook => ({
  state: 'complete',
  addresses: [
    { path: '/club', route: '/' },
    { path: '/club/our-club', route: '/our-club' },
    { path: '/club/n/one', route: '/n/[slug]', own: { document: 'notes/one' } },
  ],
  routes: [],
  failed: [],
  searched: true,
  ...more,
});
const booksOf = (now: AddressBook, bundleId = BUNDLE_ID): AddressBooks => ({
  read: async () => ({
    now: { bundleId, book: now },
    complete: now,
    searched: now,
  }),
});

let site: string;
beforeEach(async () => {
  site = await makeTestRoot();
  const file = join(site, 'src/content/notes/one.md');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, '---\nby: bo\n---\nOut on the river\n');
});
afterEach(async () => {
  await removeTestRoot(site);
  await removeBundleFolders();
});

async function get(
  query: string,
  more: {
    books?: AddressBooks;
    bundle?: string;
    repo?: Repo;
    collections?: CmsConfig['collections'];
  } = {},
) {
  const { books = booksOf(book()), bundle, ...rest } = more;
  const app = createTestApp({
    ...fakeAppDeps(),
    bundle: createBundleStore(
      directoryBundleSource(bundle ?? (await clubBundle())),
    ),
    workingCopy: site,
    addressBooks: books,
    ...rest,
  });
  const response = await app.request(`/api/documents/page${query}`);
  return { status: response.status, response };
}

async function pageOf(key: string, more?: Parameters<typeof get>[1]) {
  const { status, response } = await get(
    `?key=${encodeURIComponent(key)}`,
    more,
  );
  expect(status).toBe(200);
  const body: unknown = await response.json();
  expect(documentPageAnswerSchema.parse(body)).toStrictEqual(body);
  return body;
}

/** A repo whose only answer is the changed paths. */
function repoOf(changedPaths: Repo['changedPaths']): Repo {
  const unused = () => Promise.reject(new Error('not used by a read'));
  return {
    warmAt: () => Promise.resolve(),
    changedPaths,
    committedFiles: async () => new Set<string>(),
    mergeBase: async () => 'base',
    showAtBytes: async () => null,
    askedSince: async () => new Map(),
    overwrittenSince: async () => new Map(),
    revParse: unused,
    fetchOrigin: unused,
    changesetReader: unused,
    locked: unused,
    showAt: unused,
  };
}

describe('GET /api/documents/page', () => {
  it('answers the page without the base: of the settings file, of the book, and of a document that refers to it', async () => {
    expect(await pageOf('pages/about')).toStrictEqual({
      state: 'page',
      path: '/our-club',
      own: true,
    });
    expect(await pageOf('notes/one')).toStrictEqual({
      state: 'page',
      path: '/n/one',
      own: true,
    });
    expect(await pageOf('people/bo')).toStrictEqual({
      state: 'page',
      path: '/n/one',
    });
  });

  it('reads the permalinks of the config and of the settings file, and trusts one only for a route on demand', async () => {
    const collections = {
      events: { permalink: '/events/{id}' },
      docks: { permalink: '/docks/{id}' },
    };
    expect(await pageOf('events/regatta', { collections })).toStrictEqual({
      state: 'page',
      path: '/events/regatta',
      own: true,
    });
    // An endpoint, a route that lists its pages, and a route that is not of the site are none.
    const bundle = await clubBundle({ onDemand: false });
    expect(await pageOf('docks/north', { bundle, collections })).toStrictEqual({
      state: 'none',
    });
    expect(await pageOf('boats/four', { bundle })).toStrictEqual({
      state: 'none',
    });
    expect(
      await pageOf('events/regatta', {
        bundle,
        collections: { events: { permalink: '/__inner/{id}' } },
      }),
    ).toStrictEqual({ state: 'none' });
    expect(
      await pageOf('boats/four', {
        books: booksOf(book({ state: 'building', searched: undefined })),
      }),
    ).toStrictEqual({ state: 'page', path: '/boats/four', own: true });
  });

  it('answers what is known when there is no page', async () => {
    expect(
      await pageOf('docks/north', {
        bundle: await clubBundle({ onDemand: false }),
      }),
    ).toStrictEqual({ state: 'none' });
    // The book does not list the pages of the route rendered on demand.
    expect(await pageOf('docks/north')).toStrictEqual({ state: 'unknown' });
    expect(
      await pageOf('docks/north', { books: booksOf(book(), 'club-0') }),
    ).toStrictEqual({ state: 'pending' });
    expect(
      await pageOf('docks/north', {
        books: booksOf(book({ state: 'unavailable' })),
      }),
    ).toStrictEqual({ state: 'unknown' });
  });

  it('works for a bundle with no settings file', async () => {
    const bundle = await clubBundle({
      withSettings: false,
      onDemand: false,
    });
    expect(await pageOf('pages/about', { bundle })).toStrictEqual({
      state: 'none',
    });
  });

  it.each(['', '?key='])('answers 400 without a key (%s)', async (query) => {
    const { status, response } = await get(query);
    expect(status).toBe(400);
    expect(await response.json()).toStrictEqual({
      error: 'missing-query',
      message: 'Give a document key.',
    });
  });

  it('answers 404 for a document that is not there, and does not ask the node', async () => {
    const read = vi.fn<AddressBooks['read']>();
    const { status, response } = await get('?key=notes%2Fnobody', {
      books: { read },
    });
    expect(status).toBe(404);
    expect(await response.json()).toStrictEqual({
      error: 'unknown-document',
      message: 'The bundle has no document "notes/nobody".',
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('answers 500 changes-unavailable when git cannot list the changes, and lets another error through', async () => {
    const failing = (error: Error) =>
      get('?key=notes%2Fone', { repo: repoOf(() => Promise.reject(error)) });
    const git = await failing(new GitError('failed', 'git broke'));
    expect(git.status).toBe(500);
    expect(await git.response.json()).toStrictEqual({
      error: 'changes-unavailable',
      message: 'git broke',
    });
    const other = await failing(new Error('not from git'));
    expect(other.status).toBe(500);
    expect(await other.response.text()).toBe('Internal Server Error');
  });

  it('answers 503 when no bundle is in place', async () => {
    const bundle = await bundleFolder({ 'bundle.json': null });
    const { status, response } = await get('?key=notes%2Fone', { bundle });
    expect(status).toBe(503);
    expect(await response.json()).toStrictEqual({ error: 'no-bundle' });
  });

  it('is not there without the address books', async () => {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(await clubBundle())),
      workingCopy: site,
    });
    const response = await app.request('/api/documents/page?key=notes%2Fone');
    expect(await response.json()).toStrictEqual({ error: 'not_found' });
  });
});

describe('GET /api/documents/page-kinds', () => {
  async function kinds(books: AddressBooks) {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(await clubBundle())),
      workingCopy: site,
      addressBooks: books,
    });
    const response = await app.request('/api/documents/page-kinds');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(pageKindsAnswerSchema.parse(body)).toStrictEqual(body);
    return body;
  }

  it('names once each collection with an entry that has its own page', async () => {
    const own = (path: string, document: string, rule = 'props') => ({
      path,
      route: '/x/[id]',
      own: { document, rule },
    });
    const listed = book({
      addresses: [
        { path: '/club', route: '/' },
        own('/club/n/one', 'notes/one'),
        // The settings file also names one of them; the other rule counts.
        own('/club/our-n', 'notes/one', 'pages'),
        // Only the settings file names this one.
        own('/club/about', 'pages/about', 'pages'),
        own('/club/n/two', 'notes/two'),
        own('/club/crew/bo', 'people/bo'),
      ],
    });
    expect(await kinds(booksOf(listed))).toStrictEqual({
      collections: ['notes', 'people'],
    });
  });

  const answering = (now: AddressBook | undefined): AddressBooks => ({
    read: async () => ({
      now: now === undefined ? undefined : { bundleId: BUNDLE_ID, book: now },
      complete: undefined,
      searched: undefined,
    }),
  });
  const empty = { addresses: [] };

  it.each([
    ['the node gives no answer', undefined],
    ['its book is being built', book({ ...empty, state: 'building' })],
  ])('says it is still finding out while %s', async (_case, now) => {
    expect(await kinds(answering(now))).toStrictEqual({
      collections: [],
      pending: true,
    });
  });

  it('names what the last book holds while the next one is built', async () => {
    const last = book({
      addresses: [
        {
          path: '/club/n/one',
          route: '/n/[slug]',
          own: { document: 'notes/one' },
        },
      ],
    });
    const books: AddressBooks = {
      read: async () => ({
        now: { bundleId: BUNDLE_ID, book: book({ state: 'building' }) },
        complete: last,
        searched: last,
      }),
    };
    expect(await kinds(books)).toStrictEqual({
      collections: ['notes'],
      pending: true,
    });
  });

  it('does not wait for a node that builds no book', async () => {
    const none = book({ ...empty, state: 'unavailable' });
    expect(await kinds(answering(none))).toStrictEqual({ collections: [] });
  });
});

describe('POST /api/documents/page-address', () => {
  type ShownAt = NonNullable<AppDeps['shownAt']>;
  const value = { data: { title: 'Ana' }, body: '' };

  async function ask(shownAt: ShownAt, body: string) {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(await clubBundle())),
      workingCopy: site,
      addressBooks: booksOf(book()),
      shownAt,
      overlay: { mediaFolder: 'src/assets' },
    });
    return app.request('/api/documents/page-address', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
  }

  async function answerOf(shownAt: ShownAt) {
    const response = await ask(
      shownAt,
      JSON.stringify({ key: 'people/ana', value }),
    );
    expect(response.status).toBe(200);
    return response.json();
  }

  it('sends the draft to the node, and answers its own address without the base', async () => {
    const shownAt = vi.fn<ShownAt>(async () => ({
      addresses: [
        { path: '/club/crew/bo', own: { document: 'people/bo' } },
        { path: '/club/crew/ana', own: { document: 'people/ana' } },
      ],
    }));
    expect(await answerOf(shownAt)).toStrictEqual({ path: '/crew/ana' });
    expect(shownAt).toHaveBeenCalledWith(
      { 'people/ana': value },
      {},
      undefined,
    );
  });

  it("answers the fields of this draft that the site refuses, and no other document's", async () => {
    const errors = [
      {
        key: 'people/ana',
        path: ['data', 'name'],
        message: 'no',
        kind: 'invalid' as const,
      },
      {
        key: 'people/bo',
        path: ['data', 'title'],
        message: 'no',
        kind: 'invalid' as const,
      },
    ];
    expect(await answerOf(async () => ({ errors }))).toStrictEqual({
      errors: [['data', 'name']],
    });
  });

  it('answers nothing for a draft that no page shows', async () => {
    expect(await answerOf(async () => ({ addresses: [] }))).toStrictEqual({});
  });

  it('fails with 503 while the node cannot be asked, so that the editor asks again', async () => {
    const down = async () => {
      throw new PreviewUnavailableError('down');
    };
    const response = await ask(
      down,
      JSON.stringify({ key: 'people/ana', value }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toStrictEqual({
      error: 'preview-unavailable',
      message: 'down',
    });
  });

  it('sends the node the source image a new draft names from the file it will have', async () => {
    await mkdir(join(site, 'src/assets'), { recursive: true });
    await writeFile(join(site, 'src/assets/ana.png'), pngWithHeader(4, 3));
    const shownAt = vi.fn<ShownAt>(async () => ({ addresses: [] }));
    const draft = { data: { photo: '../../assets/ana.png' }, body: '' };
    const response = await ask(
      shownAt,
      JSON.stringify({ key: 'people/ana', value: draft }),
    );
    expect(response.status).toBe(200);
    expect(shownAt).toHaveBeenCalledWith(
      { 'people/ana': draft },
      {
        'src/assets/ana.png': {
          url: expect.stringMatching(
            /^http:\/\/cms\.localhost:4400\/media\/source\/[0-9a-f]+\?path=src%2Fassets%2Fana\.png$/,
          ) as string,
          width: 4,
          height: 3,
          format: 'png',
        },
      },
      undefined,
    );
  });

  it('tells the node the file of a new document that has an unusual one', async () => {
    const shownAt = vi.fn<ShownAt>(async () => ({ addresses: [] }));
    const file = 'src/content/people/zed/index.md';
    const response = await ask(
      shownAt,
      JSON.stringify({ key: 'people/zed', value, file }),
    );
    expect(response.status).toBe(200);
    expect(shownAt).toHaveBeenCalledWith(
      { 'people/zed': value },
      {},
      {
        'people/zed': file,
      },
    );
  });

  it('tells the node no file of a document the build has, whatever the editor names', async () => {
    const shownAt = vi.fn<ShownAt>(async () => ({ addresses: [] }));
    const response = await ask(
      shownAt,
      JSON.stringify({
        key: 'people/bo',
        value,
        file: 'src/content/people/bo/index.md',
      }),
    );
    expect(response.status).toBe(200);
    expect(shownAt).toHaveBeenCalledWith({ 'people/bo': value }, {}, undefined);
  });

  it.each(['{', '{"key":"","value":{}}', '{"key":"people/ana","value":1}'])(
    'refuses the body %s',
    async (body) => {
      const shownAt = vi.fn<ShownAt>();
      expect((await ask(shownAt, body)).status).toBe(400);
      expect(shownAt).not.toHaveBeenCalled();
    },
  );
});

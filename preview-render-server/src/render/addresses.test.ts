// The address book over small sites, as their pages come: the worker's handlers, the content API and the page
// matching are the real ones, and the book gets their answers as it would from a worker.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAddressBook } from '../book/address-book.ts';
import type { RouteRecord } from '../manifest/types.ts';
import { createContentApi } from '../overlay/content-api.ts';
import { currentOverlay } from '../overlay/context.ts';
import { DraftError } from '../overlay/errors.ts';
import { PROBE_TOKEN_CAP } from '../overlay/probe.ts';
import { type AddressDeps, handleAddresses } from './addresses.ts';
import { handleRender } from './handlers.ts';
import { declaredPagesOf } from './own-document.ts';
import { type PageModule, renderPage } from './render-page.ts';

type Loose = any;
type Api = ReturnType<typeof createContentApi>;

interface Route {
  paths?: (api: Api, paginate: Loose) => Promise<Loose[]>;
  render?: (
    api: Api,
    params: Record<string, string | undefined>,
    props: Loose,
  ) => Promise<unknown>;
}

interface Site {
  /** Collection name to entry ids. */
  content: Record<string, string[]>;
  /** Pattern to page. */
  routes: Record<string, Route>;
  base?: string;
  /** Each entry is a Markdown file with a body. */
  bodies?: boolean;
  /** The settings file's `pages`. */
  pages?: Record<string, string>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

function siteOf({
  content,
  routes,
  base = '/',
  bodies = false,
  pages = {},
}: Site) {
  const rules = { base, trailingSlash: 'ignore' as const };
  const entriesOf = (collection: string) =>
    (Object.hasOwn(content, collection) ? content[collection]! : []).map(
      (id) => ({
        collection,
        id,
        data: { title: id },
        ...(bodies ? { body: 'Text', filePath: `${id}.md` } : {}),
      }),
    );
  const api = createContentApi({
    real: {
      getCollection: async (collection, filter) =>
        entriesOf(collection).filter((entry) => filter?.(entry) ?? true),
      getEntry: async (...args: Loose[]) => {
        const [collection, id] =
          typeof args[0] === 'string' ? args : [args[0].collection, args[0].id];
        return entriesOf(collection).find((entry) => entry.id === id);
      },
      render: async () => undefined,
    },
    collections: undefined,
    images: {},
    hooks: {} as never,
    emptyContent: () => undefined,
  });
  const records: RouteRecord[] = Object.entries(routes).map(
    ([pattern, route]) => {
      const params = [...pattern.matchAll(/\[(?:\.\.\.)?(\w+)\]/g)].map(
        (match) => match[1]!,
      );
      return {
        pattern,
        component: pattern,
        type: 'page',
        dynamic: params.length > 0,
        params,
        restParams: [],
        hasStaticPaths: route.paths !== undefined,
      };
    },
  );
  const loadPage = (record: RouteRecord): Promise<PageModule> => {
    const { paths } = routes[record.pattern]!;
    return Promise.resolve({
      default: record.pattern,
      ...(paths
        ? { getStaticPaths: ({ paginate }) => paths(api, paginate) }
        : {}),
    });
  };
  const built = Object.entries(content).flatMap(([collection, ids]) =>
    ids.map((id) => ({
      key: `${collection}/${id}`,
      format: 'md' as const,
      buildTime: false,
      revision: 'r',
    })),
  );
  const deps: AddressDeps = {
    site: () => ({ routes: records, rules, loadPage }),
    renderPage: (url, kept) =>
      renderPage(
        {
          routes: records,
          rules,
          loadPage,
          renderToString: async (pattern, options) => {
            await routes[pattern as string]!.render?.(
              api,
              options.params,
              options.props,
            );
            return '<html></html>';
          },
        },
        url,
        kept,
      ),
    validate: async () => [],
    builtDocuments: () => built,
    declaredPages: () =>
      declaredPagesOf({ settings: { version: 1, pages }, warnings: [] }),
    probeSetup: () => ({}),
  };
  const post = (url: string, body: string) =>
    new Request(`http://x${url}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });

  return {
    deps,
    records,
    /** POST /__preview/render of a path, with these probe options and kept names. */
    async render(path: string, probe?: true, kept?: string[]) {
      const response = await handleRender(
        post(
          `/__preview/render?path=${encodeURIComponent(path)}`,
          JSON.stringify({
            documents: {},
            ...(probe ? { probe } : {}),
            ...(kept ? { kept } : {}),
          }),
        ),
        deps,
      );
      return (await response.json()) as Loose;
    },
    /** POST /__preview/addresses with these drafts, or for one route. */
    async ask(documents: Record<string, unknown> = {}, route?: string) {
      const query =
        route === undefined ? '' : `?route=${encodeURIComponent(route)}`;
      const response = await handleAddresses(
        post(`/__preview/addresses${query}`, JSON.stringify({ documents })),
        deps,
      );
      const text = await response.text();
      return {
        status: response.status,
        body: response.headers
          .get('content-type')
          ?.startsWith('application/json')
          ? (JSON.parse(text) as Loose)
          : text,
      };
    },
    /** The book after every job, and the URLs of the jobs. */
    async book() {
      const book = createAddressBook(records, base);
      const jobs: string[] = [];
      for (let job = book.next(); job; job = book.next()) {
        jobs.push(job.url);
        const request = post(job.url, job.body);
        const response = job.url.startsWith('/__preview/addresses')
          ? await handleAddresses(request, deps)
          : await handleRender(request, deps);
        book.done({
          status: response.status,
          headers: {},
          body: new Uint8Array(await response.arrayBuffer()),
        });
      }
      return { ...book.read(), jobs };
    },
  };
}

/** getStaticPaths that passes each entry of a collection as `post`, at its id. */
const postPaths =
  (collection: string, under: Record<string, string> = {}) =>
  async (api: Api) =>
    (await api.getCollection(collection)).map((post) => ({
      params: { ...under, slug: post.id },
      props: { post },
    }));

/** getStaticPaths that passes only the params of a collection's entries. */
const idPaths = (collection: string) => async (api: Api) =>
  (await api.getCollection(collection)).map(({ id }) => ({
    params: { slug: id },
  }));

const byName =
  (...refs: [string, string][]) =>
  async (api: Api) => {
    for (const [collection, id] of refs) await api.getEntry(collection, id);
  };

const readsBySlug =
  (collection: string) =>
  (api: Api, params: Record<string, string | undefined>) =>
    api.getEntry(collection, params.slug!);

const renders = (jobs: string[]) =>
  jobs.flatMap((url) => {
    const [route, path] = url.split('?path=');
    return route === '/__preview/render' ? [decodeURIComponent(path!)] : [];
  });

describe('the address book of the shapes of a site', () => {
  it('lists the entry of the props without rendering for it', async () => {
    const site = siteOf({
      content: { blog: ['a', 'b', 'c', 'd', 'e'] },
      routes: { '/blog/[slug]': { paths: postPaths('blog') } },
    });
    const book = await site.book();
    expect(book.state).toBe('complete');
    expect(book.addresses).toStrictEqual(
      ['a', 'b', 'c', 'd', 'e'].map((id) => ({
        path: `/blog/${id}`,
        own: { document: `blog/${id}`, rule: 'props' },
        route: '/blog/[slug]',
      })),
    );
    // Only the samples are rendered: the first, the middle and the last.
    expect(renders(book.jobs)).toStrictEqual(['/blog/a', '/blog/c', '/blog/e']);
  });

  it('renders each address of a site that passes only params, and finds the entry read by name', async () => {
    const site = siteOf({
      content: { products: ['a', 'b', 'c', 'd'], authors: ['jo'] },
      routes: {
        '/p/[slug]': {
          paths: idPaths('products'),
          render: async (api, params) => {
            await readsBySlug('products')(api, params);
            await api.getEntry('authors', 'jo');
          },
        },
      },
    });
    const book = await site.book();
    expect(book.addresses.map(({ own }) => own)).toStrictEqual(
      ['a', 'b', 'c', 'd'].map((id) => ({
        document: `products/${id}`,
        rule: 'read',
      })),
    );
    // The author has no page, so each sample is rendered again with markers; the fake site draws nothing.
    expect(renders(book.jobs)).toStrictEqual(
      ['a', 'b', 'c', 'd', 'a', 'b', 'd'].map((id) => `/p/${id}`),
    );
    expect(book.routes).toStrictEqual([
      {
        route: '/p/[slug]',
        pages: 4,
        samples: ['a', 'b', 'd'].map((id) => ({
          path: `/p/${id}`,
          named: ['authors/jo', `products/${id}`],
          // What getStaticPaths read counts as read too.
          read: [
            'authors/jo',
            ...['a', 'b', 'c', 'd'].map((x) => `products/${x}`),
          ],
          shows: [],
        })),
      },
    ]);
  });

  /** A site that keeps its posts in a variable of a module, and passes no entry in the props. */
  const cachedPosts = (): Site['routes'] => {
    let posts: Promise<{ id: string }[]> | undefined;
    const load = (api: Api) => {
      posts ??= api.getCollection('post');
      return posts;
    };
    return {
      '/[slug]': {
        paths: async (api) =>
          (await load(api)).map(({ id }) => ({ params: { slug: id } })),
      },
    };
  };

  it('finds the posts of a site that reads them once, with what an earlier getStaticPaths read', async () => {
    const site = siteOf({
      content: { post: ['a', 'b'] },
      routes: cachedPosts(),
    });
    const book = await site.book();
    expect(book.addresses.map(({ own }) => own)).toStrictEqual(
      ['a', 'b'].map((id) => ({ document: `post/${id}`, rule: 'param' })),
    );
  });

  it('finds a later post of a worker that never listed only when the names are sent', async () => {
    const site = siteOf({
      content: { post: ['a', 'b'] },
      routes: cachedPosts(),
    });
    // The first page reads the posts, and the site keeps them.
    expect((await site.render('/a')).own).toStrictEqual({
      document: 'post/a',
      rule: 'param',
    });
    expect((await site.render('/b')).own).toBeUndefined();
    expect((await site.render('/b', undefined, ['post'])).own).toStrictEqual({
      document: 'post/b',
      rule: 'param',
    });
  });

  it('gives a page the same document before and after another page was rendered, and after new drafts were placed', async () => {
    const site = siteOf({
      content: { post: ['en'] },
      routes: {
        '/blog/[slug]': { paths: idPaths('post') },
        '/[lang]': {
          paths: async () => [
            { params: { lang: 'en' } },
            { params: { lang: 'es' } },
          ],
        },
      },
    });
    expect((await site.render('/en')).own).toBeUndefined();
    expect((await site.render('/blog/en')).own).toStrictEqual({
      document: 'post/en',
      rule: 'param',
    });
    await site.ask({ 'post/en': { title: 'Draft' } });
    expect((await site.render('/en')).own).toBeUndefined();
  });

  it.each([
    ['one collection has an entry for every address', ['en', 'es'], true],
    ['the collection lacks one of the addresses', ['en'], false],
  ])('takes what a listing read for a route when %s', async (_, ids, found) => {
    const site = siteOf({
      content: { post: ids },
      routes: {
        '/blog/[slug]': { paths: idPaths('post') },
        '/[lang]': {
          paths: async () => [
            { params: { lang: 'en' } },
            { params: { lang: 'es' } },
          ],
        },
      },
    });
    const listed = await site.ask({}, '/blog/[slug]');
    expect(listed.body.collections).toStrictEqual(['post']);
    expect(
      (await site.render('/en', undefined, listed.body.collections)).own,
    ).toStrictEqual(found ? { document: 'post/en', rule: 'param' } : undefined);
  });

  it.each([
    ['reads nothing', [], { document: 'post/a', rule: 'param' }],
    ['reads a collection of its own', ['tag'], undefined],
    ['is missing', undefined, undefined],
  ])(
    'uses the names sent only for a page whose getStaticPaths reads nothing: it %s',
    async (_, reads, own) => {
      const site = siteOf({
        content: { post: ['a', 'b'], tag: ['x'] },
        routes: {
          '/posts/[slug]': { paths: idPaths('post') },
          '/[slug]': reads
            ? {
                paths: async (api) => {
                  for (const name of reads) await api.getCollection(name);
                  return [{ params: { slug: 'a' } }, { params: { slug: 'b' } }];
                },
              }
            : {},
        },
      });
      expect((await site.render('/a', undefined, ['post'])).own).toStrictEqual(
        own,
      );
    },
  );

  it('marks the entry a page is about when its collection is past the cap of markers', async () => {
    const ids = Array.from(
      { length: PROBE_TOKEN_CAP + 2 },
      (_, i) => `post-${i}`,
    );
    const late = ids.at(-1)!;
    const site = siteOf({
      content: { blog: ids },
      routes: { '/blog/[slug]': { paths: postPaths('blog') } },
      bodies: true,
    });
    const { probe } = await site.render(`/blog/${late}`, true);
    const marked = new Set(
      Object.values<Loose>(probe.tokens).map((token) => token.document),
    );
    expect(probe.capped).toBe(true);
    expect(marked.has(`blog/${late}`)).toBe(true);
    expect(marked.has(`blog/post-${PROBE_TOKEN_CAP}`)).toBe(false);
  });

  it('keeps out of named every entry that getStaticPaths asked for by name', async () => {
    const site = siteOf({
      content: { blog: ['a', 'b'] },
      routes: {
        '/blog/[slug]': {
          paths: async (api) => {
            await byName(['blog', 'a'], ['blog', 'b'])(api);
            return [{ params: { slug: 'a' } }, { params: { slug: 'b' } }];
          },
        },
      },
    });
    const book = await site.book();
    expect(book.routes[0]!.samples).toStrictEqual([
      { path: '/blog/a', named: [], read: ['blog/a', 'blog/b'], shows: [] },
      { path: '/blog/b', named: [], read: ['blog/a', 'blog/b'], shows: [] },
    ]);
    expect(book.addresses.map(({ own }) => own)).toStrictEqual([
      undefined,
      undefined,
    ]);
  });

  it('lists a paginated list with no document of its own', async () => {
    const site = siteOf({
      content: { blog: ['1', '2', '3'] },
      routes: {
        '/list/[page]': {
          paths: async (api, paginate) =>
            paginate(await api.getCollection('blog'), { pageSize: 1 }),
        },
      },
    });
    const book = await site.book();
    expect(book.addresses).toStrictEqual(
      ['1', '2', '3'].map((page) => ({
        path: `/list/${page}`,
        route: '/list/[page]',
      })),
    );
  });

  it('lists the fixed pages, and not the dynamic pages rendered on demand or the error page', async () => {
    const site = siteOf({
      content: { parts: ['hero'] },
      routes: {
        '/': { render: byName(['parts', 'hero']) },
        '/about': {},
        '/search/[term]': {},
        '/404': {},
      },
      base: '/docs',
    });
    const book = await site.book();
    expect(book.addresses).toStrictEqual([
      { path: '/docs', route: '/' },
      { path: '/docs/about', route: '/about' },
    ]);
    expect(book.routes).toStrictEqual([
      {
        route: '/',
        pages: 1,
        samples: [
          {
            path: '/docs',
            named: ['parts/hero'],
            read: ['parts/hero'],
            shows: [],
          },
        ],
      },
      {
        route: '/about',
        pages: 1,
        samples: [{ path: '/docs/about', named: [], read: [] }],
      },
    ]);
  });

  it('gives an entry both addresses it is shown at', async () => {
    const site = siteOf({
      content: { blog: ['a'] },
      routes: {
        '/blog/[slug]': { paths: postPaths('blog') },
        '/archive/[slug]': { paths: postPaths('blog') },
      },
    });
    const book = await site.book();
    expect(book.addresses.map(({ path, own }) => [path, own])).toStrictEqual([
      ['/blog/a', { document: 'blog/a', rule: 'props' }],
      ['/archive/a', { document: 'blog/a', rule: 'props' }],
    ]);
  });

  it('gives a page in a language without a translation the entry it falls back to', async () => {
    const site = siteOf({
      content: { docs: ['en/a'] },
      routes: {
        '/[lang]/[slug]': {
          paths: async (api) => {
            const [post] = await api.getCollection('docs');
            return ['en', 'fr'].map((lang) => ({
              params: { lang, slug: 'a' },
              props: { post },
            }));
          },
        },
      },
    });
    const book = await site.book();
    expect(book.addresses.map(({ path, own }) => [path, own])).toStrictEqual([
      ['/en/a', { document: 'docs/en/a', rule: 'props' }],
      ['/fr/a', { document: 'docs/en/a', rule: 'props' }],
    ]);
  });

  it('finds by the param an entry that only getStaticPaths lists', async () => {
    const site = siteOf({
      content: { tags: ['css'] },
      routes: { '/tags/[slug]': { paths: idPaths('tags') } },
    });
    const book = await site.book();
    expect(book.addresses.map(({ own }) => own)).toStrictEqual([
      { document: 'tags/css', rule: 'param' },
    ]);
  });

  it.each([
    ['props', { paths: postPaths('tags') }],
    ['read', { paths: idPaths('tags'), render: readsBySlug('tags') }],
  ] as const)(
    'drops the param claim of a tag list when %s gives the tag another page',
    async (rule, topic) => {
      const site = siteOf({
        content: { tags: ['css'] },
        routes: {
          '/tags/[slug]': { paths: idPaths('tags') },
          '/topics/[slug]': topic,
        },
      });
      const book = await site.book();
      expect(book.addresses.map(({ path, own }) => [path, own])).toStrictEqual([
        ['/tags/css', undefined],
        ['/topics/css', { document: 'tags/css', rule }],
      ]);
      expect((await site.ask({ 'tags/new': {} })).body).toStrictEqual({
        addresses: [
          { path: '/topics/new', own: { document: 'tags/new', rule } },
        ],
      });
    },
  );

  it('gives a fixed page and an entry page the document the settings file names, over their own evidence', async () => {
    const site = siteOf({
      content: { pages: ['contact', 'about'], blog: ['a'] },
      routes: {
        '/contact': {},
        '/about-us': {},
        '/blog/[slug]': { paths: postPaths('blog') },
      },
      base: '/docs',
      pages: {
        '/contact/': 'pages/contact',
        '/about-us': 'pages/contact',
        '/blog/a': 'pages/about',
      },
    });
    const book = await site.book();
    expect(book.addresses.map(({ path, own }) => [path, own])).toStrictEqual([
      ['/docs/contact', { document: 'pages/contact', rule: 'pages' }],
      ['/docs/about-us', { document: 'pages/contact', rule: 'pages' }],
      ['/docs/blog/a', { document: 'pages/about', rule: 'pages' }],
    ]);
    expect((await site.ask({ 'pages/contact': {} })).body).toStrictEqual({
      addresses: [
        {
          path: '/docs/contact',
          own: { document: 'pages/contact', rule: 'pages' },
        },
        {
          path: '/docs/about-us',
          own: { document: 'pages/contact', rule: 'pages' },
        },
      ],
    });
  });

  it('answers the address the settings file gives a drafted data file', async () => {
    const site = siteOf({
      content: {},
      routes: { '/menu': {} },
      pages: { '/menu': 'data:src/menu.json' },
    });
    expect((await site.ask({ 'data:src/menu.json': {} })).body).toStrictEqual({
      addresses: [
        {
          path: '/menu',
          own: { document: 'data:src/menu.json', rule: 'pages' },
        },
      ],
    });
  });

  it('takes the entry of the address among several in the props, also rows of one file', async () => {
    const site = siteOf({
      content: { issues: ['1', '2', '3'], team: ['jane'] },
      routes: {
        '/issues/[slug]': {
          paths: async (api) => {
            const issues = await api.getCollection('issues');
            return issues.map((issue, index) => ({
              params: { slug: issue.id },
              props: {
                issue,
                older: issues[index - 1],
                newer: issues[index + 1],
              },
            }));
          },
        },
        '/team/[slug]': { paths: postPaths('team') },
      },
    });
    const book = await site.book();
    expect(book.addresses.map(({ own }) => own?.document)).toStrictEqual([
      'issues/1',
      'issues/2',
      'issues/3',
      'team/jane',
    ]);
  });

  it('has no document for an address whose props are the data alone and whose param is computed', async () => {
    const site = siteOf({
      content: { blog: ['a'] },
      routes: {
        '/blog/[slug]': {
          paths: async (api) =>
            (await api.getCollection('blog')).map((post) => ({
              params: { slug: `x-${post.id}` },
              props: post.data,
            })),
        },
      },
    });
    const book = await site.book();
    expect(book.addresses).toStrictEqual([
      { path: '/blog/x-a', route: '/blog/[slug]' },
    ]);
  });

  it('writes an address as a request does, and finds it again', async () => {
    const site = siteOf({
      content: { blog: ['una nota?', 'año #1'] },
      routes: {
        '/blog/[slug]': {
          paths: idPaths('blog'),
          render: readsBySlug('blog'),
        },
      },
    });
    const book = await site.book();
    expect(book.addresses.map(({ path, own }) => [path, own])).toStrictEqual([
      ['/blog/una%20nota%3F', { document: 'blog/una nota?', rule: 'read' }],
      ['/blog/a%C3%B1o%20%231', { document: 'blog/año #1', rule: 'read' }],
    ]);
  });

  it('lists a route under a base that a request escapes, with its own document only', async () => {
    const site = siteOf({
      content: { pages: ['home', 'about'] },
      routes: { '/': {}, '/about': {}, '/team': {} },
      base: '/año 1',
      pages: { '/': 'pages/home', '/about': 'pages/about' },
    });
    const listed = async (route: string) =>
      (await site.ask({}, route)).body.addresses;
    expect(await listed('/about')).toStrictEqual([
      {
        path: '/a%C3%B1o%201/about',
        own: { document: 'pages/about', rule: 'pages' },
        render: false,
      },
    ]);
    // Not the home page's: an address under the base is not the address '/'.
    expect(await listed('/team')).toStrictEqual([
      { path: '/a%C3%B1o%201/team', render: false },
    ]);
  });

  it('keeps the routes it can list when the paths of one throw', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const site = siteOf({
      content: {},
      routes: {
        '/bad/[slug]': {
          paths: async () => {
            throw new Error('no paths');
          },
        },
        '/about': {},
      },
    });
    const book = await site.book();
    expect(book.state).toBe('complete');
    expect(book.addresses).toStrictEqual([{ path: '/about', route: '/about' }]);
    expect(book.failed).toStrictEqual(['/bad/[slug]']);
  });
});

describe('POST /__preview/addresses for drafts', () => {
  const site = () =>
    siteOf({
      content: { blog: ['a'], products: ['p'] },
      routes: {
        '/blog/[slug]': { paths: postPaths('blog') },
        '/p/[slug]': {
          paths: idPaths('products'),
          render: readsBySlug('products'),
        },
        '/about': {},
      },
    });

  it('answers the address of a new entry from the getStaticPaths of the site', async () => {
    const answer = await site().ask({ 'blog/new': { title: 'New' } });
    expect(answer).toStrictEqual({
      status: 200,
      body: {
        addresses: [
          {
            path: '/blog/new',
            own: { document: 'blog/new', rule: 'props' },
          },
        ],
      },
    });
  });

  it('renders the address whose param shows a new entry, to find it read by name', async () => {
    const { ask, deps } = site();
    const render = vi.spyOn(deps, 'renderPage');
    const answer = await ask({ 'products/q': { title: 'Q' } });
    expect(answer.body).toStrictEqual({
      addresses: [
        { path: '/p/q', own: { document: 'products/q', rule: 'read' } },
      ],
    });
    expect(render.mock.calls.map(([url]) => url.pathname)).toStrictEqual([
      '/p/q',
    ]);
  });

  it('answers nothing for a removed entry, a data file or no drafts', async () => {
    for (const documents of [
      {},
      { 'blog/a': null },
      { 'data:src/menu.json': {} },
    ])
      expect((await site().ask(documents)).body).toStrictEqual({
        addresses: [],
      });
  });

  it('answers a draft the schema refuses as a render does', async () => {
    const { deps } = site();
    const failing: AddressDeps = {
      ...deps,
      site: () => ({
        ...deps.site(),
        loadPage: () =>
          Promise.resolve({
            default: '',
            getStaticPaths: () => {
              throw new DraftError('blog/a', [
                { path: ['title'], message: 'Required', kind: 'invalid' },
              ]);
            },
          }),
      }),
    };
    const response = await handleAddresses(
      new Request('http://x/__preview/addresses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"documents":{"blog/a":{}}}',
      }),
      failing,
    );
    expect(response.status).toBe(422);
    expect(((await response.json()) as Loose).errors).toStrictEqual([
      { key: 'blog/a', path: ['title'], message: 'Required', kind: 'invalid' },
    ]);
  });

  it('answers 500 with the error of a route whose paths throw, and an empty list for no such route', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = siteOf({
      content: {},
      routes: {
        '/bad/[slug]': {
          paths: async () => {
            throw new Error('no paths\nhere');
          },
        },
      },
    });
    const answer = await broken.ask({}, '/bad/[slug]');
    expect(answer.status).toBe(500);
    expect(answer.body).toBe('Listing failed: no paths');
    expect((await broken.ask({}, '/none')).body).toStrictEqual({
      addresses: [],
      collections: [],
    });
  });

  it('refuses a body that is not JSON', async () => {
    const response = await handleAddresses(
      new Request('http://x/__preview/addresses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'no',
      }),
      site().deps,
    );
    expect(response.status).toBe(400);
  });
});

describe('POST /__preview/addresses when something fails or is missing', () => {
  const logs = () =>
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const failure = () => {
    throw new Error('broken');
  };

  it('lists nothing for a route with no module, or one rendered on demand', async () => {
    const site = siteOf({
      content: {},
      routes: { '/gone': {}, '/search/[term]': {} },
    });
    const { site: built } = site.deps;
    site.deps.site = () => ({
      ...built(),
      loadPage: (record) =>
        record.pattern === '/gone' ? undefined : built().loadPage(record),
    });
    for (const route of ['/gone', '/search/[term]'])
      expect(await site.ask({}, route)).toStrictEqual({
        status: 200,
        body: { addresses: [], collections: [] },
      });
  });

  it('writes a rest parameter with no value as no segment', async () => {
    const site = siteOf({
      content: {},
      routes: {
        '/docs/[...rest]': {
          paths: async () => [{ params: { rest: undefined } }],
        },
      },
    });
    expect((await site.ask({}, '/docs/[...rest]')).body).toStrictEqual({
      addresses: [{ path: '/docs', render: false }],
      collections: [],
    });
  });

  it('lists a route of a build that wrote no list of documents', async () => {
    const site = siteOf({ content: {}, routes: { '/about': {} } });
    site.deps.builtDocuments = () => undefined;
    expect((await site.ask({}, '/about')).body).toStrictEqual({
      addresses: [{ path: '/about', render: false }],
      collections: [],
    });
  });

  it('renders no address for an entry that the drafts remove', async () => {
    const site = siteOf({
      content: { products: ['p'] },
      routes: {
        '/p/[slug]': { paths: async () => [{ params: { slug: 'p' } }] },
      },
    });
    const render = vi.spyOn(site.deps, 'renderPage');
    await site.ask({ 'products/p': null });
    expect(render).not.toHaveBeenCalled();
    await site.ask({ 'products/p': { title: 'P' } });
    expect(render).toHaveBeenCalledOnce();
  });

  it('goes on past a route and a page that fail, and logs each', async () => {
    const log = logs();
    const site = siteOf({
      content: { blog: ['a'], products: [] },
      routes: {
        '/bad/[slug]': { paths: failure as never },
        '/broken/[slug]': { paths: idPaths('products'), render: failure },
        '/blog/[slug]': { paths: postPaths('blog') },
      },
    });
    const answer = await site.ask({
      'blog/new': { title: 'New' },
      'products/q': { title: 'Q' },
    });
    expect(answer.body).toStrictEqual({
      addresses: [
        { path: '/blog/new', own: { document: 'blog/new', rule: 'props' } },
      ],
    });
    expect(log.mock.calls.map(([line]) => line)).toStrictEqual([
      '[preview] addresses of "/bad/[slug]" failed:',
      '[preview] render of "/broken/q" failed:',
    ]);
    log.mockClear();
    await site.ask({}, '/bad/[slug]');
    expect(log.mock.calls.map(([line]) => line)).toStrictEqual([
      '[preview] addresses of "/bad/[slug]" failed:',
    ]);
  });

  const refused = [
    { key: 'blog/a', path: ['title'], message: 'Required', kind: 'invalid' },
  ] as const;
  const other = {
    key: 'blog/b',
    path: ['date'],
    message: 'Required',
    kind: 'invalid',
  } as const;

  it.each([
    [
      'every failing field of the check',
      async () => [...refused, other],
      [...refused, other],
    ],
    [
      'the field it stopped at when the check fails',
      () => Promise.reject(new Error('no check')),
      refused,
    ],
  ])('answers a refused draft with %s', async (_name, validate, errors) => {
    const site = siteOf({
      content: {},
      routes: {
        '/blog/[slug]': {
          paths: async () => {
            throw new DraftError('blog/a', [
              { path: ['title'], message: 'Required', kind: 'invalid' },
            ]);
          },
        },
      },
    });
    site.deps.validate = validate as AddressDeps['validate'];
    const answer = await site.ask({ 'blog/a': {} });
    expect(answer.status).toBe(422);
    expect(answer.body.errors).toStrictEqual(errors);
  });
});

describe('the "files" of an addresses request', () => {
  const files = { 'blog/new': 'src/content/blog/new/index.md' };

  it.each([
    ['a listing of one route', '?route=%2Fblog%2F%5Bslug%5D'],
    ['a question of where documents show', ''],
  ])('reaches the overlay of %s', async (_, query) => {
    const seen: (Record<string, string> | undefined)[] = [];
    const { deps } = siteOf({
      content: { blog: ['a'] },
      routes: {
        '/blog/[slug]': {
          paths: async () => {
            seen.push(currentOverlay()?.files);
            return [];
          },
        },
      },
    });
    await handleAddresses(
      new Request(`http://x/__preview/addresses${query}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ documents: { 'blog/new': {} }, files }),
      }),
      deps,
    );
    expect(seen).not.toHaveLength(0);
    expect(seen).toStrictEqual(seen.map(() => files));
  });
});

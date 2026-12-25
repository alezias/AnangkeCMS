// The shapes a site's pages come in, each as a small site: entries, a page with
// its getStaticPaths and its render, and the render answer's `own` and `named`.
// The content API, the page matching and the handler are the real ones.
import { describe, expect, it } from 'vitest';
import type { RouteRecord } from '../manifest/types.ts';
import { createContentApi } from '../overlay/content-api.ts';
import { runModuleLoad } from '../overlay/context.ts';
import { proxyData } from '../overlay/data-proxy.ts';
import { handleRender } from './handlers.ts';
import { type PageModule, renderPage } from './render-page.ts';

type Loose = any;
type Api = ReturnType<typeof createContentApi>;

interface Shape {
  /** Collection name to entry ids. */
  content: Record<string, string[]>;
  pattern: string;
  paths?: (api: Api, paginate: Loose) => Promise<Loose[]>;
  render?: (
    api: Api,
    params: Record<string, string | undefined>,
    props: Loose,
  ) => Promise<unknown>;
}

function siteOf({ content, pattern, paths, render }: Shape) {
  const entriesOf = (collection: string) =>
    (Object.hasOwn(content, collection) ? content[collection]! : []).map(
      (id) => ({ collection, id, data: { title: id } }),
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
  const params = [...pattern.matchAll(/\[(?:\.\.\.)?(\w+)\]/g)].map(
    (match) => match[1]!,
  );
  const route: RouteRecord = {
    pattern,
    component: 'src/pages/page.astro',
    type: 'page',
    dynamic: params.length > 0,
    params,
    restParams: [],
    hasStaticPaths: paths !== undefined,
  };
  const page: PageModule = {
    default: 'page',
    ...(paths
      ? { getStaticPaths: ({ paginate }) => paths(api, paginate) }
      : {}),
  };
  const built = Object.entries(content).flatMap(([collection, ids]) =>
    ids.map((id) => ({
      key: `${collection}/${id}`,
      format: 'md' as const,
      buildTime: false,
      revision: 'r',
    })),
  );

  return async (path: string, documents: Record<string, unknown> = {}) => {
    const response = await handleRender(
      new Request(
        `http://x/__preview/render?path=${encodeURIComponent(path)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ documents }),
        },
      ),
      {
        renderPage: (url) =>
          renderPage(
            {
              routes: [route],
              rules: { base: '/', trailingSlash: 'ignore' },
              loadPage: () => Promise.resolve(page),
              renderToString: async (_, options) => {
                await render?.(api, options.params, options.props);
                return '<html></html>';
              },
            },
            url,
          ),
        validate: async () => [],
        declaredPages: () => new Map(),
        builtDocuments: () => built,
        probeSetup: () => ({}),
      },
    );
    const body = (await response.json()) as Loose;
    return { own: body.own, named: body.named, documents: body.documents };
  };
}

const byProps = (document: string) => ({ document, rule: 'props' });

/** getStaticPaths that passes each entry of `blog` as `post`, at its id. */
const postPaths = async (api: Api) =>
  (await api.getCollection('blog')).map((post) => ({
    params: { slug: post.id },
    props: { post },
  }));

describe('the shapes of entry pages', () => {
  it('the entry in props, at its exact id', async () => {
    const render = siteOf({
      content: { blog: ['a', 'b'] },
      pattern: '/blog/[slug]',
      paths: postPaths,
    });
    expect(await render('/blog/b')).toStrictEqual({
      own: byProps('blog/b'),
      named: [],
      documents: ['blog/a', 'blog/b'],
    });
  });

  it('the entry itself as the props', async () => {
    const render = siteOf({
      content: { blog: ['a'] },
      pattern: '/blog/[slug]',
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { slug: post.id },
          props: post,
        })),
    });
    expect((await render('/blog/a')).own).toStrictEqual(byProps('blog/a'));
  });

  it('a mapped object: the params still name the entry', async () => {
    const render = siteOf({
      content: { blog: ['a', 'b'] },
      pattern: '/blog/[slug]',
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { slug: post.id },
          props: { post: { title: post.data.title, slug: post.id } },
        })),
    });
    expect((await render('/blog/a')).own).toStrictEqual({
      document: 'blog/a',
      rule: 'param',
    });
  });

  it('only params, and the page reads its entry by name', async () => {
    const render = siteOf({
      content: { blog: ['a', 'b'], settings: ['site'] },
      pattern: '/blog/[slug]',
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { slug: post.id },
        })),
      render: async (api, params) => {
        await api.getEntry('blog', params.slug);
        await api.getEntry({ collection: 'settings', id: 'site' });
      },
    });
    expect(await render('/blog/a')).toStrictEqual({
      own: { document: 'blog/a', rule: 'read' },
      named: ['blog/a', 'settings/site'],
      documents: ['blog/a', 'blog/b', 'settings/site'],
    });
  });

  it('only params, and the page does not read by name', async () => {
    const render = siteOf({
      content: { blog: ['a', 'b'] },
      pattern: '/blog/[slug]',
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { slug: post.id },
        })),
    });
    expect((await render('/blog/a')).own).toStrictEqual({
      document: 'blog/a',
      rule: 'param',
    });
  });

  it('the id without its language folder', async () => {
    const render = siteOf({
      content: { blog: ['en/hello'] },
      pattern: '/blog/[slug]',
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { slug: post.id.split('/')[1] },
        })),
    });
    expect((await render('/blog/hello')).own).toStrictEqual({
      document: 'blog/en/hello',
      rule: 'param',
    });
  });

  it('the id with another value beside it', async () => {
    const render = siteOf({
      content: { blog: ['a', 'b'] },
      pattern: '/[year]/[slug]',
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { year: '2024', slug: post.id },
        })),
    });
    expect((await render('/2024/b')).own).toStrictEqual({
      document: 'blog/b',
      rule: 'param',
    });
  });

  it('a computed address is found by the props only', async () => {
    const shape = {
      content: { blog: ['a'] },
      pattern: '/blog/[slug]',
    };
    const withProps = siteOf({
      ...shape,
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { slug: `${post.id}-computed` },
          props: { post },
        })),
    });
    const without = siteOf({
      ...shape,
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { slug: `${post.id}-computed` },
        })),
    });
    expect((await withProps('/blog/a-computed')).own).toStrictEqual(
      byProps('blog/a'),
    );
    expect((await without('/blog/a-computed')).own).toBeUndefined();
  });

  it('issue, older and newer together: the address picks the issue', async () => {
    const render = siteOf({
      content: { issues: ['1', '2', '3'] },
      pattern: '/issues/[number]',
      paths: async (api) => {
        const issues = await api.getCollection('issues');
        return issues.map((issue, index) => ({
          params: { number: issue.id },
          props: { issue, older: issues[index - 1], newer: issues[index + 1] },
        }));
      },
    });
    expect((await render('/issues/2')).own).toStrictEqual(byProps('issues/2'));
  });

  it('one document at two addresses', async () => {
    const render = siteOf({
      content: { blog: ['a'] },
      pattern: '/[...path]',
      paths: async (api) => {
        const [post] = await api.getCollection('blog');
        return [{ params: { path: 'a' } }, { params: { path: 'blog/a' } }].map(
          (path) => ({ ...path, props: { post } }),
        );
      },
    });
    expect((await render('/a')).own).toStrictEqual(byProps('blog/a'));
    expect((await render('/blog/a')).own).toStrictEqual(byProps('blog/a'));
  });

  it('the English entry served where there is no translation: props', async () => {
    const render = siteOf({
      content: { pages: ['en/about'] },
      pattern: '/[lang]/[slug]',
      paths: async (api) => {
        const [about] = await api.getCollection('pages');
        return ['en', 'fr'].map((lang) => ({
          params: { lang, slug: 'about' },
          props: { entry: about },
        }));
      },
    });
    expect((await render('/fr/about')).own).toStrictEqual(
      byProps('pages/en/about'),
    );
  });

  it('a fallback language page that reads by name: the missing entry is not named', async () => {
    const render = siteOf({
      content: { pages: ['en/about'] },
      pattern: '/[lang]/[slug]',
      render: async (api, { lang, slug }) =>
        (await api.getEntry('pages', `${lang}/${slug}`)) ??
        api.getEntry('pages', `en/${slug}`),
    });
    expect(await render('/fr/about')).toMatchObject({
      own: { document: 'pages/en/about', rule: 'read' },
      named: ['pages/en/about'],
    });
  });

  it('props that are the data alone lose the id', async () => {
    const render = siteOf({
      content: { blog: ['a'] },
      pattern: '/blog/[slug]',
      paths: async (api) =>
        (await api.getCollection('blog')).map((post) => ({
          params: { slug: `x-${post.id}` },
          props: post.data,
        })),
    });
    expect((await render('/blog/x-a')).own).toBeUndefined();
  });

  it('entries that are rows of one JSON file', async () => {
    const render = siteOf({
      content: { team: ['jane', 'joe'] },
      pattern: '/team/[id]',
      paths: async (api) =>
        (await api.getCollection('team')).map((person) => ({
          params: { id: person.id },
          props: { person },
        })),
    });
    expect((await render('/team/joe')).own).toStrictEqual(byProps('team/joe'));
  });

  it('a paginated list has no own document', async () => {
    const render = siteOf({
      content: { blog: ['1', '2', '3'] },
      pattern: '/blog/[page]',
      paths: async (api, paginate) =>
        paginate(await api.getCollection('blog'), { pageSize: 1 }),
    });
    expect(await render('/blog/2')).toMatchObject({
      own: undefined,
      named: [],
    });
  });

  it('a list page with its entries in props has no own document', async () => {
    const render = siteOf({
      content: { blog: ['a', 'b'] },
      pattern: '/[section]',
      paths: async (api) => [
        {
          params: { section: 'news' },
          props: { posts: await api.getCollection('blog') },
        },
      ],
    });
    expect((await render('/news')).own).toBeUndefined();
  });

  it('parts with no page are named, and are no page of their own', async () => {
    const render = siteOf({
      content: { quotes: ['q1'], footer: ['main'] },
      pattern: '/',
      render: async (api) => {
        await api.getEntries([{ collection: 'quotes', id: 'q1' }]);
        await api.getEntry('footer', 'main');
      },
    });
    expect(await render('/')).toMatchObject({
      own: undefined,
      named: ['footer/main', 'quotes/q1'],
    });
  });

  it('an entry with no file, known only from the draft', async () => {
    const render = siteOf({
      content: { blog: [] },
      pattern: '/blog/[slug]',
      render: async (api, { slug }) => api.getEntry('blog', slug),
    });
    expect(await render('/blog/new', { 'blog/new': {} })).toMatchObject({
      own: { document: 'blog/new', rule: 'read' },
      named: ['blog/new'],
    });
  });

  it('a removed entry is not named', async () => {
    const render = siteOf({
      content: { blog: ['a'] },
      pattern: '/blog/[slug]',
      render: async (api, { slug }) => api.getEntry('blog', slug),
    });
    expect(await render('/blog/a', { 'blog/a': null })).toMatchObject({
      own: undefined,
      named: [],
    });
  });

  it('a page with its texts in the code', async () => {
    const render = siteOf({ content: { blog: ['a'] }, pattern: '/contact' });
    expect(await render('/contact')).toStrictEqual({
      own: undefined,
      named: [],
      documents: [],
    });
  });

  it('a page rendered on demand, with no getStaticPaths', async () => {
    const render = siteOf({
      content: { products: ['mug', 'shirt'] },
      pattern: '/p/[id]',
      render: async (api, { id }) => api.getEntry('products', id),
    });
    expect((await render('/p/shirt')).own).toStrictEqual({
      document: 'products/shirt',
      rule: 'read',
    });
  });

  it('every entry asked for by name inside getStaticPaths is named by none', async () => {
    const ids = Array.from({ length: 100 }, (_, index) => `item-${index}`);
    const render = siteOf({
      content: { products: ids },
      pattern: '/p/[id]',
      paths: async (api) =>
        Promise.all(
          ids.map(async (id) => ({
            params: { id },
            props: { title: (await api.getEntry('products', id)).data.title },
          })),
        ),
    });
    const answer = await render('/p/item-7');
    expect(answer.named).toStrictEqual([]);
    expect(answer.own).toBeUndefined();
    expect(answer.documents).toHaveLength(100);
  });

  it('what a module reads while it loads is not named', async () => {
    const render = siteOf({
      content: { settings: ['site'] },
      pattern: '/about',
      render: (api) => runModuleLoad(() => api.getEntry('settings', 'site')),
    });
    expect(await render('/about')).toMatchObject({
      named: [],
      documents: ['settings/site'],
    });
  });

  it('a data module passed as a prop adds no read', async () => {
    const menu = proxyData('data:src/menu.json', { items: [] });
    const render = siteOf({
      content: {},
      pattern: '/m/[id]',
      paths: async () => [{ params: { id: 'x' }, props: { menu } }],
    });
    expect((await render('/m/x')).documents).toStrictEqual([]);
  });
});

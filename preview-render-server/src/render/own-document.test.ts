import { describe, expect, it } from 'vitest';
import { createOverlayContext, runWithOverlay } from '../overlay/context.ts';
import { proxyData } from '../overlay/data-proxy.ts';
import {
  declaredPagesOf,
  ownDocumentOf,
  type PageEvidence,
  shownBy,
} from './own-document.ts';

const entry = (collection: string, id: string) => ({
  collection,
  id,
  data: {},
});

interface Case {
  address?: string[];
  params?: Record<string, string | undefined>;
  props?: Record<string, unknown>;
  pathCollections?: string[];
  kept?: PageEvidence['kept'];
  named?: string[];
  built?: string[];
  overlay?: Record<string, unknown>;
}

function own({
  address = [],
  params = {},
  props = {},
  pathCollections = [],
  kept,
  named = [],
  built = [],
  overlay = {},
}: Case) {
  const evidence: PageEvidence = {
    address,
    params,
    props,
    pathCollections,
    ...(kept ? { kept } : {}),
  };
  const keys = [
    ...built,
    ...Object.values(props).flatMap((value) => keyOf(value)),
    ...keyOf(props),
    ...named,
  ];
  return ownDocumentOf({
    pages: new Map(),
    evidence,
    named,
    built: keys.map((key) => ({
      key,
      format: 'md' as const,
      buildTime: false,
      revision: 'r',
    })),
    overlay,
  });
}

function keyOf(value: unknown): string[] {
  const found = value as { collection?: unknown; id?: unknown } | undefined;
  return typeof found?.collection === 'string' && typeof found.id === 'string'
    ? [`${found.collection}/${found.id}`]
    : [];
}

describe('rule: a parameter, against a collection a route did not read itself', () => {
  const found = (
    routeParams: string[],
    collections: string[],
    built: string[],
    overlay: Record<string, unknown> = {},
  ) =>
    own({
      params: { slug: 'a' },
      built,
      overlay,
      kept: {
        collections,
        routeParams: routeParams.map((slug) => ({ slug })),
      },
    });

  it.each([
    ['every address has an entry', ['a', 'b'], ['post'], ['post/a', 'post/b']],
    [
      'an entry is shown by the last part of its id',
      ['a', 'b'],
      ['post'],
      ['post/a', 'post/en/b'],
    ],
    [
      'another collection lacks an address',
      ['a', 'b'],
      ['tag', 'post'],
      ['post/a', 'post/b', 'tag/a'],
    ],
  ])('finds the entry when %s', (_, routeParams, collections, built) => {
    expect(found(routeParams, collections, built)).toStrictEqual({
      document: 'post/a',
      rule: 'param',
    });
  });

  it.each([
    ['an address has no entry', ['a', 'b'], ['post'], ['post/a']],
    [
      'two collections have an entry for every address',
      ['a', 'b'],
      ['post', 'tag'],
      ['post/a', 'post/b', 'tag/a', 'tag/b'],
    ],
    ['the route has one address', ['a'], ['post'], ['post/a', 'post/b']],
    [
      'the addresses match only across two collections',
      ['a', 'b'],
      ['post', 'tag'],
      ['post/a', 'tag/b'],
    ],
    ['no collection was read before', ['a', 'b'], [], ['post/a', 'post/b']],
  ])('finds none when %s', (_, routeParams, collections, built) => {
    expect(found(routeParams, collections, built)).toBeUndefined();
  });

  it('takes a name sent twice once, and nothing from a name that is no collection', () => {
    const built = ['post/a', 'post/b', 'data:src/data/a.json'];
    expect(found(['a', 'b'], ['post', 'post', 'nothing'], built)).toStrictEqual(
      { document: 'post/a', rule: 'param' },
    );
    expect(
      found(['a', 'a'], ['post/a', 'data:src/data/a.json'], built),
    ).toBeUndefined();
  });

  it('does not count a removed entry for an address', () => {
    expect(
      found(['a', 'b'], ['post'], ['post/a', 'post/b'], { 'post/b': null }),
    ).toBeUndefined();
  });
});

describe('rule: the entry in the props', () => {
  it.each([
    ['the props themselves', entry('blog', 'a')],
    ['a direct value of them', { post: entry('blog', 'a'), title: 'T' }],
    [
      'the same entry twice',
      { post: entry('blog', 'a'), again: entry('blog', 'a') },
    ],
  ])('takes the one entry: %s', (_, props) => {
    expect(own({ props })).toStrictEqual({
      document: 'blog/a',
      rule: 'props',
    });
  });

  it.each([
    ['one level deeper', { item: { post: entry('blog', 'a') } }],
    ['in a list', { posts: [entry('blog', 'a')] }],
    ['the data of an entry alone', { title: 'T', body: 'b' }],
    ['a reference', { author: { collection: 'team', id: 'jane' } }],
    ['no collection', { id: 'a', data: {} }],
    ['no id', { collection: 'blog', data: {} }],
    ['data that is no object', { collection: 'blog', id: 'a', data: 'x' }],
    ['a null value', { post: null }],
  ])('takes nothing: %s', (_, props) => {
    expect(own({ props, built: ['blog/a', 'team/jane'] })).toBeUndefined();
  });

  it('takes nothing for an entry that is no document', () => {
    expect(
      ownDocumentOf({
        pages: new Map(),
        evidence: {
          address: [],
          params: {},
          props: { post: entry('blog', 'mapped') },
          pathCollections: [],
        },
        named: [],
        built: undefined,
        overlay: {},
      }),
    ).toBeUndefined();
  });

  it('takes an entry that only the draft has, and not a removed one', () => {
    const evidence: PageEvidence = {
      address: [],
      params: {},
      props: { post: entry('blog', 'new') },
      pathCollections: [],
    };
    const built = [
      { key: 'blog/new', format: 'md', buildTime: false, revision: 'r' },
    ] as const;
    expect(
      ownDocumentOf({
        pages: new Map(),
        evidence,
        named: [],
        built: undefined,
        overlay: { 'blog/new': {} },
      }),
    ).toStrictEqual({ document: 'blog/new', rule: 'props' });
    expect(
      ownDocumentOf({
        pages: new Map(),
        evidence,
        named: [],
        built: [...built],
        overlay: { 'blog/new': null },
      }),
    ).toBeUndefined();
  });

  it.each([
    ['the whole id', ['issues', '3'], { n: '3' }, ['2', '3', '4'], '3'],
    [
      'the whole id over folders',
      ['docs', 'guides', 'intro'],
      { slug: 'guides/intro' },
      ['intro', 'guides/intro'],
      'guides/intro',
    ],
    [
      'the whole id from several params',
      ['fr', 'about'],
      { lang: 'fr', slug: 'about' },
      ['en/about', 'fr/about'],
      'fr/about',
    ],
    [
      'the whole id from a static folder of the address',
      ['fr', 'about'],
      { slug: 'about' },
      ['en/about', 'fr/about'],
      'fr/about',
    ],
    [
      'the id without its language folder',
      ['blog', 'hello'],
      { slug: 'hello' },
      ['en/hello', 'en/other'],
      'en/hello',
    ],
    [
      'the id without a regional language folder',
      ['hello'],
      { slug: 'hello' },
      ['pt-BR/hello', 'pt-BR/other'],
      'pt-BR/hello',
    ],
    [
      'the last part of the id',
      ['blog', 'hello'],
      { slug: 'hello' },
      ['2024/hello', '2024/other'],
      '2024/hello',
    ],
    [
      'the id without its language before the last part',
      ['hello'],
      { slug: 'hello' },
      ['en/hello', 'news/old/hello'],
      'en/hello',
    ],
  ])('with several, matches %s', (_, address, params, ids, expected) => {
    const props = Object.fromEntries(
      ids.map((id, index) => [`p${index}`, entry('blog', id)]),
    );
    expect(own({ address, params, props })).toStrictEqual({
      document: `blog/${expected}`,
      rule: 'props',
    });
  });

  it.each([
    ['two ids match alike', { slug: 'about' }, ['en/about', 'de/about']],
    ['none matches', { slug: 'zzz' }, ['a', 'b']],
    ['no address', { slug: undefined }, ['a', 'b']],
  ])('with several, takes nothing when %s', (_, params, ids) => {
    const props = Object.fromEntries(
      ids.map((id, index) => [`p${index}`, entry('blog', id)]),
    );
    expect(own({ params, props })).toBeUndefined();
  });

  it('takes the id of the most folders, in whichever order they come', () => {
    const props = {
      a: entry('blog', 'guides/intro'),
      b: entry('blog', 'intro'),
    };
    expect(
      own({ address: ['guides', 'intro'], params: {}, props }),
    ).toStrictEqual({ document: 'blog/guides/intro', rule: 'props' });
  });

  it.each(['api', 'e', 'en-', 'en-USA', 'xen'])(
    'a folder named %s is no language folder',
    (folder) => {
      // Read as a language, it would tie with the English one.
      const props = {
        a: entry('blog', `${folder}/hello`),
        b: entry('blog', 'en/hello'),
      };
      expect(own({ params: { slug: 'hello' }, props })).toStrictEqual({
        document: 'blog/en/hello',
        rule: 'props',
      });
    },
  );

  it('takes nothing on a paginated page, by any rule', () => {
    const props = {
      page: { data: [], currentPage: 2, lastPage: 3 },
      tag: entry('tags', '2'),
    };
    expect(
      own({
        address: ['blog', '2'],
        params: { page: '2' },
        props,
        named: ['blog/2'],
        pathCollections: ['blog'],
        built: ['blog/2'],
      }),
    ).toBeUndefined();
  });

  it.each([
    ['no data', { currentPage: 1, lastPage: 1 }],
    ['no current page', { data: [], lastPage: 1 }],
    ['no last page', { data: [], currentPage: 1 }],
  ])('a `page` prop with %s is not pagination', (_, page) => {
    expect(own({ props: { page, post: entry('blog', 'a') } })).toStrictEqual({
      document: 'blog/a',
      rule: 'props',
    });
  });

  it('does not read a data module passed as a prop', () => {
    const context = createOverlayContext();
    const menu = proxyData('data:src/menu.json', {
      collection: 'blog',
      id: 'a',
      data: {},
    });
    runWithOverlay(context, () => {
      for (const props of [{ menu }, { page: menu }, menu])
        expect(
          ownDocumentOf({
            pages: new Map(),
            evidence: {
              address: [],
              params: {},
              props,
              pathCollections: [],
            },
            named: [],
            built: undefined,
            overlay: { 'blog/a': {} },
          }),
        ).toBeUndefined();
    });
    expect([...context.reads]).toStrictEqual([]);
  });
});

describe('rule: an entry read by name', () => {
  it.each([
    ['the whole id', { slug: 'hello' }, 'blog/hello'],
    ['the id without its language folder', { slug: 'hello' }, 'blog/en/hello'],
    ['the last part of the id', { slug: 'hello' }, 'blog/2024/hello'],
    ['several params', { lang: 'fr', slug: 'about' }, 'pages/fr/about'],
    [
      'the params that have a value',
      { rest: undefined, lang: 'fr', slug: 'about' },
      'pages/fr/about',
    ],
  ])('matches a param: %s', (_, params, key) => {
    expect(own({ params, named: [key, 'settings/site'] })).toStrictEqual({
      document: key,
      rule: 'read',
    });
  });

  it.each([
    ['two match alike', { slug: 'a' }, ['blog/a', 'docs/a']],
    ['none matches', { slug: 'a' }, ['blog/b']],
    ['no param has a value', { rest: undefined }, ['blog/a']],
  ])('takes nothing when %s', (_, params, named) => {
    expect(own({ params, named })).toBeUndefined();
  });

  it('matches params, not static parts of the address', () => {
    expect(
      own({ address: ['blog'], params: {}, named: ['pages/blog'] }),
    ).toBeUndefined();
  });

  it('comes after the props', () => {
    expect(
      own({
        params: { slug: 'a' },
        props: { post: entry('blog', 'b') },
        named: ['docs/a'],
      }),
    ).toStrictEqual({ document: 'blog/b', rule: 'props' });
  });
});

describe('rule: a param against the collections of getStaticPaths', () => {
  it('takes the one entry that matches', () => {
    expect(
      own({
        params: { slug: 'hello' },
        pathCollections: ['blog'],
        built: ['blog/hello', 'blog/other', 'docs/hello'],
      }),
    ).toStrictEqual({ document: 'blog/hello', rule: 'param' });
  });

  it('counts the drafts and leaves out the removed entries', () => {
    expect(
      own({
        params: { slug: 'new' },
        pathCollections: ['blog'],
        overlay: { 'blog/new': {} },
      }),
    ).toStrictEqual({ document: 'blog/new', rule: 'param' });
    expect(
      own({
        params: { slug: 'old' },
        pathCollections: ['blog'],
        built: ['blog/old'],
        overlay: { 'blog/old': null },
      }),
    ).toBeUndefined();
  });

  it.each([
    ['two collections match', ['blog', 'docs']],
    ['the collection was not read', []],
  ])('takes nothing when %s', (_, pathCollections) => {
    expect(
      own({
        params: { slug: 'hello' },
        pathCollections,
        built: ['blog/hello', 'docs/hello'],
      }),
    ).toBeUndefined();
  });

  it('comes after the entry read by name', () => {
    expect(
      own({
        params: { slug: 'a' },
        named: ['docs/a'],
        pathCollections: ['blog'],
        built: ['blog/a'],
      }),
    ).toStrictEqual({ document: 'docs/a', rule: 'read' });
  });
});

describe('the pages of the settings file', () => {
  const built = ['pages/home', 'blog/a', 'data:src/menu.json'].map((key) => ({
    key,
    format: 'md' as const,
    buildTime: false,
    revision: 'r',
  }));
  const ownAt = (
    pages: Record<string, string>,
    address: string[],
    overlay: Record<string, unknown> = {},
    props: Record<string, unknown> = {},
  ) =>
    ownDocumentOf({
      evidence: {
        address,
        params: { slug: 'a' },
        props,
        pathCollections: ['blog'],
      },
      pages: declaredPagesOf({ settings: { version: 1, pages }, warnings: [] }),
      named: ['blog/a'],
      built,
      overlay,
    });

  it('reads the object form of an address, and takes no document from a name alone', () => {
    const settings = {
      pages: { '/a': { document: 'x/y', label: 'A' }, '/b': { label: 'B' } },
    };
    expect(declaredPagesOf({ settings, warnings: [] })).toStrictEqual(
      new Map([['a', 'x/y']]),
    );
  });

  it('names the document of its address over every other rule, also on a paginated page', () => {
    const page = { data: [], currentPage: 1, lastPage: 1 };
    expect(ownAt({ '/a': 'pages/home' }, ['a'], {}, { page })).toStrictEqual({
      document: 'pages/home',
      rule: 'pages',
    });
  });

  it.each([
    ['/', []],
    ['/contact/', ['contact']],
    ['/a%C3%B1o', ['a\u00f1o']],
  ])('reads the address %s as a request does', (written, address) => {
    expect(ownAt({ [written]: 'data:src/menu.json' }, address)).toStrictEqual({
      document: 'data:src/menu.json',
      rule: 'pages',
    });
  });

  it.each([
    ['another address', { '/b': 'pages/home' }, {}],
    ['a name that is no document', { '/a': 'pages/gone' }, {}],
    ['a deleted document', { '/a': 'pages/home' }, { 'pages/home': null }],
  ])('leaves the other rules to decide for %s', (_name, pages, overlay) => {
    expect(ownAt(pages, ['a'], overlay)).toStrictEqual({
      document: 'blog/a',
      rule: 'read',
    });
  });

  it('has none without a settings file or without the key', () => {
    expect(declaredPagesOf(undefined)).toStrictEqual(new Map());
    expect(
      declaredPagesOf({ settings: { version: 1 }, warnings: [] }),
    ).toStrictEqual(new Map());
  });
});

describe('shownBy', () => {
  it.each([
    ['its last part', '/blog/post-1', 'blog/post-1', true],
    ['a part in the middle', '/blog/post-1/comments/', 'blog/post-1', true],
    ['the rest of the path', '/docs/guides/setup', 'docs/guides/setup', true],
    ['the id without its language folder', '/about', 'pages/en/about', true],
    ['the last part of the id', '/b/setup', 'docs/guides/setup', true],
    ['a letter written as an escape', '/blog/caf%C3%A9', 'blog/café', true],
    ['only the start of a part', '/blog/post-12', 'blog/post-1', false],
    ['the name of the collection', '/blog', 'blog/post-1', false],
    ['nothing of it', '/', 'blog/post-1', false],
    ['a data file', '/site', 'data:src/data/site.json', false],
  ])('finds an id in %s: %s shows %s', (_, pathname, key, shown) => {
    expect(shownBy(pathname)(key)).toBe(shown);
  });
});

describe('rule: what the address book holds', () => {
  const booked = { document: 'blog/a', rule: 'param' as const };
  const found = (
    evidence: Partial<PageEvidence>,
    overlay: Record<string, unknown> = {},
    built = ['blog/a', 'blog/b'],
  ) =>
    ownDocumentOf({
      pages: new Map(),
      evidence: {
        address: ['blog', 'a'],
        params: {},
        props: {},
        pathCollections: [],
        ...evidence,
      },
      named: [],
      built: built.map((key) => ({
        key,
        format: 'md' as const,
        buildTime: false,
        revision: 'r',
      })),
      overlay,
      booked,
    });

  it('is taken when no rule finds a document', () => {
    expect(found({})).toStrictEqual(booked);
  });

  it('is taken for a document a draft added', () => {
    expect(found({}, { 'blog/a': { data: {} } }, [])).toStrictEqual(booked);
  });

  it('gives way to a rule of the render', () => {
    expect(found({ props: entry('blog', 'b') })).toStrictEqual({
      document: 'blog/b',
      rule: 'props',
    });
  });

  it.each([
    ['a draft deleted the document', { 'blog/a': null }, ['blog/a']],
    ['the site no longer has it', {}, []],
  ])('is not taken when %s', (_, overlay, built) => {
    expect(found({}, overlay, built)).toBeUndefined();
  });

  it('is not taken on a paginated page', () => {
    const page = { data: [], currentPage: 1, lastPage: 2 };
    expect(found({ props: { page } })).toBeUndefined();
  });
});

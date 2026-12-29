import { describe, expect, it } from 'vitest';
import {
  normalizePagePath,
  ownDocumentOf,
  pageOwnOf,
  pageTitleOf,
} from './page-owner.ts';

describe('normalizePagePath', () => {
  it('reads an empty path as the home page and drops trailing slashes', () => {
    expect(normalizePagePath('')).toBe('/');
    expect(normalizePagePath('/')).toBe('/');
    expect(normalizePagePath('/blog/')).toBe('/blog');
    expect(normalizePagePath('/blog//')).toBe('/blog');
  });

  it('decodes each segment, and keeps a malformed escape as it is', () => {
    expect(normalizePagePath('/blog/my%20post')).toBe('/blog/my post');
    expect(normalizePagePath('/caf%C3%A9')).toBe('/café');
    expect(normalizePagePath('/café')).toBe('/café');
    expect(normalizePagePath('/100%')).toBe('/100%');
  });
});

describe('ownDocumentOf', () => {
  describe('rule 1: the entry whose permalink gives the path', () => {
    it('is the entry whose page is the path', () => {
      const permalinks = new Map([['blog', '/blog/{id}']]);
      expect(ownDocumentOf('/blog/hello', ['blog/hello'], permalinks)).toBe(
        'blog/hello',
      );
    });

    it('matches a nested id and an encoded path', () => {
      const permalinks = new Map([['blog', '/blog/{id}']]);
      expect(
        ownDocumentOf(
          '/blog/2025/my%20post',
          ['blog/2025/my post'],
          permalinks,
        ),
      ).toBe('blog/2025/my post');
      expect(ownDocumentOf('/blog/café', ['blog/café'], permalinks)).toBe(
        'blog/café',
      );
    });

    it('matches a path with a trailing slash', () => {
      const permalinks = new Map([['blog', '/blog/{id}']]);
      expect(ownDocumentOf('/blog/hello/', ['blog/hello'], permalinks)).toBe(
        'blog/hello',
      );
    });

    it('wins over a collection named like the path', () => {
      const permalinks = new Map([['plans', '/{id}']]);
      expect(
        ownDocumentOf(
          '/pricing',
          ['pricing/index', 'plans/pricing'],
          permalinks,
        ),
      ).toBe('plans/pricing');
    });

    it('does not decide when two entries give the same page, and a later rule takes the one whose collection is on the path', () => {
      const permalinks = new Map([
        ['blog', '/blog/{id}'],
        ['news', '/blog/{id}'],
      ]);
      expect(
        ownDocumentOf('/blog/hello', ['blog/hello', 'news/hello'], permalinks),
      ).toBe('blog/hello');
    });
  });

  describe('rule 2: the home page', () => {
    it.each(['homepage', 'home', 'index'])(
      'is the index entry of the collection %s',
      (collection) => {
        const documents = [`${collection}/index`, 'other/about'];
        expect(ownDocumentOf('/', documents, new Map())).toBe(
          `${collection}/index`,
        );
      },
    );

    it.each(['_index', 'site-index'])(
      'takes an index entry whose id ends in %s',
      (id) => {
        expect(
          ownDocumentOf('/', [`homepage/about`, `homepage/${id}`], new Map()),
        ).toBe(`homepage/${id}`);
      },
    );

    it('is the only entry of the collection when it has no index entry', () => {
      expect(
        ownDocumentOf('/', ['homepage/about', 'other/faq'], new Map()),
      ).toBe('homepage/about');
    });

    it('is not a collection with several entries and no index entry', () => {
      expect(
        ownDocumentOf('/', ['homepage/about', 'homepage/faq'], new Map()),
      ).toBeUndefined();
    });

    it('is an entry whose id is home or homepage in any collection', () => {
      expect(ownDocumentOf('/', ['pages/home', 'pages/about'], new Map())).toBe(
        'pages/home',
      );
      expect(
        ownDocumentOf('/', ['pages/homepage', 'pages/about'], new Map()),
      ).toBe('pages/homepage');
    });

    it('does not decide when two entries match in the rule', () => {
      expect(
        ownDocumentOf('/', ['homepage/index', 'pages/home'], new Map()),
      ).toBeUndefined();
    });

    it('does not decide when the root is read by a collection with another name', () => {
      expect(
        ownDocumentOf('/', ['blog/index', 'blog/hello'], new Map()),
      ).toBeUndefined();
    });
  });

  describe('rule 3: a path with a last segment', () => {
    it.each(['index', 'blog-index', '_index'])(
      'is the index entry %s of the collection named like the segment',
      (id) => {
        expect(
          ownDocumentOf('/blog', ['blog/hello', `blog/${id}`], new Map()),
        ).toBe(`blog/${id}`);
      },
    );

    it('never matches a collection without an index entry by its name', () => {
      expect(
        ownDocumentOf('/blog', ['blog/hello', 'blog/world'], new Map()),
      ).toBeUndefined();
    });

    it('does not take one post a listing page reads as the listing', () => {
      expect(ownDocumentOf('/blog', ['blog/hello'], new Map())).toBeUndefined();
    });

    it('is the entry whose id ends in the segment', () => {
      expect(
        ownDocumentOf('/faq', ['pages/faq', 'pages/about'], new Map()),
      ).toBe('pages/faq');
    });

    it('takes the last part of a nested id when its collection is an earlier segment', () => {
      expect(
        ownDocumentOf(
          '/guides/setup',
          ['guides/setup', 'guides/index'],
          new Map(),
        ),
      ).toBe('guides/setup');
    });

    it('takes no nested id whose collection is not on the path', () => {
      expect(
        ownDocumentOf(
          '/docs/setup',
          ['guides/setup', 'guides/index'],
          new Map(),
        ),
      ).toBeUndefined();
    });

    it('does not decide when two entries end in the segment', () => {
      expect(
        ownDocumentOf('/faq', ['pages/faq', 'docs/faq'], new Map()),
      ).toBeUndefined();
    });

    it('ignores a data file, which is not a collection entry', () => {
      expect(
        ownDocumentOf('/faq', ['data:src/faq.json'], new Map()),
      ).toBeUndefined();
    });

    it('matches an encoded segment and a trailing slash', () => {
      expect(ownDocumentOf('/caf%C3%A9', ['pages/café'], new Map())).toBe(
        'pages/café',
      );
      expect(ownDocumentOf('/faq/', ['pages/faq'], new Map())).toBe(
        'pages/faq',
      );
    });

    it.each(['__proto__', 'constructor', 'toString'])(
      'reads %s as an ordinary name',
      (name) => {
        expect(ownDocumentOf(`/${name}`, [`${name}/index`], new Map())).toBe(
          `${name}/index`,
        );
      },
    );
  });

  describe('a path of several segments', () => {
    it('takes the entry of a collection that is an earlier segment', () => {
      expect(ownDocumentOf('/blog/hello', ['blog/hello'], new Map())).toBe(
        'blog/hello',
      );
      expect(
        ownDocumentOf('/es/blog/hello', ['blog/es/hello'], new Map()),
      ).toBe('blog/es/hello');
    });

    it('takes the entry whose id is the whole path', () => {
      expect(
        ownDocumentOf('/services/design', ['pages/services/design'], new Map()),
      ).toBe('pages/services/design');
    });

    it('takes no entry whose collection is not on the path, nor whose id is not the whole path', () => {
      expect(
        ownDocumentOf('/categories/design', ['authors/design'], new Map()),
      ).toBeUndefined();
    });

    it('takes an entry of another collection for a path of one segment (accepted limit)', () => {
      expect(ownDocumentOf('/about', ['authors/about'], new Map())).toBe(
        'authors/about',
      );
    });
  });

  describe('the permalink limit on rules 2 and 3', () => {
    it('takes no entry whose permalink gives another page, even when its name fits the segment', () => {
      const permalinks = new Map([['blog', '/blog/{id}']]);
      expect(
        ownDocumentOf('/blog/page/2', ['blog/2'], permalinks),
      ).toBeUndefined();
    });

    it('takes the entry of a collection without a permalink (known limit)', () => {
      expect(ownDocumentOf('/blog/page/2', ['blog/2'], new Map())).toBe(
        'blog/2',
      );
    });

    it('keeps the index of a collection whose template would give another path', () => {
      const permalinks = new Map([['blog', '/blog/{id}']]);
      expect(
        ownDocumentOf('/blog', ['blog/-index', 'blog/hello'], permalinks),
      ).toBe('blog/-index');
    });

    it('keeps the home index whose template would give another path', () => {
      const permalinks = new Map([['homepage', '/{id}']]);
      expect(ownDocumentOf('/', ['homepage/index'], permalinks)).toBe(
        'homepage/index',
      );
    });

    it('takes no home entry whose permalink gives another page', () => {
      const permalinks = new Map([['pages', '/{id}']]);
      expect(ownDocumentOf('/', ['pages/home'], permalinks)).toBeUndefined();
    });
  });

  it("names the sample site's pages by their documents", () => {
    const documents = [
      'data:src/config/config.json',
      'homepage/-index',
      'contact/-index',
      'faq/-index',
      'pricing/-index',
      'blog/-index',
      'blog/blog-1',
      'blog/blog-2',
      'landing/product',
      'landing/long',
      'landing/home-v2',
      'pages/privacy-policy',
      'pages/terms-conditions',
      'authors/ana-torres',
    ];
    const permalinks = new Map([['blog', '/blog/{id}']]);
    const expected: Record<string, string> = {
      '/': 'homepage/-index',
      '/contact': 'contact/-index',
      '/faq': 'faq/-index',
      '/pricing': 'pricing/-index',
      '/blog': 'blog/-index',
      '/blog/blog-1': 'blog/blog-1',
      '/landing/product': 'landing/product',
      '/landing/long': 'landing/long',
      '/landing/home-v2': 'landing/home-v2',
      '/privacy-policy': 'pages/privacy-policy',
    };
    expect(
      Object.fromEntries(
        Object.keys(expected).map((path) => [
          path,
          ownDocumentOf(path, documents, permalinks),
        ]),
      ),
    ).toStrictEqual(expected);
  });

  it('is undefined when no entry is the page', () => {
    expect(
      ownDocumentOf('/nothing', ['pages/about'], new Map()),
    ).toBeUndefined();
    expect(ownDocumentOf('/nothing', [], new Map())).toBeUndefined();
  });
});

describe('pageTitleOf', () => {
  const nameOf = (key: string): string | undefined =>
    key === 'blog/hello' ? 'Hello post' : undefined;

  it('is the home name for the root, whatever the page reads', () => {
    expect(pageTitleOf('/', 'blog/hello', nameOf, 'Home')).toBe('Home');
    expect(pageTitleOf('', undefined, nameOf, 'Home')).toBe('Home');
  });

  it("is the page's document name in the list", () => {
    expect(pageTitleOf('/blog/hello', 'blog/hello', nameOf, 'Home')).toBe(
      'Hello post',
    );
  });

  it('is the address while the name is not known, never the key', () => {
    expect(pageTitleOf('/blog/other', 'blog/other', nameOf, 'Home')).toBe(
      '/blog/other',
    );
    expect(pageTitleOf('/nothing', undefined, nameOf, 'Home')).toBe('/nothing');
  });
});

describe('pageOwnOf', () => {
  const permalinks = new Map([['products', '/producto/{id}']]);

  it('is the document the render named, before the name rules', () => {
    expect(
      pageOwnOf(
        { document: 'products/x', rule: 'props' },
        '/producto/x',
        ['products/x', 'products/y'],
        permalinks,
      ),
    ).toBe('products/x');
    expect(
      pageOwnOf(
        { document: 'products/y', rule: 'param' },
        '/producto/x',
        ['products/x', 'products/y'],
        permalinks,
      ),
    ).toBe('products/y');
  });

  it('reads a renamed address through the permalink when the render named none', () => {
    expect(
      pageOwnOf(undefined, '/producto/x', ['products/x'], permalinks),
    ).toBe('products/x');
    expect(ownDocumentOf('/producto/x', ['products/x'], permalinks)).toBe(
      'products/x',
    );
  });

  it('is undefined when the render named none and no rule finds one', () => {
    expect(pageOwnOf(undefined, '/about', ['products/x'], permalinks)).toBe(
      undefined,
    );
  });
});

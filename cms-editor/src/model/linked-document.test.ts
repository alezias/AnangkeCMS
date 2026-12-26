import { describe, expect, it } from 'vitest';
import { type LinkedPage, linkedDocumentOf } from './linked-document.ts';

const site = (extra: Partial<LinkedPage> = {}): LinkedPage => ({
  frameSrc: 'http://preview.test/shop?token=1',
  path: '/blog',
  base: undefined,
  liveOrigin: 'https://live.test',
  pages: new Map(),
  documents: ['blog/first', 'blog/second', 'pages/about', 'data:menu'],
  permalinks: new Map([['blog', '/blog/{id}']]),
  ...extra,
});

describe('the document a link points to', () => {
  it.each([
    ['a site path', '/blog/second'],
    ['a trailing slash', '/blog/second/'],
    ['a query and a fragment', '/blog/second?from=list#top'],
    ['a path beside the page', 'blog/second'],
    ['a path with dots', './blog/../blog/second'],
    ["the preview's origin", 'http://preview.test/blog/second'],
    ["the live site's origin", 'https://live.test/blog/second'],
    ['an origin without its scheme', '//preview.test/blog/second'],
    ['spaces around it', '  /blog/second '],
  ])('is found by %s', (_, href) => {
    expect(linkedDocumentOf(href, site())).toBe('blog/second');
  });

  it('resolves a relative link from the previewed page', () => {
    expect(linkedDocumentOf('second', site({ path: '/blog/first' }))).toBe(
      'blog/second',
    );
  });

  it('is found by the names when there is no permalink', () => {
    expect(linkedDocumentOf('/about', site())).toBe('pages/about');
  });

  it("takes the settings file's page before the names, the slash aside", () => {
    const pages = new Map([['/about/', 'data:menu']]);
    expect(linkedDocumentOf('/about', site({ pages }))).toBe('data:menu');
    expect(linkedDocumentOf('/blog/first', site({ pages }))).toBe('blog/first');
  });

  it.each([
    ['another origin', 'https://other.test/blog/second'],
    ['another scheme', 'mailto:someone@other.test'],
    ['another host without its scheme', '//other.test/blog/second'],
    ['an address that cannot be read', 'http://['],
    ['only a fragment', '#top'],
    ['only a query', '?page=2'],
    ['nothing', ''],
    ['only spaces', '  '],
    ['a page no document is', '/nothing'],
    ['no link', undefined],
  ])('is none for %s', (_, href) => {
    const pages = new Map([['/blog', 'blog/first']]);
    expect(linkedDocumentOf(href, site({ pages }))).toBeUndefined();
  });

  it('takes a link under the base, and none outside it', () => {
    const page = site({ base: '/docs/', path: '/docs/blog' });
    expect(linkedDocumentOf('/docs/blog/second', page)).toBe('blog/second');
    expect(linkedDocumentOf('blog/second', page)).toBe('blog/second');
    expect(linkedDocumentOf('/blog/second', page)).toBeUndefined();
  });

  it.each([
    ['no previewed page', { path: undefined }],
    ['no frame address', { frameSrc: undefined }],
  ])('is none with %s', (_, extra) => {
    expect(linkedDocumentOf('/blog/second', site(extra))).toBeUndefined();
  });
});

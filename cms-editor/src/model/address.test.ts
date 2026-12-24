import { describe, expect, it } from 'vitest';
import { pageAddressOf, sitePathOf } from './address.ts';

const ORIGIN = 'http://preview.localhost:4321';

describe('sitePathOf', () => {
  it.each([
    ['/blog/my-post', '/blog/my-post'],
    ['blog/my-post', '/blog/my-post'],
    ['  /faq?a=1#top ', '/faq?a=1#top'],
    [`${ORIGIN}/contact`, '/contact'],
    ['/café', '/caf%C3%A9'],
    [`${ORIGIN}//evil.example`, '/evil.example'],
  ])('reads %s as %s', (text, path) => {
    expect(sitePathOf(text, ORIGIN)).toBe(path);
  });

  it.each([
    'https://example.com/contact',
    '//example.com',
    '/\\example.com',
    'javascript:alert(1)',
    'http://preview.localhost:9999/',
    'http://',
  ])('refuses %s', (text) => {
    expect(sitePathOf(text, ORIGIN)).toBeUndefined();
  });

  it('reads an address of the live site too, and no other', () => {
    const live = 'https://example.com';
    expect(sitePathOf(`${live}/docs/faq`, ORIGIN, live)).toBe('/docs/faq');
    expect(sitePathOf('/faq', ORIGIN, live)).toBe('/faq');
    expect(sitePathOf('http://example.com/faq', ORIGIN, live)).toBeUndefined();
    expect(sitePathOf('https://other.com/faq', ORIGIN, live)).toBeUndefined();
  });

  it('reads a path, and refuses a host, while the origin is not known', () => {
    expect(sitePathOf('/faq', undefined)).toBe('/faq');
    expect(sitePathOf('https://example.com/', undefined)).toBeUndefined();
  });
});

describe('pageAddressOf', () => {
  const LIVE = 'https://example.com';
  const frame = (base: string | undefined, shown: string | undefined) => ({
    origin: ORIGIN,
    liveOrigin: LIVE,
    base,
    shown,
  });

  it.each([
    ['/blog/my-post', '/blog/my-post'],
    ['/', '/'],
    ['/blog/', '/blog/'],
    [`${ORIGIN}/contact`, '/contact'],
    [`${LIVE}/docs/faq`, '/docs/faq'],
    ['/faq?a=1#top', '/faq?a=1#top'],
    ['/docs/faq.html/', '/docs/faq.html/'],
  ])('opens the page %s names, with no base: %s', (text, page) => {
    expect(pageAddressOf(text, frame(undefined, '/other'))).toBe(page);
  });

  it.each([
    ['/blog/my-post', '/docs/blog/my-post'],
    ['/', '/docs'],
    ['/docs', '/docs'],
    ['/docs/blog/my-post', '/docs/blog/my-post'],
    [`${ORIGIN}/contact`, '/docs/contact'],
    [`${LIVE}/docs/faq`, '/docs/faq'],
    ['/faq?a=1#top', '/docs/faq?a=1#top'],
  ])('opens the page %s names, with the base /docs: %s', (text, page) => {
    expect(pageAddressOf(text, frame('/docs', '/other'))).toBe(page);
  });

  it.each([
    ['/images/hero.jpg'],
    ['./blog'],
    ['../blog'],
    ['/files/report.PDF'],
    ['/docs/guide.pdf?download=1'],
    ['#top'],
    ['  #top '],
    ['https://other.example/faq'],
    ['//other.example/faq'],
    ['mailto:ana@example.com'],
    ['tel:+15551234'],
    ['javascript:alert(1)'],
    ['blog/my-post'],
    ['Hello there'],
    [''],
  ])('names no page for %j', (text) => {
    expect(pageAddressOf(text, frame(undefined, '/other'))).toBeUndefined();
    expect(pageAddressOf(text, frame('/docs', '/other'))).toBeUndefined();
  });

  it.each([
    [undefined, '/blog', '/blog/', undefined],
    [undefined, '/blog', '/blog?x=1#y', undefined],
    ['/docs', '/blog', '/docs/blog', undefined],
    ['/docs', '/blog', '/blog', undefined],
    ['/docs', '/', '/', undefined],
    ['/docs', '/', '/docs', undefined],
    ['/docs', '/', '/blog', '/docs/blog'],
  ] as const)(
    'names no page the frame shows: base %s, shown %s, value %s',
    (base, shown, text, page) => {
      expect(pageAddressOf(text, frame(base, shown))).toBe(page);
    },
  );

  it('opens a page of the site when the frame does not know its page', () => {
    expect(pageAddressOf('/blog', frame(undefined, undefined))).toBe('/blog');
  });

  it('keeps a malformed escape as text instead of throwing', () => {
    expect(pageAddressOf('/100%', frame(undefined, '/blog'))).toBe('/100%');
  });
});

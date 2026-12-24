import { describe, expect, it } from 'vitest';
import { sitePathOf } from './address.ts';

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

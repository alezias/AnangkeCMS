import { describe, expect, it } from 'vitest';
import { pagePathOfKey, permalinkOf } from './permalink.ts';

describe('permalinkOf', () => {
  it('puts the id where the placeholder is', () => {
    expect(permalinkOf('/blog/{id}', 'hello')).toBe('/blog/hello');
    expect(permalinkOf('/{id}/read', 'hello')).toBe('/hello/read');
  });

  it('keeps the slashes of a nested id and encodes each segment', () => {
    expect(permalinkOf('/blog/{id}', '2025/my post')).toBe(
      '/blog/2025/my%20post',
    );
    expect(permalinkOf('/blog/{id}', 'a?b/c#d/e%f')).toBe(
      '/blog/a%3Fb/c%23d/e%25f',
    );
  });

  it("leaves a `..` segment of the id as it is (the server's path check and the preview origin keep the page on the site), and encodes a backslash and a colon", () => {
    expect(permalinkOf('/blog/{id}', '../x')).toBe('/blog/../x');
    expect(permalinkOf('/blog/{id}', 'a\\b')).toBe('/blog/a%5Cb');
    expect(permalinkOf('/blog/{id}', 'a:b')).toBe('/blog/a%3Ab');
  });

  it('does not read a `$` of the id as a replacement pattern', () => {
    expect(permalinkOf('/blog/{id}', "$&-$'")).toBe("/blog/%24%26-%24'");
  });
});

describe('pagePathOfKey', () => {
  const permalinks = new Map([['blog', '/blog/{id}']]);

  it('gives the page of a document of a collection with a permalink', () => {
    expect(pagePathOfKey(permalinks, 'blog/blog-1')).toBe('/blog/blog-1');
    expect(pagePathOfKey(permalinks, 'blog/2025/a b')).toBe('/blog/2025/a%20b');
  });

  it('gives nothing for another collection, a key with no id, or a prototype name', () => {
    expect(pagePathOfKey(permalinks, 'authors/ada')).toBeUndefined();
    expect(pagePathOfKey(permalinks, 'blog')).toBeUndefined();
    expect(pagePathOfKey(permalinks, 'constructor/x')).toBeUndefined();
  });
});

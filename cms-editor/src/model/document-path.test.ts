import { describe, expect, it } from 'vitest';
import { documentPathOf, namesakesOf } from './document-path.ts';

describe('documentPathOf', () => {
  it.each([
    ['data:src/config/menu.json', 'config/menu.json'],
    ['data:content/site.json', 'content/site.json'],
    ['data:lib/src/site.json', 'lib/src/site.json'],
    ['blog/first', 'blog/first'],
    ['pages/src/home', 'pages/src/home'],
  ])('shows %s as %s', (key, path) => {
    expect(documentPathOf(key)).toBe(path);
  });
});

describe('namesakesOf', () => {
  it('holds every document whose name another has, and no other', () => {
    const names = new Map([
      ['a', 'Menu'],
      ['b', 'Site'],
      ['c', 'Menu'],
      ['d', 'Menu'],
    ]);
    expect([
      ...namesakesOf(['a', 'b', 'c', 'd', 'e'], (key) => names.get(key)),
    ]).toStrictEqual(['a', 'c', 'd']);
  });

  it('counts a document without a name by its key', () => {
    expect(namesakesOf(['a', 'b'], () => undefined).size).toBe(0);
    expect([
      ...namesakesOf(['a', 'b'], (key) => (key === 'b' ? 'a' : undefined)),
    ]).toStrictEqual(['a', 'b']);
  });
});

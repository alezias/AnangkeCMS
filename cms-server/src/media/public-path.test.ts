import { describe, expect, it } from 'vitest';
import { isRootPath, publicSegmentsOf } from './public-path.ts';

describe('isRootPath', () => {
  it.each([
    ['/images/a.png', true],
    ['/', true],
    ['images/a.png', false],
    ['./a.png', false],
    ['//cdn.example/a.png', false],
    ['https://cdn.example/a.png', false],
    ['/images\\a.png', false],
  ])('reads %j as a root path: %j', (text, expected) => {
    expect(isRootPath(text)).toBe(expected);
  });
});

describe('publicSegmentsOf', () => {
  it.each([
    ['/images/a.png', ['images', 'a.png']],
    ['/images//./a.png', ['images', 'a.png']],
    ['/images/a%20b.png', ['images', 'a b.png']],
    ['/images/100%.png', ['images', '100%.png']],
    ['/a.png?v=1', ['a.png']],
    ['/a.png#top', ['a.png']],
    ['/images/../a.png', ['a.png']],
  ])('reads %j', (text, expected) => {
    expect(publicSegmentsOf(text)).toStrictEqual(expected);
  });

  it.each(['/../a.png', '/%2E%2E/a.png', '/images%5Ca.png'])(
    'refuses %j',
    (text) => {
      expect(publicSegmentsOf(text)).toBeUndefined();
    },
  );
});

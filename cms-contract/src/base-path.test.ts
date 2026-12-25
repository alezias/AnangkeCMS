import { describe, expect, it } from 'vitest';
import {
  underBase,
  withBase,
  withoutBase,
  withoutTrailingSlash,
} from './base-path.ts';

describe('underBase', () => {
  it.each([
    ['/docs', '/', '/docs'],
    ['/docs/', '/contact', '/docs/contact'],
    ['docs', '/a?x=1#y', '/docs/a?x=1#y'],
    ['/docs', '/docs', '/docs'],
    ['/docs', '/docs/contact', '/docs/contact'],
    ['/docs', '/docsier', '/docs/docsier'],
    ['/', '/contact', '/contact'],
    [undefined, '/contact', '/contact'],
  ])('puts %s before %s', (base, path, expected) => {
    expect(underBase(base, path)).toBe(expected);
  });
});

describe('withBase', () => {
  it.each([
    ['/docs', '/', '/docs'],
    ['/docs', '/docs', '/docs/docs'],
    ['/docs', '/docs/a?x=1', '/docs/docs/a?x=1'],
    ['docs/', '/a', '/docs/a'],
    [undefined, '/a', '/a'],
  ])('puts %s before %s, whatever it starts with', (base, path, expected) => {
    expect(withBase(base, path)).toBe(expected);
  });
});

describe('withoutBase', () => {
  it.each([
    ['/docs', '/docs', '/'],
    ['/docs', '/docs/', '/'],
    ['/docs/', '/docs/contact?a=1', '/contact?a=1'],
    ['/docs', '/docsier', '/docsier'],
    ['/docs', '/contact', '/contact'],
    [undefined, '/docs', '/docs'],
  ])('takes %s from %s', (base, path, expected) => {
    expect(withoutBase(base, path)).toBe(expected);
  });
});

describe('withoutTrailingSlash', () => {
  it.each([
    ['/a/', '/a'],
    ['/a', '/a'],
    ['/a//', '/a/'],
    ['/a/?q=1/', '/a?q=1/'],
    ['/#top', '/#top'],
    ['/', '/'],
    ['', ''],
  ])('writes %s as %s', (path, expected) => {
    expect(withoutTrailingSlash(path)).toBe(expected);
  });
});

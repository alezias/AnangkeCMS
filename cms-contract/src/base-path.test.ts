import { describe, expect, it } from 'vitest';
import { underBase, withoutBase } from './base-path.ts';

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

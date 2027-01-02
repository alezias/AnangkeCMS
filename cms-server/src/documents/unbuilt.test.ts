import { describe, expect, it } from 'vitest';
import { unbuiltKeys } from './unbuilt.ts';

const keys = (...names: string[]) => new Map(names.map((name) => [name, null]));

describe('unbuiltKeys', () => {
  it('is empty when the working copy has just what the build has', () => {
    expect(unbuiltKeys(keys('a', 'b'), keys('b', 'a'))).toStrictEqual({
      added: [],
      removed: [],
    });
  });

  it('lists what the build lacks as added, and what it has that is gone as removed', () => {
    expect(unbuiltKeys(keys('a', 'b'), keys('b', 'c'))).toStrictEqual({
      added: ['c'],
      removed: ['a'],
    });
  });

  it('counts a deleted key as removed, built or not, and never as added', () => {
    expect(
      unbuiltKeys(keys('a', 'b'), keys('a', 'b', 'c'), ['b', 'c']),
    ).toStrictEqual({ added: [], removed: ['b', 'c'] });
  });

  it('takes a key that is a name of Object.prototype as any other', () => {
    expect(unbuiltKeys(keys('__proto__'), keys('constructor'))).toStrictEqual({
      added: ['constructor'],
      removed: ['__proto__'],
    });
  });
});

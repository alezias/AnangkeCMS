import { describe, expect, it } from 'vitest';
import {
  codeNamesOf,
  codeSourceOf,
  codeTextOf,
  valueAtPath,
} from './placeholders.ts';

describe('codeNamesOf', () => {
  it.each([
    ['Ship from {threshold}.', ['threshold']],
    ['{store} and {city} and {store}', ['store', 'city', 'store']],
    ['{pay-1_x} at {A}', ['pay-1_x', 'A']],
    ['no code here', []],
    ['{ spaced }, {}, {a b}, {a.b}, {a/b}', []],
    ['{{x}', ['x']],
  ])('finds the codes of %j', (text, names) => {
    expect(codeNamesOf(text)).toEqual(names);
  });
});

describe('codeSourceOf', () => {
  it('splits a from at its #, so the field may hold dots', () => {
    expect(codeSourceOf('settings/shipping#rates.threshold')).toEqual({
      key: 'settings/shipping',
      path: 'rates.threshold',
    });
  });
});

describe('codeTextOf', () => {
  it.each([
    [30, '30'],
    [1.5, '1.5'],
    [0, '0'],
    ['30', '30'],
    [' ', ' '],
    ['x'.repeat(40), 'x'.repeat(40)],
    ['x'.repeat(41), 'x'.repeat(40)],
    ['😀'.repeat(41), '😀'.repeat(40)],
  ])('draws %j as %j', (value, text) => {
    expect(codeTextOf(value)).toBe(text);
  });

  it.each([[true], [null], [undefined], [{}], [[]], [['30']], ['']])(
    'draws no text for %j, which leaves the code as written',
    (value) => {
      expect(codeTextOf(value)).toBeUndefined();
    },
  );
});

describe('valueAtPath', () => {
  const value = { rates: { threshold: 30 }, list: [5], nothing: null };

  it.each([
    ['rates.threshold', 30],
    ['list.0', 5],
    ['nothing', null],
    ['rates.missing', undefined],
    ['rates.threshold.deeper', undefined],
    ['missing.threshold', undefined],
  ])('reads %j', (path, found) => {
    expect(valueAtPath(value, path)).toBe(found);
  });

  it.each(['constructor', 'toString', '__proto__', 'rates.constructor'])(
    'reads own properties only: %j finds nothing',
    (path) => {
      expect(valueAtPath(value, path)).toBeUndefined();
    },
  );

  it('finds nothing in a value that is not an object', () => {
    expect(valueAtPath(undefined, 'a')).toBeUndefined();
    expect(valueAtPath('text', 'length')).toBeUndefined();
  });
});

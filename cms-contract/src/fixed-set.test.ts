import { describe, expect, it } from 'vitest';
import {
  branchesOf,
  isText,
  propertiesOf,
  setSize,
  unwrapped,
} from './fixed-set.ts';

const text = { type: 'string' };
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
});
const part = () => object({ title: text, n: { type: 'number' } });
const nul = { type: 'null' };

describe('branchesOf', () => {
  it('reads the object branches of anyOf and oneOf, and nothing else', () => {
    expect(branchesOf({ anyOf: [text, 1, null], oneOf: [nul] })).toStrictEqual([
      text,
      nul,
    ]);
    expect(branchesOf({ anyOf: 'no' })).toStrictEqual([]);
  });
});

describe('unwrapped', () => {
  it('takes the one schema of a nullable one, and keeps any other', () => {
    expect(unwrapped({ anyOf: [text, nul] })).toBe(text);
    const two = { anyOf: [text, { type: 'number' }] };
    expect(unwrapped(two)).toBe(two);
    const none = { anyOf: [nul] };
    expect(unwrapped(none)).toBe(none);
    expect(unwrapped(text)).toBe(text);
  });
});

describe('propertiesOf', () => {
  it('reads the properties that are schemas', () => {
    expect(propertiesOf(object({ a: text, b: 2 }))).toStrictEqual([
      ['a', text],
    ]);
    expect(propertiesOf({ properties: [text] })).toStrictEqual([]);
    expect(propertiesOf({})).toStrictEqual([]);
  });
});

describe('isText', () => {
  it('takes a plain or nullable string', () => {
    expect(isText(text)).toBe(true);
    expect(isText({ anyOf: [text, nul] })).toBe(true);
  });

  it.each([
    ['a number', { type: 'number' }],
    ['a marker', { type: 'string', cms: 'image' }],
    ['a format', { type: 'string', format: 'email' }],
    ['a choice', { type: 'string', enum: ['a'] }],
    ['a constant', { type: 'string', const: 'a' }],
  ])('does not take %s', (_, value) => {
    expect(isText(value)).toBe(false);
  });
});

describe('setSize', () => {
  it('counts the parts of three or more objects with a text field in all', () => {
    expect(setSize(object({ a: part(), b: part(), c: part() }))).toBe(3);
    expect(
      setSize(object({ a: part(), b: part(), c: part(), d: part() })),
    ).toBe(4);
  });

  it.each([
    ['two parts', { a: part(), b: part() }],
    ['a part that is not an object', { a: part(), b: part(), c: text }],
    ['an empty part', { a: part(), b: part(), c: object({}) }],
    [
      'no text field in all',
      { a: part(), b: part(), c: object({ name: text }) },
    ],
    [
      'a text field missing from a middle part',
      { a: part(), b: object({ name: text }), c: part() },
    ],
  ])('finds none with %s', (_, parts) => {
    expect(setSize(object(parts))).toBeUndefined();
  });

  it('finds none in a schema with no parts', () => {
    expect(setSize(text)).toBeUndefined();
  });

  it('follows parts and their fields that point elsewhere', () => {
    const defs: Record<string, Record<string, unknown>> = {
      part: object({ title: { $ref: 'text' } }),
      text,
    };
    const set = object({
      a: { $ref: 'part' },
      b: { anyOf: [{ $ref: 'part' }, nul] },
      c: { $ref: 'part' },
    });
    const follow = (node: Readonly<Record<string, unknown>>) =>
      typeof node.$ref === 'string' ? (defs[node.$ref] ?? node) : node;
    expect(setSize(set, follow)).toBe(3);
    expect(setSize(set)).toBeUndefined();
  });
});

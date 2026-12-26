import { type FieldTree, fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import { refusalLine, refusalWords } from './refusal.ts';

const SCHEMA = {
  type: 'object',
  required: ['price'],
  properties: {
    name: { type: 'string', minLength: 3, maxLength: 5 },
    price: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 },
    stock: { type: 'number', minimum: 1, maximum: 5 },
    link: { type: 'string', format: 'uri' },
    mail: { type: 'string', format: 'email' },
    code: { type: 'string', pattern: '^[a-z]+$' },
    tags: {
      type: 'array',
      minItems: 1,
      maxItems: 2,
      items: { type: 'string', minLength: 2 },
    },
    cards: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title'],
        properties: { title: { type: 'string' }, note: { type: 'string' } },
      },
    },
  },
};

function treeOf(value: unknown): FieldTree {
  return fieldTree({
    document: { format: 'json' },
    entry: { schema: SCHEMA },
    value,
  });
}

function node(key: string) {
  return treeOf({}).fields.find((field) => field.key === key);
}

const LIBRARY = 'Invalid input: expected string, received undefined';

describe('the words of a refused value', () => {
  it.each([
    ['name', 'ab', en.characters(en.atLeast(3))],
    ['name', 'abcdef', en.characters(en.atMost(5))],
    ['price', 0, en.moreThan(0)],
    ['price', 10, en.lessThan(10)],
    ['stock', 0, en.atLeast(1)],
    ['stock', 6, en.atMost(5)],
    ['tags', [], en.atLeast(1)],
    ['tags', ['aa', 'bb', 'cc'], en.atMost(2)],
    ['price', '', en.requiredField],
    ['link', 'here', en.wrongAddress],
    ['mail', 'me', en.wrongEmail],
    ['code', 'A1', en.wrongFormat],
    ['name', 'abc', en.notAccepted],
  ])('words what %s holding %j lacks', (key, value, words) => {
    expect(refusalWords(LIBRARY, node(key), value, en)).toBe(words);
  });

  it("keeps the site's own message for a rule the editor has no words for", () => {
    expect(refusalWords('Pick another name', node('name'), 'abc', es)).toBe(
      'Pick another name',
    );
  });

  it("never shows the schema library's text, with no field either", () => {
    expect(refusalWords(LIBRARY, undefined, undefined, es)).toBe(
      es.notAccepted,
    );
  });
});

describe('a line of a refused Save', () => {
  const described = (value: unknown) => ({
    tree: treeOf(value),
    format: 'json',
  });
  const textOf = (...line: Parameters<typeof refusalLine>) =>
    refusalLine(...line).text;

  it('names a row by its own words, and by its position without them', () => {
    const value = { cards: [{ title: '', note: 'Monday' }, { title: '' }] };
    const line = (index: number) =>
      textOf(described(value), value, ['cards', index, 'title'], undefined, en);
    expect(line(0)).toBe(
      `${en.fieldPathLabel(['Cards', 'Monday', 'Title'])}: ${en.emptyValue}`,
    );
    expect(line(1)).toBe(
      `${en.fieldPathLabel(['Cards', en.itemTitle(2), 'Title'])}: ${en.emptyValue}`,
    );
  });

  it('says empty, not the sentence under the field, and words an item of a list', () => {
    const value = { price: '', tags: ['a'] };
    expect(textOf(described(value), value, ['price'], LIBRARY, es)).toBe(
      `Price: ${es.emptyValue}`,
    );
    expect(textOf(described(value), value, ['tags', 0], LIBRARY, es)).toContain(
      es.characters(es.atLeast(2)),
    );
  });

  it('gives the words alone for a path into no field', () => {
    expect(textOf(described({}), {}, [], 'Too many pages', en)).toBe(
      'Too many pages',
    );
  });
});

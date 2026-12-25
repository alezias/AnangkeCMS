import { describe, expect, it } from 'vitest';
import { schemaNotes } from './schema-notes.ts';

const text = { type: 'string', title: 'T' };
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  title: 'T',
  properties,
});
const notesOf = (properties: Record<string, unknown>, names = ['pages']) =>
  schemaNotes(object(properties), 'pages', names);

describe('schemaNotes: titles', () => {
  it('finds nothing in no schema, and nothing untitled where each field has a title or a label', () => {
    const none = { untitled: [], plainLinks: [], sets: [] };
    expect(schemaNotes(undefined, 'pages', [])).toStrictEqual(none);
    expect(
      notesOf({ a: text, b: { type: 'string', ui: { label: 'B' } } }),
    ).toStrictEqual(none);
  });

  it('names fields with no title at every depth, once each', () => {
    const inner = { type: 'string' };
    expect(
      notesOf({
        a: inner,
        list: { type: 'array', title: 'T', items: object({ b: inner }) },
        map: {
          type: 'object',
          title: 'T',
          additionalProperties: object({ c: inner }),
        },
        choice: {
          title: 'T',
          oneOf: [object({ d: inner }), object({ d: inner })],
        },
      }).untitled,
    ).toStrictEqual(['a', 'list[].b', 'map.*.c', 'choice.d']);
  });

  it('takes the title of a nullable field from either side', () => {
    const nullable = (value: unknown) => ({
      anyOf: [value, { type: 'null' }],
    });
    expect(
      notesOf({
        inside: nullable(text),
        outside: { ...nullable({ type: 'string' }), title: 'T' },
        none: nullable({ type: 'string' }),
      }).untitled,
    ).toStrictEqual(['none']);
  });

  it('leaves out constants, $schema and hidden fields', () => {
    expect(
      notesOf({
        $schema: { type: 'string' },
        type: { type: 'string', const: 'hero' },
        a: { type: 'string', ui: { hidden: true } },
        b: {
          anyOf: [{ type: 'string', ui: { hidden: true } }, { type: 'null' }],
        },
        c: { type: 'string', ui: { hidden: false } },
      }).untitled,
    ).toStrictEqual(['c']);
  });
});

describe('schemaNotes: links', () => {
  const links = (name: string, value: unknown, collections: string[]) =>
    schemaNotes(object({ [name]: value }), 'blog', collections).plainLinks;

  it.each([
    ['author', 'authors'],
    ['authors', 'authors'],
    ['Author', 'authors'],
    ['category', 'categories'],
    ['categories', 'categories'],
    ['team', 'team'],
  ])('takes the text field %s for a link to %s', (name, collection) => {
    expect(links(name, text, ['blog', collection])).toStrictEqual([
      { path: name, collection },
    ]);
  });

  it('takes a list of texts and a nullable text too', () => {
    const found = [{ path: 'author', collection: 'authors' }];
    expect(
      links('author', { type: 'array', title: 'T', items: text }, ['authors']),
    ).toStrictEqual(found);
    expect(
      links('author', { anyOf: [text, { type: 'null' }] }, ['authors']),
    ).toStrictEqual(found);
  });

  it.each([
    ['a reference', { type: 'string', cms: 'reference' }],
    ['a date', { type: 'string', format: 'date' }],
    ['a choice', { type: 'string', enum: ['a'] }],
    ['a number', { type: 'number' }],
    ['a list of numbers', { type: 'array', items: { type: 'number' } }],
    ['a list with no items', { type: 'array' }],
  ])('does not take %s for a link', (_, value) => {
    expect(links('author', value, ['authors'])).toStrictEqual([]);
  });

  it('does not take a field for a link to its own collection or to no collection', () => {
    expect(links('blog', text, ['blog'])).toStrictEqual([]);
    expect(links('autho', text, ['authors'])).toStrictEqual([]);
  });
});

describe('schemaNotes: sets that look like lists', () => {
  const part = object({ title: text, icon: { type: 'number', title: 'T' } });
  const sets = (value: unknown) => notesOf({ cards: value }).sets;

  it('finds three or more objects with a text field in all', () => {
    expect(sets(object({ a: part, b: part, c: part }))).toStrictEqual([
      { path: 'cards', parts: 3 },
    ]);
    expect(sets(object({ a: part, b: part, c: part, d: part }))).toStrictEqual([
      { path: 'cards', parts: 4 },
    ]);
  });

  it('finds one in a list, under a nullable part and at depth', () => {
    const set = object({
      a: part,
      b: part,
      c: { anyOf: [part, { type: 'null' }] },
    });
    expect(sets({ type: 'array', title: 'T', items: set })).toStrictEqual([
      { path: 'cards[]', parts: 3 },
    ]);
  });

  it.each([
    ['two parts', { a: part, b: part }],
    ['a part that is not an object', { a: part, b: part, c: text }],
    ['no text field in all', { a: part, b: part, c: object({ name: text }) }],
    [
      'a shared field that is not text',
      {
        a: object({ n: { type: 'number' } }),
        b: object({ n: { type: 'number' } }),
        c: object({ n: { type: 'number' } }),
      },
    ],
  ])('finds none with %s', (_, parts) => {
    expect(sets(object(parts))).toStrictEqual([]);
  });

  it('does not take the root of a document for a set', () => {
    expect(notesOf({ a: part, b: part, c: part }).sets).toStrictEqual([]);
  });
});

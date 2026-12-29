import { type FieldNode, type FieldTree, fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import { errorTreeOf } from './field-errors.ts';
import { refusalLine, refusalWords, rowRefusal } from './refusal.ts';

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

describe('the words of a value at or inside its limits', () => {
  it.each([
    ['tags', ['aa']],
    ['tags', ['aa', 'bb']],
    ['name', 'abcde'],
    ['stock', 1],
    ['stock', 3],
    ['stock', 5],
    ['price', 5],
  ])('names no limit for %s holding %j', (key, value) => {
    expect(refusalWords(LIBRARY, node(key), value, en)).toBe(en.notAccepted);
  });

  it.each([
    // An optional field left empty is not asked to be filled.
    ['stock', ''],
    // A limit is of a value of the field's own kind.
    ['stock', '0'],
    ['tags', 'abc'],
  ])(
    'names no limit for %s holding %j, another kind of value',
    (key, value) => {
      expect(refusalWords(LIBRARY, node(key), value, en)).toBe(en.notAccepted);
    },
  );

  it.each(['text', 'markdown'] as const)(
    'words the length and the address of a %s field as of a one-line one',
    (kind) => {
      const of = (key: string) => ({ ...node(key), kind }) as FieldNode;
      expect(refusalWords(LIBRARY, of('name'), 'ab', en)).toBe(
        en.characters(en.atLeast(3)),
      );
      expect(refusalWords(LIBRARY, of('link'), 'here', en)).toBe(
        en.wrongAddress,
      );
    },
  );
});

/** A Markdown document whose sections are rows of types, one with rows of its own. */
const SECTIONS = {
  type: 'object',
  properties: {
    sections: {
      type: 'array',
      items: {
        cmsDiscriminator: 'type',
        oneOf: [
          {
            type: 'object',
            required: ['type'],
            properties: {
              type: { const: 'steps' },
              note: { type: 'string', minLength: 3 },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { label: { type: 'string', minLength: 3 } },
                },
              },
            },
          },
          {
            type: 'object',
            required: ['type'],
            properties: { type: { const: 'other' } },
          },
        ],
      },
    },
  },
};

describe('a line of a refused Save, by where its path leads', () => {
  const described = (value: unknown) => ({
    tree: treeOf(value),
    format: 'json',
  });
  const lineOf = (value: unknown, path: (string | number)[]) =>
    refusalLine(described(value), value, path, LIBRARY, en).text;

  it('reads a field of a row of a Markdown front matter, and names every row above it', () => {
    const value = {
      data: {
        sections: [
          { type: 'steps', note: '', steps: [{ label: 'ab' }] },
          { type: 'other' },
        ],
      },
      body: '',
    };
    const tree = fieldTree({
      document: { format: 'md' },
      entry: { schema: SECTIONS },
      value,
    });
    const text = (path: (string | number)[]) =>
      refusalLine({ tree, format: 'md' }, value, path, LIBRARY, en).text;
    expect(text(['data', 'sections', 0, 'steps', 0, 'label'])).toBe(
      `${en.fieldPathLabel(['Sections', 'Steps', 'Steps', 'ab', 'Label'])}: ${en.characters(en.atLeast(3))}`,
    );
    // An optional field of a row is not an item: empty, it keeps its limit.
    expect(text(['data', 'sections', 0, 'note'])).toBe(
      `${en.fieldPathLabel(['Sections', 'Steps', 'Note'])}: ${en.characters(en.atLeast(3))}`,
    );
  });

  it('says an emptied item of a list is empty, and not an optional field', () => {
    expect(lineOf({ tags: [''] }, ['tags', 0])).toContain(`: ${en.emptyValue}`);
    expect(lineOf({ name: '' }, ['name'])).toBe(
      `Name: ${en.characters(en.atLeast(3))}`,
    );
  });

  it('says a field with no message is empty', () => {
    expect(refusalLine(described({}), {}, ['name'], undefined, en).text).toBe(
      `Name: ${en.emptyValue}`,
    );
  });

  it('names a row of no known list by its position', () => {
    expect(lineOf({ extra: ['x'] }, ['extra', 0])).toBe(
      `${en.fieldPathLabel(['extra', en.itemTitle(1)])}: ${en.notAccepted}`,
    );
  });

  it("words the body of a Markdown document from the body's own field", () => {
    const tree = {
      ...treeOf({}),
      body: { ...node('name'), kind: 'markdown' } as FieldNode,
    };
    expect(
      refusalLine(
        { tree, format: 'md' },
        { data: {}, body: 'ab' },
        ['body'],
        LIBRARY,
        en,
      ).text,
    ).toContain(en.characters(en.atLeast(3)));
  });
});

describe('the first refusal inside a row', () => {
  const card = () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            cards: {
              type: 'array',
              items: {
                type: 'object',
                required: ['title'],
                properties: {
                  title: { type: 'string', maxLength: 5 },
                  steps: {
                    type: 'array',
                    minItems: 3,
                    items: { type: 'string' },
                  },
                  links: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: { label: { type: 'string', maxLength: 2 } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      value: {},
    });
    const [cards] = tree.fields;
    if (cards?.kind !== 'list') throw new Error('no list');
    return cards.item;
  };
  const said = (
    value: unknown,
    paths: readonly (readonly (string | number)[])[],
    strings = en,
  ) =>
    rowRefusal(
      card(),
      value,
      errorTreeOf(
        paths.map((path) => ({ key: 'a', path: [...path], message: LIBRARY })),
        'a',
      ),
      strings,
    );

  it('names the field and says what it lacks, in the words of the list of Save', () => {
    expect(said({ title: 'Too long' }, [['title']])).toBe(
      `Title: ${en.characters(en.atMost(5))}`,
    );
    expect(said({ title: 'ok', steps: ['one'] }, [['steps']])).toBe(
      `Steps: ${en.atLeast(3)}`,
    );
    expect(said({ title: 'Too long' }, [['title']], es)).toBe(
      `Title: ${es.characters(es.atMost(5))}`,
    );
  });

  it('finds it at any depth, and names the innermost field', () => {
    expect(said({ links: [{ label: 'abc' }] }, [['links', 0, 'label']])).toBe(
      `Label: ${en.characters(en.atMost(2))}`,
    );
  });

  it('leaves an empty required field to the count, and says the next refusal', () => {
    const value = { title: '', steps: ['one'] };
    expect(said(value, [['title']])).toBeUndefined();
    expect(said(value, [['title'], ['steps']])).toBe(`Steps: ${en.atLeast(3)}`);
  });

  it('keeps the key of a field the form does not know, and the site’s own message', () => {
    expect(
      rowRefusal(
        card(),
        {},
        errorTreeOf(
          [{ key: 'a', path: ['constructor'], message: 'Not that one' }],
          'a',
        ),
        en,
      ),
    ).toBe('constructor: Not that one');
  });

  it('says nothing with no refusal', () => {
    expect(rowRefusal(card(), {}, undefined, en)).toBeUndefined();
    expect(said({}, [])).toBeUndefined();
  });
});

import { type FieldNode, fieldTree } from 'cms-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteAdd } from './add-numbers.ts';
import { withSamples } from './samples.ts';

/** An object schema: every field is required but those named in `optional`. */
function objectOf(
  properties: Record<string, unknown>,
  optional: readonly string[] = [],
) {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)),
  };
}

function treeOf(properties: Record<string, unknown>) {
  return fieldTree({
    document: { format: 'json' },
    entry: { schema: objectOf(properties) },
  });
}

const firstOf = (collection: string): string => `first of ${collection}`;

/** The sample of one required field of a new document. */
function sampleOf(schema: unknown): unknown {
  const tree = treeOf({ shoe_size: schema });
  const copy = withSamples(tree, {}, undefined, firstOf);
  return (copy as Record<string, unknown>).shoe_size;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-03-04T15:16:17Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('withSamples: the sample of each kind of field', () => {
  const text = { type: 'string' };
  it.each<[string, unknown, unknown]>([
    ['a text: its label', text, 'Shoe size'],
    ['a text cut to its maximum', { ...text, maxLength: 3 }, 'Sho'],
    ['a text at its minimum', { ...text, minLength: 12 }, 'Shoe size Sh'],
    ['a markdown text', { ...text, ui: { widget: 'markdown' } }, 'Shoe size'],
    ['a text area', { ...text, ui: { widget: 'textarea' } }, 'Shoe size'],
    ['an address', { ...text, format: 'uri' }, 'https://example.com'],
    ['an email', { ...text, format: 'email' }, 'name@example.com'],
    ['a public image: none', { ...text, ui: { widget: 'public-image' } }, ''],
    ['an image: none', { ...text, cms: 'image' }, ''],
    ['a number', { type: 'number' }, 1],
    ['a number at its minimum', { type: 'number', minimum: 5 }, 5],
    ['a number whose minimum is zero', { type: 'number', minimum: 0 }, 0],
    ['a number over a limit', { type: 'number', exclusiveMinimum: 4 }, 5],
    ['a number of a low maximum', { type: 'number', maximum: -2 }, -2],
    ['a number of a high maximum', { type: 'number', maximum: 9 }, 1],
    ['a number under a limit', { type: 'number', exclusiveMaximum: 1 }, 0],
    ['a choice', { ...text, enum: ['left', 'right'] }, 'left'],
    ['a switch', { type: 'boolean' }, false],
    ['a day', { ...text, cms: 'date' }, '2026-03-04'],
    [
      'a time',
      { ...text, cms: 'date', format: 'date-time' },
      '2026-03-04T00:00:00Z',
    ],
    [
      'a reference',
      { ...text, cms: 'reference', collection: 'authors' },
      'first of authors',
    ],
    ['a list with no minimum', { type: 'array', items: text }, []],
    [
      'a list, at its minimum',
      { type: 'array', minItems: 2, items: text },
      ['Shoe size', 'Shoe size'],
    ],
    [
      'a list of groups',
      { type: 'array', minItems: 1, items: objectOf({ name: text }) },
      [{ name: 'Name' }],
    ],
    [
      'a group, whose optional field stays out',
      objectOf({ a: text, b: text }, ['b']),
      { a: 'A' },
    ],
    [
      'a block, of the first type',
      {
        cmsDiscriminator: 'type',
        oneOf: [
          objectOf({ type: { ...text, const: 'one' }, x: { type: 'number' } }),
          objectOf({ type: { ...text, const: 'two' } }),
        ],
      },
      { type: 'one', x: 1 },
    ],
    ['a value with no form of its own', { type: 'object' }, undefined],
  ])('fills %s', (_name, schema, expected) => {
    expect(sampleOf(schema)).toStrictEqual(expected);
  });
});

describe('withSamples: what is filled', () => {
  const text = { type: 'string' };
  const card = objectOf({ name: text, note: text }, ['note']);
  const cards = { type: 'array', minItems: 2, items: card };

  it('keeps every value of a new document and fills the rest', () => {
    const data = { title: 'Mine', cards: [{ name: '', note: '' }], other: 3 };
    const tree = treeOf({ title: text, cards });
    expect(withSamples(tree, data, undefined, firstOf)).toStrictEqual({
      title: 'Mine',
      // An empty optional field misses nothing.
      cards: [{ name: 'Name', note: '' }, { name: 'Name' }],
      other: 3,
    });
    // The draft itself is not written.
    expect(data.cards).toStrictEqual([{ name: '', note: '' }]);
  });

  it('fills only the added rows of a saved document, and leaves its emptied fields and short lists', () => {
    const tree = treeOf({ title: text, cards });
    const saved = { title: 'Old', cards: [{ name: 'A', note: 'n' }] };
    const old = { title: '', cards: [{ name: '', note: 'n' }] };
    expect(withSamples(tree, old, saved, firstOf)).toStrictEqual(old);
    const added = { title: '', cards: [{ name: '' }, { name: '', note: 'n' }] };
    expect(withSamples(tree, added, saved, firstOf)).toStrictEqual({
      title: '',
      cards: [{ name: 'Name' }, { name: '', note: 'n' }],
    });
  });

  it('finds a row added to a list of single values inside an old row', () => {
    const tree = treeOf({
      groups: {
        type: 'array',
        items: objectOf({ name: text, tags: { type: 'array', items: text } }),
      },
    });
    const saved = { groups: [{ name: 'A', tags: ['x'] }] };
    const data = { groups: [{ name: 'A', tags: ['x', ''] }] };
    expect(withSamples(tree, data, saved, firstOf)).toStrictEqual({
      groups: [{ name: 'A', tags: ['x', 'Tags'] }],
    });
  });

  it('fills a row added after one was removed, though it starts with the value the removed one had', () => {
    const tone = { ...text, enum: ['dark', 'light'] };
    const tree = treeOf({
      cards: { type: 'array', items: objectOf({ name: text, tone }) },
    });
    const saved = {
      cards: [
        { name: 'A', tone: 'dark' },
        { name: 'B', tone: 'dark' },
      ],
    };
    const data = { cards: [saved.cards[1], { name: '', tone: 'dark' }] };
    expect(withSamples(tree, data, saved, firstOf)).toStrictEqual({
      cards: [saved.cards[1], { name: 'Name', tone: 'dark' }],
    });
  });

  it('takes a block of another type than the saved one for a new one', () => {
    const tree = treeOf({
      blocks: {
        type: 'array',
        items: {
          cmsDiscriminator: 'type',
          oneOf: ['one', 'two'].map((type) =>
            objectOf({
              type: { ...text, const: type },
              same: text,
              more: text,
            }),
          ),
        },
      },
    });
    const saved = { blocks: [{ type: 'one', same: 's', more: 'm' }] };
    const data = { blocks: [{ type: 'two', same: 's', more: '' }] };
    expect(withSamples(tree, data, saved, firstOf)).toStrictEqual({
      blocks: [{ type: 'two', same: 's', more: 'More' }],
    });
  });

  it('keeps null where the schema takes it, and a value of another shape in an old document', () => {
    const orNull = (schema: unknown) => ({ anyOf: [schema, { type: 'null' }] });
    const tree = treeOf({
      seo: orNull(card),
      list: orNull(cards),
      cards,
      group: card,
    });
    const data = { seo: null, list: null };
    expect(withSamples(tree, data, undefined, firstOf)).toStrictEqual({
      seo: null,
      list: null,
      cards: [{ name: 'Name' }, { name: 'Name' }],
      group: { name: 'Name' },
    });
    const odd = { seo: null, list: null, cards: 'text', group: 'text' };
    expect(withSamples(tree, odd, {}, firstOf)).toStrictEqual(odd);
  });

  it('leaves a block of no known type as it is', () => {
    const tree = treeOf({
      block: {
        cmsDiscriminator: 'type',
        oneOf: [objectOf({ type: { ...text, const: 'one' } })],
      },
    });
    const data = { block: { type: 'gone' } };
    expect(withSamples(tree, data, undefined, firstOf)).toStrictEqual(data);
  });

  it('writes no refused key', () => {
    const tree = treeOf({ constructor: text, a: text });
    expect(withSamples(tree, {}, undefined, firstOf)).toStrictEqual({ a: 'A' });
  });

  it('returns a document edited as one json field as it is', () => {
    const whole: FieldNode = {
      kind: 'json',
      path: '',
      label: 'Document',
      hidden: false,
      required: true,
    };
    const data = { a: '' };
    const copy = withSamples({ fields: [whole] }, data, undefined, firstOf);
    expect(copy).toBe(data);
  });
});

describe('withSamples: a row added where a removed one stood', () => {
  it('has samples, also in a list that is under its minimum', () => {
    const tree = treeOf({
      cards: {
        type: 'array',
        minItems: 3,
        items: objectOf({ name: { type: 'string' } }),
      },
    });
    const saved = { cards: [{ name: 'A' }, { name: '' }] };
    const cards = [saved.cards[0], { name: '' }];
    noteAdd([saved.cards[0]], cards);
    expect(withSamples(tree, { cards }, saved, firstOf)).toStrictEqual({
      cards: [{ name: 'A' }, { name: '' }],
    });
    const changed = [{ name: 'Z' }, { name: '' }];
    noteAdd([changed[0]], changed);
    expect(withSamples(tree, { cards: changed }, saved, firstOf)).toStrictEqual(
      { cards: [{ name: 'Z' }, { name: 'Name' }] },
    );
  });
});

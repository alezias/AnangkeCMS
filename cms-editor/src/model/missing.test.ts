import { type FieldNode, type FieldTree, fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { noteAdd, storeAdds } from './add-numbers.ts';
import { asItem, missingFields, missingIn, savedRowsOf } from './missing.ts';

/** The tree of a YAML document whose collection's root is a union on `kind`, with the document's value. */
function rootUnionTree(value: unknown): FieldTree {
  return fieldTree({
    document: { format: 'yaml' },
    entry: {
      schema: {
        oneOf: [
          {
            type: 'object',
            properties: {
              kind: { type: 'string', const: 'text' },
              title: { type: 'string' },
            },
            required: ['kind', 'title'],
          },
          {
            type: 'object',
            properties: {
              kind: { type: 'string', const: 'count' },
              total: { type: 'number' },
            },
            required: ['kind', 'total'],
          },
        ],
        cmsDiscriminator: 'kind',
      },
    },
    value,
  });
}

function text(key: string, required = true, hidden = false): FieldNode {
  return {
    kind: 'string',
    path: key,
    key,
    label: key,
    hidden,
    ...(required ? { required: true as const } : {}),
  };
}

function tree(fields: FieldNode[], body?: FieldNode): FieldTree {
  return body === undefined ? { fields } : { fields, body };
}

const hasEmptyRequired = (tree: FieldTree, data: unknown, body: unknown) =>
  missingFields(tree, data, body, []).length > 0;

describe('hasEmptyRequired', () => {
  it('is true for a required field that is missing, null or empty text, and false for any other value', () => {
    const t = tree([text('title')]);
    expect(hasEmptyRequired(t, {}, undefined)).toBe(true);
    expect(hasEmptyRequired(t, { title: null }, undefined)).toBe(true);
    expect(hasEmptyRequired(t, { title: '' }, undefined)).toBe(true);
    expect(hasEmptyRequired(t, { title: 'A' }, undefined)).toBe(false);
    expect(hasEmptyRequired(t, { title: 0 }, undefined)).toBe(false);
    expect(hasEmptyRequired(t, { title: false }, undefined)).toBe(false);
  });
  it('ignores an optional field, a hidden field and a value that is not an object', () => {
    expect(hasEmptyRequired(tree([text('a', false)]), {}, undefined)).toBe(
      false,
    );
    expect(hasEmptyRequired(tree([text('a', true, true)]), {}, undefined)).toBe(
      false,
    );
    expect(hasEmptyRequired(tree([text('a')]), 'x', undefined)).toBe(true);
    expect(hasEmptyRequired(tree([text('a')]), [], undefined)).toBe(true);
  });
  it('reads a key by its own property only', () => {
    expect(
      hasEmptyRequired(tree([text('hasOwnProperty')]), {}, undefined),
    ).toBe(true);
    expect(hasEmptyRequired(tree([text('valueOf')]), {}, undefined)).toBe(true);
  });
  it('is false for a whole-file json document', () => {
    const whole: FieldNode = {
      kind: 'json',
      path: '',
      label: 'x',
      hidden: false,
      required: true,
    };
    expect(hasEmptyRequired(tree([whole]), null, undefined)).toBe(false);
  });
  it('looks inside a required group whether or not it has a value, and inside an optional group only when it has one', () => {
    const group: FieldNode = {
      kind: 'group',
      path: 'seo',
      key: 'seo',
      label: 'seo',
      hidden: false,
      required: true,
      fields: [text('seo.title')].map((f) => ({ ...f, key: 'title' })),
    };
    const t = tree([group]);
    expect(hasEmptyRequired(t, {}, undefined)).toBe(true);
    expect(hasEmptyRequired(t, { seo: { title: '' } }, undefined)).toBe(true);
    const o = tree([
      {
        kind: 'group',
        path: 'seo',
        key: 'seo',
        label: 'seo',
        hidden: false,
        fields: [{ ...text('seo.title'), key: 'title' }],
      },
    ]);
    expect(hasEmptyRequired(o, {}, undefined)).toBe(false);
    expect(hasEmptyRequired(o, { seo: null }, undefined)).toBe(false);
    expect(hasEmptyRequired(o, { seo: { title: '' } }, undefined)).toBe(true);
    expect(hasEmptyRequired(o, { seo: {} }, undefined)).toBe(true);
  });
  it('looks inside each row of a list, and a required item that is empty', () => {
    const row: FieldNode = {
      kind: 'group',
      path: 'items[]',
      label: 'item',
      hidden: false,
      fields: [{ ...text('items[].name'), key: 'name' }],
    };
    const list: FieldNode = {
      kind: 'list',
      path: 'items',
      key: 'items',
      label: 'items',
      hidden: false,
      item: row,
    };
    const t = tree([list]);
    expect(hasEmptyRequired(t, {}, undefined)).toBe(false);
    expect(hasEmptyRequired(t, { items: 'x' }, undefined)).toBe(false);
    expect(
      hasEmptyRequired(t, { items: [{ name: 'a' }, { name: '' }] }, undefined),
    ).toBe(true);
    expect(
      hasEmptyRequired(t, { items: [{ name: 'a' }, { name: 'b' }] }, undefined),
    ).toBe(false);
    const strings: FieldNode = {
      ...list,
      item: {
        kind: 'string',
        path: 'items[]',
        label: 'i',
        hidden: false,
        required: true,
      },
    };
    expect(
      hasEmptyRequired(tree([strings]), { items: ['a', ''] }, undefined),
    ).toBe(true);
  });
  it('looks inside the branch a block names, and skips a block that names none', () => {
    const union: FieldNode = {
      kind: 'union',
      path: 'blocks',
      key: 'blocks',
      label: 'blocks',
      hidden: false,
      discriminator: 'type',
      branches: [
        { type: 'hero', fields: [{ ...text('blocks.title'), key: 'title' }] },
      ],
    };
    const t = tree([union]);
    expect(
      hasEmptyRequired(t, { blocks: { type: 'hero', title: '' } }, undefined),
    ).toBe(true);
    expect(
      hasEmptyRequired(t, { blocks: { type: 'hero', title: 'T' } }, undefined),
    ).toBe(false);
    expect(
      hasEmptyRequired(t, { blocks: { type: 'other', title: '' } }, undefined),
    ).toBe(false);
    expect(hasEmptyRequired(t, { blocks: { title: '' } }, undefined)).toBe(
      false,
    );
  });
  it('checks a required body', () => {
    const body: FieldNode = {
      kind: 'markdown',
      path: 'body',
      label: 'Body',
      hidden: false,
      required: true,
    };
    const t = tree([text('a', false)], body);
    expect(hasEmptyRequired(t, { a: 'x' }, '')).toBe(true);
    expect(hasEmptyRequired(t, { a: 'x' }, 'Text')).toBe(false);
    expect(hasEmptyRequired(tree([text('a', false)]), {}, '')).toBe(false);
  });
});

describe('hasEmptyRequired: refused keys and nullable fields', () => {
  it('skips a field with a refused key, and every field under it', () => {
    for (const key of ['constructor', 'toString', '__proto__']) {
      const group: FieldNode = {
        kind: 'group',
        path: key,
        key,
        label: key,
        hidden: false,
        required: true,
        fields: [{ ...text(`${key}.a`), key: 'a' }],
      };
      expect(hasEmptyRequired(tree([text(key)]), {}, undefined)).toBe(false);
      expect(hasEmptyRequired(tree([group]), {}, undefined)).toBe(false);
    }
  });
  it('accepts null for a required nullable field, and refuses missing and empty text there', () => {
    const nullable: FieldNode = { ...text('nick'), nullable: true };
    const t = tree([nullable]);
    expect(hasEmptyRequired(t, { nick: null }, undefined)).toBe(false);
    expect(hasEmptyRequired(t, { nick: '' }, undefined)).toBe(true);
    expect(hasEmptyRequired(t, {}, undefined)).toBe(true);
    expect(hasEmptyRequired(t, { nick: 'x' }, undefined)).toBe(false);
  });
});

describe('hasEmptyRequired: a nullable group', () => {
  const seo = (required: boolean): FieldNode => ({
    kind: 'group',
    path: 'seo',
    key: 'seo',
    label: 'seo',
    hidden: false,
    nullable: true,
    ...(required ? { required: true as const } : {}),
    fields: [{ ...text('seo.title'), key: 'title' }],
  });
  it('is satisfied by null as a whole, and still checks a present value', () => {
    for (const required of [true, false]) {
      const t = tree([seo(required)]);
      expect(hasEmptyRequired(t, { seo: null }, undefined)).toBe(false);
      expect(hasEmptyRequired(t, { seo: { title: '' } }, undefined)).toBe(true);
      expect(hasEmptyRequired(t, { seo: { title: 'T' } }, undefined)).toBe(
        false,
      );
    }
  });
  it('still refuses a required nullable group that is missing', () => {
    expect(hasEmptyRequired(tree([seo(true)]), {}, undefined)).toBe(true);
  });
});

describe('hasEmptyRequired: a root union', () => {
  it('checks the required fields of the branch its value names', () => {
    expect(
      hasEmptyRequired(
        rootUnionTree({ kind: 'text' }),
        { kind: 'text' },
        undefined,
      ),
    ).toBe(true);
    expect(
      hasEmptyRequired(
        rootUnionTree({ kind: 'text', title: '' }),
        { kind: 'text', title: '' },
        undefined,
      ),
    ).toBe(true);
    expect(
      hasEmptyRequired(
        rootUnionTree({ kind: 'text', title: 'Hi' }),
        { kind: 'text', title: 'Hi' },
        undefined,
      ),
    ).toBe(false);
    expect(
      hasEmptyRequired(
        rootUnionTree({ kind: 'count', total: 0 }),
        { kind: 'count', total: 0 },
        undefined,
      ),
    ).toBe(false);
  });

  it('checks nothing when its value names no branch: the whole file is one json field', () => {
    const value = { kind: 'nope', title: '' };
    expect(hasEmptyRequired(rootUnionTree(value), value, undefined)).toBe(
      false,
    );
  });

  it('skips the discriminator, which is hidden in the branch, even when it is required and missing', () => {
    const discriminator = { ...text('kind'), hidden: true };
    expect(
      hasEmptyRequired(
        tree([discriminator, text('title')]),
        { title: 'Hi' },
        undefined,
      ),
    ).toBe(false);
    expect(
      hasEmptyRequired(
        tree([discriminator, text('title')]),
        { title: '' },
        undefined,
      ),
    ).toBe(true);
  });
});

describe('what a list still misses', () => {
  const list = fieldTree({
    document: { format: 'json' },
    entry: {
      schema: {
        type: 'object',
        required: ['tags'],
        properties: {
          tags: {
            type: 'array',
            minItems: 2,
            items: { type: 'string', minLength: 2 },
          },
        },
      },
    },
    value: {},
  }).fields[0] as FieldNode;

  it('counts an empty item that the site would refuse, and the minimum only when asked', () => {
    expect(missingIn(list, [''], ['tags'], false)).toStrictEqual([['tags', 0]]);
    expect(missingIn(list, [''], ['tags'], true)).toStrictEqual([
      ['tags'],
      ['tags', 0],
    ]);
  });

  it('needs an item only when its kind or a rule of it refuses an empty one', () => {
    expect(asItem(text('a', false)).required).not.toBe(true);
    expect(
      asItem({ ...text('a', false), minLength: 1 } as FieldNode).required,
    ).toBe(true);
  });

  it('asks for a number in a row, but not in a document with no schema', () => {
    const number: FieldNode = {
      kind: 'number',
      path: 'n[]',
      label: 'N',
      hidden: false,
    };
    expect(asItem(number).required).toBe(true);
    expect(asItem({ ...number, inferred: true })).not.toHaveProperty(
      'required',
    );
  });
});

const union = (): FieldNode => ({
  kind: 'union',
  path: 'r[]',
  label: 'R',
  hidden: false,
  discriminator: 'type',
  branches: [],
});

/** A list's item: a required group of these required fields. */
function groupOf(properties: Record<string, unknown>): FieldNode {
  const item = {
    type: 'object',
    properties,
    required: Object.keys(properties),
  };
  const [list] = fieldTree({
    document: { format: 'json' },
    entry: {
      schema: {
        type: 'object',
        properties: { rows: { type: 'array', items: item } },
      },
    },
  }).fields;
  if (list?.kind !== 'list') throw new Error('no list');
  return list.item;
}

describe('the saved row of each row', () => {
  const text = { type: 'string' };

  it('keeps a link whose two values both changed as the saved one', () => {
    const item = groupOf({ label: text, href: text });
    const saved = [{ label: 'A', href: '/a' }];
    expect(
      savedRowsOf([{ label: 'B', href: '/b' }], saved, item),
    ).toStrictEqual([saved[0]]);
  });

  it('keeps an edited row that only shares what Add gives, where another was removed', () => {
    const item = groupOf({
      title: text,
      tone: { ...text, enum: ['dark', 'light'] },
    });
    const saved = [
      { title: 'One', tone: 'dark' },
      { title: 'Two', tone: 'dark' },
    ];
    expect(
      savedRowsOf([{ title: 'Dos', tone: 'dark' }], saved, item),
    ).toStrictEqual([saved[0]]);
  });

  it('pairs a row by equality, then by a value it kept, and leaves a new row unpaired', () => {
    const saved = [{ title: 'One', note: '' }, { title: 'Two' }];
    expect(
      savedRowsOf(
        [{ title: '' }, { title: 'Two' }, { title: 'One', note: 'n' }],
        saved,
      ),
    ).toStrictEqual([undefined, saved[1], saved[0]]);
  });

  it('does not pair blocks of two types', () => {
    const saved = [{ type: 'a', title: 'One' }];
    expect(
      savedRowsOf([{ type: 'b', title: 'One' }], saved, union()),
    ).toStrictEqual([undefined]);
  });

  it('pairs no row at its place with one of another type, or with one already paired', () => {
    expect(
      savedRowsOf(
        [{ type: 'b', title: 'N' }],
        [{ type: 'a', title: 'One' }],
        union(),
      ),
    ).toStrictEqual([undefined]);
    const saved = [{ title: 'One' }];
    expect(savedRowsOf([{ title: 'New' }, saved[0]], saved)).toStrictEqual([
      undefined,
      saved[0],
    ]);
  });

  it('pairs an edited value of a list of values, and not an empty one', () => {
    expect(savedRowsOf(['', 'changed'], ['old'])).toStrictEqual([
      undefined,
      'old',
    ]);
    expect(savedRowsOf(['a'], undefined)).toStrictEqual([undefined]);
  });
});

describe('a saved row that was edited, and a row made by Add', () => {
  const text = { type: 'string' };
  const item = groupOf({
    name: text,
    tone: { ...text, enum: ['dark', 'light'] },
  });
  const a = { name: 'A', tone: 'dark' };
  const b = { name: 'B', tone: 'dark' };
  const c = { name: 'C', tone: 'dark' };
  const saved = [a, b, c];
  /** What Add gives, and what is left of a row once its name is cleared. */
  const blank = () => ({ name: '', tone: 'dark' });

  it.each<[string, readonly unknown[], readonly unknown[]]>([
    ['the first row, one field cleared', [blank(), b, c], [a, b, c]],
    ['a middle row, one field cleared', [a, blank(), c], [a, b, c]],
    ['the last row, one field cleared', [a, b, blank()], [a, b, c]],
    ['every row cleared', [blank(), blank(), blank()], [a, b, c]],
    ['every value changed', [{ name: 'X', tone: 'light' }, b, c], [a, b, c]],
    ['a reordered list, a moved row cleared', [b, blank(), c], [b, a, c]],
    ['a row removed, the one after it cleared', [blank(), c], [a, c]],
    [
      'a row removed, the last one edited',
      [a, { name: 'Z', tone: 'dark' }],
      [a, b],
    ],
    // The same values as removing the last row and adding one.
    ['the last row cleared, or removed and added', [a, b, blank()], [a, b, c]],
  ])('reads as saved: %s', (_name, rows, expected) => {
    expect(savedRowsOf(rows, saved, item)).toStrictEqual(expected);
  });

  it.each<[string, readonly unknown[], readonly unknown[]]>([
    ['added at the end', [a, b, c, blank()], [a, b, c, undefined]],
    ['added and moved up', [blank(), a, b, c], [undefined, a, b, c]],
    ['the first row removed, one added', [b, c, blank()], [b, c, undefined]],
    ['a middle row removed, one added', [a, c, blank()], [a, c, undefined]],
    [
      'a middle row removed, one added and filled in part',
      [a, c, { name: '', tone: 'light' }],
      [a, c, undefined],
    ],
  ])('reads as added: %s', (_name, rows, expected) => {
    expect(savedRowsOf(rows, saved, item)).toStrictEqual(expected);
  });

  it('reads a row as added that lacks a switch the saved one has, which no edit takes out', () => {
    const switched = groupOf({ name: text });
    const withSwitch: FieldNode = {
      ...switched,
      ...(switched.kind === 'group' && {
        fields: [
          ...switched.fields,
          {
            kind: 'boolean',
            key: 'off',
            path: 'off',
            label: 'Off',
            hidden: false,
          },
        ],
      }),
    };
    const rows = [
      { name: 'A', off: false },
      { name: 'B', off: false },
    ];
    expect(
      savedRowsOf([rows[0], { name: '' }], rows, withSwitch),
    ).toStrictEqual([rows[0], undefined]);
    expect(
      savedRowsOf([rows[0], { name: '', off: false }], rows, withSwitch),
    ).toStrictEqual(rows);
  });

  it('pairs a block by its type: cleared it is the saved one, of another type it is added', () => {
    const block = (type: string, fields: Record<string, unknown>) => ({
      type: 'object',
      properties: { type: { ...text, const: type }, ...fields },
      required: ['type', ...Object.keys(fields)],
    });
    const [list] = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            blocks: {
              type: 'array',
              items: {
                cmsDiscriminator: 'type',
                oneOf: [
                  block('quote', { words: text }),
                  block('image', { alt: text }),
                ],
              },
            },
          },
        },
      },
    }).fields;
    if (list?.kind !== 'list') throw new Error('no list');
    const blocks = [
      { type: 'quote', words: 'One' },
      { type: 'image', alt: 'Two' },
    ];
    expect(
      savedRowsOf([{ type: 'quote', words: '' }, blocks[1]], blocks, list.item),
    ).toStrictEqual(blocks);
    expect(
      savedRowsOf([blocks[0], { type: 'quote', words: '' }], blocks, list.item),
    ).toStrictEqual([blocks[0], undefined]);
  });
});

describe('a row that Add made and no save has stored', () => {
  const a = { name: 'A' };
  const b = { name: 'B' };
  const c = { name: 'C' };
  /** The rows with one more that Add made. */
  const withAdded = (rows: readonly unknown[], row: unknown) => {
    const next = [...rows, row];
    noteAdd(rows, next);
    return next;
  };

  it('is not paired, even with a saved row that equals it, until it is saved', () => {
    const rows = withAdded([a], { name: 'B' });
    expect(savedRowsOf(rows, [a, b, c])).toStrictEqual([a, undefined]);
    storeAdds(rows);
    expect(savedRowsOf(rows, [a, b, c])).toStrictEqual([a, b]);
  });

  it('is the saved one when the whole list is the saved list', () => {
    expect(savedRowsOf(withAdded([a], { name: 'B' }), [a, b])).toStrictEqual([
      a,
      b,
    ]);
  });

  it('does not count in whether the list became shorter', () => {
    const blank = { name: '' };
    // As many rows as were saved, but one is new: a saved one was removed, so the cleared row is a saved one.
    const item = groupOf({ name: { type: 'string' } });
    expect(
      savedRowsOf(withAdded([b, blank], blank), [a, b, c], item),
    ).toStrictEqual([b, a, undefined]);
  });
});

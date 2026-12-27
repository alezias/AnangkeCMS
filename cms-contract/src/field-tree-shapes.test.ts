import { describe, expect, it } from 'vitest';
import { type FieldNode, fieldTree } from './field-tree.ts';

/** A node without its raw key, all the way down. These tests state a node's shape; the key has its own tests. */
function unkeyed(node: FieldNode): FieldNode {
  const { key: _key, ...rest } = node;
  switch (node.kind) {
    case 'group':
      return { ...rest, fields: node.fields.map(unkeyed) } as FieldNode;
    case 'list':
      return { ...rest, item: unkeyed(node.item) } as FieldNode;
    case 'union':
      return {
        ...rest,
        branches: node.branches.map((branch) => ({
          ...branch,
          fields: branch.fields.map(unkeyed),
        })),
      } as FieldNode;
    default:
      return rest as FieldNode;
  }
}

/** The fields of an object schema, in a json document. */
function fieldsOf(schema: unknown) {
  return fieldTree({
    document: { format: 'json' },
    entry: { schema },
  }).fields.map(unkeyed);
}

describe('fieldTree: the shapes the mutation run reached', () => {
  it('gives a Markdown body no build-time note when the build-time fields do not list it', () => {
    const tree = fieldTree({
      document: { format: 'md', buildTimeFields: ['title'] },
      entry: {
        schema: { type: 'object', properties: { title: { type: 'string' } } },
      },
    });
    expect(tree.body?.note).toBeUndefined();
  });

  it('gives a property whose schema is null the json kind', () => {
    expect(fieldsOf({ type: 'object', properties: { x: null } })).toStrictEqual(
      [{ kind: 'json', path: 'x', label: 'X', hidden: false }],
    );
  });

  it('gives a string whose cms marker it does not know the json kind, even with a collection', () => {
    expect(
      fieldsOf({
        type: 'object',
        properties: { x: { type: 'string', cms: 'other', collection: 'blog' } },
      })[0]?.kind,
    ).toBe('json');
  });

  it('gives a $ref that is not a string the json kind', () => {
    expect(
      fieldsOf({ type: 'object', properties: { x: { $ref: 5 } } }),
    ).toStrictEqual([{ kind: 'json', path: 'x', label: 'X', hidden: false }]);
  });

  it('keeps the label of an anyOf of three that refers back to a node already being read', () => {
    const [x] = fieldsOf({
      type: 'object',
      properties: { x: { $ref: '#/$defs/node' } },
      $defs: {
        node: {
          type: 'object',
          properties: {
            child: {
              anyOf: [
                { $ref: '#/$defs/node' },
                { type: 'null' },
                { type: 'string' },
              ],
              ui: { label: 'Custom' },
            },
          },
        },
      },
    });
    expect(x?.kind === 'group' ? x.fields : undefined).toStrictEqual([
      { kind: 'json', path: 'x.child', label: 'Custom', hidden: false },
    ]);
  });

  it('gives an anyOf of three that includes null the json kind, not a nullable first branch', () => {
    expect(
      fieldsOf({
        type: 'object',
        properties: {
          x: {
            anyOf: [{ type: 'string' }, { type: 'null' }, { type: 'number' }],
          },
        },
      }),
    ).toStrictEqual([{ kind: 'json', path: 'x', label: 'X', hidden: false }]);
  });

  it('keeps a json field that holds null or an object without a value-mismatch note', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: { type: 'object', properties: { raw: {}, empty: {} } },
      },
      value: { raw: null, empty: { a: 1 } },
    });
    expect(tree.fields.map(unkeyed)).toStrictEqual([
      { kind: 'json', path: 'raw', label: 'Raw', hidden: false },
      { kind: 'json', path: 'empty', label: 'Empty', hidden: false },
    ]);
  });

  it('keeps a union value that is an object as a union', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            block: {
              oneOf: [
                {
                  type: 'object',
                  properties: {
                    kind: { const: 'a' },
                    text: { type: 'string' },
                  },
                },
                { type: 'object', properties: { kind: { const: 'b' } } },
              ],
              cmsDiscriminator: 'kind',
            },
          },
        },
      },
      value: { block: { kind: 'a', text: 'x' } },
    });
    expect(tree.fields[0]?.kind).toBe('union');
  });

  it('gives a union only the branches whose discriminator is a string constant', () => {
    const union = (kind: unknown) => ({
      oneOf: [
        { type: 'object', properties: { kind } },
        { type: 'object', properties: { kind: { const: 'b' } } },
      ],
      cmsDiscriminator: 'kind',
    });
    for (const kind of [{ type: 'string' }, { const: 5 }, null])
      expect(
        fieldsOf({ type: 'object', properties: { x: union(kind) } })[0]?.kind,
      ).toBe('json');
  });
});

describe('fieldTree: lists of one length and sets that look like lists', () => {
  const list = (limits: Record<string, unknown>) =>
    fieldsOf({
      type: 'object',
      properties: {
        x: { type: 'array', items: { type: 'string' }, ...limits },
      },
    })[0];

  it('marks a list whose schema allows one length only', () => {
    expect(list({ minItems: 3, maxItems: 3 })).toStrictEqual({
      kind: 'list',
      path: 'x',
      label: 'X',
      hidden: false,
      fixedLength: true,
      minItems: 3,
      maxItems: 3,
      item: { kind: 'string', path: 'x[]', label: 'X', hidden: false },
    });
  });

  it.each([
    ['no limits', {}],
    ['a range', { minItems: 2, maxItems: 3 }],
    ['a minimum only', { minItems: 3 }],
    ['a maximum only', { maxItems: 3 }],
    ['limits that are not numbers', { minItems: '3', maxItems: '3' }],
  ])('does not mark a list with %s', (_, limits) => {
    expect(list(limits)).not.toHaveProperty('fixedLength');
  });

  const card = {
    type: 'object',
    properties: { title: { type: 'string' } },
  };
  const set = (part: unknown) => ({
    type: 'object',
    properties: { a: part, b: part, c: part },
  });
  const cards = (schema: unknown, defs?: unknown) =>
    fieldsOf({
      type: 'object',
      properties: { cards: schema },
      $defs: defs,
    })[0];

  it.each([
    ['written in place', set(card), undefined],
    ['nullable', { anyOf: [set(card), { type: 'null' }] }, undefined],
    ['with parts named in $defs', set({ $ref: '#/$defs/card' }), { card }],
  ])('marks a set that looks like a list, %s', (_, schema, defs) => {
    expect(cards(schema, defs)).toHaveProperty('fixedOrder', true);
  });

  it('marks no other group, nor the root of a document', () => {
    expect(cards(card)).not.toHaveProperty('fixedOrder');
    expect(cards(set({ $ref: '#/$defs/none' }))).not.toHaveProperty(
      'fixedOrder',
    );
    const root = fieldTree({
      document: { format: 'json' },
      entry: { schema: set(card) },
    });
    expect(root.fields.map((field) => field.kind)).toStrictEqual([
      'group',
      'group',
      'group',
    ]);
    expect(root).not.toHaveProperty('fixedOrder');
  });
});

describe('fieldTree: what the schema asks of a value', () => {
  const nodeFor = (schema: unknown) =>
    fieldsOf({ type: 'object', properties: { x: schema } })[0];
  const base = { path: 'x', label: 'X', hidden: false };
  const limits = {
    minLength: 2,
    maxLength: 9,
    format: 'uri',
    pattern: '^h',
  };
  const carried = {
    minLength: 2,
    maxLength: 9,
    format: 'uri',
    pattern: true,
  };

  it.each([
    ['a string', {}, { kind: 'string' }],
    ['a text', { ui: { widget: 'textarea' } }, { kind: 'text' }],
    ['a Markdown string', { ui: { widget: 'markdown' } }, { kind: 'markdown' }],
    [
      'a public image',
      { ui: { widget: 'public-image' } },
      { kind: 'string', publicImage: true },
    ],
  ])('carries the limits of %s', (_, ui, kind) => {
    expect(nodeFor({ type: 'string', ...limits, ...ui })).toStrictEqual({
      ...base,
      ...kind,
      ...carried,
    });
  });

  it('carries the limits of a nullable string', () => {
    expect(
      nodeFor({ anyOf: [{ type: 'string', maxLength: 4 }, { type: 'null' }] }),
    ).toStrictEqual({ ...base, kind: 'string', maxLength: 4, nullable: true });
  });

  it('carries the range of a number and of a list', () => {
    expect(nodeFor({ type: 'number', minimum: 0, maximum: 5 })).toStrictEqual({
      ...base,
      kind: 'number',
      minimum: 0,
      maximum: 5,
    });
    expect(
      nodeFor({
        type: 'array',
        items: { type: 'boolean' },
        minItems: 1,
        maxItems: 4,
      }),
    ).toStrictEqual({
      ...base,
      kind: 'list',
      minItems: 1,
      maxItems: 4,
      item: { kind: 'boolean', path: 'x[]', label: 'X', hidden: false },
    });
  });

  it('gives an integer no range that is only the range of safe integers', () => {
    expect(
      nodeFor({
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER,
      }),
    ).toStrictEqual({ ...base, kind: 'number', integer: true });
  });

  it('keeps a number step, and the default a schema declares, on the field', () => {
    const [step] = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            x: { type: 'number', multipleOf: 0.5, default: 0 },
          },
        },
      },
    }).fields;
    expect(step).toMatchObject({ multipleOf: 0.5, default: 0 });
    expect(step).not.toHaveProperty('integer');
  });

  it('leaves out a limit of another type than its keyword takes', () => {
    expect(
      nodeFor({
        type: 'string',
        minLength: '2',
        maxLength: null,
        format: 1,
        pattern: true,
      }),
    ).toStrictEqual({ ...base, kind: 'string' });
  });
});

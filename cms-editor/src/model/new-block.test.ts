import type { FieldNode } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  keyOf,
  newBlockOf,
  startOf,
  type UnionBranch,
  type UnionNode,
} from './new-block.ts';

/** The discriminator field of a branch: hidden and required, as the field tree builds it. */
function discriminatorOf(): FieldNode {
  return {
    path: 'blocks[].type',
    key: 'type',
    label: 'Type',
    hidden: true,
    required: true,
    kind: 'string',
  };
}

/** A union of a list's blocks: a text block with a required title and an optional body, and a count block. */
function blocksUnion(): UnionNode {
  return {
    path: 'blocks[]',
    label: 'Blocks',
    hidden: false,
    kind: 'union',
    discriminator: 'type',
    branches: [
      {
        type: 'text',
        fields: [
          discriminatorOf(),
          {
            path: 'blocks[].title',
            key: 'title',
            label: 'Title',
            hidden: false,
            required: true,
            kind: 'string',
          },
          {
            path: 'blocks[].body',
            key: 'body',
            label: 'Body',
            hidden: false,
            kind: 'text',
          },
        ],
      },
      {
        type: 'count',
        fields: [
          discriminatorOf(),
          {
            path: 'blocks[].count',
            key: 'count',
            label: 'Count',
            hidden: false,
            required: true,
            kind: 'number',
          },
        ],
      },
    ],
  };
}

/** The branch of a type in a union. Each test builds its own union, so this finds the branch of that one. */
function branchNamed(node: UnionNode, type: string): UnionBranch {
  const branch = node.branches.find((item) => item.type === type);
  if (branch === undefined) throw new Error(`no branch ${type}`);
  return branch;
}

describe('keyOf: the key a block field is read by', () => {
  it("reads the field's own key", () => {
    const node = blocksUnion();
    const [, title] = branchNamed(node, 'text').fields;
    if (title === undefined) throw new Error('no title field');
    expect(keyOf(title)).toBe('title');
  });

  it('reads a key with a dot, or an empty key, as that whole key', () => {
    const fields = [
      {
        kind: 'string',
        path: 'blocks[].a.b',
        key: 'a.b',
        label: 'A',
        hidden: false,
      },
      { kind: 'string', path: 'blocks[].', key: '', label: '', hidden: false },
    ] as const;
    expect(fields.map((field) => keyOf(field))).toStrictEqual(['a.b', '']);
  });

  it('refuses a node with no key, instead of guessing one from its path', () => {
    const item = {
      kind: 'string',
      path: 'blocks[]',
      label: 'Blocks',
      hidden: false,
    } as const;
    expect(() => keyOf(item)).toThrow('a field of an object has no key');
  });
});

describe('newBlockOf: the block a new row of a branch starts as', () => {
  it('starts a required json field at the empty value of its JSON type, so a non-nullable object is not null', () => {
    const node: UnionNode = {
      ...blocksUnion(),
      branches: [
        {
          type: 'card',
          fields: [
            discriminatorOf(),
            {
              path: 'blocks[].meta',
              key: 'meta',
              label: 'Meta',
              hidden: false,
              required: true,
              kind: 'json',
              jsonType: 'object',
            },
            {
              path: 'blocks[].tags',
              key: 'tags',
              label: 'Tags',
              hidden: false,
              required: true,
              kind: 'json',
              jsonType: 'array',
            },
            {
              path: 'blocks[].extra',
              key: 'extra',
              label: 'Extra',
              hidden: false,
              required: true,
              kind: 'json',
            },
          ],
        },
      ],
    };
    expect(newBlockOf(node, branchNamed(node, 'card'))).toStrictEqual({
      type: 'card',
      meta: {},
      tags: [],
      extra: null,
    });
  });

  it('sets the discriminator to the branch type, and each required field to its initial value', () => {
    const node = blocksUnion();
    expect(newBlockOf(node, branchNamed(node, 'text'))).toStrictEqual({
      type: 'text',
      title: '',
    });
    expect(newBlockOf(node, branchNamed(node, 'count'))).toStrictEqual({
      type: 'count',
      count: '',
    });
  });

  it('leaves out an optional field, and a branch with no required field has only its type', () => {
    const node = blocksUnion();
    expect(
      Object.hasOwn(newBlockOf(node, branchNamed(node, 'text')), 'body'),
    ).toBe(false);
    const bare: UnionNode = {
      ...node,
      branches: [{ type: 'divider', fields: [] }],
    };
    expect(newBlockOf(bare, branchNamed(bare, 'divider'))).toStrictEqual({
      type: 'divider',
    });
  });

  it('starts each required field from the value of its kind', () => {
    const node: UnionNode = {
      ...blocksUnion(),
      branches: [
        {
          type: 'form',
          fields: [
            {
              path: 'blocks[].flag',
              key: 'flag',
              label: 'Flag',
              hidden: false,
              required: true,
              kind: 'boolean',
            },
            {
              path: 'blocks[].pick',
              key: 'pick',
              label: 'Pick',
              hidden: false,
              required: true,
              kind: 'enum',
              options: ['first', 'second'],
            },
            {
              path: 'blocks[].items',
              key: 'items',
              label: 'Items',
              hidden: false,
              required: true,
              kind: 'list',
              item: {
                path: 'blocks[].items[]',
                label: 'Items',
                hidden: false,
                kind: 'string',
              },
            },
          ],
        },
      ],
    };
    expect(newBlockOf(node, branchNamed(node, 'form'))).toStrictEqual({
      type: 'form',
      flag: false,
      pick: 'first',
      items: [],
    });
  });

  it('keeps a required field named like an object property as a field of its own', () => {
    const node: UnionNode = {
      ...blocksUnion(),
      branches: [
        {
          type: 'odd',
          fields: [
            {
              path: 'blocks[].constructor',
              key: 'constructor',
              label: 'Constructor',
              hidden: false,
              required: true,
              kind: 'string',
            },
          ],
        },
      ],
    };
    const block = newBlockOf(node, branchNamed(node, 'odd'));
    expect(Object.hasOwn(block, 'constructor')).toBe(true);
    expect(block).toStrictEqual({ type: 'odd', constructor: '' });
  });

  it('does not let a required discriminator field override the branch type', () => {
    const node: UnionNode = {
      ...blocksUnion(),
      branches: [{ type: 'text', fields: [discriminatorOf()] }],
    };
    expect(newBlockOf(node, branchNamed(node, 'text'))).toStrictEqual({
      type: 'text',
    });
  });

  it('fills a required group with its required fields, and leaves out its optional fields and its optional groups', () => {
    const node: UnionNode = {
      ...blocksUnion(),
      branches: [
        {
          type: 'link',
          fields: [
            discriminatorOf(),
            {
              path: 'blocks[].button',
              key: 'button',
              label: 'Button',
              hidden: false,
              required: true,
              kind: 'group',
              fields: [
                {
                  path: 'blocks[].button.label',
                  key: 'label',
                  label: 'Label',
                  hidden: false,
                  required: true,
                  kind: 'string',
                },
                {
                  path: 'blocks[].button.link',
                  key: 'link',
                  label: 'Link',
                  hidden: false,
                  kind: 'string',
                },
              ],
            },
            {
              path: 'blocks[].extra',
              key: 'extra',
              label: 'Extra',
              hidden: false,
              kind: 'group',
              fields: [
                {
                  path: 'blocks[].extra.note',
                  key: 'note',
                  label: 'Note',
                  hidden: false,
                  required: true,
                  kind: 'string',
                },
              ],
            },
          ],
        },
      ],
    };
    expect(newBlockOf(node, branchNamed(node, 'link'))).toStrictEqual({
      type: 'link',
      button: { label: '' },
    });
  });

  it('fills a required group inside a required group, and starts a required json field at null', () => {
    const node: UnionNode = {
      ...blocksUnion(),
      branches: [
        {
          type: 'deep',
          fields: [
            discriminatorOf(),
            {
              path: 'blocks[].outer',
              key: 'outer',
              label: 'Outer',
              hidden: false,
              required: true,
              kind: 'group',
              fields: [
                {
                  path: 'blocks[].outer.inner',
                  key: 'inner',
                  label: 'Inner',
                  hidden: false,
                  required: true,
                  kind: 'group',
                  fields: [
                    {
                      path: 'blocks[].outer.inner.deep',
                      key: 'deep',
                      label: 'Deep',
                      hidden: false,
                      required: true,
                      kind: 'string',
                    },
                  ],
                },
              ],
            },
            {
              path: 'blocks[].meta',
              key: 'meta',
              label: 'Meta',
              hidden: false,
              required: true,
              kind: 'json',
            },
          ],
        },
      ],
    };
    expect(newBlockOf(node, branchNamed(node, 'deep'))).toStrictEqual({
      type: 'deep',
      outer: { inner: { deep: '' } },
      meta: null,
    });
  });
});

describe('startOf: what a new item holds, as the schema asks for it', () => {
  const field = (key: string) => ({
    path: key,
    key,
    label: key,
    hidden: false,
  });
  const item = { path: 'x[]', label: 'X', hidden: false };
  const step: FieldNode = {
    ...item,
    kind: 'group',
    fields: [
      { ...field('name'), required: true, kind: 'string' },
      { ...field('note'), kind: 'string' },
      {
        ...field('lines'),
        required: true,
        kind: 'list',
        minItems: 2,
        item: { ...item, kind: 'string' },
      },
      {
        ...field('extra'),
        required: true,
        kind: 'list',
        item: { ...item, kind: 'string' },
      },
    ],
  };

  it('gives a group its required fields, and each list its minimum of items, at every depth', () => {
    const one = { name: '', lines: ['', ''], extra: [] };
    expect(startOf(step)).toStrictEqual(one);
    expect(
      startOf({ ...item, kind: 'list', minItems: 2, item: step }),
    ).toStrictEqual([one, one]);
  });

  it('starts a list of blocks at its minimum with blocks of the first type', () => {
    expect(
      startOf({ ...item, kind: 'list', minItems: 2, item: blocksUnion() }),
    ).toStrictEqual([
      { type: 'text', title: '' },
      { type: 'text', title: '' },
    ]);
  });

  it('starts an item that is a list at its minimum, and a union outside a list at no type', () => {
    expect(
      startOf({
        ...item,
        kind: 'list',
        minItems: 1,
        item: {
          ...item,
          kind: 'list',
          minItems: 1,
          item: { ...item, kind: 'number' },
        },
      }),
    ).toStrictEqual([['']]);
    expect(startOf(blocksUnion())).toBeNull();
  });

  it('starts a group inferred from a value with every field, as its schema asks for none', () => {
    expect(
      startOf({
        ...item,
        kind: 'group',
        inferred: true,
        fields: [{ ...field('a'), kind: 'string', inferred: true }],
      }),
    ).toStrictEqual({ a: '' });
  });
});

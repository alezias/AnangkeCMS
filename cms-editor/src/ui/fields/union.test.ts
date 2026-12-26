import { branchOf, type FieldNode } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import type { UnionBranch, UnionNode } from '../../model/new-block.ts';
import { emptyKeysIn, firstEmptyRequiredOf } from './union.ts';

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

describe('firstEmptyRequiredOf: the first empty required field of a new block', () => {
  /** A branch with a required number, then a required title, then a required json field. */
  function branchWith(fields: FieldNode[]): UnionBranch {
    return { type: 'text', fields: [discriminatorOf(), ...fields] };
  }

  it('is the first required field that holds no value: an empty text, and a number not written yet', () => {
    const node = blocksUnion();
    expect(
      firstEmptyRequiredOf(node, node.branches[0] as UnionBranch),
    ).toStrictEqual(['title']);
    expect(
      firstEmptyRequiredOf(node, node.branches[1] as UnionBranch),
    ).toStrictEqual(['count']);
  });

  it('names a required field by its own key, dots included, not by the last part of its path', () => {
    const node = blocksUnion();
    const branch = branchWith([
      {
        kind: 'string',
        path: 'blocks[].a.b',
        key: 'a.b',
        label: 'A',
        hidden: false,
        required: true,
      },
    ]);
    expect(firstEmptyRequiredOf(node, branch)).toStrictEqual(['a.b']);
  });

  it('skips a required field that holds a value (false, an enum option) and an optional empty one', () => {
    const node = blocksUnion();
    const branch = branchWith([
      {
        path: 'blocks[].count',
        key: 'count',
        label: 'Count',
        hidden: false,
        required: true,
        kind: 'boolean',
      },
      {
        path: 'blocks[].flag',
        key: 'flag',
        label: 'Flag',
        hidden: false,
        required: true,
        kind: 'boolean',
      },
      {
        path: 'blocks[].note',
        key: 'note',
        label: 'Note',
        hidden: false,
        kind: 'string',
      },
      {
        path: 'blocks[].title',
        key: 'title',
        label: 'Title',
        hidden: false,
        required: true,
        kind: 'string',
      },
    ]);
    expect(firstEmptyRequiredOf(node, branch)).toStrictEqual(['title']);
  });

  it('treats a null json field as empty, and a hidden field as not shown', () => {
    const node = blocksUnion();
    expect(
      firstEmptyRequiredOf(
        node,
        branchWith([
          {
            path: 'blocks[].hidden',
            key: 'hidden',
            label: 'Hidden',
            hidden: true,
            required: true,
            kind: 'string',
          },
          {
            path: 'blocks[].data',
            key: 'data',
            label: 'Data',
            hidden: false,
            required: true,
            kind: 'json',
          },
        ]),
      ),
    ).toStrictEqual(['data']);
  });

  it('searches a required group down to its empty required field', () => {
    const node = blocksUnion();
    const branch = branchWith([
      {
        path: 'blocks[].seo',
        key: 'seo',
        label: 'Seo',
        hidden: false,
        kind: 'group',
        required: true,
        fields: [
          {
            path: 'blocks[].seo.title',
            key: 'title',
            label: 'Title',
            hidden: false,
            required: true,
            kind: 'string',
          },
        ],
      },
    ]);
    expect(firstEmptyRequiredOf(node, branch)).toStrictEqual(['seo', 'title']);
  });

  it('a required group with no fields holds no empty field', () => {
    const node = blocksUnion();
    const branch = branchWith([
      {
        path: 'blocks[].seo',
        key: 'seo',
        label: 'Seo',
        hidden: false,
        required: true,
        kind: 'group',
        fields: [],
      },
    ]);
    expect(firstEmptyRequiredOf(node, branch)).toBeUndefined();
  });

  it('a required group whose required fields hold values is skipped, and the search goes on', () => {
    const node = blocksUnion();
    const branch = branchWith([
      {
        path: 'blocks[].seo',
        key: 'seo',
        label: 'Seo',
        hidden: false,
        required: true,
        kind: 'group',
        fields: [
          {
            path: 'blocks[].seo.count',
            key: 'count',
            label: 'Count',
            hidden: false,
            required: true,
            kind: 'boolean',
          },
        ],
      },
      {
        path: 'blocks[].title',
        key: 'title',
        label: 'Title',
        hidden: false,
        required: true,
        kind: 'string',
      },
    ]);
    expect(firstEmptyRequiredOf(node, branch)).toStrictEqual(['title']);
  });

  it('is undefined when every required field has a value', () => {
    const node = blocksUnion();
    const branch = branchWith([
      {
        path: 'blocks[].count',
        key: 'count',
        label: 'Count',
        hidden: false,
        required: true,
        kind: 'boolean',
      },
    ]);
    expect(firstEmptyRequiredOf(node, branch)).toBeUndefined();
  });
});

describe('firstEmptyRequiredOf: optional groups and nullable fields', () => {
  const inner = (required: boolean): FieldNode => ({
    kind: 'group',
    path: 'blocks[].button',
    key: 'button',
    label: 'Button',
    hidden: false,
    ...(required ? { required: true as const } : {}),
    fields: [
      {
        kind: 'string',
        path: 'blocks[].button.label',
        key: 'label',
        label: 'Label',
        hidden: false,
        required: true,
      },
    ],
  });
  it('skips the required fields of an optional group that holds no value, and finds those of a required one', () => {
    const node = blocksUnion();
    const optional: UnionBranch = {
      type: 'text',
      fields: [discriminatorOf(), inner(false)],
    };
    const required: UnionBranch = {
      type: 'text',
      fields: [discriminatorOf(), inner(true)],
    };
    expect(firstEmptyRequiredOf(node, optional)).toBeUndefined();
    expect(firstEmptyRequiredOf(node, required)).toStrictEqual([
      'button',
      'label',
    ]);
  });
  it('does not call null empty for a required nullable field', () => {
    const node = blocksUnion();
    const branch: UnionBranch = {
      type: 'text',
      fields: [
        discriminatorOf(),
        {
          kind: 'string',
          path: 'blocks[].nick',
          key: 'nick',
          label: 'Nick',
          hidden: false,
          required: true,
          nullable: true,
        },
      ],
    };
    // A new block starts the field at its initial value: the empty text, which is missing.
    expect(firstEmptyRequiredOf(node, branch)).toStrictEqual(['nick']);
  });
});

describe('emptyKeysIn: the first empty required key among the values given', () => {
  it('names a required field when the value is absent', () => {
    expect(emptyKeysIn([requiredText('title')], undefined)).toStrictEqual([
      'title',
    ]);
  });

  it('reads a field by its own key, not by an array index', () => {
    expect(emptyKeysIn([requiredText('length')], [])).toStrictEqual(['length']);
  });

  it('searches a required group with no value down to its required field', () => {
    const fields = [
      groupOf('seo', [requiredText('title')], { required: true }),
    ];
    expect(emptyKeysIn(fields, {})).toStrictEqual(['seo', 'title']);
  });

  it('skips a nullable group that is null', () => {
    const fields = [
      groupOf('seo', [requiredText('title')], {
        required: true,
        nullable: true,
      }),
    ];
    expect(emptyKeysIn(fields, { seo: null })).toBeUndefined();
  });

  it('searches a required group that is null when it is not nullable', () => {
    const fields = [
      groupOf('seo', [requiredText('title')], { required: true }),
    ];
    expect(emptyKeysIn(fields, { seo: null })).toStrictEqual(['seo', 'title']);
  });

  it('searches an optional group that holds a value', () => {
    const fields = [groupOf('seo', [requiredText('title')])];
    expect(emptyKeysIn(fields, { seo: { title: '' } })).toStrictEqual([
      'seo',
      'title',
    ]);
  });
});

function requiredText(key: string): FieldNode {
  return {
    path: `blocks[].${key}`,
    key,
    label: key,
    hidden: false,
    required: true,
    kind: 'string',
  };
}

function groupOf(
  key: string,
  fields: FieldNode[],
  flags: { readonly required?: true; readonly nullable?: true } = {},
): FieldNode {
  return {
    path: `blocks[].${key}`,
    key,
    label: key,
    hidden: false,
    kind: 'group',
    fields,
    ...flags,
  };
}

describe('branchOf: the branch a block names by its discriminator', () => {
  it.each(['text', 'count'])(
    'finds the branch of a block of type %s',
    (type) => {
      const node = blocksUnion();
      expect(branchOf(node, { type, title: 'Hi' })).toBe(
        branchNamed(node, type),
      );
    },
  );

  it.each<[string, unknown]>([
    ['no value', undefined],
    ['null', null],
    ['a string', 'text'],
    ['a number', 3],
    ['an array', [{ type: 'text' }]],
    ['an object with no discriminator', { title: 'Hi' }],
    ['an object with an unknown type', { type: 'quote' }],
    ['an object with another case of a type', { type: 'Text' }],
    ['an object with a type that is not a string', { type: ['text'] }],
  ])('names no branch for %s', (_name, value) => {
    expect(branchOf(blocksUnion(), value)).toBeUndefined();
  });

  it('reads the discriminator only as an own property of the block', () => {
    const inherited: unknown = Object.create({ type: 'text' });
    expect(branchOf(blocksUnion(), inherited)).toBeUndefined();
  });

  it('reads the discriminator the union names, not another key', () => {
    const node: UnionNode = { ...blocksUnion(), discriminator: 'kind' };
    expect(branchOf(node, { type: 'text' })).toBeUndefined();
    expect(branchOf(node, { kind: 'text' })).toBe(branchNamed(node, 'text'));
  });
});

describe('firstEmptyRequiredOf: refused keys and nullable groups', () => {
  const group = (key: string, nullable: boolean): FieldNode => ({
    kind: 'group',
    path: `blocks[].${key}`,
    key,
    label: key,
    hidden: false,
    ...(nullable ? { nullable: true as const } : {}),
    fields: [
      {
        kind: 'string',
        path: `blocks[].${key}.t`,
        key: 't',
        label: 'T',
        hidden: false,
        required: true,
      },
    ],
  });
  it('does not focus a field under a refused key', () => {
    const node = blocksUnion();
    for (const key of ['constructor', 'toString', '__proto__']) {
      const branch: UnionBranch = {
        type: 'text',
        fields: [
          discriminatorOf(),
          {
            kind: 'string',
            path: `blocks[].${key}`,
            key,
            label: key,
            hidden: false,
            required: true,
          },
        ],
      };
      expect(firstEmptyRequiredOf(node, branch)).toBeUndefined();
    }
  });
  it('does not search a nullable group that a new block leaves absent', () => {
    const node = blocksUnion();
    const branch: UnionBranch = {
      type: 'text',
      fields: [discriminatorOf(), group('seo', true)],
    };
    expect(firstEmptyRequiredOf(node, branch)).toBeUndefined();
  });
});

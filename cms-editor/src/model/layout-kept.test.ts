import type { FieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { discriminatorsOf, layoutKept } from './layout-kept.ts';

const one = { type: 'banner', title: 'One' };
const two = { type: 'quote', title: 'Two' };
const types: ReadonlySet<string> = new Set(['type']);

describe('layoutKept', () => {
  it.each<[string, unknown, unknown]>([
    ['nothing changed', { list: [one, two] }, { list: [one, two] }],
    [
      'a text of a list item is typed in',
      { list: [one, two] },
      { list: [{ ...one, title: 'Ones' }, two] },
    ],
    ['a text of a plain list is typed in', ['a', 'b'], ['a', 'bc']],
    ['a field gets its first value', { a: 'x' }, { a: 'x', b: 'y' }],
    ['an absent group gets its first value', {}, { group: { a: 'x' } }],
    ['a plain value becomes a group', { a: 'x' }, { a: { b: 'y' } }],
    ['equal items are read again', [{ a: '1' }, ['b']], [{ a: '1' }, ['b']]],
    [
      'an item gains a field and then holds all another does',
      [{ a: '1' }, { a: '2' }],
      [{ a: '2', b: 'x' }, { a: '2' }],
    ],
    ['an empty item gets a value', [null, null], [{ a: 'x' }, null]],
  ])('keeps the layout when %s', (_, before, after) => {
    expect(layoutKept(before, after, types)).toBe(true);
  });

  it.each<[string, unknown, unknown]>([
    ['an item moves', { list: [one, two] }, { list: [two, one] }],
    ['a plain item moves', ['a', 'b'], ['b', 'a']],
    ['an item is added', [one], [one, two]],
    ['an item is removed', [one, two], [two]],
    ['a list is taken away', { list: [one] }, {}],
    ['a group is taken away', { group: { a: 'x' } }, {}],
    ['a group becomes null', { group: {} }, { group: null }],
    ['a group becomes a list', { group: {} }, { group: [] }],
    ['a list becomes a group', { list: [] }, { list: {} }],
    ['a list inside an item loses one', [{ list: ['a'] }], [{ list: [] }]],
    ['lists in a list change places', [['a'], ['b']], [['b'], ['a']]],
    ['a block changes type', [one, two], [{ ...one, type: 'quote' }, two]],
    [
      'an item moves in a list inside a group',
      { group: { list: ['a', 'b'] } },
      { group: { list: ['b', 'a'] } },
    ],
    [
      'the items are read again in another order',
      [one, two],
      [{ ...two }, { ...one }],
    ],
  ])('does not when %s', (_, before, after) => {
    expect(layoutKept(before, after, types)).toBe(false);
  });

  it('reads a key that names no block type as a text', () => {
    expect(layoutKept({ type: 'a' }, { type: 'ab' }, new Set())).toBe(true);
  });
});

describe('discriminatorsOf', () => {
  it('finds the key that names a block, at any depth', () => {
    const tree: FieldTree = {
      fields: [
        {
          kind: 'group',
          key: 'box',
          label: 'Box',
          fields: [
            {
              kind: 'list',
              key: 'blocks',
              label: 'Blocks',
              item: {
                kind: 'union',
                label: 'Block',
                discriminator: 'kind',
                branches: [],
              },
            },
          ],
        },
      ],
    } as unknown as FieldTree;
    expect([...discriminatorsOf(tree)]).toEqual(['kind']);
  });

  it('finds a union inside a group and inside a block', () => {
    const union = (discriminator: string, fields: unknown[]) => ({
      kind: 'union',
      label: 'U',
      discriminator,
      branches: [{ type: 'a', fields }],
    });
    const tree = {
      fields: [
        { kind: 'string', key: 'title', label: 'Title' },
        {
          kind: 'group',
          key: 'g',
          label: 'G',
          fields: [union('outer', [union('inner', [])])],
        },
      ],
    } as unknown as FieldTree;
    expect([...discriminatorsOf(tree)]).toEqual(['outer', 'inner']);
  });
});

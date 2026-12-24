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
});

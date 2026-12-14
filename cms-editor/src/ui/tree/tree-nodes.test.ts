import { describe, expect, it } from 'vitest';
import {
  ancestorIds,
  isParent,
  type TreeItem,
  visibleNodes,
} from './tree-nodes.ts';

type Item = TreeItem<Item>;

/** Three roots: a and c are parents (a has a nested parent a2), b is a leaf. */
function sampleTree(): Item[] {
  return [
    {
      id: 'a',
      label: 'Alpha',
      children: [
        { id: 'a1', label: 'Apple' },
        {
          id: 'a2',
          label: 'Apricot',
          children: [{ id: 'a2x', label: 'Almond' }],
        },
      ],
    },
    { id: 'b', label: 'Bravo' },
    { id: 'c', label: 'Charlie', children: [{ id: 'c1', label: 'Cherry' }] },
  ];
}

describe('expandable parents', () => {
  it('is a parent with children, or with its own flag, and a leaf otherwise', () => {
    expect(
      isParent({ id: 'x', label: 'X', children: [{ id: 'y', label: 'Y' }] }),
    ).toBe(true);
    expect(isParent({ id: 'x', label: 'X', expandable: true })).toBe(true);
    expect(isParent({ id: 'x', label: 'X', children: [] })).toBe(false);
    expect(isParent({ id: 'x', label: 'X', expandable: false })).toBe(false);
    expect(isParent({ id: 'x', label: 'X' })).toBe(false);
  });

  it('adds no row under an expandable parent that is open and has no children yet', () => {
    const items: Item[] = [{ id: 'lazy', label: 'Lazy', expandable: true }];
    expect(
      visibleNodes(items, new Set(['lazy'])).map((node) => node.id),
    ).toStrictEqual(['lazy']);
  });

  it('shows an expandable parent with no rows, and its rows once it is open', () => {
    const items: Item[] = [{ id: 'lazy', label: 'Lazy', expandable: true }];
    expect(visibleNodes(items, new Set())).toStrictEqual([
      {
        id: 'lazy',
        parentId: undefined,
        hasChildren: true,
        label: 'Lazy',
        level: 1,
        posInSet: 1,
        setSize: 1,
      },
    ]);
    const withRows: Item[] = [
      {
        id: 'lazy',
        label: 'Lazy',
        expandable: true,
        children: [{ id: 'k', label: 'Kiwi' }],
      },
    ];
    expect(
      visibleNodes(withRows, new Set(['lazy'])).map((node) => node.id),
    ).toStrictEqual(['lazy', 'k']);
  });
});

describe('ancestorIds', () => {
  it('lists the ancestors nearest first, and none for a root', () => {
    expect(ancestorIds(sampleTree(), 'a2x')).toStrictEqual(['a2', 'a']);
    expect(ancestorIds(sampleTree(), 'a1')).toStrictEqual(['a']);
    expect(ancestorIds(sampleTree(), 'c1')).toStrictEqual(['c']);
    expect(ancestorIds(sampleTree(), 'b')).toStrictEqual([]);
  });

  it('gives no ancestors for an id the items do not hold', () => {
    expect(ancestorIds(sampleTree(), 'missing')).toStrictEqual([]);
    expect(ancestorIds([], 'a')).toStrictEqual([]);
  });

  it('finds a row under a later root, after an earlier root has no match', () => {
    expect(ancestorIds(sampleTree(), 'c1')).toStrictEqual(['c']);
  });
});

describe('visibleNodes', () => {
  it('gives no rows for no items', () => {
    expect(visibleNodes([], new Set())).toStrictEqual([]);
  });

  it('shows only the roots while no parent is open', () => {
    expect(visibleNodes(sampleTree(), new Set())).toStrictEqual([
      {
        id: 'a',
        parentId: undefined,
        hasChildren: true,
        label: 'Alpha',
        level: 1,
        posInSet: 1,
        setSize: 3,
      },
      {
        id: 'b',
        parentId: undefined,
        hasChildren: false,
        label: 'Bravo',
        level: 1,
        posInSet: 2,
        setSize: 3,
      },
      {
        id: 'c',
        parentId: undefined,
        hasChildren: true,
        label: 'Charlie',
        level: 1,
        posInSet: 3,
        setSize: 3,
      },
    ]);
  });

  it("puts an open parent's children right after it, with their own level and set", () => {
    const rows = visibleNodes(sampleTree(), new Set(['a']));
    expect(rows.map((row) => row.id)).toStrictEqual([
      'a',
      'a1',
      'a2',
      'b',
      'c',
    ]);
    expect(rows[1]).toStrictEqual({
      id: 'a1',
      parentId: 'a',
      hasChildren: false,
      label: 'Apple',
      level: 2,
      posInSet: 1,
      setSize: 2,
    });
    expect(rows[2]).toMatchObject({
      id: 'a2',
      level: 2,
      posInSet: 2,
      setSize: 2,
      hasChildren: true,
    });
  });

  it('hides the children of a nested parent until that parent is open too', () => {
    expect(
      visibleNodes(sampleTree(), new Set(['a2'])).map((row) => row.id),
    ).toStrictEqual(['a', 'b', 'c']);
    expect(
      visibleNodes(sampleTree(), new Set(['a', 'a2'])).map((row) => row.id),
    ).toStrictEqual(['a', 'a1', 'a2', 'a2x', 'b', 'c']);
  });

  it('treats a parent with an empty children list as a leaf', () => {
    const items: Item[] = [{ id: 'x', label: 'Empty', children: [] }];
    expect(visibleNodes(items, new Set(['x']))).toStrictEqual([
      {
        id: 'x',
        parentId: undefined,
        hasChildren: false,
        label: 'Empty',
        level: 1,
        posInSet: 1,
        setSize: 1,
      },
    ]);
  });

  it('numbers the levels of a deep open tree in document order', () => {
    const deep: Item[] = [
      {
        id: 'r',
        label: 'Root',
        children: [
          { id: 'm', label: 'Mid', children: [{ id: 'd', label: 'Deep' }] },
        ],
      },
    ];
    const rows = visibleNodes(deep, new Set(['r', 'm']));
    expect(rows.map((row) => [row.id, row.level])).toStrictEqual([
      ['r', 1],
      ['m', 2],
      ['d', 3],
    ]);
  });
});

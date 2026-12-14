import { describe, expect, it } from 'vitest';
import {
  activeNode,
  isTreeKey,
  isTypeaheadKey,
  reduceTreeKey,
  type TreeKeyState,
  typeahead,
} from './tree-keys.ts';
import { type TreeItem, type TreeNode, visibleNodes } from './tree-nodes.ts';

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

function rowsOf(open: readonly string[]): TreeNode[] {
  return visibleNodes(sampleTree(), new Set(open));
}

function stateOf(
  focusedId: string | undefined,
  expanded: readonly string[] = [],
  selectedId?: string,
): TreeKeyState {
  return { focusedId, expanded: new Set(expanded), selectedId };
}

describe('reduceTreeKey: moving focus', () => {
  it('ArrowDown moves to the next visible row, and skips the children of a closed parent', () => {
    expect(reduceTreeKey(stateOf('a'), 'ArrowDown', rowsOf([])).focusedId).toBe(
      'b',
    );
  });

  it('ArrowDown moves into the children of an open parent', () => {
    expect(
      reduceTreeKey(stateOf('a'), 'ArrowDown', rowsOf(['a'])).focusedId,
    ).toBe('a1');
  });

  it('ArrowDown stays on the last visible row', () => {
    const state = stateOf('c1');
    expect(reduceTreeKey(state, 'ArrowDown', rowsOf(['a', 'c']))).toStrictEqual(
      state,
    );
  });

  it('ArrowUp moves to the previous visible row, and stays on the first', () => {
    expect(reduceTreeKey(stateOf('b'), 'ArrowUp', rowsOf([])).focusedId).toBe(
      'a',
    );
    const first = stateOf('a');
    expect(reduceTreeKey(first, 'ArrowUp', rowsOf([]))).toStrictEqual(first);
  });

  it('Home and End go to the first and the last visible row', () => {
    expect(reduceTreeKey(stateOf('c'), 'Home', rowsOf([])).focusedId).toBe('a');
    expect(reduceTreeKey(stateOf('a'), 'End', rowsOf([])).focusedId).toBe('c');
  });

  it('End on a deep open tree goes to the deepest last row', () => {
    const deep: Item[] = [
      {
        id: 'r',
        label: 'Root',
        children: [
          {
            id: 'm',
            label: 'Mid',
            children: [
              {
                id: 'd',
                label: 'Deep',
                children: [{ id: 'e', label: 'Leaf' }],
              },
            ],
          },
        ],
      },
    ];
    const rows = visibleNodes(deep, new Set(['r', 'm', 'd']));
    expect(reduceTreeKey(stateOf('r'), 'End', rows).focusedId).toBe('e');
  });

  it('Home on a single row stays on it', () => {
    const rows = visibleNodes([{ id: 'only', label: 'Only' }], new Set());
    const state = stateOf('only');
    expect(reduceTreeKey(state, 'Home', rows)).toStrictEqual(state);
    expect(reduceTreeKey(state, 'ArrowDown', rows)).toStrictEqual(state);
    expect(reduceTreeKey(state, 'ArrowUp', rows)).toStrictEqual(state);
  });
});

describe('reduceTreeKey: ArrowRight and ArrowLeft', () => {
  it('ArrowRight opens a closed parent and keeps the focus on it', () => {
    const next = reduceTreeKey(stateOf('a'), 'ArrowRight', rowsOf([]));
    expect(next.focusedId).toBe('a');
    expect([...next.expanded]).toStrictEqual(['a']);
  });

  it('ArrowRight on an open parent moves to its first child', () => {
    const state = stateOf('a', ['a']);
    expect(reduceTreeKey(state, 'ArrowRight', rowsOf(['a'])).focusedId).toBe(
      'a1',
    );
  });

  it('ArrowRight on a leaf does nothing', () => {
    const state = stateOf('b');
    expect(reduceTreeKey(state, 'ArrowRight', rowsOf([]))).toBe(state);
  });

  it('ArrowLeft closes an open parent and keeps the focus on it', () => {
    const next = reduceTreeKey(stateOf('a', ['a']), 'ArrowLeft', rowsOf(['a']));
    expect(next.focusedId).toBe('a');
    expect(next.expanded.size).toBe(0);
  });

  it('ArrowLeft on a child moves to its parent', () => {
    expect(
      reduceTreeKey(stateOf('a1', ['a']), 'ArrowLeft', rowsOf(['a'])).focusedId,
    ).toBe('a');
  });

  it('ArrowLeft on a closed nested parent moves to its own parent', () => {
    expect(
      reduceTreeKey(stateOf('a2', ['a']), 'ArrowLeft', rowsOf(['a'])).focusedId,
    ).toBe('a');
  });

  it('ArrowLeft on a root with no parent row does nothing', () => {
    const closed = stateOf('a');
    expect(reduceTreeKey(closed, 'ArrowLeft', rowsOf([]))).toStrictEqual(
      closed,
    );
    const leaf = stateOf('b');
    expect(reduceTreeKey(leaf, 'ArrowLeft', rowsOf([]))).toStrictEqual(leaf);
  });
});

describe('reduceTreeKey: an open parent with no rows of its own', () => {
  // x is an expandable parent with no children yet: the row after it is a sibling, not a child.
  const lazy: Item[] = [
    { id: 'x', label: 'X', expandable: true },
    { id: 'y', label: 'Y' },
  ];
  const lastLazy: Item[] = [
    { id: 'y', label: 'Y' },
    { id: 'x', label: 'X', expandable: true },
  ];

  it('ArrowRight keeps the focus on it when the next row is a sibling', () => {
    const next = reduceTreeKey(
      stateOf('x', ['x']),
      'ArrowRight',
      visibleNodes(lazy, new Set(['x'])),
    );
    expect(next.focusedId).toBe('x');
  });

  it('ArrowRight keeps the focus on it when it is the last row', () => {
    const next = reduceTreeKey(
      stateOf('x', ['x']),
      'ArrowRight',
      visibleNodes(lastLazy, new Set(['x'])),
    );
    expect(next.focusedId).toBe('x');
  });
});

describe('typeahead: a repeated letter with no focused row', () => {
  it('starts at the first row, so the first row that starts with the letter wins', () => {
    const nodes = visibleNodes(
      [
        { id: 'apple', label: 'Apple' },
        { id: 'apricot', label: 'Apricot' },
      ],
      new Set(),
    );
    expect(typeahead(nodes, undefined, 'a')).toBe('apple');
  });
});

describe('reduceTreeKey: selecting and expanding siblings', () => {
  it('Enter selects the focused row and leaves the focus where it is', () => {
    const next = reduceTreeKey(stateOf('b'), 'Enter', rowsOf([]));
    expect(next).toStrictEqual(stateOf('b', [], 'b'));
  });

  it('Space selects the focused row too', () => {
    expect(reduceTreeKey(stateOf('b'), ' ', rowsOf([])).selectedId).toBe('b');
  });

  it('Enter on a parent opens it, and Enter again closes it', () => {
    const opened = reduceTreeKey(stateOf('a'), 'Enter', rowsOf([]));
    expect(opened.selectedId).toBe('a');
    expect([...opened.expanded]).toStrictEqual(['a']);
    const closed = reduceTreeKey(opened, 'Enter', rowsOf(['a']));
    expect(closed.expanded.size).toBe(0);
  });

  it('Enter on a leaf keeps the same expansion set', () => {
    const state = stateOf('b', ['a']);
    expect(reduceTreeKey(state, 'Enter', rowsOf(['a'])).expanded).toBe(
      state.expanded,
    );
  });

  it('selection is separate from focus: arrows move the focus and keep the selection', () => {
    const state = stateOf('a', [], 'b');
    expect(reduceTreeKey(state, 'ArrowDown', rowsOf([])).selectedId).toBe('b');
  });

  it('* opens every sibling that has children, and leaves the leaves alone', () => {
    const next = reduceTreeKey(stateOf('b'), '*', rowsOf([]));
    expect(next.focusedId).toBe('b');
    expect([...next.expanded].sort()).toStrictEqual(['a', 'c']);
  });

  it('* among children opens the children that have children', () => {
    const next = reduceTreeKey(stateOf('a1', ['a']), '*', rowsOf(['a']));
    expect([...next.expanded].sort()).toStrictEqual(['a', 'a2']);
  });

  it('* changes nothing when the siblings are already open or are leaves', () => {
    const allOpen = stateOf('b', ['a', 'c']);
    expect(reduceTreeKey(allOpen, '*', rowsOf(['a', 'c'])).expanded).toBe(
      allOpen.expanded,
    );
    const leaves: Item[] = [
      { id: 'x', label: 'X' },
      { id: 'y', label: 'Y' },
    ];
    const rows = visibleNodes(leaves, new Set());
    const flat = stateOf('x');
    expect(reduceTreeKey(flat, '*', rows).expanded).toBe(flat.expanded);
  });
});

describe('reduceTreeKey: edge cases', () => {
  it('an empty tree gives back the same state for every key', () => {
    const state = stateOf(undefined);
    for (const key of [
      'ArrowDown',
      'ArrowUp',
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'Enter',
      ' ',
      '*',
    ]) {
      expect(reduceTreeKey(state, key, [])).toBe(state);
    }
  });

  it('a key that is not a tree key gives back the same state', () => {
    const state = stateOf('a');
    for (const key of ['Escape', 'Tab', 'x', 'PageDown']) {
      expect(reduceTreeKey(state, key, rowsOf([]))).toBe(state);
    }
  });

  it('with no focus, the first row counts as focused', () => {
    expect(
      reduceTreeKey(stateOf(undefined), 'ArrowDown', rowsOf([])).focusedId,
    ).toBe('b');
  });

  it('a focus that is hidden falls back to the first row', () => {
    // a1 is not visible while a is closed, so the first row (a) is the focus.
    expect(
      reduceTreeKey(stateOf('a1'), 'ArrowDown', rowsOf([])).focusedId,
    ).toBe('b');
  });
});

describe('isTreeKey and isTypeaheadKey', () => {
  it.each([
    'ArrowDown',
    'ArrowUp',
    'ArrowLeft',
    'ArrowRight',
    'Home',
    'End',
    'Enter',
    ' ',
    '*',
  ])('%j is a tree key', (key) => {
    expect(isTreeKey(key)).toBe(true);
  });

  it.each(['Escape', 'Tab', 'Shift', ''])('%j is not a tree key', (key) => {
    expect(isTreeKey(key)).toBe(false);
  });

  it.each(['a', 'Á', '7', '-', '.'])('%j is a typeahead key', (key) => {
    expect(isTypeaheadKey(key)).toBe(true);
  });

  it.each([' ', '*', 'Enter', 'ArrowDown', ''])(
    '%j is not a typeahead key',
    (key) => {
      expect(isTypeaheadKey(key)).toBe(false);
    },
  );
});

describe('activeNode', () => {
  it('is the focused row, or the first row when the focus is missing or hidden', () => {
    const rows = rowsOf([]);
    expect(activeNode(stateOf('b'), rows)?.id).toBe('b');
    expect(activeNode(stateOf(undefined), rows)?.id).toBe('a');
    expect(activeNode(stateOf('a1'), rows)?.id).toBe('a');
    expect(activeNode(stateOf(undefined), [])).toBeUndefined();
  });
});

describe('typeahead', () => {
  it('moves to the first label that starts with the text, from the top when nothing is focused', () => {
    expect(typeahead(rowsOf(['a', 'c']), undefined, 'ch')).toBe('c');
    expect(typeahead(rowsOf(['a', 'a2']), undefined, 'alm')).toBe('a2x');
    expect(typeahead(rowsOf(['a', 'a2']), undefined, 'al')).toBe('a');
  });

  it('matches the start of a label, not a word inside it', () => {
    expect(typeahead(rowsOf(['a', 'c']), undefined, 'ravo')).toBeUndefined();
    expect(typeahead(rowsOf(['a', 'c']), undefined, 'harlie ')).toBeUndefined();
  });

  it('a text of several characters may match the focused row itself', () => {
    expect(typeahead(rowsOf(['a']), 'a', 'al')).toBe('a');
  });

  it('a single letter moves on from the focused row to the next match', () => {
    // a1 Apple, a2 Apricot, a2x Almond: each press of "a" from a row moves to the next "a" row.
    expect(typeahead(rowsOf(['a']), 'a', 'a')).toBe('a1');
    expect(typeahead(rowsOf(['a', 'c']), 'a1', 'a')).toBe('a2');
  });

  it('a single letter wraps round to the first match, and to the focused row when it is the only one', () => {
    expect(typeahead(rowsOf(['a', 'a2']), 'a2x', 'a')).toBe('a');
    expect(typeahead(rowsOf([]), 'b', 'b')).toBe('b');
  });

  it('ignores case and accents: "a" finds Ábaco, and "ABA" finds ábaco', () => {
    const rows = visibleNodes(
      [
        { id: 'bruma', label: 'Bruma' },
        { id: 'ambar', label: 'Ámbar' },
        { id: 'abaco', label: 'Ábaco' },
      ],
      new Set(),
    );
    expect(typeahead(rows, 'ambar', 'a')).toBe('abaco');
    expect(typeahead(rows, undefined, 'ABA')).toBe('abaco');
    expect(typeahead(rows, undefined, 'á')).toBe('ambar');
    expect(typeahead(rows, undefined, 'AMB')).toBe('ambar');
  });

  it('an accented letter in the label matches its plain letter in the text', () => {
    const rows = visibleNodes([{ id: 'n', label: 'Ñandú' }], new Set());
    expect(typeahead(rows, undefined, 'n')).toBe('n');
    expect(typeahead(rows, undefined, 'ñ')).toBe('n');
  });

  it('a repeated letter matches that letter, so "aa" after "a" reaches the next a-row', () => {
    // a1 Apple, a2 Apricot, a2x Almond: "aa" is one letter repeated, so it is not the text "aa" but the letter a.
    expect(typeahead(rowsOf(['a']), 'a1', 'aa')).toBe('a2');
    expect(typeahead(rowsOf(['a', 'a2']), 'a2', 'aa')).toBe('a2x');
    expect(typeahead(rowsOf(['a']), 'a1', 'aaa')).toBe('a2');
  });

  it('a repeated letter wraps round to the first row with that letter', () => {
    expect(typeahead(rowsOf(['a', 'a2']), 'a2x', 'aa')).toBe('a');
    expect(typeahead(rowsOf(['a', 'a2']), 'a2x', 'aaa')).toBe('a');
  });

  it('a repeated accented letter cycles by its plain letter', () => {
    const rows = visibleNodes(
      [
        { id: 'ambar', label: 'Ámbar' },
        { id: 'bruma', label: 'Bruma' },
        { id: 'abaco', label: 'Ábaco' },
      ],
      new Set(),
    );
    expect(typeahead(rows, 'ambar', 'áá')).toBe('abaco');
    expect(typeahead(rows, 'abaco', 'aa')).toBe('ambar');
  });

  it('a text of different letters still matches the focused row, as a prefix', () => {
    expect(typeahead(rowsOf(['a']), 'a1', 'ap')).toBe('a1');
  });

  it('gives back undefined when nothing matches, or the text is empty', () => {
    expect(typeahead(rowsOf(['a', 'c']), 'a', 'z')).toBeUndefined();
    expect(typeahead(rowsOf(['a']), 'a', '')).toBeUndefined();
    expect(typeahead(rowsOf(['a']), 'a', '́')).toBeUndefined();
    expect(typeahead([], undefined, 'a')).toBeUndefined();
  });
});

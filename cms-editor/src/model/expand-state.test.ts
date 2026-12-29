import { describe, expect, it } from 'vitest';
import {
  ancestorsOf,
  createExpandState,
  type ExpandState,
  pathKeyOf,
} from './expand-state.ts';

describe('the key of a path', () => {
  it('keeps the segments apart, whatever characters a key holds', () => {
    expect(pathKeyOf(['a', 0, 'b'])).toBe('["a",0,"b"]');
    expect(pathKeyOf(['a.b'])).not.toBe(pathKeyOf(['a', 'b']));
    expect(pathKeyOf(['a,"b"'])).not.toBe(pathKeyOf(['a', 'b']));
    expect(pathKeyOf(['1'])).not.toBe(pathKeyOf([1]));
    expect(pathKeyOf([])).toBe('[]');
  });
});

describe('the containers above a path', () => {
  it('lists them outermost first, without the path itself', () => {
    expect(ancestorsOf(['a', 0, 'b', 'c'])).toEqual([
      ['a'],
      ['a', 0],
      ['a', 0, 'b'],
    ]);
  });

  it.each([[[]], [['a']]] as const)('has none for %j', (path) => {
    expect(ancestorsOf(path)).toEqual([]);
  });
});

describe('the expand state of a document', () => {
  it('starts with every container open', () => {
    const state = createExpandState();
    expect(state.entryOf(['a']).value).toEqual({ open: true });
    expect(state.entryOf(['a', 0, 'b']).value).toEqual({ open: true });
  });

  it('starts a container closed when its first reader says so, and keeps the state that exists', () => {
    const state = createExpandState();
    expect(state.entryOf(['rows', 0], false).value).toEqual({ open: false });
    // A later read, whatever it says, does not change a state that exists.
    expect(state.entryOf(['rows', 0]).value).toEqual({ open: false });
    expect(state.entryOf(['rows', 0], true).value).toEqual({ open: false });
    state.set(['rows', 1], true);
    expect(state.entryOf(['rows', 1], false).value).toEqual({ open: true });
    expect(state.entryOf(['rows', 2]).value).toEqual({ open: true });
  });

  it('opens a row that started closed, with the rows above it, when it is revealed', () => {
    const state = createExpandState();
    expect(state.entryOf(['a', 1], false).value.open).toBe(false);
    expect(state.entryOf(['a', 1, 'b', 0], false).value.open).toBe(false);
    state.reveal(['a', 1, 'b', 0, 'c'], 'form');
    expect(state.entryOf(['a', 1]).value.open).toBe(true);
    expect(state.entryOf(['a', 1, 'b', 0]).value.open).toBe(true);
  });

  it('forgets a state that started closed when it is reset, and starts from the reader again', () => {
    const state = createExpandState();
    state.set(['a', 0], true);
    state.reset();
    expect(state.entryOf(['a', 0], false).value.open).toBe(false);
  });

  it('sets only the container it is given', () => {
    const state = createExpandState();
    state.set(['a', 0], false);
    expect(state.entryOf(['a', 0]).value).toEqual({ open: false });
    expect(state.entryOf(['a']).value).toEqual({ open: true });
    expect(state.entryOf(['a', 0, 'b']).value).toEqual({ open: true });
  });

  it('keeps a path with a dot apart from the path of its parts', () => {
    const state = createExpandState();
    state.set(['a.b'], false);
    expect(state.entryOf(['a.b']).value.open).toBe(false);
    expect(state.entryOf(['a', 'b']).value.open).toBe(true);
    expect(state.entryOf(['a']).value.open).toBe(true);
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'holds a container named %s like any other',
    (key) => {
      const state = createExpandState();
      expect(state.entryOf([key]).value.open).toBe(true);
      state.set([key], false);
      expect(state.entryOf([key]).value.open).toBe(false);
      expect(state.entryOf(['other']).value.open).toBe(true);
    },
  );

  it('writes a new entry for each set, so an open of an open container can be seen', () => {
    const state = createExpandState();
    const before = state.entryOf(['a']).value;
    state.set(['a'], true);
    expect(state.entryOf(['a']).value).toEqual(before);
    expect(state.entryOf(['a']).value).not.toBe(before);
  });

  it('opens a container and everything above it, and leaves the rest', () => {
    const state = createExpandState();
    for (const path of [['a'], ['a', 0], ['a', 0, 'b'], ['z']] as const)
      state.set(path, false);
    state.open(['a', 0, 'b']);
    expect(state.entryOf(['a']).value.open).toBe(true);
    expect(state.entryOf(['a', 0]).value.open).toBe(true);
    expect(state.entryOf(['a', 0, 'b']).value.open).toBe(true);
    expect(state.entryOf(['z']).value.open).toBe(false);
    expect(state.request.value).toBeUndefined();
  });

  it('opens what is above a path and asks for its focus', () => {
    const state = createExpandState();
    state.set(['a'], false);
    state.set(['a', 0], false);
    const path = ['a', 0, 'b'] as const;
    state.reveal(path, 'form');
    expect(state.entryOf(['a']).value.open).toBe(true);
    expect(state.entryOf(['a', 0]).value.open).toBe(true);
    expect(state.request.value).toEqual({
      kind: 'field',
      path,
      origin: 'form',
    });
  });

  it('opens a part with all above it, and asks for the part itself', () => {
    const state = createExpandState();
    state.entryOf(['a', 0], false);
    state.revealPart(['a', 0], 'page');
    expect(state.entryOf(['a', 0]).value.open).toBe(true);
    expect(state.request.value).toStrictEqual({
      kind: 'field',
      path: ['a', 0],
      origin: 'page',
      part: true,
    });
  });

  it('clears a request when it is answered, and only that one', () => {
    const state = createExpandState();
    state.reveal(['a'], 'form');
    const first = state.request.value;
    state.reveal(['b'], 'form');
    const second = state.request.value;
    if (first === undefined || second === undefined)
      throw new Error('no request');
    state.answered(first);
    expect(state.request.value).toBe(second);
    state.answered(second);
    expect(state.request.value).toBeUndefined();
  });

  it('asks for the body with a request no path can equal', () => {
    const state = createExpandState();
    state.revealBody('form');
    expect(state.request.value).toEqual({ kind: 'body', origin: 'form' });
    state.reveal(['body'], 'form');
    expect(state.request.value).toEqual({
      kind: 'field',
      path: ['body'],
      origin: 'form',
    });
  });

  it('keeps the side a request comes from', () => {
    const state = createExpandState();
    state.reveal(['a'], 'page');
    expect(state.request.value).toMatchObject({ origin: 'page' });
    state.revealBody('navigation');
    expect(state.request.value).toMatchObject({ origin: 'navigation' });
  });

  it('moves the state of a row with the row, and drops that of a removed row', () => {
    const state = createExpandState();
    state.set(['rows', 1, 'g'], false);
    state.set(['rows', 1, 'g', 'deep'], false);
    state.set(['rows', 2, 'g'], false);
    state.set(['other', 1, 'g'], false);
    // Row 1 moves to the front; row 2 is removed; a new row comes last.
    state.moveRows(['rows'], [1, 0, -1]);
    expect(state.entryOf(['rows', 0, 'g']).value.open).toBe(false);
    expect(state.entryOf(['rows', 0, 'g', 'deep']).value.open).toBe(false);
    expect(state.entryOf(['rows', 1, 'g']).value.open).toBe(true);
    expect(state.entryOf(['rows', 2, 'g']).value.open).toBe(true);
    expect(state.entryOf(['other', 1, 'g']).value.open).toBe(false);
  });

  it('leaves the entries alone when the rows kept their places', () => {
    const state = createExpandState();
    state.set(['rows', 0, 'g'], false);
    const entry = state.entryOf(['rows', 0, 'g']);
    state.moveRows(['rows'], [0, 1]);
    expect(state.entryOf(['rows', 0, 'g'])).toBe(entry);
  });

  it('does not let a re-added row take the state of a removed one', () => {
    const state = createExpandState();
    state.set(['rows', 0, 'g'], false);
    state.moveRows(['rows'], []);
    state.moveRows(['rows'], [-1]);
    expect(state.entryOf(['rows', 0, 'g']).value.open).toBe(true);
  });

  it('forgets the states and the request on reset', () => {
    const state = createExpandState();
    state.set(['a'], false);
    state.reveal(['b'], 'form');
    state.reset();
    expect(state.entryOf(['a']).value).toEqual({ open: true });
    expect(state.request.value).toBeUndefined();
  });
});

describe('a request from the page', () => {
  const openRows = (rows: readonly (string | number)[][]) => {
    const state = createExpandState();
    for (const row of rows) state.set(row, true);
    const isOpen = (path: (string | number)[]) =>
      state.entryOf(path).value.open;
    return { state, isOpen };
  };
  const ROWS = [
    ['sections', 0],
    ['sections', 1],
    ['sections', 0, 'cards', 0],
    ['sections', 1, 'cards', 0],
    ['sections', 1, 'cards', 1],
    ['other', 0],
    ['sections', 0, 'seo'],
    ['seo'],
  ];

  it.each(['reveal', 'revealPart'] as const)(
    'closes the other rows of each list on the way with %s, and nothing else',
    (name) => {
      const { state, isOpen } = openRows(ROWS);
      state[name](['sections', 1, 'cards', 0], 'page');
      expect(ROWS.map(isOpen)).toStrictEqual([
        false,
        true,
        // Inside a row that closes, the state stays.
        true,
        true,
        false,
        true,
        true,
        true,
      ]);
    },
  );

  it.each(['form', 'navigation'] as const)(
    'closes nothing when the %s asks',
    (origin) => {
      const { state, isOpen } = openRows(ROWS);
      state.reveal(['sections', 1, 'cards', 0], origin);
      expect(ROWS.map(isOpen)).toStrictEqual(ROWS.map(() => true));
    },
  );

  it('does not take a key for a row of a list with another name', () => {
    const { state, isOpen } = openRows([
      ['a', 0],
      ['b', 1],
    ]);
    state.reveal(['a', 1], 'page');
    expect(isOpen(['a', 0])).toBe(false);
    expect(isOpen(['b', 1])).toBe(true);
  });

  it('leaves a row closed and tints it when nothing in it was aimed at', () => {
    const { state, isOpen } = openRows([
      ['a', 0],
      ['a', 1],
      ['a', 1, 'b', 0],
    ]);
    state.set(['a'], false);
    state.revealPart(['a', 1, 'b', 0], 'page', true);
    expect(isOpen(['a'])).toBe(true);
    expect(isOpen(['a', 1])).toBe(true);
    expect(isOpen(['a', 1, 'b', 0])).toBe(false);
    expect(isOpen(['a', 0])).toBe(false);
    expect(state.tinted.value).toStrictEqual(['a', 1, 'b', 0]);
    expect(state.request.value).toStrictEqual({
      kind: 'field',
      path: ['a', 1, 'b', 0],
      origin: 'page',
      part: true,
      shut: true,
    });
  });

  it('opens a part that is no row, with nothing tinted', () => {
    const { state, isOpen } = openRows([]);
    state.set(['a'], false);
    state.revealPart(['a'], 'page', true);
    expect(isOpen(['a'])).toBe(true);
    expect(state.tinted.value).toBeUndefined();
  });

  const tintedSecond = () => {
    const state = createExpandState();
    state.entryOf(['a', 1], false);
    state.revealPart(['a', 1], 'page', true);
    return state;
  };

  it.each([
    ['another field', (s: ExpandState) => s.reveal(['b'], 'form')],
    ['another part', (s: ExpandState) => s.revealPart(['b'], 'page')],
    ['the body', (s: ExpandState) => s.revealBody('page')],
    ['the end of the choice', (s: ExpandState) => s.untint()],
    ['another document', (s: ExpandState) => s.reset()],
    ['the removal of the row', (s: ExpandState) => s.moveRows(['a'], [0])],
    ['the loss of the list', (s: ExpandState) => s.moveRows(['a'], [])],
  ])('drops the tint with %s', (_, act) => {
    const state = tintedSecond();
    act(state);
    expect(state.tinted.value).toBeUndefined();
  });

  it('moves the tint with its row, and leaves it when another list is edited', () => {
    const state = tintedSecond();
    state.moveRows(['b'], [1, 0]);
    expect(state.tinted.value).toStrictEqual(['a', 1]);
    state.moveRows(['a'], [1, 0]);
    expect(state.tinted.value).toStrictEqual(['a', 0]);
    expect(state.entryOf(['a', 0]).value.open).toBe(false);
  });
});

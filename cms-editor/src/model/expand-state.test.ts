import { describe, expect, it } from 'vitest';
import { ancestorsOf, createExpandState, pathKeyOf } from './expand-state.ts';

describe('the key of a path (3.11a)', () => {
  it('keeps the segments apart, whatever characters a key holds', () => {
    expect(pathKeyOf(['a', 0, 'b'])).toBe('["a",0,"b"]');
    expect(pathKeyOf(['a.b'])).not.toBe(pathKeyOf(['a', 'b']));
    expect(pathKeyOf(['a,"b"'])).not.toBe(pathKeyOf(['a', 'b']));
    expect(pathKeyOf(['1'])).not.toBe(pathKeyOf([1]));
    expect(pathKeyOf([])).toBe('[]');
  });
});

describe('the containers above a path (3.11a)', () => {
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

describe('the expand state of a document (3.11a)', () => {
  it('starts with every container open', () => {
    const state = createExpandState();
    expect(state.entryOf(['a']).value).toEqual({ open: true });
    expect(state.entryOf(['a', 0, 'b']).value).toEqual({ open: true });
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
    state.reveal(path);
    expect(state.entryOf(['a']).value.open).toBe(true);
    expect(state.entryOf(['a', 0]).value.open).toBe(true);
    expect(state.request.value).toBe(path);
  });

  it('clears a request when it is answered, and only that one', () => {
    const state = createExpandState();
    const first = ['a'] as const;
    const second = ['b'] as const;
    state.reveal(first);
    state.reveal(second);
    state.answered(first);
    expect(state.request.value).toBe(second);
    state.answered(second);
    expect(state.request.value).toBeUndefined();
  });

  it('forgets the states and the request on reset', () => {
    const state = createExpandState();
    state.set(['a'], false);
    state.reveal(['b']);
    state.reset();
    expect(state.entryOf(['a']).value).toEqual({ open: true });
    expect(state.request.value).toBeUndefined();
  });
});

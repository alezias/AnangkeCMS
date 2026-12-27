import { describe, expect, it } from 'vitest';
import { carryAdds, isUnsavedAdd, noteAdd, storeAdds } from './add-numbers.ts';

/** Whether each row of a list was made by an Add that is not saved. */
const addedIn = (rows: readonly unknown[]) =>
  rows.map((_, index) => isUnsavedAdd(rows, index));

/** A list of one row, then a list with one more that Add made. */
function added() {
  const rows: unknown[] = ['a'];
  const next: unknown[] = ['a', 'b'];
  noteAdd(rows, next);
  return { rows, next };
}

describe('the numbers of the rows that Add made', () => {
  it('number the last row only, and keep the numbers of the others', () => {
    const { next } = added();
    expect(addedIn(next)).toStrictEqual([false, true]);
    const after = ['a', 'b', 'c'];
    noteAdd(next, after);
    expect(addedIn(after)).toStrictEqual([false, true, true]);
  });

  it('follow their rows into a new array', () => {
    const { next } = added();
    const moved = ['b', 'a'];
    carryAdds(next, moved, [1, 0]);
    expect(addedIn(moved)).toStrictEqual([true, false]);
    const longer = ['b', 'a', 'x'];
    carryAdds(moved, longer, [0, 1, -1]);
    expect(addedIn(longer)).toStrictEqual([true, false, false]);
  });

  it('are not rewritten on an array that has its own', () => {
    const { next } = added();
    const other = ['a', 'b'];
    carryAdds(next, other, [0, 1]);
    carryAdds(next, other, [1, 0]);
    expect(addedIn(other)).toStrictEqual([false, true]);
  });

  it('are none where the rows had none', () => {
    const next = ['b', 'a'];
    carryAdds(['a', 'b'], next, [1, 0]);
    // It still has no numbers of its own, so a later write may give it some.
    carryAdds(added().next, next, [1, 0]);
    expect(addedIn(next)).toStrictEqual([true, false]);
  });

  it('end when a save stores them, at any depth, in every array that holds them', () => {
    const { next } = added();
    const copy = ['a', 'B'];
    carryAdds(next, copy, [0, 1]);
    const other = added().next;
    storeAdds({ groups: [{ list: next }], none: null });
    expect(addedIn(next)).toStrictEqual([false, false]);
    expect(addedIn(copy)).toStrictEqual([false, false]);
    expect(addedIn(other)).toStrictEqual([false, true]);
  });
});

import { signal } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRowKeys } from '../ui/fields/row-keys.ts';
import {
  createPlaceCheck,
  createRedoSlot,
  REDO_MS,
  type RedoOffer,
  undoButtonOf,
} from './undo-button.ts';

const item = (title: string, text = 'x') => ({ title, text });

/** A list followed from an open on `saved`, as the form follows it: each write records the keys it gives its rows. */
function followed(
  saved: readonly unknown[],
  typeOf?: (row: unknown) => unknown,
) {
  const registry = createRowKeys();
  const check = createPlaceCheck(registry);
  const rearranged = (current: readonly unknown[], base = saved) =>
    check(
      current,
      base,
      JSON.stringify(current) !== JSON.stringify(base),
      typeOf,
    );
  rearranged(saved);
  const write = (next: readonly unknown[], keys: readonly number[]) => {
    registry.record(next, keys);
    return next;
  };
  return { registry, rearranged, write, keys: registry.keysOf(saved) };
}

describe('a rearranged list', () => {
  const a = item('a');
  const b = item('b');
  const c = item('c');
  const saved = [a, b, c];

  it('is not one while rows are only edited', () => {
    const { rearranged, write, keys } = followed(saved);
    expect(rearranged(write([a, item('B'), c], keys))).toBe(false);
  });

  it('is one when rows are moved', () => {
    const { rearranged, write, keys } = followed(saved);
    const [x, y, z] = keys as [number, number, number];
    expect(rearranged(write([b, a, c], [y, x, z]))).toBe(true);
  });

  it('is one when moved rows were all edited', () => {
    const { rearranged, write, keys } = followed(saved);
    const [x, y, z] = keys as [number, number, number];
    expect(rearranged(write([item('B'), item('A'), c], [y, x, z]))).toBe(true);
  });

  it('is one when a row is added or removed', () => {
    const { rearranged, write, registry, keys } = followed(saved);
    expect(
      rearranged(write([a, b, c, item('d')], [...keys, registry.fresh()])),
    ).toBe(true);
    expect(rearranged(write([a, b], keys.slice(0, 2)))).toBe(true);
  });

  it('is one when a row was removed and another added', () => {
    const { rearranged, write, registry, keys } = followed(saved);
    expect(
      rearranged(
        write([a, b, item('d')], [...keys.slice(0, 2), registry.fresh()]),
      ),
    ).toBe(true);
  });

  it('is one when a block changed its type', () => {
    const typeOf = (row: unknown) => (row as { type: string }).type;
    const { rearranged, write, keys } = followed(
      [{ type: 'hero' }, { type: 'text' }],
      typeOf,
    );
    expect(rearranged(write([{ type: 'hero' }, { type: 'quote' }], keys))).toBe(
      true,
    );
  });

  it('is not one once moved rows are put back by hand', () => {
    const { rearranged, write, keys } = followed(saved);
    const [x, y, z] = keys as [number, number, number];
    rearranged(write([b, a, c], [y, x, z]));
    expect(rearranged(write([a, b, c], keys))).toBe(false);
    expect(rearranged(write([a, b, item('C')], keys))).toBe(false);
  });

  it('is not one for a field edited after a save of moved rows', () => {
    const { rearranged, write, keys } = followed(saved);
    const [x, y, z] = keys as [number, number, number];
    const moved = write([b, a, c], [y, x, z]);
    rearranged(moved);
    // The save makes the sent array the saved one.
    expect(rearranged(moved, moved)).toBe(false);
    expect(rearranged(write([b, item('A'), c], [y, x, z]), moved)).toBe(false);
  });

  it('takes the saved keys of a save that rows were edited during', () => {
    const { rearranged, write, keys } = followed(saved);
    const [x, y, z] = keys as [number, number, number];
    const sent = write([b, a, c], [y, x, z]);
    rearranged(sent);
    expect(rearranged(write([b, item('A'), c], [y, x, z]), sent)).toBe(false);
  });

  it('is one after a reload of a stored draft that moved rows', () => {
    const check = createPlaceCheck(createRowKeys());
    expect(check([b, a, c], saved, true)).toBe(true);
  });

  it('is not one after a reload of a stored draft that only edited a row', () => {
    const check = createPlaceCheck(createRowKeys());
    expect(check([a, item('B'), c], saved, true)).toBe(false);
  });

  it('is one when the saved document has no list', () => {
    const check = createPlaceCheck(createRowKeys());
    expect(check([], undefined, true)).toBe(true);
    expect(check(undefined, [], true)).toBe(true);
  });

  it('is found in a list inside a list by its own places', () => {
    const inner = [a, b];
    const { rearranged, write, keys } = followed(inner);
    const [x, y] = keys as [number, number];
    expect(rearranged(write([b, a], [y, x]))).toBe(true);
  });
});

describe('which button shows', () => {
  const changed = { covered: false, redo: false, changed: true, stored: true };

  it('is Undo on a changed field of a saved document', () => {
    expect(undoButtonOf(changed)).toBe('undo');
  });

  it('is none on an unchanged field, or in a document never saved', () => {
    expect(undoButtonOf({ ...changed, changed: false })).toBe('none');
    expect(undoButtonOf({ ...changed, stored: false })).toBe('none');
  });

  it('is on a list only while it is rearranged', () => {
    expect(undoButtonOf({ ...changed, rearranged: false })).toBe('none');
    expect(undoButtonOf({ ...changed, rearranged: true })).toBe('undo');
  });

  it('is none under a rearranged list, even with a Redo offered', () => {
    expect(undoButtonOf({ ...changed, covered: true, redo: true })).toBe(
      'none',
    );
  });

  it('is Redo while one is offered', () => {
    expect(undoButtonOf({ ...changed, redo: true, changed: false })).toBe(
      'redo',
    );
  });
});

describe('the end of a Redo', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  let held = false;
  const slotOf = () => createRedoSlot(() => held);
  beforeEach(() => {
    held = false;
  });
  const offerOf = (): RedoOffer => ({
    owner: {},
    generation: 1,
    replaced: 'mine',
    focused: false,
  });

  it('comes after 5 seconds', () => {
    const slot = slotOf();
    slot.offer(offerOf(), []);
    vi.advanceTimersByTime(REDO_MS - 1);
    expect(slot.offered.value).toBeDefined();
    vi.advanceTimersByTime(1);
    expect(slot.offered.value).toBeUndefined();
  });

  it('waits while the pointer or the focus is on the button', () => {
    held = true;
    const slot = slotOf();
    const offer = offerOf();
    slot.offer(offer, []);
    vi.advanceTimersByTime(REDO_MS * 3);
    slot.release(offer.owner);
    expect(slot.offered.value).toBeDefined();
    held = false;
    slot.release(offer.owner);
    expect(slot.offered.value).toBeUndefined();
  });

  it('does not come early when the button is left before its time', () => {
    const slot = slotOf();
    const offer = offerOf();
    slot.offer(offer, []);
    slot.release(offer.owner);
    expect(slot.offered.value).toBeDefined();
  });

  it('comes at the next edit, also one that is taken back', () => {
    const value = signal('saved');
    const slot = slotOf();
    slot.offer(offerOf(), [value]);
    value.value = 'typed';
    value.value = 'saved';
    expect(slot.offered.value).toBeUndefined();
  });

  it('keeps one offer at a time, and ends only the one named', () => {
    const slot = slotOf();
    const first = offerOf();
    const second = offerOf();
    const value = signal(0);
    slot.offer(first, [value]);
    slot.offer(second, []);
    value.value = 1;
    slot.end(first.owner);
    expect(slot.offered.value).toBe(second);
    slot.end();
    expect(slot.offered.value).toBeUndefined();
  });
});

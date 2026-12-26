// The keys of a list's rows. A row keeps its key while the list shows it, so a handler finds its row by the key
// and not by its place, and a write made before the next render still finds the right row. A key belongs to one array value:
// an array the form has not seen (the first render, a restore) gets new keys for all of its rows. A change saved elsewhere
// that is joined into the draft also brings a new saved document: with as many rows as before, each row then keeps the key of
// its place, so that its controls stay, with the focus, and show the new value. Pure, apart from the state of this registry.

/** The keys of the rows of list values, each kept by the array value it belongs to. */
export interface RowKeys {
  /** The key of each row of `rows`: those recorded for this array, or new keys when it has none (or not one for each row). */
  keysOf(rows: readonly unknown[]): readonly number[];
  /** The keys recorded for this array, without making any. */
  recordedFor(rows: readonly unknown[]): readonly number[] | undefined;
  /** A key no row has had: for a row added to a list. */
  fresh(): number;
  /** Records the keys of an array that a write is about to store, so the render after the write finds them. */
  record(rows: readonly unknown[], keys: readonly number[]): void;
}

/** `saved` answers the saved value of the document now. */
export function createRowKeys(saved: () => unknown = () => null): RowKeys {
  const known = new WeakMap<readonly unknown[], readonly number[]>();
  let next = 0;
  const fresh = (): number => next++;
  // The keys last asked for, and the saved document of then.
  let last = { saved: saved(), keys: [] as readonly number[] };
  return {
    keysOf(rows) {
      const now = saved();
      let keys = known.get(rows);
      if (keys === undefined || keys.length !== rows.length) {
        // With more or fewer rows a place may hold another item, and the text typed next would go into it: new keys for all.
        const kept =
          now !== last.saved && last.keys.length === rows.length
            ? last.keys
            : [];
        keys = rows.map((_, index) => kept[index] ?? fresh());
        known.set(rows, keys);
      }
      last = { saved: now, keys };
      return keys;
    },
    fresh,
    recordedFor(rows) {
      return known.get(rows);
    },
    record(rows, keys) {
      known.set(rows, keys);
    },
  };
}

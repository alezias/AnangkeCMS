// Which rows of a list Add made, for the rows that values cannot tell from saved ones: a removed row and an added one can
// read the same. Kept by the list's array, which the draft holds as it is, so it outlasts a closed form. An array read
// again (after a reload, or from the server) has none, and there the values decide.

type Numbers = readonly (number | undefined)[];

const numbers = new WeakMap<readonly unknown[], Numbers>();
/** The numbers of the adds that a save has stored. An add ends by its number: a later array, or an earlier one that an
 *  Undo brings back, still holds it. */
const stored = new Set<number>();
let last = 0;

/** Records that Add made the last row of `next`, the others being `rows`. */
export function noteAdd(
  rows: readonly unknown[],
  next: readonly unknown[],
): void {
  const held = numbers.get(rows);
  numbers.set(next, [...rows.map((_, index) => held?.[index]), ++last]);
}

/** Gives `next` the numbers of its rows, which were in `rows` at the places in `from` (-1: not there). An array that
 *  has its own keeps them. */
export function carryAdds(
  rows: readonly unknown[],
  next: readonly unknown[],
  from: readonly number[],
): void {
  const held = numbers.get(rows);
  if (held && !numbers.has(next))
    numbers.set(
      next,
      from.map((at) => held[at]),
    );
}

/** Marks every add in a saved value, at any depth, as saved. */
export function storeAdds(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  if (Array.isArray(value))
    for (const number of numbers.get(value) ?? [])
      if (number !== undefined) stored.add(number);
  Object.values(value).forEach(storeAdds);
}

/** Whether the row at `index` was made by an Add that no save has stored. */
export function isUnsavedAdd(rows: readonly unknown[], index: number): boolean {
  const number = numbers.get(rows)?.[index];
  return number !== undefined && !stored.has(number);
}

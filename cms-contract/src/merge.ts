// Joins two changes of one document: a draft, and what was saved meanwhile. Both are measured against the value the draft
// started from. A field one side changed takes that side; a field both changed in different ways is left to the user.
// A list both changed is joined item by item while neither added, removed or moved an item, and an item both changed is
// one field: its fields are not mixed, since two items in one place may be two different things. Else the list is one
// field, as is a text, the body among them. A date is one value, compared by its time. Pure.

import type { FieldSegments } from './field-tree.ts';

export interface Merged {
  readonly value: unknown;
  /** The fields both sides changed. The value holds the preferred side there. An empty path is the whole document. */
  readonly asked: readonly FieldSegments[];
}

type Side = 'mine' | 'theirs';

type Equality = (one: unknown, other: unknown) => boolean;

// A date has no keys of its own: taken for a group, two dates would be equal, and their join an empty map.
const isGroup = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date);

/** Structural equality of parsed values: arrays by position, groups by their own keys in any order, dates by time. */
function equalValues(one: unknown, other: unknown): boolean {
  if (Object.is(one, other)) return true;
  if (one instanceof Date || other instanceof Date)
    return (
      one instanceof Date &&
      other instanceof Date &&
      Object.is(one.getTime(), other.getTime())
    );
  if (Array.isArray(one) || Array.isArray(other))
    return (
      Array.isArray(one) &&
      Array.isArray(other) &&
      one.length === other.length &&
      one.every((item, at) => equalValues(item, other[at]))
    );
  if (!isGroup(one) || !isGroup(other)) return false;
  const keys = Object.keys(one);
  return (
    keys.length === Object.keys(other).length &&
    keys.every(
      (key) => Object.hasOwn(other, key) && equalValues(one[key], other[key]),
    )
  );
}

const own = (value: unknown, key: string): unknown =>
  isGroup(value) && Object.hasOwn(value, key) ? value[key] : undefined;

/** How much two list items hold in common: all of it, or the number of equal keys of two groups. */
function likeness(one: unknown, other: unknown, same: Equality): number {
  if (same(one, other)) return Number.POSITIVE_INFINITY;
  if (!isGroup(one)) return 0;
  return Object.keys(one).filter((key) => same(one[key], own(other, key)))
    .length;
}

/**
 * Whether `side` is the list `base` with no item added, removed or moved: it is as long, and no item is more like another
 * item of `base` than like the one at its own place. False when one of them is no list.
 */
export function keptItems(
  base: unknown,
  side: unknown,
  same: Equality,
): side is readonly unknown[] {
  if (!Array.isArray(base) || !Array.isArray(side)) return false;
  return (
    side.length === base.length &&
    side.every((item, at) => {
      const atPlace = likeness(item, base[at], same);
      // An item that did not change is not compared with every other one: a long list would take seconds.
      return (
        atPlace === Number.POSITIVE_INFINITY ||
        base.every((other) => atPlace >= likeness(item, other, same))
      );
    })
  );
}

/**
 * `started` is undefined when it is not known what the draft started from: the whole document is then one field.
 * `discriminators` are the keys that name the type of a block: two blocks of different types are not joined key by key.
 * `same` says whether two values count as equal, for a caller with a rule of its own.
 */
export function mergeValues(
  started: unknown,
  mine: unknown,
  theirs: unknown,
  prefer: Side = 'mine',
  discriminators: Iterable<string> = [],
  same: Equality = equalValues,
): Merged {
  const asked: FieldSegments[] = [];
  const ask = (path: FieldSegments, one: unknown, other: unknown): unknown => {
    asked.push(path);
    return prefer === 'mine' ? one : other;
  };
  const join = (
    base: unknown,
    one: unknown,
    other: unknown,
    path: FieldSegments,
    whole = false,
  ): unknown => {
    if (same(one, other) || same(base, one)) return other;
    if (same(base, other)) return one;
    if (whole) return ask(path, one, other);
    if (
      isGroup(one) &&
      isGroup(other) &&
      (base === undefined || isGroup(base)) &&
      [...discriminators].every((key) => own(one, key) === own(other, key))
    )
      return Object.fromEntries(
        [...new Set([...Object.keys(one), ...Object.keys(other)])].flatMap(
          (key) => {
            const joined = join(
              own(base, key),
              own(one, key),
              own(other, key),
              [...path, key],
            );
            return joined === undefined ? [] : [[key, joined]];
          },
        ),
      );
    if (
      Array.isArray(base) &&
      keptItems(base, one, same) &&
      keptItems(base, other, same)
    )
      return one.map((item, at) =>
        join(base[at], item, other[at], [...path, at], true),
      );
    return ask(path, one, other);
  };
  if (started === undefined && !same(mine, theirs))
    return { value: ask([], mine, theirs), asked };
  return { value: join(started, mine, theirs, []), asked };
}

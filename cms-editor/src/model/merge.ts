// Joins two changes of one document: a draft, and what was saved meanwhile. Both are measured against the value the draft
// started from. A field one side changed takes that side; a field both changed in different ways is left to the user.
// A list both changed is joined item by item while neither added, removed or moved an item, and an item both changed is
// one field: its fields are not mixed, since two items in one place may be two different things. Else the list is one
// field, as is a text, the body among them. Pure.

import { sameValue } from './draft-store.ts';
import type { FieldPath } from './paths.ts';

export interface Merged {
  readonly value: unknown;
  /** The fields both sides changed. The value holds the preferred side there. An empty path is the whole document. */
  readonly asked: readonly FieldPath[];
}

type Side = 'mine' | 'theirs';

const isGroup = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (value: unknown, key: string): unknown =>
  isGroup(value) && Object.hasOwn(value, key) ? value[key] : undefined;

/** How much two list items hold in common: all of it, or the number of equal keys of two groups. */
function likeness(one: unknown, other: unknown): number {
  if (sameValue(one, other)) return Number.POSITIVE_INFINITY;
  if (!isGroup(one)) return 0;
  return Object.keys(one).filter((key) => sameValue(one[key], own(other, key)))
    .length;
}

/** Whether no item of `side` is more like another item of `base` than like the one at its own place: none moved. */
function keptPlaces(
  base: readonly unknown[],
  side: readonly unknown[],
): boolean {
  return side.every((item, at) =>
    base.every((other) => likeness(item, base[at]) >= likeness(item, other)),
  );
}

/**
 * `started` is undefined when it is not known what the draft started from: the whole document is then one field.
 * `discriminators` are the keys that name the type of a block: two blocks of different types are not joined key by key.
 */
export function mergeValues(
  started: unknown,
  mine: unknown,
  theirs: unknown,
  prefer: Side = 'mine',
  discriminators: Iterable<string> = [],
): Merged {
  const asked: FieldPath[] = [];
  const ask = (path: FieldPath, one: unknown, other: unknown): unknown => {
    asked.push(path);
    return prefer === 'mine' ? one : other;
  };
  const join = (
    base: unknown,
    one: unknown,
    other: unknown,
    path: FieldPath,
    whole = false,
  ): unknown => {
    if (sameValue(one, other) || sameValue(base, one)) return other;
    if (sameValue(base, other)) return one;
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
      Array.isArray(one) &&
      Array.isArray(other) &&
      one.length === base.length &&
      other.length === base.length &&
      keptPlaces(base, one) &&
      keptPlaces(base, other)
    )
      return one.map((item, at) =>
        join(base[at], item, other[at], [...path, at], true),
      );
    return ask(path, one, other);
  };
  if (started === undefined && !sameValue(mine, theirs))
    return { value: ask([], mine, theirs), asked };
  return { value: join(started, mine, theirs, []), asked };
}

// The join of a saved document with the upstream version of it, against the version both started from. It is the shared
// three-way join, with the saved side winning where both changed a field. An unquoted date in a YAML file reads as a
// Date, and a quoted one as text, so the three sides can hold one date in two forms: here they are equal when they name
// the same time, and the joined value keeps the form upstream's file has. Pure.
import { type FieldSegments, keptItems, mergeValues } from 'cms-contract';

/** The three versions of a document. `base` is undefined when both sides made the document. */
export interface Sides {
  readonly base: unknown;
  readonly saved: unknown;
  readonly upstream: unknown;
}

/** A joined document. */
export interface Joined {
  readonly value: unknown;
  /** Whether both sides changed a field in different ways this time. */
  readonly clashed: boolean;
  /** The fields where the saved value stands over a different upstream one, from this join and from earlier ones. */
  readonly open: readonly FieldSegments[];
}

/**
 * Joins the sides. `older` holds the open fields of earlier joins. `discriminators` are the keys that name the type of a
 * block: two blocks of different types are not joined field by field.
 */
export function joinSides(
  sides: Sides,
  older: readonly FieldSegments[] = [],
  discriminators: Iterable<string> = [],
): Joined {
  const { value, asked } = mergeValues(
    sides.base,
    sides.saved,
    sides.upstream,
    'mine',
    discriminators,
    sameContent,
  );
  return {
    value: inFormOf(value, sides.upstream),
    clashed: asked.length > 0,
    open: outermost([...asked, ...older.map((path) => widened(path, sides))])
      // An earlier field that now reads as upstream has it is settled.
      .filter(
        (path) =>
          !sameContent(valueAt(value, path), valueAt(sides.upstream, path)),
      ),
  };
}

/** Every key that a JSON Schema names as the discriminator of a union, at any depth. */
export function discriminatorsOf(schema: unknown): Set<string> {
  const found = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) for (const item of node) visit(item);
    if (!isGroup(node)) return;
    if (
      Object.hasOwn(node, 'cmsDiscriminator') &&
      typeof node.cmsDiscriminator === 'string'
    )
      found.add(node.cmsDiscriminator);
    for (const child of Object.values(node)) visit(child);
  };
  visit(schema);
  return found;
}

// An item's position holds only while its list keeps its items in their places. Else the path ends at the list.
function widened(path: FieldSegments, sides: Sides): FieldSegments {
  for (const [at, segment] of path.entries()) {
    if (typeof segment !== 'number') continue;
    const list = path.slice(0, at);
    const base = valueAt(sides.base, list);
    const kept = [sides.saved, sides.upstream].every((side) =>
      keptItems(base, valueAt(side, list), sameContent),
    );
    if (!kept) return list;
  }
  return path;
}

// The paths that lie in no other one, each once.
export function outermost(paths: readonly FieldSegments[]): FieldSegments[] {
  const holds = (outer: FieldSegments, inner: FieldSegments): boolean =>
    outer.length <= inner.length &&
    outer.every((segment, at) => segment === inner[at]);
  return paths.filter((path, at) =>
    paths.every(
      (other, index) =>
        index === at ||
        !holds(other, path) ||
        // Of two equal paths, the first stays.
        (other.length === path.length && at < index),
    ),
  );
}

export function valueAt(value: unknown, path: FieldSegments): unknown {
  return path.reduce<unknown>((inside, segment) => {
    if (Array.isArray(inside))
      return typeof segment === 'number' ? inside[segment] : undefined;
    return own(inside, String(segment));
  }, value);
}

/** Gives the form of a changed part that is no list and no group. `held` is what the file has at its place. */
type FormOfChanged = (
  value: unknown,
  held: unknown,
  path: FieldSegments,
) => unknown;

/**
 * The value with each part that the file holds too in the file's form, so writing it leaves those lines as they are.
 * `formOfChanged` gives the form of the rest: as it is, unless given.
 */
export function inFormOf(
  value: unknown,
  file: unknown,
  formOfChanged: FormOfChanged = (changed) => changed,
  path: FieldSegments = [],
): unknown {
  if (sameContent(value, file)) return file;
  if (Array.isArray(value)) {
    const theirs: readonly unknown[] = Array.isArray(file) ? file : [];
    return value.map((item: unknown, at) => {
      // Its own place first: most items are there, and a search for each would be slow on a long list.
      if (at < theirs.length && sameContent(item, theirs[at]))
        return theirs[at];
      const equal = theirs.findIndex((other) => sameContent(item, other));
      // A text does not take the Date of another place over its own that holds none: that place may take text only.
      const ownForm =
        equal === -1 ||
        (typeof item === 'string' &&
          theirs[equal] instanceof Date &&
          at < theirs.length &&
          !(theirs[at] instanceof Date));
      return ownForm
        ? inFormOf(item, theirs[at], formOfChanged, [...path, at])
        : theirs[equal];
    });
  }
  if (isGroup(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        inFormOf(item, own(file, key), formOfChanged, [...path, key]),
      ]),
    );
  return formOfChanged(value, file, path);
}

/** Whether two parsed values hold the same: lists by position, groups by their keys in any order, dates by time. */
function sameContent(one: unknown, other: unknown): boolean {
  if (Object.is(one, other)) return true;
  if (one instanceof Date) return sameTime(one, other);
  if (other instanceof Date) return sameTime(other, one);
  if (Array.isArray(one) && Array.isArray(other))
    return (
      one.length === other.length &&
      one.every((item, at) => sameContent(item, other[at]))
    );
  if (!isGroup(one) || !isGroup(other)) return false;
  const keys = Object.keys(one);
  return (
    keys.length === Object.keys(other).length &&
    keys.every(
      (key) => Object.hasOwn(other, key) && sameContent(one[key], other[key]),
    )
  );
}

// A day, or a time with its zone. A time without one would be read in the zone of the server.
const ISO_DATE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** The date that an ISO text names, or undefined for any other value. */
export function dateOf(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function sameTime(date: Date, other: unknown): boolean {
  if (other instanceof Date) return Object.is(date.getTime(), other.getTime());
  return date.getTime() === dateOf(other)?.getTime();
}

function own(value: unknown, key: string): unknown {
  return isGroup(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

function isGroup(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

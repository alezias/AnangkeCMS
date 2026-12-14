// The build-time path rule (D1, WORKPLAN 3.10d): the one place that reads a build-time field path into a document's value.
// Save uses it to decide whether a changeset starts a rebuild (cms-server/src/save/rebuild.ts), and the editor uses it to
// decide whether the note above a form would be truthful. Pure and browser-safe: both sides import this leaf package, so
// the two rules cannot drift apart.

/** The value a listed path is read at. A path that names a list item (`blocks[].title`) is read at the value before that
 *  list (`blocks`), so any change to the list counts: watching the whole list over-triggers, and missing a change does not
 *  (3.10d). `whole` says the path reads the whole value (a leading `[]`), which is not a field to walk; the empty path
 *  itself names the own key ''. Any other path is read as it is. */
export function buildTimeReadPath(path: string): {
  readonly path: string;
  readonly whole: boolean;
} {
  const segments = path.split('.');
  const at = segments.findIndex((segment) => segment.includes('[]'));
  if (at === -1) return { path, whole: false };
  const list = (segments[at] ?? '').slice(
    0,
    (segments[at] ?? '').indexOf('[]'),
  );
  const read = [...segments.slice(0, at), list].join('.');
  return { path: read, whole: read === '' };
}

/** The value at a build-time path of a document's value. `*` is the whole value, and an item path reads its list (see
 *  `buildTimeReadPath`). A path is dotted, and only plain objects are walked: an array or a scalar has no value at a path
 *  that goes through it, so a numeric step (`blocks.0.title`) finds nothing. The key is read only when the object has it,
 *  so `constructor` finds nothing. A path that reaches nothing and a stored `undefined` are the same. */
export function buildTimeValueAt(value: unknown, path: string): unknown {
  if (path === '*') return value;
  const read = buildTimeReadPath(path);
  if (read.whole) return value;
  let current: unknown = value;
  for (const segment of read.path.split('.')) {
    if (!isRecord(current) || !Object.hasOwn(current, segment))
      return undefined;
    current = current[segment];
  }
  return current;
}

/** Whether a change from `before` to `after` is a change at `path`: the values at the path differ, with `equal` deciding
 *  for two values that both exist. A missing value only equals another missing value, so adding or removing the value at a
 *  path is a change. */
export function buildTimePathChanged(
  before: unknown,
  after: unknown,
  path: string,
  equal: (left: unknown, right: unknown) => boolean,
): boolean {
  const was = buildTimeValueAt(before, path);
  const now = buildTimeValueAt(after, path);
  if (was === undefined || now === undefined) return was !== now;
  return !equal(was, now);
}

/** True for a plain object: not null and not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

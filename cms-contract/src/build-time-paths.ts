// The build-time path rule (D1, WORKPLAN 3.10d): the one place that reads a build-time field path into a document's value.
// Save uses it to decide whether a changeset starts a rebuild (cms-server/src/save/rebuild.ts), and the editor uses it to
// decide whether the note above a form would be truthful. Pure and browser-safe: both sides import this leaf package, so
// the two rules cannot drift apart.

/** The value at a build-time path of a document's value. `*` is the whole value. A path is dotted, and only plain objects
 *  are walked: an array or a scalar has no value at a path that goes through it. The key is read only when the object has
 *  it, so `constructor` finds nothing. A path that reaches nothing and a stored `undefined` are the same. */
export function buildTimeValueAt(value: unknown, path: string): unknown {
  if (path === '*') return value;
  let current: unknown = value;
  for (const segment of path.split('.')) {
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

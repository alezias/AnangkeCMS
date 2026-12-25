// Field paths into a document's value. A path is the list of keys from the root,
// for example ['tags', 0, 'name']. Keys come from the site's content, so they are hostile
// (docs/development/implementation.md, 1): a refused key never reaches the prototype,
// and a lookup sees own properties only.

import { isRefusedKey } from 'cms-contract';

export type FieldPath = readonly (string | number)[];

const isNode = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The value at `path`, or undefined when a key is absent or refused, or a step is not an object. */
export function getPath(root: unknown, path: FieldPath): unknown {
  let node: unknown = root;
  for (const key of path) {
    const name = String(key);
    if (!isNode(node) || isRefusedKey(name) || !Object.hasOwn(node, name))
      return undefined;
    node = node[name];
  }
  return node;
}

/** A copy of `root` with `value` at `path`. The containers on the path are copied and every other key is
 *  kept as it is, including keys the schema does not know. A missing container is created: an array for a
 *  number key, an object for a string key. A scalar on the way down is replaced by a container, so callers
 *  must pass only paths the field tree produced. The value undefined at a key of an object removes the key,
 *  since JSON, the stored draft and the saved file have no undefined; an item of a list is not removed.
 *  Throws, before anything is copied, when a key is refused. */
export function setPath(
  root: unknown,
  path: FieldPath,
  value: unknown,
): unknown {
  for (const key of path) {
    const name = String(key);
    if (isRefusedKey(name)) throw new Error(`refused path key "${name}"`);
  }
  return setAt(root, path, value);
}

function setAt(node: unknown, path: FieldPath, value: unknown): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  const name = String(key);
  const child =
    isNode(node) && Object.hasOwn(node, name) ? node[name] : undefined;
  const parent = copyContainer(node, key);
  // Reflect, because `object` has no index signature. Refused keys were rejected in setPath already.
  if (value === undefined && rest.length === 0 && !Array.isArray(parent))
    Reflect.deleteProperty(parent, name);
  else Reflect.set(parent, name, setAt(child, rest, value));
  return parent;
}

/** A copy of `root` without the groups that the edit at `path` created and left empty. A group that `base` has at its
 *  path stays, even when empty. The walk goes up from the edit and takes away a key of an object while its value is an
 *  empty object that `base` does not have; it stops at the first group that stays. A list is never taken away, and a
 *  list item is not a key: the walk stops at a list item, whose index is its place. Returns `root` itself when nothing
 *  is taken away. */
export function dropEmptiedCreated(
  root: unknown,
  base: unknown,
  path: FieldPath,
): unknown {
  let next = root;
  for (let depth = path.length - 1; depth > 0; depth--) {
    const ancestor = path.slice(0, depth);
    if (typeof path[depth - 1] !== 'string') break;
    if (!isEmptyGroup(getPath(next, ancestor))) break;
    if (getPath(base, ancestor) !== undefined) break;
    next = setPath(next, ancestor, undefined);
  }
  return next;
}

export function isEmptyGroup(value: unknown): boolean {
  return (
    isNode(value) && !Array.isArray(value) && Object.keys(value).length === 0
  );
}

/** A shallow copy of a container that keeps its kind: an array stays an array, an object stays an object.
 *  A missing container becomes an array for a number key and an object otherwise. */
function copyContainer(node: unknown, key: string | number): object {
  if (Array.isArray(node)) return [...node];
  if (isNode(node)) return { ...node };
  return typeof key === 'number' ? [] : {};
}

// What a collection's JSON Schema tells a developer: fields with no title, text fields that look like links, and sets of
// objects that look like a list. Field names come from the site, so every lookup is an own-property one.
import { isObject } from 'preview-protocol';

type Node = Readonly<Record<string, unknown>>;

export interface SchemaNotes {
  /** Fields with no title and no UI label. */
  untitled: string[];
  /** Plain text fields named as a collection is, so probably links written without reference(). */
  plainLinks: { path: string; collection: string }[];
  /** Objects whose parts are alike and could be a list. */
  sets: { path: string; parts: number }[];
}

const branchesOf = (node: Node): Node[] =>
  [node.anyOf, node.oneOf].flatMap((list) =>
    Array.isArray(list) ? list.filter(isObject) : [],
  );

const isNull = (node: Node): boolean => node.type === 'null';

/** A nullable value as its one schema. */
function unwrapped(node: Node): Node {
  const branches = branchesOf(node).filter((branch) => !isNull(branch));
  const [only] = branches;
  return branches.length === 1 && only ? only : node;
}

const propertiesOf = (node: Node): [string, Node][] =>
  isObject(node.properties)
    ? Object.entries(node.properties).flatMap(([name, value]) =>
        isObject(value) ? [[name, value] as [string, Node]] : [],
      )
    : [];

/** Text a person writes: not a date, an image, a reference, a choice or a constant. */
function isText(node: Node): boolean {
  const value = unwrapped(node);
  return (
    value.type === 'string' &&
    value.cms === undefined &&
    value.format === undefined &&
    value.enum === undefined &&
    value.const === undefined
  );
}

/** How many parts the object has when it looks like a list: three or more, all objects, with one text field in all. */
function setSize(node: Node): number | undefined {
  const parts = propertiesOf(node).map(([, part]) => unwrapped(part));
  const [first, ...rest] = parts;
  if (!first || parts.length < 3) return undefined;
  if (parts.some((part) => propertiesOf(part).length === 0)) return undefined;
  const texts = (part: Node): string[] =>
    propertiesOf(part)
      .filter(([, value]) => isText(value))
      .map(([name]) => name);
  const shared = texts(first).some((name) =>
    rest.every((part) => texts(part).includes(name)),
  );
  return shared ? parts.length : undefined;
}

function uiOf(node: Node): Node {
  return isObject(node.ui) ? node.ui : {};
}

const titled = (node: Node): boolean =>
  typeof node.title === 'string' || typeof uiOf(node).label === 'string';

/** `authors` as a field calls one of them or several: `author`, `authors`. */
function namesOf(collection: string): string[] {
  const lower = collection.toLowerCase();
  if (lower.endsWith('ies')) return [lower, `${lower.slice(0, -3)}y`];
  return lower.endsWith('s') ? [lower, lower.slice(0, -1)] : [lower];
}

/** The notes of one collection's schema. `collections` are all of the site's, for the links. */
export function schemaNotes(
  schema: unknown,
  collection: string,
  collections: readonly string[],
): SchemaNotes {
  const untitled = new Set<string>();
  const plainLinks = new Map<string, string>();
  const sets = new Map<string, number>();

  function walk(node: Node, path: string): void {
    if (path !== '') {
      const size = setSize(node);
      if (size !== undefined) sets.set(path, size);
    }
    for (const [name, value] of propertiesOf(node)) {
      // A constant names the branch of a union, and `$schema` is for the file's own editor.
      if (name === '$schema' || value.const !== undefined) continue;
      const inner = unwrapped(value);
      if (uiOf(value).hidden === true || uiOf(inner).hidden === true) continue;
      const at = path === '' ? name : `${path}.${name}`;
      if (!titled(value) && !titled(inner)) untitled.add(at);
      const item = isObject(inner.items) ? inner.items : undefined;
      if (isText(value) || (item && isText(item))) {
        const target = collections.find(
          (other) =>
            other !== collection && namesOf(other).includes(name.toLowerCase()),
        );
        if (target !== undefined) plainLinks.set(at, target);
      }
      walk(value, at);
    }
    for (const branch of branchesOf(node)) walk(branch, path);
    if (isObject(node.items)) walk(node.items, `${path}[]`);
    if (isObject(node.additionalProperties))
      walk(node.additionalProperties, `${path}.*`);
  }

  if (isObject(schema)) walk(schema, '');
  return {
    untitled: [...untitled],
    plainLinks: [...plainLinks].map(([path, target]) => ({
      path,
      collection: target,
    })),
    sets: [...sets].map(([path, parts]) => ({ path, parts })),
  };
}

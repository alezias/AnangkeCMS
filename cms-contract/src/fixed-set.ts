// The rule for a set that looks like a list: an object with three or more parts, all of them objects, that share at least
// one text field. A site's report names such a set, and the editor's form says its order is fixed. It reads JSON Schema as
// the site's build wrote it, so every value is checked before it is used.

type Node = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const branchesOf = (node: Node): Node[] =>
  [node.anyOf, node.oneOf].flatMap((list) =>
    Array.isArray(list) ? list.filter(isObject) : [],
  );

/** A nullable value as its one schema. */
export function unwrapped(node: Node): Node {
  const branches = branchesOf(node).filter((branch) => branch.type !== 'null');
  const [only] = branches;
  return branches.length === 1 && only ? only : node;
}

export const propertiesOf = (node: Node): [string, Node][] =>
  isObject(node.properties)
    ? Object.entries(node.properties).flatMap(([name, value]) =>
        isObject(value) ? [[name, value] as [string, Node]] : [],
      )
    : [];

/** Text a person writes: not a date, an image, a reference, a choice or a constant. */
export function isText(node: Node): boolean {
  const value = unwrapped(node);
  return (
    value.type === 'string' &&
    value.cms === undefined &&
    value.format === undefined &&
    value.enum === undefined &&
    value.const === undefined
  );
}

/** How many parts the object has when it looks like a list: three or more, all objects, with one text field in all.
 *  `follow` turns a schema that only points to another into that one; by default a schema is read as written. */
export function setSize(
  node: Node,
  follow: (node: Node) => Node = (same) => same,
): number | undefined {
  const read = (part: Node): Node => follow(unwrapped(follow(part)));
  const parts = propertiesOf(node).map(([, part]) => read(part));
  const [first, ...rest] = parts;
  if (!first || parts.length < 3) return undefined;
  if (parts.some((part) => propertiesOf(part).length === 0)) return undefined;
  const texts = (part: Node): string[] =>
    propertiesOf(part)
      .filter(([, value]) => isText(read(value)))
      .map(([name]) => name);
  const shared = texts(first).some((name) =>
    rest.every((part) => texts(part).includes(name)),
  );
  return shared ? parts.length : undefined;
}

// The block a new union block starts as, and the key a block field is read by. Pure: the model builds the block, and the
// form and the required search read it.
import type { FieldNode } from 'cms-contract';
import { initialValue } from './initial-value.ts';

/** A union node of the field tree. */
export type UnionNode = Extract<FieldNode, { readonly kind: 'union' }>;
/** One branch of a union: the type of its blocks and their fields. */
export type UnionBranch = UnionNode['branches'][number];

/** The key a field of a block or a group is read by: its own name, which the tree gives every field of an object. A
 *  node with no key is not an object's field, and is never read by a name guessed from its path. */
export function keyOf(child: FieldNode): string {
  if (child.key === undefined)
    throw new Error(`a field of an object has no key: ${child.path}`);
  return child.key;
}

/** A new block of a branch: its discriminator, and each required field at the value it starts from. The block is
 *  added with those values, so the site's check does not answer 422 for a missing required field. The discriminator is not
 *  repeated as a field. */
export function newBlockOf(
  node: UnionNode,
  branch: UnionBranch,
): Record<string, unknown> {
  return Object.fromEntries([
    [node.discriminator, branch.type],
    ...requiredEntries(
      branch.fields.filter((child) => keyOf(child) !== node.discriminator),
    ),
  ]);
}

/** The value a new item of a list, or a required field of something new, starts with: what the schema asks for at every
 *  depth. A group holds its required fields, and a list as many items as its minimum; any other kind starts at its
 *  initial value. A json field starts at the empty value of its JSON type, so a non-nullable object shape is not null; a
 *  json field with no single type starts at null. */
export function startOf(node: FieldNode): unknown {
  if (node.kind === 'group' && node.inferred !== true)
    return startOfFields(node.fields);
  if (node.kind === 'list') {
    const { item, minItems } = node;
    return Array.from({ length: minItems ?? 0 }, () => itemOf(item));
  }
  return initialValue(node);
}

/** An item the schema asks a list to start with. A block is of the list's first type: the person who wants another
 *  removes it and adds that one. */
function itemOf(item: FieldNode): unknown {
  const branch = item.kind === 'union' ? item.branches[0] : undefined;
  return item.kind === 'union' && branch !== undefined
    ? newBlockOf(item, branch)
    : startOf(item);
}

/** The required fields of an object, each at the value it starts from. */
export function startOfFields(
  fields: readonly FieldNode[],
): Record<string, unknown> {
  return Object.fromEntries(requiredEntries(fields));
}

function requiredEntries(fields: readonly FieldNode[]): [string, unknown][] {
  return fields
    .filter((child) => child.required === true)
    .map((child): [string, unknown] => [keyOf(child), startOf(child)]);
}

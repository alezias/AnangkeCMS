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

/** A new block of a branch: its discriminator, and each required field at the value its kind starts from. The block is
 *  added with those values, so the site's check does not answer 422 for a missing required field. The discriminator is not
 *  repeated as a field. */
export function newBlockOf(
  node: UnionNode,
  branch: UnionBranch,
): Record<string, unknown> {
  const entries: [string, unknown][] = [
    [node.discriminator, branch.type],
    ...branch.fields
      .filter(
        (child) =>
          child.required === true && keyOf(child) !== node.discriminator,
      )
      .map((child): [string, unknown] => [keyOf(child), startOf(child)]),
  ];
  return Object.fromEntries(entries);
}

/** The value a required field starts with in a new block. A group holds its own required fields, each at its start, so a
 *  required field inside it is not missing; any other kind starts at its initial value. A json field starts at the empty
 *  value of its JSON type, so a non-nullable object shape is not null; a json field with no single type starts at null. */
function startOf(node: FieldNode): unknown {
  if (node.kind !== 'group') return initialValue(node);
  return Object.fromEntries(
    node.fields
      .filter((child) => child.required === true)
      .map((child): [string, unknown] => [keyOf(child), startOf(child)]),
  );
}

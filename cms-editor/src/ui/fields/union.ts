// The blocks of a union. A union is a list of blocks: each block is an object whose
// discriminator names its branch. A block's type is set when the block is added, and is not changed after that (remove
// and add instead). Pure: the form shows the branch a block names; a value that names none is edited as json.
import { type FieldNode, isRefusedKey } from 'cms-contract';
import { isEmptyValue, isMissingRequired } from '../../model/field-values.ts';
import {
  keyOf,
  newBlockOf,
  type UnionBranch,
  type UnionNode,
} from '../../model/new-block.ts';

/** The keys, from the block down, of the first required field of a new block that holds no value. A required
 *  group is searched; an optional group that holds no value is not, since the form marks none of its fields. Hidden fields are not shown, so
 *  they are not searched. Undefined when every required field has a value. */
export function firstEmptyRequiredOf(
  node: UnionNode,
  branch: UnionBranch,
): readonly string[] | undefined {
  return emptyKeysIn(branch.fields, newBlockOf(node, branch));
}

/** The first empty required key path among `fields`, whose values are in `value`; a group recurses into its own fields. */
export function emptyKeysIn(
  fields: readonly FieldNode[],
  value: unknown,
): readonly string[] | undefined {
  for (const child of fields) {
    if (child.hidden) continue;
    const key = keyOf(child);
    // A refused key is read-only and not marked, so it is not a field the new block can focus.
    if (isRefusedKey(key)) continue;
    const at =
      isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
    if (child.kind === 'group') {
      // An optional group that holds no value is absent: the form marks none of its fields.
      if (
        (child.required !== true && isEmptyValue(at)) ||
        (child.nullable === true && at === null)
      )
        continue;
      const inner = emptyKeysIn(child.fields, at);
      if (inner !== undefined) return [key, ...inner];
    } else if (child.required === true && isMissingRequired(child, at)) {
      return [key];
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

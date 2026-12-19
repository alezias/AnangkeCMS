// Whether a document has an empty required field, by the same rule the form marks them with: the
// field's value is nothing, null or the empty text. Save refuses such a document. Pure.
import {
  branchOf,
  type FieldNode,
  type FieldTree,
  isRefusedKey,
} from 'cms-contract';
import { isEmptyValue, isMissingRequired } from '../../model/field-values.ts';
import { keyOf } from '../../model/new-block.ts';

/** Whether the data (and, for Markdown, the body) of a document leaves a visible required field empty. */
export function hasEmptyRequired(
  tree: FieldTree,
  data: unknown,
  body: unknown,
): boolean {
  const whole = tree.fields.length === 1 && tree.fields[0]?.key === undefined;
  if (whole) return false;
  if (emptyIn(tree.fields, data)) return true;
  return tree.body !== undefined && isRequiredEmpty(tree.body, body);
}

function isRequiredEmpty(node: FieldNode, value: unknown): boolean {
  return node.required === true && isMissingRequired(node, value);
}

/** The fields of an object, read by their keys in `value`; a value that is not an object has none of them. */
function emptyIn(fields: readonly FieldNode[], value: unknown): boolean {
  return fields.some((child) => {
    // A refused key is shown read-only and not marked, so it cannot block a save either.
    if (child.hidden || isRefusedKey(keyOf(child))) return false;
    const at =
      isRecord(value) && Object.hasOwn(value, keyOf(child))
        ? value[keyOf(child)]
        : undefined;
    return isRequiredEmpty(child, at) || emptyInside(child, at);
  });
}

/** The fields inside one field: a group's own, each row of a list, the fields of a block's branch. */
function emptyInside(node: FieldNode, value: unknown): boolean {
  // An optional group with no value is absent, so its required fields are not missing; a present one is checked.
  if (node.kind === 'group')
    return (
      (node.required === true || !isEmptyValue(value)) &&
      // null satisfies a nullable group as a whole, so nothing inside it is missing.
      !(node.nullable === true && value === null) &&
      emptyIn(node.fields, value)
    );
  if (node.kind === 'list')
    return (
      Array.isArray(value) &&
      value.some(
        (item) =>
          isRequiredEmpty(node.item, item) || emptyInside(node.item, item),
      )
    );
  if (node.kind === 'union') {
    const branch = branchOf(node, value);
    return branch !== undefined && emptyIn(branch.fields, value);
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether the form shows a star beside a required field: a visible required field of a kind drawn with a label (a group, a
 *  list and a block take no star), anywhere in the tree, or the body. */
export function hasRequiredField(tree: FieldTree): boolean {
  return (
    tree.fields.some(hasStar) ||
    (tree.body !== undefined && tree.body.required === true)
  );
}

function hasStar(node: FieldNode): boolean {
  if (node.hidden) return false;
  switch (node.kind) {
    case 'group':
      return node.fields.some(hasStar);
    case 'list':
      return hasStar(node.item);
    case 'union':
      return node.branches.some((branch) => branch.fields.some(hasStar));
    default:
      return node.required === true;
  }
}

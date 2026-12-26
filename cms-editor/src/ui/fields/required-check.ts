// Whether a form has a star to explain. What a value misses is in model/missing.ts. Pure.
import type { FieldNode, FieldTree } from 'cms-contract';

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

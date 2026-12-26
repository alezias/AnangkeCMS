// The name of a field that two changes of a document both touched, as the steps of its labels. Pure.
import type { FieldNode, FieldTree } from 'cms-contract';
import { hiddenDepthOf } from './breadcrumbs.ts';
import { type FieldPath, getPath } from './paths.ts';

/** A step is a label, or the position of an item of a list (from 0), which the view names in its language. */
export type FieldCrumbs = readonly (string | number)[];

/** The fields a node holds for a value: a group's, or those of the type of block the value names. */
function fieldsOf(
  node: FieldNode | undefined,
  value: unknown,
): readonly FieldNode[] {
  if (node?.kind === 'group') return node.fields;
  if (node?.kind !== 'union') return [];
  const type = getPath(value, [node.discriminator]);
  return node.branches.find((branch) => branch.type === type)?.fields ?? [];
}

/** The labels down to a path of a stored value. A step the tree does not know keeps its key. */
export function conflictCrumbsOf(
  tree: FieldTree,
  format: string,
  value: unknown,
  path: FieldPath,
): FieldCrumbs {
  if (tree.body !== undefined && path.length === 1 && path[0] === 'body')
    return [tree.body.label];
  const hidden = hiddenDepthOf(format, path);
  let node: FieldNode | undefined;
  return path.slice(hidden).map((segment, offset) => {
    if (typeof segment === 'number') {
      node = node?.kind === 'list' ? node.item : undefined;
      return segment;
    }
    const fields =
      offset === 0
        ? tree.fields
        : fieldsOf(node, getPath(value, path.slice(0, hidden + offset)));
    node = fields.find((field) => field.key === segment);
    return node?.label ?? segment;
  });
}

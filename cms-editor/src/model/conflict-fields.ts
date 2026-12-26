// A field that two changes of a document both touched: the steps of its labels, and what the saved side holds in it. Pure.
import type { FieldNode, FieldTree } from 'cms-contract';
import type { Strings } from '../strings/strings.ts';
import { hiddenDepthOf, stepNodesOf } from './breadcrumbs.ts';
import type { DocumentNames } from './document-names.ts';
import { formTextOf } from './form-text.ts';
import { type FieldPath, getPath } from './paths.ts';
import { referenceIdOf } from './reference-choices.ts';

/** A step is a label, or the position of an item of a list (from 0), which the view names in its language. */
type FieldCrumbs = readonly (string | number)[];

/** What the saved side holds in a field, worded when the notice is drawn: in the language of then, and a referred document
 *  by the name known then. */
type OtherVersion = (strings: Strings, names?: DocumentNames) => string;

export interface ConflictField {
  readonly path: FieldPath;
  /** The labels down to the field. */
  readonly crumbs: FieldCrumbs;
  /** Undefined for a list, a group or a block: only its name is shown. */
  readonly other: OtherVersion | undefined;
}

/** A saved value as the form shows it in the field of this node. */
function otherVersionOf(
  node: FieldNode | undefined,
  value: unknown,
): OtherVersion | undefined {
  if (formTextOf(node, value, { yes: '', no: '' }) === undefined)
    return undefined;
  return (strings, names) => {
    if (node?.kind === 'reference') {
      const id = referenceIdOf(value);
      if (id !== undefined && id !== '')
        names?.ensure([`${node.collection}/${id}`]);
    }
    const text = formTextOf(node, value, strings, (key) => names?.nameOf(key));
    return text || strings.emptyValue;
  };
}

/** The field at a path of the saved value. A step the tree does not know keeps its key. */
export function conflictFieldOf(
  tree: FieldTree,
  format: string,
  saved: unknown,
  path: FieldPath,
): ConflictField {
  const field = (node: FieldNode | undefined, crumbs: FieldCrumbs) => ({
    path,
    crumbs,
    other: otherVersionOf(node, getPath(saved, path)),
  });
  if (tree.body !== undefined && path.length === 1 && path[0] === 'body')
    return field(tree.body, [tree.body.label]);
  const hidden = hiddenDepthOf(format, path);
  const shown = path.slice(hidden);
  const nodes = stepNodesOf(
    tree.fields,
    shown,
    getPath(saved, path.slice(0, hidden)),
  );
  const crumbs = shown.map((segment, step) =>
    typeof segment === 'number' ? segment : nodes[step]?.label || segment,
  );
  return field(nodes.at(-1), crumbs);
}

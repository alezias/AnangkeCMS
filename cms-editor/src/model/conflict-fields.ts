// A field that two changes of a document both touched: the steps of its labels, and what the saved side holds in it. Pure.
import { branchOf, type FieldNode, type FieldTree } from 'cms-contract';
import type { Strings } from '../strings/strings.ts';
import { hiddenDepthOf } from './breadcrumbs.ts';
import { dateInputOf } from './date-value.ts';
import type { DocumentNames } from './document-names.ts';
import { type FieldPath, getPath } from './paths.ts';
import { fileNameOf } from './public-images.ts';
import { referenceIdOf } from './reference-choices.ts';

/** A step is a label, or the position of an item of a list (from 0), which the view names in its language. */
type FieldCrumbs = readonly (string | number)[];

const fieldsOf = (node: FieldNode | undefined, value: unknown) =>
  node?.kind === 'group'
    ? node.fields
    : (node?.kind === 'union' && branchOf(node, value)?.fields) || [];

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
  const kind = node?.kind;
  if (kind === 'list' || kind === 'group' || kind === 'union') return undefined;
  if (value === undefined || value === null || value === '')
    return (strings) => strings.emptyValue;
  if (node?.kind === 'reference') {
    const id = referenceIdOf(value);
    if (id === undefined) return undefined;
    const key = `${node.collection}/${id}`;
    return (_, names) => {
      names?.ensure([key]);
      return names?.nameOf(key) ?? id;
    };
  }
  let text: string;
  if (kind === 'json') text = JSON.stringify(value);
  else if (typeof value === 'boolean')
    return (strings) => strings[value ? 'yes' : 'no'];
  else if (typeof value === 'object') return undefined;
  else text = String(value);
  // The text of a date input, which the form of the value decides.
  if (kind === 'date')
    text = dateInputOf(value, false).input.replace('T', ' ') || text;
  if (kind === 'image' || (node?.kind === 'string' && node.publicImage))
    text = fileNameOf(text);
  return () => text;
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
  let node: FieldNode | undefined;
  const crumbs = path.slice(hidden).map((segment, offset) => {
    if (typeof segment === 'number') {
      node = node?.kind === 'list' ? node.item : undefined;
      return segment;
    }
    const fields =
      offset === 0
        ? tree.fields
        : fieldsOf(node, getPath(saved, path.slice(0, hidden + offset)));
    node = fields.find((found) => found.key === segment);
    return node?.label ?? segment;
  });
  return field(node, crumbs);
}

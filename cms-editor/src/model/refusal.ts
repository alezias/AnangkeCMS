// The words for a value the site refuses, in the editor's language. The limits the form knows are worded from the field
// itself; a rule it has no words for keeps the site's own message. The schema library's English text is never shown. Pure.
import type { FieldNode, FieldTree } from 'cms-contract';
import type { Strings } from '../strings/strings.ts';
import { fieldsOf, hiddenDepthOf, stepNodesOf } from './breadcrumbs.ts';
import { conflictFieldOf } from './conflict-fields.ts';
import type { ErrorTree } from './field-errors.ts';
import { isMissingRequired } from './field-values.ts';
import { asItem } from './missing.ts';
import { type FieldPath, getPath } from './paths.ts';
import { rowCountOf, rowNameOf } from './row-title.ts';

/** The starts of the schema library's own messages: a message of the site's own starts another way. */
const LIBRARY_TEXT =
  /^(Invalid (input|string|option|value|key|element)\b|Invalid (URL|email address|ISO (datetime|date))$|Too (small|big): |Unrecognized key)/;

/** The first limit of this field that the value breaks, in words; undefined when none that the editor knows does. */
function limitWords(
  node: FieldNode,
  value: unknown,
  strings: Strings,
): string | undefined {
  if (node.required === true && isMissingRequired(node, value))
    return strings.requiredField;
  if (node.kind === 'list' && Array.isArray(value)) {
    if (value.length < (node.minItems ?? 0))
      return strings.atLeast(node.minItems ?? 0);
    if (value.length > (node.maxItems ?? Infinity))
      return strings.atMost(node.maxItems ?? 0);
  }
  if (
    (node.kind === 'string' ||
      node.kind === 'text' ||
      node.kind === 'markdown') &&
    typeof value === 'string'
  ) {
    if (value.length < (node.minLength ?? 0))
      return strings.characters(strings.atLeast(node.minLength ?? 0));
    if (value.length > (node.maxLength ?? Infinity))
      return strings.characters(strings.atMost(node.maxLength ?? 0));
  }
  if (node.kind === 'number' && typeof value === 'number') {
    const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = node;
    if (minimum !== undefined && value < minimum)
      return strings.atLeast(minimum);
    if (maximum !== undefined && value > maximum)
      return strings.atMost(maximum);
    if (exclusiveMinimum !== undefined && value <= exclusiveMinimum)
      return strings.moreThan(exclusiveMinimum);
    if (exclusiveMaximum !== undefined && value >= exclusiveMaximum)
      return strings.lessThan(exclusiveMaximum);
  }
  return undefined;
}

/** What the person reads for a message of a refused save or render about this field (undefined: no field the form knows). */
export function refusalWords(
  message: string,
  node: FieldNode | undefined,
  value: unknown,
  strings: Strings,
): string {
  const limit =
    node === undefined ? undefined : limitWords(node, value, strings);
  if (limit !== undefined) return limit;
  if (!LIBRARY_TEXT.test(message)) return message;
  if (
    node?.kind === 'string' ||
    node?.kind === 'text' ||
    node?.kind === 'markdown'
  ) {
    if (node.format === 'uri') return strings.wrongAddress;
    if (node.format === 'email') return strings.wrongEmail;
    if (node.pattern) return strings.wrongFormat;
  }
  return strings.notAccepted;
}

/**
 * The first refusal inside a row of a list, at any depth, in the words of Save's list, with the field's own label; undefined
 * with none. An empty required field is left out: the row's count of fields to fill in says it.
 */
export function rowRefusal(
  item: FieldNode,
  value: unknown,
  errors: ErrorTree | undefined,
  strings: Strings,
): string | undefined {
  const lineAt = (message: string, path: FieldPath): string | undefined => {
    const steps = stepNodesOf(fieldsOf(item, value), path, value);
    const last = steps.at(-1);
    const node =
      last !== undefined && typeof path.at(-1) === 'number'
        ? asItem(last)
        : last;
    const at = getPath(value, path);
    if (node?.required === true && isMissingRequired(node, at))
      return undefined;
    const words = refusalWords(message, node, at, strings);
    const key = path.filter((step) => typeof step === 'string').at(-1);
    if (key === undefined) return words;
    return `${steps[path.lastIndexOf(key)]?.label || key}: ${words}`;
  };
  const firstIn = (tree: ErrorTree, path: FieldPath): string | undefined => {
    const own =
      tree.message === undefined ? undefined : lineAt(tree.message, path);
    if (own !== undefined) return own;
    for (const [segment, child] of tree.within) {
      const found = firstIn(child, [...path, segment]);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return errors === undefined ? undefined : firstIn(errors, []);
}

/** One line of a refused Save: the field, named by the labels down to it, and what it lacks. Without `message` the field
 *  is an empty required one. A path into no field gives the words alone. */
export function refusalLine(
  described: { readonly tree: FieldTree; readonly format: string },
  value: unknown,
  path: FieldPath,
  message: string | undefined,
  strings: Strings,
  /** Words that stand whatever the draft's value is: the value they speak of is not in the draft. */
  own?: string,
): { readonly name: string; readonly text: string } {
  const { tree, format } = described;
  const { crumbs } = conflictFieldOf(tree, format, value, path);
  const hidden = hiddenDepthOf(format, path);
  const last =
    path[0] === 'body'
      ? tree.body
      : stepNodesOf(
          tree.fields,
          path.slice(hidden),
          getPath(value, path.slice(0, hidden)),
        ).at(-1);
  const node =
    last !== undefined && typeof path.at(-1) === 'number' ? asItem(last) : last;
  const at = getPath(value, path);
  const empty =
    message === undefined ||
    (node?.required === true && isMissingRequired(node, at));
  const words =
    own ??
    (empty ? strings.emptyValue : refusalWords(message, node, at, strings));
  // A row is named as the form names it: by its own words, else by its position.
  const name = strings.fieldPathLabel(
    crumbs.map((step, depth) => {
      if (typeof step !== 'number') return step;
      const row = path.slice(0, hidden + depth + 1);
      const item = stepNodesOf(
        tree.fields,
        row.slice(hidden),
        getPath(value, path.slice(0, hidden)),
      ).at(-1);
      return item === undefined
        ? strings.itemTitle(step + 1)
        : rowNameOf(
            item,
            getPath(value, row),
            step + 1,
            rowCountOf(getPath(value, row.slice(0, -1))),
            strings.itemTitle,
          );
    }),
  );
  return { name, text: name === '' ? words : `${name}: ${words}` };
}

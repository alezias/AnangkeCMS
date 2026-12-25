// The value of a `data-cms` attribute: what a site writes on an element to say which field it shows. It is read here
// by the editor, on a click, and by the site report, so both agree on what names something real.
import {
  branchOf,
  type FieldNode,
  type FieldSegment,
  type FieldTree,
} from './field-tree.ts';
import { isRefusedKey } from './refused-keys.ts';

/** The mark of what the site works out itself: it names no field. */
export const MARK_NONE = 'none';

/** One step of a mark's path: a key, a list index, or a list item named by its `id`. */
export type MarkStep = string | number | { readonly id: string };

export interface Mark {
  readonly document: string;
  /** Empty for a mark of the document itself. */
  readonly steps: readonly MarkStep[];
}

/** A key, after a dot except for the first one, or an index or an id in brackets. */
const STEP = /(?:^|\.)([^.[\]]+)|\[(?:(\d+)|id=([^[\]]+))\]/y;

/** The steps of a mark's path, or undefined when it is not one. It starts with a key. */
function stepsOf(path: string): MarkStep[] | undefined {
  if (path === '' || path.startsWith('.') || path.startsWith('['))
    return undefined;
  const steps: MarkStep[] = [];
  STEP.lastIndex = 0;
  while (STEP.lastIndex < path.length) {
    const found = STEP.exec(path);
    if (found === null) return undefined;
    const [, key, index, id] = found;
    steps.push(key ?? (id === undefined ? Number(index) : { id }));
  }
  return steps;
}

/** A mark as `document` or `document#path`; undefined for `none` and for a value of another form. */
export function parseMark(value: string): Mark | undefined {
  const cut = value.indexOf('#');
  const document = cut < 0 ? value : value.slice(0, cut);
  if (document === '' || value === MARK_NONE) return undefined;
  if (cut < 0) return { document, steps: [] };
  const steps = stepsOf(value.slice(cut + 1));
  return steps && { document, steps };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const childOf = (value: unknown, key: string | number): unknown =>
  isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;

/** Where a list item is: the index itself when the list has it, or the index of the item with that id. */
function indexIn(
  list: unknown,
  step: number | { readonly id: string },
): number | undefined {
  if (!Array.isArray(list)) return undefined;
  const index =
    typeof step === 'number'
      ? step
      : list.findIndex((item) => {
          const id = childOf(item, 'id');
          return (
            (typeof id === 'string' || typeof id === 'number') &&
            String(id) === step.id
          );
        });
  return index >= 0 && index < list.length ? index : undefined;
}

/** The fields a node holds, for a key step. Without values, a union holds the fields of every type of block. */
function fieldsOf(
  node: FieldNode,
  value: unknown,
  known: boolean,
): readonly FieldNode[] {
  if (node.kind === 'group') return node.fields;
  if (node.kind !== 'union') return [];
  if (known) return branchOf(node, value)?.fields ?? [];
  return node.branches.flatMap((branch) => branch.fields);
}

/** The nodes one step leads to from a node: none when the step names nothing there. */
function under(
  node: FieldNode,
  step: MarkStep,
  segment: FieldSegment,
  value: unknown,
  known: boolean,
): readonly FieldNode[] {
  if (node.kind === 'json') {
    // Its shape is not known: only the value says what is in it. An id was already looked for there.
    if (typeof step === 'object') return [node];
    const there = !known || childOf(value, segment) !== undefined;
    return there && !isRefusedKey(String(segment)) ? [node] : [];
  }
  if (typeof step === 'string')
    return fieldsOf(node, value, known).filter((field) => field.key === step);
  const there = !known || indexIn(value, Number(segment)) !== undefined;
  return node.kind === 'list' && there ? [node.item] : [];
}

/** The draft path of a mark's steps in a document, or undefined when they name nothing there. `data` is the document's
 *  data (the frontmatter of a Markdown document). With `known` false there are no values to look at, so a list item and
 *  what a field of no known shape holds are taken as there. */
export function markPathOf(
  steps: readonly MarkStep[],
  tree: FieldTree,
  data: unknown,
  known = true,
): FieldSegment[] | undefined {
  if (steps.length === 0) return [];
  if (tree.body !== undefined && steps.length === 1 && steps[0] === 'body')
    return ['body'];
  // A document with no usable schema has one node for the whole file.
  const [only] = tree.fields;
  // The nodes the steps so far lead to, or undefined at the root. Without values, several types of block can hold one
  // key with another kind each, so every one is followed.
  let nodes: readonly FieldNode[] | undefined =
    tree.fields.length === 1 && only?.key === undefined && only
      ? [only]
      : undefined;
  let value = data;
  const path: FieldSegment[] = [];
  for (const step of steps) {
    const segment =
      typeof step === 'string'
        ? step
        : !known
          ? 0
          : typeof step === 'number'
            ? step
            : indexIn(value, step);
    if (segment === undefined) return undefined;
    nodes = nodes
      ? nodes.flatMap((node) => under(node, step, segment, value, known))
      : tree.fields.filter((field) => field.key === step);
    if (nodes.length === 0) return undefined;
    path.push(segment);
    value = childOf(value, segment);
  }
  return tree.body === undefined ? path : ['data', ...path];
}

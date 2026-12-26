// The breadcrumb line above the form: the page, the open document, and the path of the field that has the
// focus. Pure, except `focusedPathOf`, which reads the element it is given.

import type { FieldNode, FieldSegment } from 'cms-contract';
import { isMarkdown } from './field-values.ts';

/** One step of the field path: the text it shows and the path `reveal` takes it to. */
export interface FieldCrumb {
  readonly label: string;
  readonly path: readonly FieldSegment[];
}

/** The steps of a field path, outermost first: a field shows its label (`names`), a position of a list as `Item n` (1-based),
 *  and a key that names no field shows as itself. Each step carries the path up to and including it, so a click reveals that
 *  container. The first `hidden` segments get no step: they are a level of the file the editor does not show (the `data` of a
 *  Markdown document's front matter). `names` holds the label of each step after those, from `stepLabelsOf`. */
export function fieldCrumbsOf(
  path: readonly FieldSegment[],
  labels: {
    readonly item: (position: number) => string;
    readonly emptyName: string;
  },
  hidden = 0,
  names: readonly (string | undefined)[] = [],
): readonly FieldCrumb[] {
  return path.slice(hidden).map((segment, offset) => ({
    label:
      typeof segment === 'number'
        ? labels.item(segment + 1)
        : segment === ''
          ? labels.emptyName
          : (names[offset] ?? segment),
    path: path.slice(0, hidden + offset + 1),
  }));
}

/** The fields a node holds: a group's own, and a block's (every branch's, so a key shared by two branches takes the first). */
function fieldsOf(node: FieldNode): readonly FieldNode[] {
  if (node.kind === 'group') return node.fields;
  return node.kind === 'union'
    ? node.branches.flatMap((branch) => branch.fields)
    : [];
}

/** The label of each step of a field path, read from the tree that `fields` make up: a key shows its field's label, and a
 *  list position has none (undefined). A key the tree does not hold, and every step after it, has none too. A block has no
 *  step of its own: its fields follow the list position of its row. */
export function stepLabelsOf(
  fields: readonly FieldNode[],
  path: readonly FieldSegment[],
): readonly (string | undefined)[] {
  // The fields the next key is looked up in, and the node the last step named: each is undefined once a step names nothing.
  let scope: readonly FieldNode[] | undefined = fields;
  let node: FieldNode | undefined;
  return path.map((segment) => {
    node =
      typeof segment === 'number'
        ? node?.kind === 'list'
          ? node.item
          : undefined
        : scope?.find((child) => child.key === segment);
    scope = node === undefined ? undefined : fieldsOf(node);
    return typeof segment === 'number' ? undefined : node?.label || undefined;
  });
}

/** How many leading segments of a field path are a level the editor does not show: the `data` of a Markdown or MDX document, whose
 *  front matter is kept under it. A field of another format that is named `data` is a field like any other. */
export function hiddenDepthOf(
  format: string,
  path: readonly FieldSegment[],
): number {
  return isMarkdown(format) && path[0] === 'data' ? 1 : 0;
}

/** A segment path from the JSON the form writes in its markers (`pathKeyOf`), or undefined when the text is not one. */
function pathFromKey(text: string | null): readonly FieldSegment[] | undefined {
  if (text === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) &&
      parsed.every(
        (segment) => typeof segment === 'string' || typeof segment === 'number',
      )
      ? (parsed as FieldSegment[])
      : undefined;
  } catch {
    return undefined;
  }
}

/** The field path of what has the focus: the nearest marker above it (a field, a group, a list or a block). A text control
 *  with no marker (the Markdown body) is in no field of the tree, so its path is the empty one. A button, link or summary with
 *  no marker (Close, Save, Show in preview) is no field at all: undefined, so the line keeps the path it had. The line must not
 *  change when such a control is pressed, or what is under it moves between the press and the release. */
export function focusedPathOf(
  target: Element,
): readonly FieldSegment[] | undefined {
  const marked = target.closest(
    '[data-field-path], [data-json-path], [data-path]',
  );
  if (marked === null)
    return target.closest('button, a, summary') === null ? [] : undefined;
  return (
    pathFromKey(
      marked.getAttribute('data-field-path') ??
        marked.getAttribute('data-json-path') ??
        marked.getAttribute('data-path'),
    ) ?? []
  );
}

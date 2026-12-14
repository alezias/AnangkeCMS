// The breadcrumb line above the form (WORKPLAN 3.10i): the page, the open document, and the path of the field that has the
// focus. Pure, except `focusedPathOf`, which reads the element it is given.

import type { FieldSegment } from 'cms-contract';

/** One step of the field path: the text it shows and the path `reveal` takes it to. */
export interface FieldCrumb {
  readonly label: string;
  readonly path: readonly FieldSegment[];
}

/** The steps of a field path, outermost first: a key shows as itself, a position of a list as `Item n` (1-based). Each step
 *  carries the path up to and including it, so a click reveals that container. */
export function fieldCrumbsOf(
  path: readonly FieldSegment[],
  labels: {
    readonly item: (position: number) => string;
    readonly emptyName: string;
  },
): readonly FieldCrumb[] {
  return path.map((segment, index) => ({
    label:
      typeof segment === 'number'
        ? labels.item(segment + 1)
        : segment === ''
          ? labels.emptyName
          : segment,
    path: path.slice(0, index + 1),
  }));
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

/** The field path of what has the focus: the nearest marker above it (a field, a group, a list or a block). A control with
 *  no marker (the Markdown body) is in no field of the tree, so its path is the empty one. */
export function focusedPathOf(target: Element): readonly FieldSegment[] {
  const marked = target.closest(
    '[data-field-path], [data-json-path], [data-path]',
  );
  if (marked === null) return [];
  return (
    pathFromKey(
      marked.getAttribute('data-field-path') ??
        marked.getAttribute('data-json-path') ??
        marked.getAttribute('data-path'),
    ) ?? []
  );
}

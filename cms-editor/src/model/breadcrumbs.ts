// The breadcrumb line above the form: the page, the open document, and the path of the field that has the
// focus. Pure, except `focusedPathOf`, which reads the element it is given.

import type { FieldSegment } from 'cms-contract';
import { isMarkdown } from './field-values.ts';

/** One step of the field path: the text it shows and the path `reveal` takes it to. */
export interface FieldCrumb {
  readonly label: string;
  readonly path: readonly FieldSegment[];
}

/** The steps of a field path, outermost first: a key shows as itself, a position of a list as `Item n` (1-based). Each step
 *  carries the path up to and including it, so a click reveals that container. The first `hidden` segments get no step: they
 *  are a level of the file the editor does not show (the `data` of a Markdown document's front matter). */
export function fieldCrumbsOf(
  path: readonly FieldSegment[],
  labels: {
    readonly item: (position: number) => string;
    readonly emptyName: string;
  },
  hidden = 0,
): readonly FieldCrumb[] {
  return path.slice(hidden).map((segment, offset) => ({
    label:
      typeof segment === 'number'
        ? labels.item(segment + 1)
        : segment === ''
          ? labels.emptyName
          : segment,
    path: path.slice(0, hidden + offset + 1),
  }));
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

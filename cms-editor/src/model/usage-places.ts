// The buttons that list the places a delete is refused for: one button per field, or per list item the field is in, each
// named as the form names it. The names are read from the tree and the value that the session gives for the document (its
// `searchable`), so the form, the breadcrumbs and this list share one naming rule. A button's place is the first one of its
// item, so a press opens the field the user would reach first.

import type { FieldNode, FieldSegment } from 'cms-contract';
import { fieldsOf, hiddenDepthOf, stepLabelsOf } from './breadcrumbs.ts';
import type { ClickTarget } from './click-to-edit.ts';
import type { DocumentSession } from './document-session.ts';
import { pathKeyOf } from './expand-state.ts';
import type { SearchableDocument } from './field-text-match.ts';
import { dataOf, isMarkdown } from './field-values.ts';
import { getPath } from './paths.ts';
import { rowNameOf } from './row-title.ts';

/** One place that names a document, as the server answers it: the other document, its name and the field's path. */
export interface UsagePlace {
  readonly document: string;
  readonly title: string;
  readonly path: readonly FieldSegment[];
}

export interface UsageLabels {
  /** The name of a list position that has no name of its own, from its 1-based position. */
  readonly item: (position: number) => string;
  /** Joins the names of a button's steps: the document's name, then the item's or the field's. */
  readonly join: (labels: readonly string[]) => string;
}

/** A button: the text it shows, and the place it opens. */
export interface UsageButton {
  readonly label: string;
  readonly target: ClickTarget;
}

/** The step that names a place inside its document, and the path up to that step: the outermost list item the path is in,
 *  or else the top-level field, which stepLabelsOf names. */
function stepOf(
  document: SearchableDocument,
  path: readonly FieldSegment[],
  labels: UsageLabels,
): {
  readonly step: string | undefined;
  readonly scope: readonly FieldSegment[];
} {
  const hidden = hiddenDepthOf(document.format, path);
  const shown = path.slice(hidden);
  const data = dataOf(isMarkdown(document.format), document.value);
  let scope: readonly FieldNode[] = document.tree.fields;
  let node: FieldNode | undefined;
  let value = data;
  for (const [at, segment] of shown.entries()) {
    if (typeof segment === 'number') {
      if (node?.kind !== 'list') break;
      return {
        step: rowNameOf(
          node.item,
          getPath(value, [segment]),
          segment + 1,
          labels.item,
        ),
        scope: path.slice(0, hidden + at + 1),
      };
    }
    value = getPath(value, [segment]);
    node = scope.find((child) => child.key === segment);
    scope = node === undefined ? [] : fieldsOf(node, value);
  }
  return {
    step: stepLabelsOf(document.tree.fields, shown.slice(0, 1), data)[0],
    scope: path.slice(0, hidden + 1),
  };
}

/** The buttons for the places, in the order they come: one per item (or top-level field) of each document, opening its
 *  first place. A document whose name another document shares is named with its key. `documents` holds the documents the
 *  places are in, by key; a document that cannot be read has no step, and its places stand alone. */
export function buttonsOf(
  places: readonly UsagePlace[],
  documents: ReadonlyMap<string, SearchableDocument | undefined>,
  labels: UsageLabels,
): readonly UsageButton[] {
  const keysOf = new Map<string, Set<string>>();
  for (const { title, document } of places)
    keysOf.set(title, (keysOf.get(title) ?? new Set()).add(document));
  const buttons = new Map<string, UsageButton>();
  for (const place of places) {
    const found = documents.get(place.document);
    const { step, scope } =
      found === undefined
        ? { step: undefined, scope: place.path }
        : stepOf(found, place.path, labels);
    const group = JSON.stringify([place.document, pathKeyOf(scope)]);
    if (buttons.has(group)) continue;
    const name =
      (keysOf.get(place.title)?.size ?? 0) > 1
        ? `${place.title} (${place.document})`
        : place.title;
    buttons.set(group, {
      label: step === undefined ? name : labels.join([name, step]),
      target: { document: place.document, path: place.path },
    });
  }
  return [...buttons.values()];
}

/** The buttons for the places that name `key`, read through the session: undefined when the server cannot answer. */
export async function usageButtonsOf(
  session: Pick<DocumentSession, 'usersOf' | 'searchable'>,
  key: string,
  labels: UsageLabels,
): Promise<readonly UsageButton[] | undefined> {
  const places = await session.usersOf(key);
  if (places === undefined) return undefined;
  const documents = new Map<string, SearchableDocument | undefined>();
  for (const { document } of places)
    documents.set(document, await session.searchable(document));
  return buttonsOf(places, documents, labels);
}

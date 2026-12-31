// The buttons that list the places a delete is refused for: one button per field, or per list item the field is in, each
// named as the form names it. The names are read from the tree and the value that the session gives for the document (its
// `searchable`), so the form, the breadcrumbs and this list share one naming rule. A button's place is the first one of its
// item, so a press opens the field the user would reach first.

import type { FieldNode, FieldSegment } from 'cms-contract';
import { fieldsOf, hiddenDepthOf, stepLabelsOf } from './breadcrumbs.ts';
import type { ClickTarget } from './click-also.ts';
import type { DocumentSession } from './document-session.ts';
import type { SearchableDocument } from './field-text-match.ts';
import { dataOf, isMarkdown } from './field-values.ts';
import { getPath } from './paths.ts';
import { referenceIdOf } from './reference-choices.ts';
import { rowCountOf, rowNameOf } from './row-title.ts';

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
          rowCountOf(value),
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

/** The buttons a press list shows at most: the places past the last of them are counted, not listed. */
const SHOWN_BUTTONS = 10;

/** The buttons of a press list, and the number of places past the last button, which are not listed. */
export interface UsageButtons {
  readonly buttons: readonly UsageButton[];
  readonly more: number;
}

/** Adds the button of a place to `buttons`, unless its item (or field) has one already. A place whose reference the draft no
 *  longer holds gets the document's name alone, one button for all of its places, which opens the document at its top. */
function addButton(
  buttons: Map<string, UsageButton>,
  place: UsagePlace,
  found: SearchableDocument | undefined,
  places: readonly UsagePlace[],
  labels: UsageLabels,
  key: string,
): void {
  const shared = places.some(
    (other) => other.title === place.title && other.document !== place.document,
  );
  const name = shared ? `${place.title} (${place.document})` : place.title;
  const id = key.slice(key.indexOf('/') + 1);
  const stale =
    found !== undefined &&
    referenceIdOf(getPath(found.value, place.path)) !== id;
  const { step, scope } =
    found === undefined
      ? { step: undefined, scope: place.path }
      : stale
        ? { step: undefined, scope: [] }
        : stepOf(found, place.path, labels);
  const group = JSON.stringify([place.document, scope]);
  if (buttons.has(group)) return;
  buttons.set(group, {
    label: step === undefined ? name : labels.join([name, step]),
    target: { document: place.document, path: stale ? [] : place.path },
  });
}

/** The buttons for the places that name `key`, read through the session: the first `SHOWN_BUTTONS` of them, and the number
 *  of places past them. A place makes one button at most, so each batch of places reads the documents of the places up to
 *  the last button the batch can still show, all at once. Undefined when the server cannot answer. */
export async function usageButtonsOf(
  session: Pick<DocumentSession, 'usersOf' | 'searchable'>,
  key: string,
  labels: UsageLabels,
): Promise<UsageButtons | undefined> {
  const places = await session.usersOf(key);
  if (places === undefined) return undefined;
  const documents = new Map<string, SearchableDocument | undefined>();
  const buttons = new Map<string, UsageButton>();
  let next = 0;
  while (buttons.size < SHOWN_BUTTONS && next < places.length) {
    const batch = places.slice(next, next + SHOWN_BUTTONS - buttons.size);
    const unread = [...new Set(batch.map(({ document }) => document))].filter(
      (document) => !documents.has(document),
    );
    const read = await Promise.all(
      unread.map(
        async (document) =>
          [document, await session.searchable(document)] as const,
      ),
    );
    for (const [document, found] of read) documents.set(document, found);
    for (const place of batch) {
      if (buttons.size === SHOWN_BUTTONS) break;
      next += 1;
      addButton(
        buttons,
        place,
        documents.get(place.document),
        places,
        labels,
        key,
      );
    }
  }
  return { buttons: [...buttons.values()], more: places.length - next };
}

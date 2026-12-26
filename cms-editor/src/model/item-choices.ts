// What a click on another document's item offers. It asks only when somebody chose the item for that place: a reference
// field of a document in the page's list holds it. The editor can then change the item's content, or which item the place
// shows. In every other case the item opens at once. A field the form cannot change holds nothing here: a hidden or
// refused one, or one of a read-only document. Pure. Keys come from the site's content, so values are read by own
// property only.
import {
  branchOf,
  type FieldNode,
  type FieldTree,
  isRefusedKey,
} from 'cms-contract';
import type { Strings } from '../strings/strings.ts';
import type { ClickTarget } from './click-to-edit.ts';
import { dataOf, fieldPathOf, isMarkdown } from './field-values.ts';
import { type FieldPath, getPath } from './paths.ts';
import { referenceIdOf } from './reference-choices.ts';

/** A document of the page's list, with its draft value and its field tree. */
export interface ListedDocument {
  readonly key: string;
  readonly format: string;
  readonly value: unknown;
  readonly tree: FieldTree;
}

/** How the item is held: as the one item of a field, in a list, or in a list whose length is fixed. */
type Place = 'one' | 'list' | 'fixed-list';

/** One choice: its name and the text under it. */
interface Choice {
  readonly label: string;
  readonly hint: string;
}

export type ItemChoices =
  /** Nobody chose the item for this place: it opens at once. */
  | { readonly kind: 'open' }
  | {
      readonly kind: 'ask';
      readonly place: Place;
      /** Where the second choice leads: the reference field, or the item's entry in its list. */
      readonly holder: ClickTarget;
      /** Edit the item's content. */
      readonly edit: Choice;
      /** Change which item is shown, or the list. */
      readonly change: Choice;
    };

interface Held {
  readonly path: FieldPath;
  readonly place: Place;
}

type Reference = Extract<FieldNode, { readonly kind: 'reference' }>;

/** Whether this value of a reference field names the item. */
function names(node: Reference, value: unknown, item: string): boolean {
  const id = referenceIdOf(value);
  return id !== undefined && `${node.collection}/${id}` === item;
}

/** The first place under a node that holds the item. */
function placeIn(
  node: FieldNode,
  value: unknown,
  path: FieldPath,
  item: string,
): Held | undefined {
  if (node.hidden) return undefined;
  switch (node.kind) {
    case 'reference':
      return names(node, value, item) ? { path, place: 'one' } : undefined;
    case 'list':
      return Array.isArray(value)
        ? placeInList(node, value, path, item)
        : undefined;
    case 'group':
      return placeInFields(node.fields, value, path, item);
    case 'union':
      return placeInFields(
        branchOf(node, value)?.fields ?? [],
        value,
        path,
        item,
      );
    default:
      return undefined;
  }
}

/** A list of references holds the item as one of its entries. Any other list is searched entry by entry. */
function placeInList(
  node: Extract<FieldNode, { readonly kind: 'list' }>,
  rows: readonly unknown[],
  path: FieldPath,
  item: string,
): Held | undefined {
  const entry = node.item;
  for (const [index, row] of rows.entries()) {
    const at = [...path, index];
    if (entry.kind !== 'reference') {
      const held = placeIn(entry, row, at, item);
      if (held !== undefined) return held;
    } else if (!entry.hidden && names(entry, row, item))
      return { path: at, place: node.fixedLength ? 'fixed-list' : 'list' };
  }
  return undefined;
}

function placeInFields(
  fields: readonly FieldNode[],
  value: unknown,
  path: FieldPath,
  item: string,
): Held | undefined {
  for (const field of fields) {
    const { key } = field;
    if (key === undefined || isRefusedKey(key)) continue;
    const held = placeIn(field, getPath(value, [key]), [...path, key], item);
    if (held !== undefined) return held;
  }
  return undefined;
}

function placeInDocument(
  document: ListedDocument,
  item: string,
): Held | undefined {
  const markdown = isMarkdown(document.format);
  return placeInFields(
    document.tree.fields,
    dataOf(markdown, document.value),
    fieldPathOf(markdown, undefined),
    item,
  );
}

/** The texts of the second choice. `own` says the holder is the page's own document. */
function changeChoice(place: Place, own: boolean, strings: Strings): Choice {
  if (place === 'one')
    return {
      label: strings.changeWhichShown,
      hint: own ? strings.changesHereOnly : strings.changesEverywhere,
    };
  return {
    label: strings.changeThisList,
    hint: place === 'list' ? strings.listActions : strings.fixedListActions,
  };
}

/** What a click on `item` offers. `own` is the page's own document, if it has one: it opens at once when clicked, and it
 *  is asked first when several documents hold the item. The others are asked in the order of the list. */
export function itemChoicesOf(input: {
  readonly item: string;
  readonly own: string | undefined;
  readonly documents: readonly ListedDocument[];
  readonly strings: Strings;
}): ItemChoices {
  const { item, own, documents, strings } = input;
  if (item === own) return { kind: 'open' };
  const ordered = [
    ...documents.filter((document) => document.key === own),
    ...documents.filter((document) => document.key !== own),
  ];
  for (const document of ordered) {
    if (document.key === item || document.tree.readOnly !== undefined) continue;
    const held = placeInDocument(document, item);
    if (held === undefined) continue;
    return {
      kind: 'ask',
      place: held.place,
      holder: { document: document.key, path: held.path },
      edit: {
        label: strings.editContent,
        hint: strings.changesEverywhere,
      },
      change: changeChoice(held.place, document.key === own, strings),
    };
  }
  return { kind: 'open' };
}

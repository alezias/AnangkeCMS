// What a click on another document's item offers. It asks only when somebody chose the item for that place: a reference
// field of a document in the page's list holds it. The editor can then change the item's content, or which item the place
// shows. In every other case the item opens at once. A field the form cannot change holds nothing here: a hidden or
// refused one, or one of a read-only document. Pure. Keys come from the site's content, so values are read by own
// property only.
//
// A document can hold the item in several places. The one that was clicked is the one that shares a section (a row of a
// list, or a named group) with what the page said stands around the click. Without that proof the person is asked which
// place to change: one is never chosen for them.
import {
  branchOf,
  type FieldNode,
  type FieldTree,
  isRefusedKey,
} from 'cms-contract';
import type { Strings } from '../strings/strings.ts';
import {
  fieldCrumbsOf,
  hiddenDepthOf,
  stepLabelsOf,
  stepNodesOf,
} from './breadcrumbs.ts';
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

/** A field or section of a document that stands around the clicked place. `marked`: the site's own mark names it. */
export interface NearTarget extends ClickTarget {
  readonly marked?: boolean;
}

/** How the item is held: as the one item of a field, in a list, or in a list whose length is fixed. */
type Place = 'one' | 'list' | 'fixed-list';

/** One choice: its name and the text under it. */
interface Choice {
  readonly label: string;
  readonly hint: string;
}

/** One place that holds the item, and its second choice. */
interface Change {
  readonly place: Place;
  /** Where the choice leads: the reference field, the item's entry in its list, or the list that holds it twice. */
  readonly holder: ClickTarget;
  /** Change which item is shown, or the list. */
  readonly change: Choice;
}

export type ItemChoices =
  /** Nobody chose the item for this place: it opens at once. */
  | { readonly kind: 'open' }
  | (Change & {
      readonly kind: 'ask';
      /** Edit the item's content. */
      readonly edit: Choice;
    })
  /** Several places hold the item and the click does not say which: one second choice for each, named as the form
   *  shows it. */
  | {
      readonly kind: 'ask-places';
      readonly edit: Choice;
      readonly places: readonly (Change & { readonly where: string })[];
    };

/** A place of one document: a reference field, or a list of references with the entries that are the item. */
interface Held {
  readonly path: FieldPath;
  readonly place: Place;
  readonly rows: readonly FieldPath[];
}

interface Found {
  readonly document: ListedDocument;
  readonly held: Held;
}

type Reference = Extract<FieldNode, { readonly kind: 'reference' }>;

/** Whether this value of a reference field names the item. */
function names(node: Reference, value: unknown, item: string): boolean {
  const id = referenceIdOf(value);
  return id !== undefined && `${node.collection}/${id}` === item;
}

/** The places under a node that hold the item. */
function placesIn(
  node: FieldNode,
  value: unknown,
  path: FieldPath,
  item: string,
): Held[] {
  if (node.hidden) return [];
  switch (node.kind) {
    case 'reference':
      return names(node, value, item)
        ? [{ path, place: 'one', rows: [path] }]
        : [];
    case 'list':
      return Array.isArray(value) ? placesInList(node, value, path, item) : [];
    case 'group':
      return placesInFields(node.fields, value, path, item);
    case 'union':
      return placesInFields(
        branchOf(node, value)?.fields ?? [],
        value,
        path,
        item,
      );
    default:
      return [];
  }
}

/** A list of references is one place, however many of its entries are the item. Any other list is searched entry by
 *  entry. */
function placesInList(
  node: Extract<FieldNode, { readonly kind: 'list' }>,
  value: readonly unknown[],
  path: FieldPath,
  item: string,
): Held[] {
  const entry = node.item;
  if (entry.kind !== 'reference')
    return value.flatMap((row, index) =>
      placesIn(entry, row, [...path, index], item),
    );
  const rows = value.flatMap((row, index) =>
    !entry.hidden && names(entry, row, item) ? [[...path, index]] : [],
  );
  const place = node.fixedLength ? 'fixed-list' : 'list';
  return rows.length > 0 ? [{ path, place, rows }] : [];
}

function placesInFields(
  fields: readonly FieldNode[],
  value: unknown,
  path: FieldPath,
  item: string,
): Held[] {
  return fields.flatMap((field) => {
    const { key } = field;
    return key === undefined || isRefusedKey(key)
      ? []
      : placesIn(field, getPath(value, [key]), [...path, key], item);
  });
}

function placesInDocument(document: ListedDocument, item: string): Held[] {
  const markdown = isMarkdown(document.format);
  return placesInFields(
    document.tree.fields,
    dataOf(markdown, document.value),
    fieldPathOf(markdown, undefined),
    item,
  );
}

/** How many leading steps two paths have in common. */
function sharedSteps(path: FieldPath, other: FieldPath): number {
  let length = 0;
  while (length < path.length && path[length] === other[length]) length++;
  return length;
}

/** Whether a path names a section: a row of a list, or a named group. The whole document and a list as a whole are
 *  around too many things to say which place was clicked. */
function isSection(document: ListedDocument, path: FieldPath): boolean {
  if (typeof path.at(-1) === 'number') return true;
  const hidden = hiddenDepthOf(document.format, path);
  const data = dataOf(isMarkdown(document.format), document.value);
  const node = stepNodesOf(document.tree.fields, path.slice(hidden), data).at(
    -1,
  );
  return node?.kind === 'group' || node?.kind === 'union';
}

/** The one place of a document that what stands around the click proves, and where its choice leads: undefined when
 *  places tie, or what they share with it is no section. */
function clickedPlace(
  found: readonly Found[],
  near: NearTarget,
): (Found & { readonly holder: FieldPath }) | undefined {
  const scored = found.map((one) => {
    const { rows, path } = one.held;
    const shared = rows.map((row) => sharedSteps(row, near.path));
    const most = Math.max(...shared);
    const closest = rows.filter((_, index) => shared[index] === most);
    // Of two rows that are equally near, neither is the one: the list is.
    const holder = closest.length === 1 ? (closest[0] as FieldPath) : path;
    return { ...one, most, holder };
  });
  const most = Math.max(...scored.map((one) => one.most));
  const [best, tied] = scored.filter((one) => one.most === most);
  if (best === undefined || tied !== undefined) return undefined;
  // A mark that shares all of its path names the place itself, or what holds it and no other.
  const proven =
    (near.marked && most === near.path.length) ||
    isSection(best.document, near.path.slice(0, most));
  return proven ? best : undefined;
}

/** The place's name as the form's trail shows it, after its document's name when that is not the page's own. */
function whereOf(
  { document, held }: Found,
  own: string | undefined,
  nameOf: (document: ListedDocument) => string,
  strings: Strings,
): string {
  const hidden = hiddenDepthOf(document.format, held.path);
  const labels = fieldCrumbsOf(
    held.path,
    { item: strings.breadcrumbItem, emptyName: strings.breadcrumbEmptyName },
    hidden,
    stepLabelsOf(
      document.tree.fields,
      held.path.slice(hidden),
      dataOf(isMarkdown(document.format), document.value),
    ),
  ).map((crumb) => crumb.label);
  return strings.fieldPathLabel(
    document.key === own ? labels : [nameOf(document), ...labels],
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
 *  is asked first when several documents hold the item. The others are asked in the order of the list. `near` is what
 *  stands around the click, the closest first. */
export function itemChoicesOf(input: {
  readonly item: string;
  readonly own: string | undefined;
  readonly documents: readonly ListedDocument[];
  readonly strings: Strings;
  readonly near?: readonly NearTarget[] | undefined;
  readonly nameOf?: (document: ListedDocument) => string;
}): ItemChoices {
  const { item, own, documents, strings } = input;
  if (item === own) return { kind: 'open' };
  const found = [
    ...documents.filter((document) => document.key === own),
    ...documents.filter((document) => document.key !== own),
  ].flatMap((document) =>
    document.key === item || document.tree.readOnly !== undefined
      ? []
      : placesInDocument(document, item).map((held) => ({ document, held })),
  );
  if (found.length === 0) return { kind: 'open' };
  const inDocument = (key: string) =>
    found.filter((one) => one.document.key === key);
  // The closest document that holds the item is the one the click is in.
  const near = input.near?.find((one) => inDocument(one.document).length > 0);
  const clicked = near && clickedPlace(inDocument(near.document), near);
  const changeOf = (
    { document, held }: Found,
    holder = held.rows.length === 1 ? (held.rows[0] as FieldPath) : held.path,
  ): Change => ({
    place: held.place,
    holder: { document: document.key, path: holder },
    change: changeChoice(held.place, document.key === own, strings),
  });
  const edit = { label: strings.editContent, hint: strings.changesEverywhere };
  if (clicked !== undefined)
    return { kind: 'ask', edit, ...changeOf(clicked, clicked.holder) };
  const [first, second] = found;
  if (second === undefined)
    return { kind: 'ask', edit, ...changeOf(first as Found) };
  const nameOf = input.nameOf ?? ((document: ListedDocument) => document.key);
  return {
    kind: 'ask-places',
    edit,
    places: found.map((one) => ({
      ...changeOf(one),
      where: whereOf(one, own, nameOf, strings),
    })),
  };
}

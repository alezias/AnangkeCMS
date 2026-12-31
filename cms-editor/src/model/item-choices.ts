// What a click on another document's item offers. It asks only when somebody chose the item for that place: a reference
// field of a document in the page's list holds it. The editor can then change the item's content, or which item the place
// shows. In every other case the item opens at once. A field the form cannot change holds nothing here: a hidden or
// refused one, or one of a read-only document. Pure. Keys come from the site's content, so values are read by own
// property only.
//
// A document can hold the item in several places. The page says what stands around the clicked copy, and around every
// other copy of the item. A copy leads to the place that shares a section (a row of a list, or a named group) with what
// stands around it. The clicked place is the one the clicked copy leads to, when every other place is led to by some
// copy, or a mark of the site names it. Else the person is asked which place to change: one is never chosen for them.
//
// Not every document that holds the item is one the click can be about. Documents of one collection are the cards or
// entries the page draws: such a document, if it is not the page's own, counts only when it is the closest one that
// holds the item among those that what stands around the click names. Then it counts alone.
import {
  branchOf,
  collectionOfKey,
  type FieldNode,
  type FieldTree,
  isRefusedKey,
} from 'cms-contract';
import type { Strings } from '../strings/strings.ts';
import { hiddenDepthOf, stepNodesOf } from './breadcrumbs.ts';
import type { ClickTarget } from './click-also.ts';
import { dataOf, fieldPathOf, isMarkdown } from './field-values.ts';
import { type FieldPath, getPath } from './paths.ts';
import { referenceIdOf } from './reference-choices.ts';
import { rowCountOf, rowNameOf } from './row-title.ts';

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
interface PlaceChoice {
  /** Where the choice leads: the reference field, the item's entry in its list, or the list that holds it twice. */
  readonly holder: ClickTarget;
  /** Change which item is shown, or the list. `where` names the place when several are listed. */
  readonly change: Choice & { readonly where?: string };
}

export type ItemChoices =
  /** Nobody chose the item for this place: it opens at once. */
  | { readonly kind: 'open' }
  | {
      readonly kind: 'ask';
      /** Edit the item's content. */
      readonly edit: Choice;
      /** The clicked place alone, or every place when the click does not say which. */
      readonly places: readonly PlaceChoice[];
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

/** Where the choice of these entries of a place leads: the one entry, or else the list, since neither of two is the one. */
const holderOf = ({ path }: Held, rows: readonly FieldPath[]): FieldPath =>
  rows.length === 1 ? (rows[0] as FieldPath) : path;

/** The place a copy leads to, by the closest of its clues whose document holds the item: undefined when places of that
 *  document tie, or what the best one shares with the clue is no section. `marked` says a mark of the site names it. */
function placeOf(
  found: readonly Found[],
  clues: readonly NearTarget[],
): { held: Held; holder: FieldPath; marked: boolean } | undefined {
  for (const near of clues) {
    const scored = found
      .filter((one) => one.document.key === near.document)
      .map(({ document, held }) => {
        const shared = held.rows.map((row) => sharedSteps(row, near.path));
        const most = Math.max(...shared);
        const closest = held.rows.filter((_, index) => shared[index] === most);
        return { document, held, most, holder: holderOf(held, closest) };
      });
    if (scored.length === 0) continue;
    const most = Math.max(...scored.map((one) => one.most));
    const [best, tied] = scored.filter((one) => one.most === most);
    if (best === undefined || tied !== undefined) return undefined;
    // A mark that shares all of its path names the place itself, or what holds it and no other.
    const marked = !!near.marked && most === near.path.length;
    return marked || isSection(best.document, near.path.slice(0, most))
      ? { held: best.held, holder: best.holder, marked }
      : undefined;
  }
  return undefined;
}

/** The collection of an entry. A data file is none: the menu and the settings stand alone, whatever folder they share. */
const entryCollectionOf = (key: string): string | undefined =>
  key.startsWith('data:') ? undefined : collectionOfKey(key);

/** The places the click can be about, of all that hold the item. `keys` are the documents of the page's list. */
function aboutTheClick(
  found: readonly Found[],
  keys: ReadonlySet<string>,
  own: string | undefined,
  near: readonly NearTarget[],
): Found[] {
  const collections = [...keys].map(entryCollectionOf);
  const oneOfSeveral = ({ document: { key } }: Found): boolean => {
    const collection = entryCollectionOf(key);
    return (
      key !== own &&
      collection !== undefined &&
      collections.indexOf(collection) !== collections.lastIndexOf(collection)
    );
  };
  const closest = near.find((clue) =>
    found.some((one) => one.document.key === clue.document),
  )?.document;
  const its = found.filter((one) => one.document.key === closest);
  return its.some(oneOfSeveral)
    ? its
    : found.filter((one) => !oneOfSeveral(one));
}

/** The place's name, after its document's name when that is not the page's own: its fields by their labels, and its rows
 *  as the form names them. `numbered` adds each row's position, for two places whose names are otherwise the same. */
function whereOf(
  { document, held }: Found,
  own: string | undefined,
  nameOf: (document: ListedDocument) => string,
  strings: Strings,
  numbered = false,
): string {
  const path = held.path.slice(hiddenDepthOf(document.format, held.path));
  const data = dataOf(isMarkdown(document.format), document.value);
  const labels = stepNodesOf(document.tree.fields, path, data).map(
    (node, step) => {
      const segment = path[step] as string | number;
      if (typeof segment !== 'number')
        return node?.label || segment || strings.breadcrumbEmptyName;
      const name = rowNameOf(
        // A held path follows the tree, so every step of it has a node.
        node as FieldNode,
        getPath(data, path.slice(0, step + 1)),
        segment + 1,
        rowCountOf(getPath(data, path.slice(0, step))),
        strings.itemTitle,
      );
      return numbered ? `${name} (${segment + 1})` : name;
    },
  );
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
 *  is listed first when several documents hold the item. The others follow the order of the list. `near` is what stands
 *  around the clicked copy, the closest first, and `others` the same for the other copies. Unless the click proves the
 *  place, each choice says which field it changes. */
export function itemChoicesOf(input: {
  readonly item: string;
  readonly own: string | undefined;
  readonly documents: readonly ListedDocument[];
  readonly strings: Strings;
  readonly near?: readonly NearTarget[];
  readonly others?: readonly (readonly NearTarget[])[];
  readonly nameOf?: (document: ListedDocument) => string;
}): ItemChoices {
  const { item, own, documents, strings } = input;
  if (item === own) return { kind: 'open' };
  const holding = [
    ...documents.filter((document) => document.key === own),
    ...documents.filter((document) => document.key !== own),
  ].flatMap((document) =>
    document.key === item || document.tree.readOnly !== undefined
      ? []
      : placesInDocument(document, item).map((held) => ({ document, held })),
  );
  const near = input.near ?? [];
  // The clicked item is in the page's list too, though nobody reads it as a holder.
  const keys = new Set([item, ...documents.map((document) => document.key)]);
  const found = aboutTheClick(holding, keys, own, near);
  if (found.length === 0) return { kind: 'open' };
  const clicked = placeOf(found, near);
  // Read among all the holders, so that a copy in a document left out still counts for its own place only.
  const reached = new Set(
    input.others?.map((clues) => placeOf(holding, clues)?.held),
  );
  const proven =
    clicked &&
    (clicked.marked ||
      found.every(({ held }) => held === clicked.held || reached.has(held)));
  // The place the clicked copy leads to stands first, proven or not: it is the likely one.
  const isClicked = ({ held }: Found) => held === clicked?.held;
  const first = found.filter(isClicked);
  const listed = proven
    ? first
    : [...first, ...found.filter((one) => !isClicked(one))];
  const nameOf = input.nameOf ?? ((document: ListedDocument) => document.key);
  const wheres = listed.map((one) => whereOf(one, own, nameOf, strings));
  return {
    kind: 'ask',
    edit: { label: strings.editContent, hint: strings.changesEverywhere },
    places: listed.map((one, index) => {
      const { document, held } = one;
      const holder =
        held === clicked?.held ? clicked.holder : holderOf(held, held.rows);
      return {
        holder: { document: document.key, path: holder },
        change: {
          ...changeChoice(held.place, document.key === own, strings),
          ...(!proven && {
            where:
              wheres.indexOf(wheres[index] as string) ===
              wheres.lastIndexOf(wheres[index] as string)
                ? wheres[index]
                : whereOf(one, own, nameOf, strings, true),
          }),
        },
      };
    }),
  };
}

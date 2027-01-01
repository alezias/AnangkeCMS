// The rows of the content tree (the side panel's "All site content"): the collections of the bundle, the folders and documents
// inside each, and the search over them. Pure: the view reads the schema and each collection's list, and passes them in.
// A folder comes from a key: `blog/2025/post` is a document `post` in the folder `2025` of `blog`. Folders are listed before
// the documents of their level, each group in key order.
import {
  collectionName,
  type DocumentListItem,
  plainName,
  type SchemaBody,
} from 'cms-contract';
import { foldText } from './fold-text.ts';

/** The start of the name of a data folder's group (`data:src/config`). */
const DATA_PREFIX = 'data:';

type ContentKind = 'collection' | 'folder' | 'document' | 'status';

/** The parts every row has. It has the shape a tree view takes (id, label, children, expandable). */
interface RowBase {
  readonly id: string;
  readonly label: string;
  readonly children?: readonly ContentNode[];
  readonly expandable?: boolean;
}

/** A document's row: its key, and its list item (its flags and title). */
interface DocumentNode extends RowBase {
  readonly kind: 'document';
  readonly key: string;
  readonly item: DocumentListItem;
}

/** A collection, a folder, or the row that says why one has no rows. */
interface OtherNode extends RowBase {
  readonly kind: Exclude<ContentKind, 'document'>;
  /** A grey word after the label that tells a collection from another of the same name. */
  readonly note?: string | undefined;
}

export type ContentNode = DocumentNode | OtherNode;

/** A collection's documents as the view holds them: not asked yet or still coming, read, or failed. */
export type ListState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly documents: readonly DocumentListItem[] }
  | { readonly kind: 'failed' };

/** The texts of the rows that say why a collection has no document rows. */
export interface ContentTexts {
  readonly loading: string;
  readonly empty: string;
}

export interface ContentTreeModel {
  readonly roots: readonly ContentNode[];
  /** Every row by its id: the view finds the row a selection names. */
  readonly nodes: ReadonlyMap<string, ContentNode>;
  /** The documents shown: every document of the loaded collections, or the ones that match the query. */
  readonly documents: number;
  /** The parents with rows in this tree. A search opens all of them, so each match shows with its ancestors. */
  readonly parents: ReadonlySet<string>;
}

const NO_LABELS: ReadonlyMap<string, string> = new Map();

/** The place of each document the settings file names, in the order it names them. */
export type NamedOrder = ReadonlyMap<string, number>;

const NO_ORDER: NamedOrder = new Map();

/** The id of a collection's row. */
export function collectionIdOf(name: string): string {
  return `collection:${name}`;
}

/** The id of a document's row: its key. */
export function documentIdOf(key: string): string {
  return `document:${key}`;
}

/** The collections the tree lists, in the order the schema gives them and then the `data:` folders. */
export function collectionNamesOf(schema: SchemaBody): readonly string[] {
  return [
    ...schema.collections.map((entry) => entry.name),
    ...(schema.dataCollections ?? []),
  ];
}

/**
 * What tells apart the collections that read the same name, case and accents aside: a data folder says its folder, and
 * two or more collections of the schema say their code names. A collection whose name no other has is not in the map.
 */
function sameNameNotes(
  collections: readonly string[],
  labels: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const groups = new Map<string, string[]>();
  for (const name of collections) {
    const shown = foldText(collectionName(name, labels.get(name)));
    groups.set(shown, [...(groups.get(shown) ?? []), name]);
  }
  const notes = new Map<string, string>();
  for (const names of groups.values()) {
    if (names.length < 2) continue;
    const plain = names.filter((name) => !name.startsWith(DATA_PREFIX));
    for (const name of names) {
      // The site's own folder has no path to say.
      if (name.startsWith(DATA_PREFIX))
        notes.set(name, name.slice(DATA_PREFIX.length) || '.');
      else if (plain.length > 1) notes.set(name, name);
    }
  }
  return notes;
}

/** Whether a document matches a search: its name as shown, its own text as written and without its Markdown marks, or its
 *  key, folded. `needle` is already folded. */
export function matchesDocument(
  item: DocumentListItem,
  needle: string,
): boolean {
  const written = item.writtenTitle ?? '';
  return [item.title, written, plainName(written), item.key].some((text) =>
    foldText(text).includes(needle),
  );
}

/** The key without its collection: a `data:` folder's name is the key's own part, so `data:src/config/menu.json` is `menu.json`. */
function remainderOf(collection: string, key: string): string {
  const prefixed = `${collection}/`;
  return key.startsWith(prefixed)
    ? key.slice(prefixed.length)
    : key.slice(collection.length);
}

interface Branch {
  readonly path: string;
  readonly folders: Map<string, Branch>;
  readonly documents: {
    readonly name: string;
    readonly item: DocumentListItem;
  }[];
}

function branchAt(path: string): Branch {
  return { path, folders: new Map(), documents: [] };
}

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** The rows under a collection's branch: its folders in name order, then its documents, those `order` places first in its
 *  order and the rest in key order. */
function rowsOf(
  collection: string,
  branch: Branch,
  order: NamedOrder,
): ContentNode[] {
  const placeOf = (key: string): number =>
    order.get(key) ?? Number.MAX_SAFE_INTEGER;
  const folders = [...branch.folders.entries()]
    .sort(([a], [b]) => compareText(a, b))
    .map(
      ([name, folder]): ContentNode => ({
        id: `folder:${collection}/${folder.path}`,
        kind: 'folder',
        label: name,
        children: rowsOf(collection, folder, order),
      }),
    );
  const documents = [...branch.documents]
    .sort(
      (a, b) =>
        placeOf(a.item.key) - placeOf(b.item.key) ||
        compareText(a.item.key, b.item.key),
    )
    .map(({ name, item }): ContentNode => documentNode(item, name));
  return [...folders, ...documents];
}

function documentNode(item: DocumentListItem, name: string): ContentNode {
  return {
    id: documentIdOf(item.key),
    kind: 'document',
    label: item.title.trim() === '' ? name : item.title,
    key: item.key,
    item,
  };
}

/** The folder and document rows of one collection's documents. */
function rowsOfDocuments(
  collection: string,
  documents: readonly DocumentListItem[],
  order: NamedOrder,
): ContentNode[] {
  const root = branchAt('');
  for (const item of documents) {
    const segments = remainderOf(collection, item.key).split('/');
    const name = segments.pop() ?? item.key;
    let at = root;
    for (const segment of segments) {
      let next = at.folders.get(segment);
      if (next === undefined) {
        next = branchAt(at.path === '' ? segment : `${at.path}/${segment}`);
        at.folders.set(segment, next);
      }
      at = next;
    }
    at.documents.push({ name, item });
  }
  return rowsOf(collection, root, order);
}

function statusNode(collection: string, text: string): ContentNode {
  return { id: `status:${collection}`, kind: 'status', label: text };
}

/**
 * The tree for the collections, given what each list holds. A collection that is not read yet, or still loading, is a parent
 * whose only row says so. While a query runs, a collection with no match is left out, and a collection whose list failed
 * is left out too (the view reports the failure itself). A collection is shown by its `label` from `labels`, else by its
 * slug made readable.
 */
export function contentTreeOf(
  collections: readonly string[],
  lists: ReadonlyMap<string, ListState>,
  query: string,
  texts: ContentTexts,
  labels: ReadonlyMap<string, string> = NO_LABELS,
  /** Applies only to the documents of a fixed set: a collection that grows keeps its key order. */
  order: NamedOrder = NO_ORDER,
): ContentTreeModel {
  const notes = sameNameNotes(collections, labels);
  const needle = foldText(query.trim());
  const searching = needle !== '';
  let documents = 0;
  const roots: ContentNode[] = [];
  for (const name of collections) {
    const list = lists.get(name);
    if (list?.kind === 'failed' && searching) continue;
    let children: readonly ContentNode[];
    if (list === undefined || list.kind === 'loading') {
      children = [statusNode(name, texts.loading)];
    } else if (list.kind === 'failed') {
      children = [];
    } else {
      const shown = searching
        ? list.documents.filter((item) => matchesDocument(item, needle))
        : list.documents;
      if (searching && shown.length === 0) continue;
      documents += shown.length;
      children =
        shown.length === 0
          ? [statusNode(name, texts.empty)]
          : rowsOfDocuments(name, shown, order);
    }
    const note = notes.get(name);
    roots.push({
      id: collectionIdOf(name),
      kind: 'collection',
      label: collectionName(name, labels.get(name)),
      ...(note === undefined ? {} : { note }),
      expandable: true,
      children,
    });
  }
  const nodes = new Map<string, ContentNode>();
  const parents = new Set<string>();
  const index = (list: readonly ContentNode[]): void => {
    for (const node of list) {
      nodes.set(node.id, node);
      if (node.children !== undefined && node.children.length > 0) {
        parents.add(node.id);
        index(node.children);
      }
    }
  };
  index(roots);
  return { roots, nodes, documents, parents };
}

// The "Also" line under the field a click opened: the other fields it offers and their names. After a click whose field the
// page named, the fields beside it in the same group or list item: the addresses, or the texts when the named one is an
// address. After a text search, the other matches. A name is built from labels and item titles, never from a file. Pure.
import {
  branchOf,
  type FieldNode,
  type FieldSegment,
  type FieldTree,
} from 'cms-contract';
import { sameFieldPath } from './field-map.ts';
import { isAddress } from './field-text-match.ts';
import { dataOf, fieldPathOf, isMarkdown } from './field-values.ts';
import { getPath } from './paths.ts';
import {
  blockTagOf,
  positionNameOf,
  rowCountOf,
  rowTitleOf,
} from './row-title.ts';

/** A field a click leads to. */
export interface ClickTarget {
  readonly document: string;
  readonly path: readonly FieldSegment[];
  /** A part that is opened as a whole, at its heading row: no field of it was clicked. */
  readonly part?: true;
  /** Nothing in the part was aimed at, so a row of a list is shown closed. */
  readonly shut?: true;
}

/** The part of a document the names and the fields beside a field are read from. */
export interface AlsoDocument {
  readonly key: string;
  readonly format: string;
  readonly value: unknown;
  readonly tree: FieldTree;
}

export interface AlsoLabels {
  readonly item: (position: number) => string;
  /** The name of an address field whose only label is its key. */
  readonly address: string;
}

/** A field the line can offer, with the labels and item titles that lead to it, outermost first. */
export interface AlsoEntry {
  readonly target: ClickTarget;
  readonly trail: readonly string[];
}

/** The labels of a key that nobody named: they read as the address they hold. */
const BARE_ADDRESS_LABELS: ReadonlySet<string> = new Set([
  'Url',
  'URL',
  'Href',
]);

/** The fields one step holds, and the value they are read from. */
interface Container {
  readonly fields: readonly FieldNode[];
  readonly value: unknown;
}

function fieldsOf(node: FieldNode, value: unknown): readonly FieldNode[] {
  if (node.kind === 'group') return node.fields;
  if (node.kind === 'union') return branchOf(node, value)?.fields ?? [];
  return [];
}

/** One walk down a draft path: the labels and item titles passed, and the group or list item that holds the last field
 *  (none when the path does not end at a field of one). */
function walk(
  document: AlsoDocument,
  path: readonly FieldSegment[],
  labels: AlsoLabels,
): {
  readonly trail: readonly string[];
  readonly holder?: Container;
  /** Whether the path leads to a field of the tree. */
  readonly found: boolean;
  /** The field there, and its value. The body has none. */
  readonly node?: FieldNode;
  readonly value?: unknown;
} {
  const markdown = isMarkdown(document.format);
  const { tree } = document;
  if (tree.body !== undefined && path.length === 1 && path[0] === 'body')
    return { trail: [tree.body.label], found: true };
  const segments = markdown && path[0] === 'data' ? path.slice(1) : path;
  let fields = tree.fields;
  let value = dataOf(markdown, document.value);
  let node: FieldNode | undefined;
  let holder: Container | undefined;
  const trail: string[] = [];
  for (const segment of segments) {
    if (typeof segment === 'number') {
      const item: FieldNode | undefined =
        node?.kind === 'list' ? node.item : undefined;
      const count = rowCountOf(value);
      value = getPath(value, [segment]);
      const title = item === undefined ? '' : rowTitleOf(item, value);
      const unnamed =
        item === undefined
          ? labels.item(segment + 1)
          : positionNameOf(item, segment + 1, count, labels.item);
      trail.push(title === '' ? unnamed : title);
      node = item;
      holder = undefined;
      fields = item === undefined ? [] : fieldsOf(item, value);
      continue;
    }
    holder = { fields, value };
    node = fields.find((field) => field.key === segment);
    value = getPath(value, [segment]);
    trail.push(node?.label ?? segment);
    fields = node === undefined ? [] : fieldsOf(node, value);
  }
  if (node !== undefined && BARE_ADDRESS_LABELS.has(node.label))
    trail[trail.length - 1] = labels.address;
  return {
    trail,
    ...(holder && { holder }),
    found: node !== undefined,
    ...(node && { node }),
    value,
  };
}

/** What a path leads to: a part, which holds fields of its own (a document, a group, a block, a list or a row of one), or a
 *  field. Undefined when the tree has nothing there. */
export function kindAt(
  document: AlsoDocument,
  path: readonly FieldSegment[],
): 'part' | 'field' | undefined {
  if (path.length === 0) return 'part';
  const { found, node } = walk(document, path, { item: String, address: '' });
  if (!found) return undefined;
  return node && ['group', 'union', 'list'].includes(node.kind)
    ? 'part'
    : 'field';
}

/** The name of the field at a path, as the form labels it, with the kind of block before the name of a block in a list;
 *  undefined when the tree has no field there. */
export function fieldLabelOf(
  document: AlsoDocument,
  path: readonly FieldSegment[],
  labels: AlsoLabels,
): string | undefined {
  const { trail, found, node, value } = walk(document, path, labels);
  const name = found ? trail.at(-1) : undefined;
  if (node?.kind !== 'union' || typeof path.at(-1) !== 'number') return name;
  const tag = blockTagOf(branchOf(node, value));
  if (tag === undefined) return name;
  return rowTitleOf(node, value) === '' ? tag : `${tag}: ${name}`;
}

export function entryOf(
  document: AlsoDocument,
  path: readonly FieldSegment[],
  labels: AlsoLabels,
): AlsoEntry {
  return {
    target: { document: document.key, path },
    trail: walk(document, path, labels).trail,
  };
}

/** What a field holds, for the choice of the ones beside it: an address, a text, or neither. */
function holdsOf(
  node: FieldNode,
  value: unknown,
): 'address' | 'text' | undefined {
  if (node.hidden || typeof value !== 'string' || value === '')
    return undefined;
  if (node.kind === 'image') return 'address';
  if (
    node.kind !== 'string' &&
    node.kind !== 'text' &&
    node.kind !== 'markdown'
  )
    return undefined;
  if (node.kind === 'string' && node.publicImage === true) return 'address';
  return isAddress(value) ? 'address' : 'text';
}

/** The fields beside a named one in the same group or list item: its addresses, or its texts when it holds an address.
 *  A picture is not offered as an address beside a text: it is clicked for itself. */
export function besideTargetsOf(
  document: AlsoDocument,
  path: readonly FieldSegment[],
  labels: AlsoLabels,
): readonly ClickTarget[] {
  const { holder } = walk(document, path, labels);
  const key = path.at(-1);
  if (holder === undefined || typeof key !== 'string') return [];
  const named = holder.fields.find((field) => field.key === key);
  if (named === undefined) return [];
  const wanted =
    holdsOf(named, getPath(holder.value, [key])) === 'address'
      ? 'text'
      : 'address';
  const markdown = isMarkdown(document.format);
  const above = path.slice(0, -1);
  return holder.fields.flatMap((field) => {
    if (field.key === undefined || field.key === key) return [];
    if (wanted === 'address' && field.kind === 'image') return [];
    if (holdsOf(field, getPath(holder.value, [field.key])) !== wanted)
      return [];
    const beside =
      above.length === 0
        ? fieldPathOf(markdown, field.key)
        : [...above, field.key];
    return [{ document: document.key, path: beside }];
  });
}

/** Whether two paths are fields of one group or list item. */
function isBeside(one: ClickTarget, other: ClickTarget): boolean {
  return (
    one.document === other.document &&
    one.path.length === other.path.length &&
    one.path.slice(0, -1).every((segment, at) => segment === other.path[at])
  );
}

/** The most other fields the line offers: more is a list to read, not a second choice. */
const MOST_OTHERS = 5;

/** The entries the line under `opened` offers: the first few of the others, in the order they were ranked. */
export function alsoOthersOf(
  entries: readonly AlsoEntry[],
  opened: ClickTarget,
): readonly AlsoEntry[] {
  return entries
    .filter(
      ({ target }) =>
        target.document !== opened.document ||
        !sameFieldPath(target.path, opened.path),
    )
    .slice(0, MOST_OTHERS);
}

/** The names of the entries as the line under `opened` shows them: a field beside it by its label alone, another field of
 *  its document by its trail, and a field of another document with that document's name before. Two entries that would
 *  read the same are numbered. */
export function alsoNamesOf(
  entries: readonly AlsoEntry[],
  opened: ClickTarget,
  documentName: (key: string) => string,
  join: (labels: readonly string[]) => string,
): readonly string[] {
  const names = entries.map(({ target, trail }) => {
    if (isBeside(target, opened)) return join(trail.slice(-1));
    return join(
      target.document === opened.document
        ? trail
        : [documentName(target.document), ...trail],
    );
  });
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name} (${count})`;
  });
}

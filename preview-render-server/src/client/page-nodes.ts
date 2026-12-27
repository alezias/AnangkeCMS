// The content a page has evidence of, as a tree: documents, and in each the groups, lists, list items and fields. A node
// knows the elements that show it or a part of it. Which of them stand for it is page-map.ts's part.
import type { FieldPath, FieldReference } from 'preview-protocol';

import type { Presence } from './locate.ts';

export interface Field {
  document: string;
  path: FieldPath;
}

/** One reason to say that an element is about a field, or about a part of a document. */
export interface Evidence extends Field {
  element: Element;
  presence: Presence;
  /** A mark is the site's own word. A marker was found in the marker render. */
  source: 'mark' | 'marker';
  /** The attribute of a carrier: the values that one attribute carries say together what its element is about. */
  attribute?: string | undefined;
  /** Found by its text alone, no longer at its position: enough to show the field, not to answer a click. */
  searched?: true;
  /** The file of a picture that shows another one now, as it does at another width of the page. */
  unused?: true;
}

/** All that a page map is built from. */
export interface PageContent {
  body: Element;
  evidence: readonly Evidence[];
  /** The positions that no longer show their field: what the element there shows is not known. */
  doubted?: readonly (Field & { element: Element })[];
  /** The fields found only in the page's head. */
  head?: readonly Field[];
  references?: readonly FieldReference[];
  /** The Markdown documents. The `data` that the paths of their frontmatter start with is no part of the page. */
  markdown?: ReadonlySet<string>;
  /** The document the page is about. */
  own?: string | undefined;
}

export interface MapNode extends Field {
  parent: MapNode | undefined;
  children: Map<string | number, MapNode>;
  /** The evidence of the node itself, without the carriers. */
  evidence: Evidence[];
  /** The page has it in its head only. */
  head?: true;
  /** The document that the field names. */
  target?: string;
}

/** An element that shows a node or a field in it. */
export interface Piece {
  element: Element;
  field: MapNode;
  /** 2 for a text or a picture, 1 for a label, 0 for an element that only carries values of the node. */
  weight: number;
}

export const isGroup = (node: MapNode): boolean => node.children.size > 0;
export const isList = (node: MapNode): boolean =>
  [...node.children.keys()].some((key) => typeof key === 'number');
export const isListItem = ({ path }: MapNode): boolean =>
  typeof path.at(-1) === 'number';

/** The collection a document is in. A data file is in none. */
export function collectionOf(document: string): string | undefined {
  const cut = document.indexOf('/');
  return document.startsWith('data:') || cut < 0
    ? undefined
    : document.slice(0, cut);
}

/** An element and the ones around it, up to the body and without it. */
export function* upFrom(element: Element, body: Element): Generator<Element> {
  for (
    let node: Element | null = element;
    node && node !== body;
    node = node.parentElement
  )
    yield node;
}

/** Puts a value in the list that a map has for a key. */
export function push<Key, Value>(
  lists: Map<Key, Value[]>,
  key: Key,
  value: Value,
): void {
  const list = lists.get(key);
  if (list) list.push(value);
  else lists.set(key, [value]);
}

/** Makes each answer once. One that is asked for while it is being made is `meanwhile`. */
export function once<Key, Value>(
  make: (key: Key) => Value,
  meanwhile?: Value,
): (key: Key) => Value {
  const made = new Map<Key, Value>();
  return (key) => {
    if (!made.has(key)) {
      if (meanwhile) made.set(key, meanwhile);
      made.set(key, make(key));
    }
    return made.get(key) as Value;
  };
}

/** For each element that holds one of these, how many it holds. */
export function countIn(
  body: Element,
  elements: Iterable<Element>,
): Map<Element, number> {
  const counts = new Map<Element, number>();
  for (const element of elements)
    for (const node of upFrom(element, body))
      counts.set(node, (counts.get(node) ?? 0) + 1);
  return counts;
}

export function createNodes(content: PageContent) {
  const { body, markdown } = content;
  /** By document. */
  const roots = new Map<string | number, MapNode>();

  const nodeOf = ({ document, path }: Field): MapNode => {
    let node: MapNode | undefined;
    for (let length = 0; length <= path.length; length++) {
      const siblings: Map<string | number, MapNode> = node?.children ?? roots;
      const key = length ? (path[length - 1] as string | number) : document;
      const next: MapNode = siblings.get(key) ?? {
        document,
        path: path.slice(0, length),
        parent: node,
        children: new Map(),
        evidence: [],
      };
      siblings.set(key, next);
      node = next;
    }
    return node as MapNode;
  };

  /** The node at a path, or the nearest one above it. */
  const nearest = ({ document, path }: Field): MapNode | undefined => {
    let node = roots.get(document);
    for (const key of path) {
      const next = node?.children.get(key);
      if (!next) break;
      node = next;
    }
    return node;
  };

  for (const field of content.head ?? []) nodeOf(field).head = true;
  for (const { target, ...field } of content.references ?? [])
    nodeOf(field).target = target;

  /** By element and attribute, the fields whose values the attribute carries. */
  const carried = new Map<Element, Map<string, MapNode[]>>();
  for (const one of content.evidence) {
    const node = nodeOf(one);
    // The body stands for nothing: a box around it would mark nothing.
    if (one.element === body || !body.contains(one.element)) continue;
    if (one.presence !== 'carrier') {
      node.evidence.push(one);
      continue;
    }
    const attributes = carried.get(one.element) ?? new Map<string, MapNode[]>();
    carried.set(one.element, attributes);
    push(attributes, one.attribute ?? '', node);
  }

  /** The part of a document that holds all of these fields, or for one field the part it is in. */
  const partOf = ([first, ...others]: MapNode[]): MapNode | undefined => {
    let part = first?.parent;
    while (
      part?.parent &&
      !others.every(({ path }) =>
        part?.path.every((key, index) => path[index] === key),
      )
    )
      part = part.parent;
    return part && isFrontmatter(part) ? part.parent : part;
  };

  /** Whether a node is the frontmatter of a Markdown document. */
  const isFrontmatter = (node: MapNode): boolean =>
    node.path.length === 1 && isGroup(node) && !!markdown?.has(node.document);

  /** The elements that only carry values of a node. */
  const carriers = new Map<MapNode, Element[]>();
  for (const [element, attributes] of carried)
    for (const fields of attributes.values()) {
      const documents = new Set(fields.map(({ document }) => document));
      const part = documents.size === 1 ? partOf(fields) : undefined;
      if (part) push(carriers, part, element);
    }

  /** All that shows a node or a part of it. */
  const piecesOf: (node: MapNode) => Piece[] = once((node) => [
    ...node.evidence.map(({ element, presence }) => ({
      element,
      field: node,
      weight: presence === 'label' ? 1 : 2,
    })),
    ...(carriers.get(node) ?? []).map((element) => ({
      element,
      field: node,
      weight: 0,
    })),
    ...[...node.children.values()].flatMap(piecesOf),
  ]);

  /** How many pieces of a node each element holds. */
  const countOf = (node: MapNode | undefined): Map<Element, number> =>
    countIn(body, node ? piecesOf(node).map(({ element }) => element) : []);
  /** The same for a document. */
  const countsOf = once((document: string) => countOf(roots.get(document)));
  /** Whether an element holds nothing of a node's document but the node. */
  const onlyOf = (node: MapNode): ((element: Element) => boolean) => {
    const mine = countOf(node);
    const all = countsOf(node.document);
    return (element) => mine.get(element) === all.get(element);
  };

  /** The documents that the fields in a node name. */
  const targetsIn = (node: MapNode): Set<string> =>
    new Set([
      ...(node.target === undefined ? [] : [node.target]),
      ...[...node.children.values()].flatMap((child) => [...targetsIn(child)]),
    ]);
  /** By document, the other documents that name it. */
  const namers = new Map<string, Set<string>>();
  for (const { document, target } of content.references ?? [])
    if (document !== target)
      namers.set(target, (namers.get(target) ?? new Set()).add(document));

  const each = (visit: (node: MapNode) => void): void => {
    const walk = (node: MapNode): void => {
      visit(node);
      node.children.forEach(walk);
    };
    roots.forEach(walk);
  };

  return {
    roots,
    nearest,
    carriers,
    piecesOf,
    countsOf,
    onlyOf,
    targetsIn,
    namers,
    isFrontmatter,
    each,
  };
}

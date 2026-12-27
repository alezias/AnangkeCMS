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

/** For each element that holds one of these, how many it holds. */
export function countIn(
  body: Element,
  elements: Iterable<Element>,
): Map<Element, number> {
  const counts = new Map<Element, number>();
  for (const element of elements)
    for (
      let node: Element | null = element;
      node && node !== body;
      node = node.parentElement
    )
      counts.set(node, (counts.get(node) ?? 0) + 1);
  return counts;
}

export function createNodes(content: PageContent) {
  const { body, markdown } = content;
  /** By document. */
  const roots = new Map<string, MapNode>();

  const nodeOf = ({ document, path }: Field): MapNode => {
    let node = roots.get(document);
    if (!node) {
      node = {
        document,
        path: [],
        parent: undefined,
        children: new Map(),
        evidence: [],
      };
      roots.set(document, node);
    }
    for (const [index, key] of path.entries()) {
      const next: MapNode = node.children.get(key) ?? {
        document,
        path: path.slice(0, index + 1),
        parent: node,
        children: new Map(),
        evidence: [],
      };
      node.children.set(key, next);
      node = next;
    }
    return node;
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
    const key = one.attribute ?? '';
    attributes.set(key, [...(attributes.get(key) ?? []), node]);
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
      if (part) carriers.set(part, [...(carriers.get(part) ?? []), element]);
    }

  const pieces = new Map<MapNode, Piece[]>();
  /** All that shows a node or a part of it. */
  const piecesOf = (node: MapNode): Piece[] => {
    let list = pieces.get(node);
    if (!list) {
      list = [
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
      ];
      pieces.set(node, list);
    }
    return list;
  };

  const counts = new Map<string, Map<Element, number>>();
  /** How many pieces of a document each element holds. */
  const countsOf = (document: string): Map<Element, number> => {
    let known = counts.get(document);
    if (!known) {
      const root = roots.get(document);
      known = countIn(
        body,
        root ? piecesOf(root).map(({ element }) => element) : [],
      );
      counts.set(document, known);
    }
    return known;
  };
  /** Whether an element holds nothing of a node's document but the node. */
  const onlyOf = (node: MapNode): ((element: Element) => boolean) => {
    const mine = countIn(
      body,
      piecesOf(node).map(({ element }) => element),
    );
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

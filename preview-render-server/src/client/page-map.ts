// The page map: which element of the page stands for each document, group, list item and field that the page reads. It is
// built from all the evidence at once and read in both directions: from a field to its element (`resolve`), and from an
// element to what it shows (`at`). It asks the layout only through `hidden`, so it is a pure function of its input. It
// holds elements, so it is out of date once the page changes. The rules are in docs/preview-render-server.md, "The page map".
import type { FieldPath } from 'preview-protocol';

import {
  collectionOf,
  countIn,
  createNodes,
  type Evidence,
  isGroup,
  isList,
  isListItem,
  type MapNode,
  type PageContent,
  type Piece,
} from './page-nodes.ts';

export interface MapInput extends PageContent {
  /** Whether a person sees nothing of an element. */
  hidden?: (element: Element) => boolean;
}

/** What the page answers for a field:
 *  - `own`: an element shows it.
 *  - `later`: an element shows it, and nobody sees that element now.
 *  - `near`: no element shows it. The part it is in stands for it.
 *  - `page`: the page reads its document and has no place for it.
 *  - `none`: the page has nothing of its document. */
type Step = 'own' | 'later' | 'near' | 'page' | 'none';

export interface Answer {
  step: Step;
  element?: Element;
  /** What the element stands for: the field itself, or the part around it. */
  node?: MapNode;
  /** Nobody sees the element now. */
  hidden?: boolean;
}

/** What a click is for, and the element that shows it. */
export interface Hit {
  node: MapNode;
  element: Element;
}

export type PageMap = ReturnType<typeof buildPageMap>;

/** Who each element belongs to: an owner, or several. */
type Owners = Map<Element, unknown>;
const SEVERAL = Symbol();

/** The nodes that can stand side by side on the page: the items of one list, or the documents of one collection. */
interface Family {
  members: ReadonlySet<MapNode>;
  /** By element, the member whose pieces it holds. */
  owners: Owners;
  /** By element, the member that stands in it, one beside the other. */
  rows: Owners;
}

const isMark = ({ source }: Evidence): boolean => source === 'mark';

const LANDMARKS = 'header, nav, footer, aside';
const PICTURES = 'img, picture, svg, video';

export function buildPageMap(input: MapInput) {
  const { body, own: ownDocument, hidden = () => false } = input;
  const nodes = createNodes(input);
  const { roots, piecesOf } = nodes;
  const isOwn = (node: MapNode): boolean => node.document === ownDocument;

  // Siblings.

  const familyOf = (node: MapNode): string | MapNode | undefined =>
    isListItem(node)
      ? node.parent
      : node.parent
        ? undefined
        : collectionOf(node.document);

  /** Gives each element from `element` up to an owner. */
  const claim = (owners: Owners, element: Element, owner: unknown): void => {
    let mark = owner;
    for (
      let node: Element | null = element;
      node && node !== body;
      node = node.parentElement
    ) {
      const now = owners.get(node);
      if (now === owner || now === SEVERAL) return;
      if (now !== undefined) mark = SEVERAL;
      owners.set(node, mark);
    }
  };

  /** The largest element around one that has the same owner. */
  const outermost = (owners: Owners, element: Element): Element => {
    let top = element;
    while (
      top.parentElement &&
      owners.get(top.parentElement) === owners.get(element)
    )
      top = top.parentElement;
    return top;
  };

  /** The documents of a collection of which the page shows mostly the same fields, as cards do. Settings files share a
   *  collection and nothing else. */
  const alikeIn = (collection: string): MapNode[] => {
    const shown = new Map<MapNode, Set<string>>();
    const counts = new Map<string, number>();
    for (const root of roots.values()) {
      if (collectionOf(root.document) !== collection) continue;
      const fields = new Set(
        piecesOf(root)
          .filter(({ weight }) => weight > 0)
          .map(({ field }) =>
            JSON.stringify(
              field.path.map((key) => (typeof key === 'number' ? 0 : key)),
            ),
          ),
      );
      shown.set(root, fields);
      for (const field of fields)
        counts.set(field, (counts.get(field) ?? 0) + 1);
    }
    return [...shown].flatMap(([root, fields]) => {
      const shared = [...fields].filter((field) => counts.get(field) !== 1);
      return fields.size && shared.length * 2 >= fields.size ? [root] : [];
    });
  };

  const families = new Map<string | MapNode, Family>();
  const family = (of: string | MapNode): Family => {
    const known = families.get(of);
    if (known) return known;
    const members = new Set(
      typeof of === 'string'
        ? alikeIn(of)
        : [...of.children.values()].filter((node) => piecesOf(node).length),
    );
    const owners: Owners = new Map();
    for (const member of members)
      for (const { element } of piecesOf(member))
        claim(owners, element, member);
    const rows: Owners = new Map();
    for (const member of members)
      for (const { element, weight } of piecesOf(member)) {
        if (!weight || owners.get(element) !== member) continue;
        const row = outermost(owners, element).parentElement;
        if (row)
          rows.set(
            row,
            [undefined, member].includes(rows.get(row) as MapNode | undefined)
              ? member
              : SEVERAL,
          );
      }
    const made = { members, owners, rows };
    families.set(of, made);
    return made;
  };

  /** By family, and by element, the members that had a position in it which no longer shows their field. */
  const doubts = new Map<string | MapNode, Map<Element, Set<unknown>>>();
  const doubt = (
    of: string | MapNode | undefined,
    element: Element,
    member: unknown,
  ): void => {
    if (of === undefined) return;
    const held = doubts.get(of) ?? new Map<Element, Set<unknown>>();
    doubts.set(of, held);
    for (
      let node: Element | null = element;
      node && node !== body;
      node = node.parentElement
    )
      held.set(node, (held.get(node) ?? new Set()).add(member));
  };
  // Where another field is known to stand, nothing is left open.
  const known = new Set(input.evidence.map(({ element }) => element));
  for (const { document, path, element } of input.doubted ?? []) {
    if (known.has(element)) continue;
    doubt(collectionOf(document), element, document);
    for (const [depth, key] of path.entries()) {
      const list = nodes.nearest({ document, path: path.slice(0, depth) });
      if (typeof key === 'number' && list?.path.length === depth)
        doubt(list, element, key);
    }
  }
  /** Whether an element that stands for an item may hold a sibling of it: one was at a position in it that now shows
   *  something else, and does not stand beside it. */
  const isUnsure = (node: MapNode, element: Element): boolean => {
    const of = placed(node).item ? familyOf(node) : undefined;
    if (of === undefined || marksOf(node).includes(element)) return false;
    return [...(doubts.get(of)?.get(element) ?? [])].some((member) => {
      const sibling =
        typeof of === 'string'
          ? roots.get(member as string)
          : of.children.get(member as number);
      return (
        sibling !== node &&
        !(sibling ? placesOf(sibling) : []).some(
          (place) =>
            place !== element && place.parentElement === element.parentElement,
        )
      );
    });
  };

  // Places.

  /** Elements in page order, each once. For the page's own document, the main part comes before the menus and footer. */
  const inOrder = (elements: Iterable<Element>, own = false): Element[] => {
    const aside = (element: Element): number =>
      Number(own && !element.closest('main') && !!element.closest(LANDMARKS));
    return [...new Set(elements)].sort(
      (a, b) =>
        aside(a) - aside(b) || (a.compareDocumentPosition(b) & 4 ? -1 : 1),
    );
  };

  /** The deepest elements that hold one of each of these lists. */
  const covering = (
    lists: readonly (readonly Element[])[],
    own = false,
  ): Element[] => {
    const [first = []] = lists;
    if (lists.length < 2 && first.length < 2) return [...first];
    const held = new Map<Element, number>();
    for (const list of lists)
      for (const element of countIn(body, list).keys())
        held.set(element, (held.get(element) ?? 0) + 1);
    const full = new Set<Element>();
    for (const element of first) {
      let node: Element | null = element;
      while (node && held.get(node) !== lists.length) node = node.parentElement;
      if (node) full.add(node);
    }
    return inOrder(full, own).filter(
      (one) => ![...full].some((other) => other !== one && one.contains(other)),
    );
  };

  /** By field, the elements that show it: its texts and pictures, or the labels when a part shows nothing else. */
  const byField = (pieces: readonly Piece[]): Element[][] => {
    const most = pieces.some(({ weight }) => weight === 2) ? 2 : 1;
    const fields = new Map<MapNode, Element[]>();
    for (const { field, element, weight } of pieces)
      if (weight === most)
        fields.set(field, [...(fields.get(field) ?? []), element]);
    return [...fields.values()];
  };

  /** The nearest item, group or document around a node. */
  const partAround = (node: MapNode): MapNode | undefined => {
    let up = node.parent;
    while (up && (isList(up) || nodes.isFrontmatter(up))) up = up.parent;
    return up;
  };

  /** Whether the page shows several documents of this one's collection side by side, and is not about this one. */
  const isCard = (root: MapNode): boolean => {
    const of = familyOf(root);
    return !isOwn(root) && of !== undefined && family(of).members.size > 1;
  };
  /** Whether the page is about a node's document, or shows any of it. */
  const isShown = ({ document }: MapNode): boolean =>
    document === ownDocument || nodes.countsOf(document).size > 0;

  interface Places {
    /** The elements that stand for the node, the best first. */
    all: Element[];
    /** Where an item shows again, not beside its siblings: a chosen item's name in a heading. */
    echoes: Element[];
    /** Whether siblings bound the places. */
    item: boolean;
  }
  const NOWHERE: Places = { all: [], echoes: [], item: false };
  const places = new Map<MapNode, Places>();
  const placed = (node: MapNode): Places => {
    let known = places.get(node);
    if (!known) {
      // Two documents can name each other.
      places.set(node, NOWHERE);
      known = findPlaces(node);
      places.set(node, known);
    }
    return known;
  };
  const placesOf = (node: MapNode): readonly Element[] => placed(node).all;

  function findPlaces(node: MapNode): Places {
    const only = (all: Element[]): Places => ({ ...NOWHERE, all });
    const around = partAround(node);
    // A place lies in the place of the part around it. The texts of a shared document stand anywhere: it has no part of
    // the page to itself.
    const bounds =
      around && (around.parent || isOwn(around) || placed(around).item)
        ? placesOf(around)
        : [];
    const within = (elements: Element[]): Element[] => {
      const inside = elements.filter((element) =>
        bounds.some((bound) => bound.contains(element)),
      );
      return inside.length ? inside : elements;
    };
    const found = ((): Places => {
      if (node.target !== undefined)
        return only(namedPlaces(node, node.target, around, bounds[0]));
      if (!isGroup(node)) return only(within(fieldPlaces(node)));
      return isList(node)
        ? only(listPlaces(node, bounds, within))
        : partPlaces(node, within);
    })();
    // A mark is the site's own word, wherever it stands.
    const marks = marksOf(node);
    if (!marks.length) return found;
    const isField = !isGroup(node) && node.target === undefined;
    return {
      ...found,
      all: isField ? [...new Set([...marks, ...found.all])] : marks,
    };
  }

  /** The elements that the site marked for a node. */
  const marksOf = ({ document, evidence }: MapNode): Element[] =>
    inOrder(
      evidence.filter(isMark).map(({ element }) => element),
      document === ownDocument,
    );

  /** The places of a list: what holds all its items in the part around it. The items of a part that is drawn as several
   *  elements side by side stand in all of them, and so does their list. */
  function listPlaces(
    list: MapNode,
    bounds: readonly Element[],
    within: (elements: Element[]) => Element[],
  ): Element[] {
    const items = within(
      [...list.children.values()].flatMap((item) => placesOf(item).slice(0, 1)),
    );
    const all = covering(items.map((place) => [place]));
    return all.some((place) =>
      bounds.some((bound) => place !== bound && place.contains(bound)),
    )
      ? [...bounds]
      : all;
  }

  /** By element, the documents that it is the card of. The page's own document has the page, not a card. */
  let cards: Map<Element, Set<string>> | undefined;
  const cardsOf = (): Map<Element, Set<string>> => {
    if (cards) return cards;
    cards = new Map();
    for (const root of roots.values())
      if (!isOwn(root) && placed(root).item)
        for (const place of placesOf(root).filter(
          (one) => !isUnsure(root, one),
        ))
          cards.set(place, (cards.get(place) ?? new Set()).add(root.document));
    return cards;
  };
  /** Whether an element stands in the card of another document, which does not name this one. */
  const isInOther = (document: string, element: Element): boolean => {
    for (
      let node: Element | null = element;
      node && node !== body;
      node = node.parentElement
    ) {
      const card = cardsOf().get(node);
      if (card)
        return ![document, ...(nodes.namers.get(document) ?? [])].some((one) =>
          card.has(one),
        );
    }
    return false;
  };

  /** The elements that show a field, the most trusted first: a text or a picture, then a label. What stands in the card of
   *  another document speaks of that document first. */
  function fieldPlaces(node: MapNode): Element[] {
    const trust = ({ presence, element }: Evidence): number =>
      (presence === 'label' ? 1 : 0) +
      (node.evidence.length > 1 && isInOther(node.document, element) ? 2 : 0);
    const levels = new Map<number, Element[]>();
    for (const one of node.evidence)
      levels.set(trust(one), [...(levels.get(trust(one)) ?? []), one.element]);
    return [
      ...new Set(
        [0, 1, 2, 3].flatMap((level) =>
          inOrder(levels.get(level) ?? [], isOwn(node)),
        ),
      ),
    ];
  }

  /** The places of a field that names a document: that document's places in the part the field is in. */
  function namedPlaces(
    node: MapNode,
    target: string,
    around: MapNode | undefined,
    place: Element | undefined,
  ): Element[] {
    const named = roots.get(target);
    if (!named || !around) return [];
    const near = place ? shownIn(named, node, regionOf(around, place)) : [];
    if (near.length) return near;
    const all = placesOf(named);
    // A field in no part of its document takes the document's place wherever it is, but for a card, which shows the one
    // it names or none. So does a field whose part shows nothing of its own, when the document shows once.
    const anywhere = around.parent
      ? !place && all.length === 1
      : !isCard(around);
    return anywhere && isShown(node) ? [...all] : [];
  }

  /** Where a region shows the document that a field in it names. A place that also holds a text of the naming document is
   *  that one's: what holds the named document's fields there is taken instead. */
  function shownIn(
    named: MapNode,
    { document }: MapNode,
    region: Element,
  ): Element[] {
    const { all, echoes } = placed(named);
    const near = [...all, ...echoes].filter((place) => region.contains(place));
    const theirs = nodes.countsOf(document);
    if (near.length && !near.some((place) => theirs.has(place))) return near;
    return covering(
      byField(
        piecesOf(named).filter(({ element }) => region.contains(element)),
      ),
    ).slice(0, 1);
  }

  /** The largest element around a place that holds nothing else of the node's document. */
  function regionOf(node: MapNode, place: Element): Element {
    const isOnly = nodes.onlyOf(node);
    let region = place;
    while (
      region.parentElement &&
      region.parentElement !== body &&
      isOnly(region.parentElement)
    )
      region = region.parentElement;
    return region;
  }

  /** The places of a document, a group or a list item. */
  function partPlaces(
    node: MapNode,
    within: (elements: Element[]) => Element[],
  ): Places {
    const pieces = piecesOf(node);
    const isOther = !node.parent && !isOwn(node);
    // A document of which the page shows only values of lists, such as a tag in an index of tags, has no part there.
    if (
      isOther &&
      pieces.length &&
      pieces.every(({ field }) => isListItem(field))
    )
      return NOWHERE;
    const of = node.parent || isOther ? familyOf(node) : undefined;
    const siblings = of === undefined ? undefined : family(of);
    if (siblings && siblings.members.size > 1 && siblings.members.has(node))
      return itemPlaces(node, siblings, within);
    // A field that shows only outside the part around this one widens nothing.
    const near = new Set(within(pieces.map(({ element }) => element)));
    const fields = byField(pieces)
      .map((elements) => elements.filter((element) => near.has(element)))
      .filter(({ length }) => length);
    const targets = nodes.targetsIn(node);
    if (!fields.length) {
      // Only references: what holds everything they name, when each of it shows once.
      const shown = [...targets].flatMap((target) => {
        const named = roots.get(target);
        return named ? [placesOf(named)] : [];
      });
      return isShown(node) && shown.every(({ length }) => length === 1)
        ? { ...NOWHERE, all: covering(shown) }
        : NOWHERE;
    }
    const all = covering(fields, isOwn(node));
    if (!node.parent) return { ...NOWHERE, all };
    // What the part names joins it, as far as no other part of the document stands.
    return {
      ...NOWHERE,
      all: all.map((place) => {
        const region = regionOf(node, place);
        const named = [...targets].flatMap((target) => {
          const root = roots.get(target);
          const shown = root ? shownIn(root, node, region) : [];
          return shown.length ? [shown] : [];
        });
        return covering([[place], ...named])[0] ?? place;
      }),
    };
  }

  /** The places of a node with siblings on the page: around each thing that shows it, the largest element with nothing of a
   *  sibling, and nothing else of its document. */
  function itemPlaces(
    node: MapNode,
    { owners, rows }: Family,
    within: (elements: Element[]) => Element[],
  ): Places {
    const pieces = piecesOf(node);
    const isOnly = node.parent ? nodes.onlyOf(node) : isUnnamedPart(node);
    const found = new Set<Element>();
    for (const { element, weight } of pieces) {
      // An element that only carries values of the item does not show it.
      if (!weight || owners.get(element) !== node) continue;
      let place = element;
      while (
        place.parentElement &&
        owners.get(place.parentElement) === node &&
        isOnly(place.parentElement)
      )
        place = place.parentElement;
      found.add(place);
    }
    const every = inOrder(found);
    const near = within(every);
    const fields = byField(pieces);
    const amounts = new Map(
      near.map((place) => [
        place,
        fields.filter((list) => list.some((one) => place.contains(one))).length,
      ]),
    );
    const amount = (place: Element): number => amounts.get(place) ?? 0;
    const beside = near.filter((place) => {
      const row = outermost(owners, place).parentElement;
      const other = row ? rows.get(row) : undefined;
      return other !== undefined && other !== node;
    });
    // Beside no sibling: the place with the most of its fields.
    const most = Math.max(...near.map(amount));
    const all = (
      beside.length ? beside : near.filter((place) => amount(place) === most)
    ).sort((a, b) => amount(b) - amount(a));
    return {
      all,
      echoes: every.filter((place) => !all.includes(place)),
      item: true,
    };
  }

  /** A document is a part of the one that names it: its place ends where that one has a text. */
  function isUnnamedPart({ document }: MapNode): (element: Element) => boolean {
    const theirs = [...(nodes.namers.get(document) ?? [])].map(nodes.countsOf);
    return (element) => !theirs.some((counts) => counts.has(element));
  }

  // From a field to its element.

  /** Whether the place of a part can stand for a field in it that has none, and answer a click. The whole page cannot, nor
   *  can the scattered texts of a shared document, nor a document of which the page shows one text. */
  const standsIn = (node: MapNode): boolean => {
    const [place] = placesOf(node);
    if (!place || nodes.isFrontmatter(node)) return false;
    if (node.evidence.some(isMark)) return true;
    // A list that shows one of its items stands where that item is, and for no other.
    if (
      isList(node) &&
      [...node.children.values()].filter((item) => placesOf(item).length)
        .length === 1
    )
      return false;
    if (placed(node).item) return true;
    if (place.matches('main') || place.querySelector('main')) return false;
    return (
      !!node.parent ||
      (isOwn(node) &&
        new Set(piecesOf(node).map(({ field }) => field)).size > 1)
    );
  };

  const resolve = (document: string, path: FieldPath): Answer => {
    const node = nodes.nearest({ document, path });
    if (!node) return { step: document === ownDocument ? 'page' : 'none' };
    const seen = (elements: readonly Element[]): Element | undefined =>
      elements.find((element) => !hidden(element));
    let up: MapNode | undefined = node;
    if (node.path.length === path.length) {
      const [first] = placesOf(node);
      // An echo that is seen shows the value better than a place that is not.
      const echoes = node.evidence.flatMap(({ presence, element }) =>
        presence === 'label' || isGroup(node) ? [] : [element],
      );
      const element = first && (seen(placesOf(node)) ?? seen(echoes) ?? first);
      if (element && isUnsure(node, element)) return { step: 'page', node };
      if (element)
        return hidden(element)
          ? { step: 'later', element, node, hidden: true }
          : { step: 'own', element, node };
      if (node.head) return { step: 'page', node };
      up = node.parent;
    }
    while (up && !standsIn(up)) up = up.parent;
    if (!up) return { step: 'page', node };
    const element = seen(placesOf(up)) ?? (placesOf(up)[0] as Element);
    if (isUnsure(up, element)) return { step: 'page', node };
    return {
      step: 'near',
      element,
      node: up,
      ...(hidden(element) && { hidden: true }),
    };
  };

  // From an element to what it shows.

  /** Whether an element is all that the page shows in its main part. */
  const isWholePage = (place: Element): boolean => {
    const main = body.querySelector('main') ?? body;
    if (place.contains(main)) return true;
    if (!main.contains(place)) return false;
    for (let node = place; node !== main; node = node.parentElement as Element)
      for (const other of Array.from(node.parentElement?.children ?? []))
        if (
          other !== node &&
          !other.matches(`${LANDMARKS}, script, style, template`) &&
          (other.textContent?.trim() ||
            other.matches(PICTURES) ||
            other.querySelector(PICTURES))
        )
          return false;
    return true;
  };

  /** By element, the nodes that a click on it can be for, the best first. */
  let answers: Map<Element, MapNode[]> | undefined;
  const answersOf = (): Map<Element, MapNode[]> => {
    if (answers) return answers;
    const ranked = new Map<Element, { node: MapNode; rank: number }[]>();
    const add = (element: Element, node: MapNode, rank: number): void => {
      // The page's own document at the whole page says nothing of what was clicked.
      if (!node.parent && isOwn(node) && isWholePage(element)) return;
      const list = ranked.get(element);
      if (list) list.push({ node, rank });
      else ranked.set(element, [{ node, rank }]);
    };
    // The text that an element shows comes before the site's mark on it. Of equals the first of the evidence counts.
    const ranks = { text: 0, picture: 2, label: 3, carrier: 3 };
    for (const one of input.evidence) {
      const node = nodes.nearest(one);
      if (node?.evidence.includes(one) && !one.searched)
        add(one.element, node, isMark(one) ? 1 : ranks[one.presence]);
    }
    nodes.each((node) => {
      // A part that shows only labels has no space of its own.
      if (
        !isGroup(node) ||
        !standsIn(node) ||
        (!placed(node).item &&
          piecesOf(node).every(({ weight }) => weight === 1))
      )
        return;
      // The inner part first.
      for (const element of placesOf(node))
        if (!isUnsure(node, element))
          add(element, node, 100 - node.path.length);
    });
    // An element that only carries values of a node, and holds nothing else of its document.
    for (const [node, elements] of nodes.carriers) {
      const isOnly = nodes.onlyOf(node);
      for (const element of elements)
        if (isOnly(element)) add(element, node, 200);
    }
    answers = new Map(
      Array.from(ranked, ([element, list]) => [
        element,
        list.sort((a, b) => a.rank - b.rank).map(({ node }) => node),
      ]),
    );
    return answers;
  };

  /** The elements that still show one of their values at its position, and the ones that show something else there. */
  const shown = new Set<Element>();
  for (const { element, searched } of input.evidence)
    if (!searched) shown.add(element);
  const stale = new Set<Element>();
  for (const { element } of input.doubted ?? [])
    if (!shown.has(element)) stale.add(element);

  /** The one text that stands inside an element, if it is one. In the card of another document, beside words of the card,
   *  it is not what is meant. */
  const textIn = (element: Element): Hit | undefined => {
    const texts = new Map<MapNode, Element>();
    for (const one of input.evidence)
      if (
        one.presence === 'text' &&
        !one.searched &&
        element.contains(one.element)
      )
        texts.set(nodes.nearest(one) as MapNode, one.element);
    const [[node, at] = []] = texts;
    if (texts.size !== 1 || !node || !at) return undefined;
    const isAll = at.textContent.trim() === element.textContent.trim();
    return isAll || !isInOther(node.document, at)
      ? { node, element: at }
      : undefined;
  };

  /** What a click on an element is for: the innermost place that holds it. */
  const at = (element: Element): Hit | undefined => {
    /** Around the clicked element, a label only names a picture inside its button or link. */
    const speaks = (node: MapNode, here: Element): boolean => {
      const on = node.evidence.filter((one) => one.element === here);
      return (
        here === element ||
        !on.length ||
        on.some(({ presence }) => presence !== 'label') ||
        (!!element.closest(PICTURES) &&
          !!element.closest('a, button')?.contains(here))
      );
    };
    for (
      let here: Element | null = element;
      here && here !== body;
      here = here.parentElement
    ) {
      const [node] = (answersOf().get(here) ?? []).filter((one) =>
        speaks(one, here as Element),
      );
      if (node && !(stale.has(here) && isGroup(node)))
        return { node, element: here };
      if (stale.has(here)) return undefined;
      const text = here === element ? textIn(here) : undefined;
      if (text) return text;
    }
    return undefined;
  };

  /** Whether siblings bound the places of a node, as they do for a card. */
  const isItem = (node: MapNode): boolean => placed(node).item;

  return { resolve, at, placesOf, isItem, each: nodes.each };
}

// The page map: which element of the page stands for each document, group, list item and field that the page reads. It is
// built from all the evidence at once and read in both directions: from a field to its element (`resolve`), and from an
// element to what it shows (page-hits.ts). It asks the layout only through `hidden`, so it is a pure function of its input. It
// holds elements, so it is out of date once the page changes. The rules are in docs/preview-render-server.md, "The page map".
import { type FieldPath, itemDepth } from 'preview-protocol';

import {
  collectionOf,
  countIn,
  createNodes,
  type Evidence,
  isGroup,
  isList,
  isListItem,
  type MapNode,
  once,
  type PageContent,
  type Piece,
  push,
  upFrom,
} from './page-nodes.ts';

export interface MapInput extends PageContent {
  doubted: NonNullable<PageContent['doubted']>;
  /** Whether a person sees nothing of an element. */
  hidden(element: Element): boolean;
}

/** What the page answers for a field:
 *  - `own`: an element shows it.
 *  - `later`: an element shows it, and nobody sees that element now.
 *  - `near`: no element shows it. The part it is in stands for it, no further out than the list item it is in.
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

export const isMark = ({ source }: Evidence): boolean => source === 'mark';

const LANDMARKS = 'header, nav, footer, aside';
export const PICTURES = 'img, picture, svg, video';

export function buildPageMap(input: MapInput) {
  const { body, own: ownDocument, hidden } = input;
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
    for (const node of upFrom(element, body)) {
      const now = owners.get(node);
      if (now === owner) return;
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

  const family = once((of: string | MapNode): Family => {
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
        const row = outermost(owners, element).parentElement as Element;
        rows.set(
          row,
          [undefined, member].includes(rows.get(row) as MapNode | undefined)
            ? member
            : SEVERAL,
        );
      }
    return { members, owners, rows };
  });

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
    for (const node of upFrom(element, body))
      held.set(node, (held.get(node) ?? new Set()).add(member));
  };
  // Where another field is known to stand, nothing is left open.
  const known = new Set(input.evidence.map(({ element }) => element));
  for (const { document, path, element } of input.doubted) {
    if (known.has(element)) continue;
    doubt(collectionOf(document), element, document);
    for (const [depth, key] of path.entries()) {
      const list = nodes.nearest({ document, path: path.slice(0, depth) });
      if (list?.path.length === depth) doubt(list, element, key);
    }
  }
  /** Whether an element that stands for an item may hold a sibling of it: one was at a position in it that now shows
   *  something else, and does not stand beside it. */
  const isUnsure = (node: MapNode, element: Element): boolean => {
    const of = placed(node).item ? familyOf(node) : undefined;
    if (marksOf(node).includes(element)) return false;
    return [...(doubts.get(of as MapNode)?.get(element) ?? [])].some(
      (member) => {
        const sibling =
          typeof of === 'string'
            ? roots.get(member as string)
            : of?.children.get(member as number);
        return (
          sibling !== node &&
          !(
            sibling &&
            placesOf(sibling).some(
              ({ parentElement }) => parentElement === element.parentElement,
            )
          )
        );
      },
    );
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
    own: boolean,
  ): Element[] => {
    const [first = []] = lists;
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
      if (weight === most) push(fields, field, element);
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
    /** Everywhere an item shows, also not beside its siblings: a chosen item's name in a heading. */
    echoes: Element[];
    /** Whether siblings bound the places. */
    item: boolean;
  }
  const NONE: Element[] = [];
  const NOWHERE: Places = { all: NONE, echoes: NONE, item: false };
  // Two documents can name each other.
  const placed = once(findPlaces, NOWHERE);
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
    return { ...found, all: [...new Set([...marksOf(node), ...found.all])] };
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
    const all = covering(
      items.map((place) => [place]),
      isOwn(list),
    );
    return bounds.some((bound) => all[0]?.contains(bound)) ? [...bounds] : all;
  }

  /** By element, the documents that it is the card of. The page's own document has the page, not a card. */
  const cardsOf = once<void, Map<Element, string[]>>(() => {
    const cards = new Map<Element, string[]>();
    for (const root of roots.values())
      if (!isOwn(root) && placed(root).item)
        for (const place of placesOf(root))
          if (!isUnsure(root, place)) push(cards, place, root.document);
    return cards;
  }, new Map());
  /** Whether an element stands in the card of another document, which does not name this one. */
  const isInOther = (document: string, element: Element): boolean => {
    for (const node of upFrom(element, body)) {
      const card = cardsOf().get(node);
      if (card)
        return !card.some(
          (one) => one === document || nodes.namers.get(document)?.has(one),
        );
    }
    return false;
  };

  /** The elements that show a field, the most trusted first: a text or a picture, then a label. What stands in the card of
   *  another document speaks of that document first. Of equals, a place that holds comes before one found by searching
   *  for it, but not for the page's own document: there the lost place is often the heading itself, and a later mention
   *  that holds must not win over it. */
  function fieldPlaces(node: MapNode): Element[] {
    const trust = ({ presence, element, searched }: Evidence): number =>
      (presence === 'label' ? 2 : 0) +
      (isInOther(node.document, element) ? 4 : 0) +
      (searched && !isOwn(node) ? 1 : 0);
    const levels = new Map<number, Element[]>();
    for (const one of node.evidence) push(levels, trust(one), one.element);
    return [
      ...new Set(
        [0, 1, 2, 3, 4, 5, 6, 7].flatMap((level) =>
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
    const near = place ? shownIn(named, regionOf(around, place)) : [];
    if (near.length) return near;
    const all = placesOf(named);
    // A field in no part of its document takes the document's place wherever it is, but for a card, which shows the one
    // it names or none. So does a field whose part shows nothing of its own, when the document shows once.
    const anywhere = around.parent
      ? !place && all.length === 1
      : !isCard(around);
    return anywhere && isShown(node) ? [...all] : [];
  }

  /** Where a region shows the document that a field in it names: its places there, or what holds the fields of it that are
   *  there. */
  function shownIn(named: MapNode, region: Element): Element[] {
    const { all, echoes } = placed(named);
    const near = [...all, ...echoes].filter((place) => region.contains(place));
    if (near.length) return near;
    return covering(
      byField(
        piecesOf(named).filter(({ element }) => region.contains(element)),
      ),
      isOwn(named),
    );
  }

  /** The largest element around a place that holds nothing else of the node's document. A place that siblings bound is that
   *  already: what is around a card holds the other cards too. */
  function regionOf(node: MapNode, place: Element): Element {
    if (placed(node).item) return place;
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
        ? { ...NOWHERE, all: covering(shown, isOwn(node)) }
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
          const shown = root ? shownIn(root, region) : [];
          return shown.length ? [shown] : [];
        });
        return covering([[place], ...named], isOwn(node))[0] ?? place;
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
      const row = outermost(owners, place).parentElement as Element;
      return rows.get(row) !== node;
    });
    // Beside no sibling: the place with the most of its fields.
    const most = Math.max(...near.map(amount));
    const all = (
      beside.length ? beside : near.filter((place) => amount(place) === most)
    ).sort((a, b) => amount(b) - amount(a));
    return {
      all,
      echoes: every,
      item: true,
    };
  }

  /** A document is a part of the one that names it: its place ends where that one has a text. */
  function isUnnamedPart({ document }: MapNode): (element: Element) => boolean {
    const theirs = nodes.namers.get(document);
    return (element) =>
      !theirs || ![...theirs].some((one) => nodes.countsOf(one).has(element));
  }

  // From a field to its element.

  /** Whether an element is all that the page shows in its main part. */
  const isAllOfMain = once((place: Element): boolean => {
    const main = body.querySelector('main') ?? body;
    if (place.contains(main)) return true;
    if (!main.contains(place)) return false;
    for (let node = place; node !== main; node = node.parentElement as Element)
      for (const other of Array.from((node.parentElement as Element).children))
        if (
          other !== node &&
          !other.matches(`${LANDMARKS}, script, style, template`) &&
          (other.textContent.trim() ||
            other.matches(PICTURES) ||
            other.querySelector(PICTURES))
        )
          return false;
    return true;
  });
  /** Whether a place is the page's own document as a whole, which says nothing of a field and answers no click. A part of the
   *  document keeps its place, also when it is all that the page shows. */
  const isWholePage = (node: MapNode, place: Element): boolean =>
    !node.parent && isOwn(node) && isAllOfMain(place);

  /** Whether the place of a part can stand for a field in it that has none, and answer a click. The whole page cannot, nor
   *  can the scattered texts of a shared document, nor a document of which the page shows one text. */
  const standsIn = (node: MapNode): boolean => {
    const [place] = placesOf(node);
    if (!place || nodes.isFrontmatter(node) || isWholePage(node, place))
      return false;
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

  /** Whether nobody sees a node at an element: it is hidden, or a picture that shows another file now. */
  const isAway = (node: MapNode, element: Element): boolean => {
    const files = node.evidence.filter((one) => one.element === element);
    return (
      hidden(element) ||
      (files.length > 0 && files.every(({ unused }) => unused))
    );
  };
  /** The place that stands for a node now: the first that is seen. */
  const placeOf = (node: MapNode): Element | undefined => {
    const all = placesOf(node);
    const isSeen = (element: Element): boolean => !isAway(node, element);
    const texts = node.evidence.filter(({ presence }) => presence === 'text');
    /** A label on an element around a text of the node names that text: a button whose words are hidden. */
    const isBeside = (element: Element): boolean =>
      node.evidence.some(
        (one) => one.element === element && one.presence === 'label',
      ) && !texts.some((one) => element.contains(one.element));
    // An echo that is seen shows the value better than a place that is not.
    const echoes = isGroup(node)
      ? []
      : node.evidence
          .map(({ element }) => element)
          .filter((element) => !isBeside(element));
    const place = [...all, ...echoes].find(isSeen) ?? all[0];
    // A label beside a text that nobody sees now, such as a picture's words that repeat a title, does not show that text.
    return place &&
      all.length &&
      isBeside(place) &&
      !texts.some((one) => isSeen(one.element))
      ? (texts[0]?.element ?? place)
      : all.length
        ? place
        : undefined;
  };

  const resolve = (document: string, path: FieldPath): Answer => {
    const node = nodes.nearest({ document, path });
    if (!node) return { step: document === ownDocument ? 'page' : 'none' };
    const answer = (step: 'own' | 'near', of: MapNode): Answer => {
      const element = placeOf(of) as Element;
      if (isUnsure(of, element)) return { step: 'page', node };
      return isAway(of, element)
        ? {
            step: step === 'own' ? 'later' : step,
            element,
            node: of,
            hidden: true,
          }
        : { step, element, node: of };
    };
    let up: MapNode | undefined = node;
    if (node.path.length === path.length) {
      if (placesOf(node).length) return answer('own', node);
      if (node.head) return { step: 'page', node };
      up = node.parent;
    }
    while (up && !standsIn(up)) up = up.parent;
    return up && up.path.length >= itemDepth(path)
      ? answer('near', up)
      : { step: 'page', node };
  };

  /** The answers for all the fields of a document, also the ones it has no evidence of: the nodes that have a place, the
   *  ones whose place stands for a field in them that has none, and the ones whose place is not sure. */
  const fieldsOf = (
    document: string,
  ): Record<'own' | 'parts' | 'unsure', FieldPath[]> => {
    const own: FieldPath[] = [];
    const parts: FieldPath[] = [];
    const unsure: FieldPath[] = [];
    const visit = (node: MapNode): void => {
      const element = placeOf(node);
      if (element && isUnsure(node, element)) unsure.push(node.path);
      else if (element) {
        own.push(node.path);
        if (standsIn(node)) parts.push(node.path);
      }
      node.children.forEach(visit);
    };
    const root = roots.get(document);
    if (root) visit(root);
    return { own, parts, unsure };
  };

  /** Whether siblings bound the places of a node, as they do for a card. */
  const isItem = (node: MapNode): boolean => placed(node).item;
  /** Whether an element holds a node that has siblings, and none of them. */
  const isApart = (node: MapNode, element: Element): boolean =>
    family(familyOf(node) as string | MapNode).owners.get(element) === node;

  return {
    ...nodes,
    resolve,
    fieldsOf,
    placesOf,
    isItem,
    isApart,
    isOwn,
    isInOther,
    isUnsure,
    isWholePage,
    standsIn,
  };
}

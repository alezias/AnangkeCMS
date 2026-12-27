// The page map read from the page: what a click on an element is for. It is the other direction of page-map.ts, from the
// same evidence and the same places.
import { MARK_NONE } from 'cms-contract/mark';

import { isMark, type MapInput, type PageMap, PICTURES } from './page-map.ts';
import { isGroup, type MapNode, once } from './page-nodes.ts';

/** What a click is for, and the element that shows it. */
export interface Hit {
  node: MapNode;
  element: Element;
  /** The next best on the same element: what a click is for when the site's mark there names nothing real. */
  behind?: MapNode | undefined;
}

export function hitsOf(
  input: MapInput,
  map: PageMap,
): (element: Element) => Hit | undefined {
  const { body } = input;

  /** The nodes with evidence at its position. A text found only by searching for it can stand in another part by now. */
  const known = new Set<MapNode>();
  /** The elements that still show one of their values at its position, and the ones that show something else there, or that
   *  may be another's. */
  const shown = new Set<Element>();
  const stale = new Set<Element>();
  for (const one of input.evidence) {
    if (one.searched) continue;
    shown.add(one.element);
    for (let node = map.nearest(one); node; node = node.parent) known.add(node);
  }
  const isKnown = (node: MapNode): boolean =>
    known.has(node) ||
    [...map.targetsIn(node)].some((target) =>
      known.has(map.roots.get(target) as MapNode),
    );
  for (const { element } of [
    ...input.evidence.filter(({ searched }) => searched),
    ...input.doubted,
  ])
    if (!shown.has(element)) stale.add(element);

  /** By element, the nodes that a click on it can be for, the best first. */
  const answersOf = once<void, Map<Element, MapNode[]>>(() => {
    const ranked = new Map<Element, { node: MapNode; rank: number }[]>();
    const add = (element: Element, node: MapNode, rank: number): void => {
      // The page's own document at the whole page says nothing of what was clicked.
      if (map.isWholePage(node, element)) return;
      const list = ranked.get(element);
      if (list) list.push({ node, rank });
      else ranked.set(element, [{ node, rank }]);
    };
    // The site's mark comes first, but for a text of what it names: that is closer. Of equals the first of the evidence
    // counts.
    const ranks = { text: 1, picture: 3, label: 4, carrier: 4 };
    const marked = new Map<Element, MapNode>();
    for (const one of input.evidence) {
      const node = map.nearest(one) as MapNode;
      if (!node.evidence.includes(one) || one.searched) continue;
      if (isMark(one)) marked.set(one.element, node);
      else add(one.element, node, ranks[one.presence]);
    }
    for (const [element, node] of marked) {
      const isOver = ranked.get(element)?.some(({ node: text, rank }) => {
        let up = rank === ranks.text ? text.parent : undefined;
        while (up && up !== node) up = up.parent;
        return up;
      });
      add(element, node, isOver ? 2 : 0);
    }
    map.each((node) => {
      // A part that shows only labels has no space of its own.
      if (
        !isGroup(node) ||
        !map.standsIn(node) ||
        (!map.isItem(node) &&
          map.piecesOf(node).every(({ weight }) => weight === 1))
      )
        return;
      // The inner part first.
      for (const element of map.placesOf(node))
        if (!isKnown(node)) stale.add(element);
        else if (!map.isUnsure(node, element))
          add(element, node, 100 - node.path.length);
    });
    // An element that only carries values of a node, and holds nothing else of its document.
    for (const [node, elements] of map.carriers) {
      const isOnly = map.onlyOf(node);
      for (const element of elements)
        if (isOnly(element)) add(element, node, 200);
    }
    return new Map(
      Array.from(ranked, ([element, list]) => [
        element,
        list.sort((a, b) => a.rank - b.rank).map(({ node }) => node),
      ]),
    );
  });

  /** The one text that stands inside an element, if it is one. In the card of another document, beside words of the card,
   *  it is not what is meant. A body is no such text: it is one of many blocks. */
  const textIn = (element: Element): Hit | undefined => {
    const texts = new Map<MapNode, Element>();
    for (const one of input.evidence)
      if (
        one.presence === 'text' &&
        !one.searched &&
        !(input.markdown?.has(one.document) && String(one.path) === 'body') &&
        element.contains(one.element)
      )
        texts.set(map.nearest(one) as MapNode, one.element);
    if (texts.size !== 1) return undefined;
    const [[node, at]] = [...texts] as [[MapNode, Element]];
    const isAll = at.textContent.trim() === element.textContent.trim();
    return isAll || !map.isInOther(node.document, at)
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
      // The site's own word that nothing here, nor around it, is what was clicked.
      if (here.getAttribute('data-cms') === MARK_NONE) return undefined;
      const [node, behind] = (answersOf().get(here) ?? []).filter((one) =>
        speaks(one, here as Element),
      );
      if (node && !(stale.has(here) && isGroup(node)))
        return { node, element: here, behind };
      if (stale.has(here)) return undefined;
      const text = here === element ? textIn(here) : undefined;
      if (text) return text;
    }
    return undefined;
  };

  return at;
}

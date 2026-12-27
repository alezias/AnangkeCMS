// The page map read from the page: what a click on an element is for. It is the other direction of page-map.ts, from the
// same evidence and the same places.
import { isMark, LANDMARKS, type MapInput, type PageMap } from './page-map.ts';
import { isGroup, type MapNode } from './page-nodes.ts';

/** What a click is for, and the element that shows it. */
export interface Hit {
  node: MapNode;
  element: Element;
}

const PICTURES = 'img, picture, svg, video';

export function hitsOf(
  input: MapInput,
  map: PageMap,
): (element: Element) => Hit | undefined {
  const { body } = input;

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
      if (!node.parent && map.isOwn(node) && isWholePage(element)) return;
      const list = ranked.get(element);
      if (list) list.push({ node, rank });
      else ranked.set(element, [{ node, rank }]);
    };
    // The text that an element shows comes before the site's mark on it. Of equals the first of the evidence counts.
    const ranks = { text: 0, picture: 2, label: 3, carrier: 3 };
    for (const one of input.evidence) {
      const node = map.nearest(one);
      if (node?.evidence.includes(one) && !one.searched)
        add(one.element, node, isMark(one) ? 1 : ranks[one.presence]);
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
        if (!map.isUnsure(node, element))
          add(element, node, 100 - node.path.length);
    });
    // An element that only carries values of a node, and holds nothing else of its document.
    for (const [node, elements] of map.carriers) {
      const isOnly = map.onlyOf(node);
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
        texts.set(map.nearest(one) as MapNode, one.element);
    const [[node, at] = []] = texts;
    if (texts.size !== 1 || !node || !at) return undefined;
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

  return at;
}

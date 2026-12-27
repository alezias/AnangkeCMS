// What must hold for the page map of every page, whatever its site: right or wrong, with no threshold. Each check answers
// with the lines that break it, so an empty list is a pass.
import type { PageMap } from '../../src/client/page-map.ts';
import {
  type Field,
  isGroup,
  isList,
  type MapNode,
} from '../../src/client/page-nodes.ts';
import { addressOf } from './page-of.ts';

export const nodesOf = (map: PageMap): MapNode[] => {
  const nodes: MapNode[] = [];
  map.each((node) => {
    nodes.push(node);
  });
  return nodes;
};

const nameOf = (element: Element | undefined): string =>
  element ? `<${element.localName} id="${element.id}">` : 'nothing';

/** A click on the place of a field is for that field, or for another one that the same element shows. */
export function roundTrip(map: PageMap): string[] {
  return nodesOf(map).flatMap((node) => {
    const [place] = map.placesOf(node);
    const isShown =
      !isGroup(node) &&
      node.target === undefined &&
      node.evidence.some(({ searched }) => !searched);
    if (!isShown || !place) return [];
    const hit = map.at(place);
    return hit && hit.element === place && !isGroup(hit.node)
      ? []
      : [`${addressOf(node)} -> ${hit ? addressOf(hit.node) : 'nothing'}`];
  });
}

/** Every field has one answer. `own` and `near` come with an element that has a box, `later` with one that nobody sees now,
 *  and the others with none. */
export function oneAnswer(
  map: PageMap,
  fields: Iterable<Field>,
  hidden: (element: Element) => boolean,
): string[] {
  return [...fields].flatMap((field) => {
    const {
      step,
      element,
      hidden: unseen,
    } = map.resolve(field.document, field.path);
    const isRight = {
      own: () => element && !hidden(element),
      near: () => element && hidden(element) === !!unseen,
      later: () => element && hidden(element),
      page: () => !element,
      none: () => !element,
    }[step]();
    return isRight && element !== document.body
      ? []
      : [`${addressOf(field)}: ${step} at ${nameOf(element)}`];
  });
}

/** The lists whose items, each a group of fields, stand in elements of different kinds. */
export function unlikeLists(map: PageMap): string[] {
  return nodesOf(map)
    .filter(isList)
    .filter((list) => {
      const kinds = [...list.children.values()].flatMap((item) => {
        const [place] = isGroup(item) ? map.placesOf(item) : [];
        return place ? [place.localName] : [];
      });
      return new Set(kinds).size > 1;
    })
    .map(addressOf);
}

/** A place lies in the place of the part around it. A document that is neither the page's own nor one of several alike has
 *  its texts anywhere, and no part of the page to itself. */
export function nesting(map: PageMap, own: string | undefined): string[] {
  return nodesOf(map).flatMap((node) => {
    const [place] = map.placesOf(node);
    let around = node.parent;
    while (around && !map.placesOf(around).length) around = around.parent;
    if (!place || !around || (!around.parent && around.document !== own))
      return [];
    return map.placesOf(around).some((one) => one.contains(place))
      ? []
      : [
          `${addressOf(node)} at ${nameOf(place)} is not in ${addressOf(around)}`,
        ];
  });
}

/** An attribute that only carries a value gives its field no place. */
export function carriedOnly(map: PageMap): string[] {
  return nodesOf(map)
    .filter(
      (node) =>
        !isGroup(node) &&
        node.target === undefined &&
        !node.evidence.length &&
        map.placesOf(node).length > 0,
    )
    .map(addressOf);
}

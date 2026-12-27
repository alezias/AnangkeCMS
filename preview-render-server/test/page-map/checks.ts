// What must hold for the page map of every page, whatever its site: right or wrong, with no threshold. Each check answers
// with the lines that break it, so an empty list is a pass. What a page shows is read from the evidence the map was built
// from, not from the map: a map that takes it in wrongly must not hide its own fault.
import { type FieldPath, stepOf } from 'preview-protocol';
import type { PageMap } from '../../src/client/page-map.ts';
import {
  type Evidence,
  type Field,
  isGroup,
  isList,
  type MapNode,
} from '../../src/client/page-nodes.ts';
import { addressOf, type BothWays } from './page-of.ts';

export const nodesOf = (map: PageMap): MapNode[] => {
  const nodes: MapNode[] = [];
  map.each((node) => {
    nodes.push(node);
  });
  return nodes;
};

const nameOf = (element: Element | undefined): string =>
  element ? `<${element.localName} id="${element.id}">` : 'nothing';

/** The fields that have evidence, each with all of it. */
const fieldsOf = (
  map: PageMap,
  evidence: readonly Evidence[],
): { node: MapNode; all: Evidence[] }[] => {
  const byAddress = new Map<string, Evidence[]>();
  for (const one of evidence)
    byAddress.set(addressOf(one), [
      ...(byAddress.get(addressOf(one)) ?? []),
      one,
    ]);
  return nodesOf(map).flatMap((node) => {
    const all = byAddress.get(addressOf(node));
    return all && !isGroup(node) ? [{ node, all }] : [];
  });
};

/** A field that the page shows has a place, and a click there is for that field, or for another one that the same element
 *  shows. */
export function roundTrip(
  map: BothWays,
  evidence: readonly Evidence[],
): string[] {
  const shown = evidence.filter(
    ({ presence, searched }) => presence !== 'carrier' && !searched,
  );
  return fieldsOf(map, shown).flatMap(({ node }) => {
    const [place] = map.placesOf(node);
    const hit = place && map.at(place);
    const isRight =
      hit?.element === place &&
      shown.some(
        (one) =>
          one.element === place &&
          addressOf(one) === addressOf(hit?.node ?? one),
      );
    return hit && isRight
      ? []
      : [`${addressOf(node)} -> ${hit ? addressOf(hit.node) : 'nothing'}`];
  });
}

/** Every field has one answer. `own` and `near` come with an element that has a box, `later` with one that nobody sees now,
 *  and the others with none. The form's icon follows the lists that the editor is sent: they say the same as the answer. */
export function oneAnswer(
  map: PageMap,
  fields: Iterable<Field>,
  hidden: (element: Element) => boolean,
): string[] {
  const sent = new Map<string, ReturnType<PageMap['fieldsOf']>>();
  const iconOf = (document: string, path: FieldPath): boolean => {
    const lists = sent.get(document) ?? map.fieldsOf(document);
    sent.set(document, lists);
    const head = nodesOf(map).flatMap((node) =>
      node.head && node.document === document ? [node.path] : [],
    );
    const step = stepOf({ body: [], head, ...lists }, path);
    return step === 'own' || step === 'near';
  };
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
    const isShown = iconOf(field.document, field.path) === !!element;
    return isRight &&
      isShown &&
      (!element || element !== element.ownerDocument.body)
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

/** A place lies in the place of the part around it: of the page's own document, of a card, and of every part in a document.
 *  The texts of a shared document stand anywhere: it has no part of the page to itself. */
export function nesting(map: PageMap, own: string | undefined): string[] {
  return nodesOf(map).flatMap((node) => {
    const [place] = map.placesOf(node);
    let around = node.parent;
    while (around && !map.placesOf(around).length) around = around.parent;
    if (
      !place ||
      !around ||
      (!around.parent && around.document !== own && !map.isItem(around))
    )
      return [];
    return map.placesOf(around).some((one) => one.contains(place))
      ? []
      : [
          `${addressOf(node)} at ${nameOf(place)} is not in ${addressOf(around)}`,
        ];
  });
}

/** An attribute that only carries a value gives its field no place. */
export function carriedOnly(
  map: PageMap,
  evidence: readonly Evidence[],
): string[] {
  return fieldsOf(map, evidence)
    .filter(
      ({ node, all }) =>
        // The place of a document that the field names is not its own.
        node.target === undefined &&
        all.every(({ presence }) => presence === 'carrier') &&
        map.placesOf(node).length > 0,
    )
    .map(({ node }) => addressOf(node));
}

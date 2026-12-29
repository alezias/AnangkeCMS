// What stands around a clicked document on the page, in other documents: the editor tells by it which of the places that
// hold the document was clicked. It reads the evidence of the page map.
import type { FieldPath, NearPlace } from 'preview-protocol';

import { isMark, type PageMap } from './page-map.ts';
import { type Evidence, once, type PageContent } from './page-nodes.ts';

/** The most documents a copy's clues name, and the most differing clues of other copies: guards only. */
const MOST_CLUES = 50;

/** What the fields inside one element say: per document, the path its fields share; and the keys of the clicked
 *  document's fields it holds, in order. */
interface Inside {
  starts: Map<string, FieldPath>;
  copies: string[];
}

/** The clues to where the clicked document stands, and those of the other places that show a field of it. The clues of one
 *  element, closest first: for each other document, what the first element around it says of that document. A `data-cms`
 *  mark that names a field or section stands before the fields. Of the documents first met at one element, a card stands
 *  first, then the page's own document, then the rest: the editor takes the first that holds the item for the closest. For the clicked element, one that holds two copies of a
 *  field of the clicked document ends the walk: nothing from there out says which of the two was clicked. A copy is a text
 *  or a picture; a label (`alt`, `title`, `aria-label`, `placeholder`) is no copy, and it still counts for the fields the
 *  walk starts from. Each element counts a field once, however many of its attributes or candidates carry it. The other
 *  copies only say which places the page draws, so their walk goes on. A document that the page draws as a card is named
 *  only from an element that holds it and none of its siblings: what stands around a copy reaches the whole page, past
 *  every card. */
export function cluesOf(
  { body, evidence, own }: PageContent,
  { roots, isItem, isApart }: Pick<PageMap, 'roots' | 'isItem' | 'isApart'>,
  element: Element,
  item: string,
): { near?: NearPlace[]; others?: NearPlace[][] } {
  // A carrier can sit on a wrapper and says nothing of what is shown there, and a mark speaks for itself.
  const fields = evidence.filter(
    (one: Evidence) =>
      one.presence !== 'carrier' && !one.searched && !isMark(one),
  );
  const around = function* (from: Element): Generator<Element> {
    for (
      let node: Element | null = from;
      node && node !== body.parentElement;
      node = node.parentElement
    )
      yield node;
  };
  // What each element holds, taken in one pass: every field counts for each element from itself up to the body.
  const insideOf = once(
    (_: Element): Inside => ({ starts: new Map(), copies: [] }),
  );
  // One element shows a field once, however many of its attributes or srcset candidates carry it. A picture's sources and
  // its image stand at one element, so they are one showing as well.
  const shownBy = new Map<Element, Set<string>>();
  const showings = fields.filter(({ element, document, path, presence }) => {
    const seen = shownBy.get(element) ?? new Set<string>();
    shownBy.set(element, seen);
    const key = JSON.stringify([document, path, presence]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (const { element: at, document, path, presence } of showings)
    for (const node of around(at)) {
      const { starts, copies } = insideOf(node);
      // Two texts or two pictures of the item's field are two copies, whatever their attributes. A label is no copy: it goes
      // with something a person sees, so it says nothing of how many copies there are. A card's link, button and image can
      // name the item in labels alone.
      if (document === item && presence !== 'label')
        copies.push(JSON.stringify([path, presence]));
      const start = starts.get(document) ?? path;
      let length = 0;
      while (length < start.length && start[length] === path[length]) length++;
      starts.set(document, start.slice(0, length));
    }
  /** Whether a document is a card, and the element holds a sibling of it too, or nothing of it. */
  const isShared = (document: string, at: Element): boolean => {
    const root = roots.get(document);
    return !!root && isItem(root) && !isApart(root, at);
  };
  const rankOf = (document: string): number => {
    const root = roots.get(document);
    if (root && isItem(root)) return 0;
    return document === own ? 1 : 2;
  };
  const cluesAt = (from: Element, stop?: boolean): NearPlace[] => {
    const near = new Map<string, NearPlace>();
    const add = (document: string, place: NearPlace, at: Element): void => {
      if (document !== item && !near.has(document) && !isShared(document, at))
        near.set(document, place);
    };
    for (const node of around(from)) {
      const { starts, copies } = insideOf(node);
      if (stop && new Set(copies).size < copies.length) break;
      const mark = node.getAttribute('data-cms') ?? '';
      const cut = mark.indexOf('#');
      if (cut > 0) add(mark.slice(0, cut), { mark }, node);
      // Ranked without the clicked document and the ones named already: a rank asks for a document's places.
      const found = [...starts]
        .filter(([document]) => document !== item && !near.has(document))
        .sort(([one], [other]) => rankOf(one) - rankOf(other));
      for (const [document, path] of found)
        add(document, { document, path }, node);
    }
    return [...near.values()].slice(0, MOST_CLUES);
  };
  const near = cluesAt(element, true);
  if (!near.length) return {};
  const others = new Map<string, NearPlace[]>();
  for (const { document, element: at } of fields) {
    if (document !== item) continue;
    const clues = cluesAt(at);
    others.set(JSON.stringify(clues), clues);
  }
  return { near, others: [...others.values()].slice(0, MOST_CLUES) };
}

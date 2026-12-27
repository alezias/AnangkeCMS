// What a click in the preview stands for: the element it is aimed at, the field located at that element, inside it or
// around it, and for a click in a Markdown body the block that was clicked. probe.ts loads it lazily, when edit-clicks turns on, as a chunk of its own,
// so the probe chunk stays within its size budget. It takes only types from other modules: a chunk with an import of its
// own makes the site's bundler add preload links to the page's <head>.
import type { FieldPath, NearPlace, ProbeToken } from 'preview-protocol';

import type { LocatedField, Locator } from './locate.ts';

/** What the probe knows of the page a click landed on. */
export interface ClickPage {
  body: Element;
  tokens: Record<string, ProbeToken>;
  located: ReadonlyMap<string, LocatedField> | undefined;
  /** The documents whose positions no longer hold. */
  invalidated: ReadonlySet<string>;
  /** The fields located at the position of an element. */
  at(element: Element): Array<{ token: string; locator: Locator }> | undefined;
  /** Whether the element still shows what was located there. */
  trusted(element: Element, locator: Locator, token: ProbeToken): boolean;
  /** The element at a position, when it can be trusted. */
  trustedElement(locator: Locator, token: ProbeToken): Element | undefined;
}

/** What a click's answer says of the field: a click in a body also carries the clicked block's text. */
export interface ClickedField {
  document: string;
  path: FieldPath;
  text?: string;
  offset?: number;
  near?: NearPlace[];
  others?: NearPlace[][];
}

type Caret = Pick<CaretPosition, 'offsetNode' | 'offset'> | null | undefined;

const TEXT_NODE = 3;

/** The elements that hold the text of one Markdown block. */
const TEXT_BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, th, td, pre';

/** The top element of a rendered body's first block, from the element that shows its text: the list of an item, the table
 *  of a cell, or the block itself. With `list`, the body starts with a list, whose items can hold paragraphs. The
 *  element's parent is the body's container. */
export function firstBlock(element: Element, list?: boolean): Element {
  const block = element.closest(list ? 'li' : TEXT_BLOCKS) ?? element;
  return (
    (block.matches('li, th, td') && block.closest('ul, ol, table')) || block
  );
}

/** The Markdown block around a clicked element, no larger than `within`. */
export function blockOf(element: Element, within: Element): Element {
  const block = element.closest(TEXT_BLOCKS);
  return block !== null && within.contains(block) ? block : within;
}

/** The text with whitespace folded. */
const fold = (text: string | null): string =>
  (text ?? '').replace(/\s+/g, ' ').trim();

/** A block's text with whitespace folded, and the position of `caret` in it when the block holds it. */
export function blockText(
  block: Element,
  caret: Caret,
): { text: string; offset?: number } {
  const text = fold(block.textContent);
  const node = caret?.offsetNode;
  if (node?.nodeType !== TEXT_NODE || !block.contains(node)) return { text };
  const before = block.ownerDocument.createRange();
  before.setStart(block, 0);
  // A render between the click and its answer can have made the text shorter.
  before.setEnd(
    node,
    Math.min(caret?.offset ?? 0, node.nodeValue?.length ?? 0),
  );
  // The mark keeps a space at the end from being cut off.
  const offset = fold(`${before}|`).length - 1;
  return { text, offset: Math.min(offset, text.length) };
}

/** Whether the element is part of a picture, or has no text to show: an icon, or an overlay. */
const isPicture = (element: Element): boolean =>
  element.closest('img, picture, svg, video') !== null ||
  !fold(element.textContent);

/** Whether a point is on one of the boxes, edges included. */
const holds = (boxes: ArrayLike<DOMRect>, x: number, y: number): boolean =>
  Array.from(boxes).some(
    (box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
  );

/** Whether a point is on the text that the element holds itself, not through an element inside it. */
function onOwnText(element: Element, x: number, y: number): boolean {
  const range = element.ownerDocument.createRange();
  return Array.from(element.childNodes).some((node) => {
    if (node.nodeType !== TEXT_NODE || !fold(node.nodeValue)) return false;
    range.selectNodeContents(node);
    return holds(range.getClientRects(), x, y);
  });
}

/** Whether the first element lies wholly inside the box of the second. */
function liesIn(element: Element, outer: Element): boolean {
  const box = element.getBoundingClientRect();
  const around = outer.getBoundingClientRect();
  return (
    box.left >= around.left &&
    box.right <= around.right &&
    box.top >= around.top &&
    box.bottom <= around.bottom
  );
}

/** The element a click on a link is aimed at. A link can take the clicks of a whole card: with a pseudo-element or an
 *  empty child stretched past its box, or laid over the card itself. Then the element under that cover is the one the
 *  person clicked. */
function aimInLink(
  link: Element,
  target: Element,
  x: number,
  y: number,
): Element {
  const picture = target.closest('img, picture, svg, video') !== null;
  const boxes = link.getClientRects();
  // Past the link's own box, where nothing of the link is shown.
  const past =
    boxes.length > 0 &&
    !holds(boxes, x, y) &&
    (target === link || (!picture && !fold(target.textContent)));
  if (!past && (picture || onOwnText(target, x, y))) return target;
  const stack = link.ownerDocument.elementsFromPoint?.(x, y) ?? [];
  // A click made with the keyboard has a point that is not on the link: it stays the link's.
  const beneath =
    stack.some((item) => link.contains(item)) &&
    stack.find((item) => !link.contains(item));
  if (!beneath) return target;
  // Over its own box, only what the cover hides whole is meant: a button's padding over a large picture is the button's.
  return past || (!beneath.contains(link) && liesIn(beneath, target))
    ? beneath
    : target;
}

/** The element a click is aimed at, the address of the link the click is on, and what the site marks there. */
export function aimClick(
  target: Element,
  x: number,
  y: number,
): { element: Element; href?: string; mark?: string } {
  const link = target.closest('a[href]');
  const element = link ? aimInLink(link, target, x, y) : target;
  // Read at each click, since a script may write it.
  const mark = element.closest('[data-cms]')?.getAttribute('data-cms');
  return {
    element,
    ...(link && { href: link.getAttribute('href') as string }),
    ...(mark != null && { mark }),
  };
}

/** The nearest marked element around one, when its mark names a document and no field of it. */
function markedDocument(element: Element): Element | null {
  const marked = element.closest('[data-cms]');
  const mark = marked?.getAttribute('data-cms');
  return mark && mark !== 'none' && !mark.includes('#') ? marked : null;
}

const isBody = ({ kind, path }: ProbeToken): boolean =>
  kind === 'markdown' && path.length === 1 && path[0] === 'body';

/** The first block of each body on the page, and the body. */
function bodyStarts(page: ClickPage): Map<Element, ProbeToken> {
  const starts = new Map<Element, ProbeToken>();
  for (const [token, entry] of Object.entries(page.tokens)) {
    if (!isBody(entry) || page.invalidated.has(entry.document)) continue;
    for (const locator of page.located?.get(token)?.locators ?? []) {
      const element = page.trustedElement(locator, entry);
      if (element && locator.attribute === undefined)
        starts.set(firstBlock(element, entry.list), entry);
    }
  }
  return starts;
}

/** The body that `node` is a block of: the nearest one that starts at it or before it in the same container. What
 *  comes before the first block is the site's own (a title, a date), and so is an element that Markdown never renders
 *  as a block. */
function bodyOfBlock(
  node: Element,
  starts: Map<Element, ProbeToken>,
): ProbeToken | undefined {
  let block: Element | null = node.matches(
    'a, button, form, header, nav, main, footer',
  )
    ? null
    : node;
  while (block && !starts.has(block)) block = block.previousElementSibling;
  return block ? starts.get(block) : undefined;
}

/** Whether a field located on `node`, the clicked element or one around it, counts for the click. Around it, data
 *  attributes say nothing of what was clicked, and a label or a title only names a picture inside its button or link. */
function counts(
  { attribute = '' }: Locator,
  node: Element,
  element: Element,
): boolean {
  if (node === element) return true;
  if (attribute === 'aria-label' || attribute === 'title')
    return isPicture(element) && !!element.closest('a, button')?.contains(node);
  return !attribute.startsWith('data-');
}

/** The fields whose text stands inside an element, each once. */
function textsInside(page: ClickPage, element: Element): ProbeToken[] {
  const texts = new Map<string, ProbeToken>();
  for (const [token, entry] of Object.entries(page.tokens)) {
    if (entry.kind === 'image' || page.invalidated.has(entry.document))
      continue;
    for (const locator of page.located?.get(token)?.locators ?? []) {
      if (locator.attribute !== undefined) continue;
      const found = page.trustedElement(locator, entry);
      if (found && element.contains(found))
        texts.set(JSON.stringify([entry.document, entry.path]), entry);
    }
  }
  return [...texts.values()];
}

/** The most documents a copy's clues name, and the most differing clues of other copies: guards only. */
const MOST_CLUES = 50;

/** What the fields inside one element say: per document, the path its fields share; and the keys of the clicked
 *  document's fields it holds, in order. */
interface Inside {
  starts: Map<string, FieldPath>;
  copies: string[];
}

/** The clues to where the clicked field stands, and those of the other places that show a field of its document. The
 *  clues of one element, closest first: for each other document, what the first element around it says of that document.
 *  A `data-cms` mark that names a field or section stands before the located fields. For the clicked element, one that
 *  holds a field of the clicked document twice ends the walk: nothing from there out says which of the two was clicked.
 *  The other copies only say which places the page draws, so their walk goes on. */
function cluesOf(
  page: ClickPage,
  element: Element,
  item: string,
): Pick<ClickedField, 'near' | 'others'> {
  const fields: [Element, ProbeToken, string][] = [];
  for (const [token, entry] of Object.entries(page.tokens)) {
    if (page.invalidated.has(entry.document)) continue;
    for (const locator of page.located?.get(token)?.locators ?? []) {
      const { attribute = '' } = locator;
      // A data attribute can sit on a wrapper and says nothing of what is shown there.
      if (attribute.startsWith('data-')) continue;
      const at = page.trustedElement(locator, entry);
      // One field shown as a text and as an image's alt is one showing of it.
      if (at) fields.push([at, entry, JSON.stringify([entry.path, attribute])]);
    }
  }
  // What each element holds, taken in one pass: every field counts for each element from itself up to the body. A walk
  // around an element then reads these, rather than rescanning all the fields at each step.
  const inside = new Map<Element, Inside>();
  for (const [at, { document, path }, key] of fields) {
    for (
      let node: Element | null = at;
      node && node !== page.body.parentElement;
      node = node.parentElement
    ) {
      let found = inside.get(node);
      if (found === undefined) {
        found = { starts: new Map(), copies: [] };
        inside.set(node, found);
      }
      if (document === item) found.copies.push(key);
      const start = found.starts.get(document) ?? path;
      let length = 0;
      while (length < start.length && start[length] === path[length]) length++;
      found.starts.set(document, start.slice(0, length));
    }
  }
  const around = (from: Element, stop?: boolean): NearPlace[] => {
    const near = new Map<string, NearPlace>();
    const add = (document: string, place: NearPlace): void => {
      if (document !== item && !near.has(document)) near.set(document, place);
    };
    for (
      let node: Element | null = from;
      node && node !== page.body.parentElement;
      node = node.parentElement
    ) {
      const found = inside.get(node);
      const copies = found?.copies ?? [];
      if (stop && new Set(copies).size < copies.length) break;
      const mark = node.getAttribute('data-cms') ?? '';
      const cut = mark.indexOf('#');
      if (cut > 0) add(mark.slice(0, cut), { mark });
      const starts = found?.starts ?? new Map<string, FieldPath>();
      for (const [document, path] of starts) add(document, { document, path });
    }
    return [...near.values()].slice(0, MOST_CLUES);
  };
  const near = around(element, true);
  if (!near.length) return {};
  const others = new Map<string, NearPlace[]>();
  for (const [at, { document }] of fields) {
    if (document !== item) continue;
    const clues = around(at);
    others.set(JSON.stringify(clues), clues);
  }
  return { near, others: [...others.values()].slice(0, MOST_CLUES) };
}

/** The field a click's element maps to, if any, and, for a click, what stands around the element. */
export function resolveClick(
  page: ClickPage,
  element: Element,
  caret: Caret,
  /** Told the element that stands for the field: where it was found, or the block of a body. A resting pointer asks for
   *  it, and nothing of what stands around. */
  hit?: (at: Element) => void,
): ClickedField | undefined {
  const field = fieldOf(page, element, caret, hit);
  return field && !hit
    ? { ...field, ...cluesOf(page, element, field.document) }
    : field;
}

/** The field a click's element maps to, if any. A locator whose element does not show the field's current value is
 *  passed over, and with no other there the click falls back to its text. Inside an element marked with a whole
 *  document, only a field located below the marked element counts: the mark stands before any other. */
function fieldOf(
  page: ClickPage,
  element: Element,
  caret: Caret,
  hit?: (at: Element) => void,
): ClickedField | undefined {
  const starts = bodyStarts(page);
  const field = (
    entry: ProbeToken,
    at: Element,
    block?: Element,
  ): ClickedField => {
    hit?.(block ?? at);
    return {
      document: entry.document,
      path: entry.path,
      ...(block && blockText(block, caret)),
    };
  };
  const marked = markedDocument(element);
  let node: Element | null = element;
  while (node && node !== page.body && node !== marked) {
    const at = node;
    const candidates = page
      .at(node)
      ?.filter(({ locator }) => counts(locator, at, element));
    if (candidates?.length) {
      // A link has a text and an address on one element: the text is what the user sees and clicks.
      for (const { token, locator } of candidates.sort(
        (a, b) => Number(!!a.locator.attribute) - Number(!!b.locator.attribute),
      )) {
        const entry = page.tokens[token];
        if (entry && page.trusted(node, locator, entry))
          return field(
            entry,
            node,
            isBody(entry) && locator.attribute === undefined
              ? blockOf(element, firstBlock(node, entry.list))
              : undefined,
          );
      }
      return undefined;
    }
    const entry = bodyOfBlock(node, starts);
    if (entry !== undefined) return field(entry, node, blockOf(element, node));
    if (node === element) {
      // The space between two blocks belongs to their container.
      for (const [start, entry] of starts)
        if (start.parentElement === node) return field(entry, node);
      // What the element holds comes before what is around it. Of several texts none is the clicked one.
      const [text, other] =
        !marked && page.body.contains(node) ? textsInside(page, node) : [];
      if (other) return undefined;
      // A body alone is left to the rule of its blocks.
      if (text && !isBody(text)) return field(text, node);
    }
    node = node.parentElement;
  }
  return undefined;
}

// What a click in the preview is aimed at, and for a click in a Markdown body the block that was clicked: a body has one
// position, at its first block, so the page map alone does not find the others. probe.ts loads it lazily, when edit-clicks turns on, as a chunk of its own,
// so the probe chunk stays within its size budget. It takes only types from other modules: a chunk with an import of its
// own makes the site's bundler add preload links to the page's <head>.
import type { FieldPath } from 'preview-protocol';

import type { Body } from './page-evidence.ts';
import type { Hit } from './page-hits.ts';

/** What the page knows of what a click can be for. */
export interface ClickPage {
  body: Element;
  bodies: readonly Body[];
  /** The document that is the page. */
  own?: string | undefined;
  /** The page map's answer for an element. */
  at(element: Element): Hit | undefined;
}

/** What a click is for: a field, or a part of a document. A click in a body also has the clicked block's text. */
export interface Clicked {
  document: string;
  path: FieldPath;
  text?: string;
  offset?: number;
  /** The element that stands for it: where it was found, or the block of a body. */
  at: Element;
  /** What a click is for when the mark that names this field names nothing real. */
  behind?: Pick<Clicked, 'document' | 'path'> | undefined;
}

type Caret = Pick<CaretPosition, 'offsetNode' | 'offset'> | null | undefined;

const TEXT_NODE = 3;

/** The elements that hold the text of one Markdown block. */
const TEXT_BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, th, td, pre';

/** The top element of a rendered body's first block, from the element that shows its text: the list of an item, the table
 *  of a cell, or the block itself. With `list`, the body starts with a list, whose items can hold paragraphs, and with
 *  `quote` with a quote, whose paragraphs can be more than one. The element's parent is the body's container. */
export function firstBlock(
  element: Element,
  list?: boolean,
  quote?: boolean,
): Element {
  let around = quote ? element.closest('blockquote') : null;
  while (around?.parentElement?.matches('blockquote'))
    around = around.parentElement;
  if (around) return around;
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
  const picture =
    target.closest('img, picture, svg, video, iframe, object, embed') !== null;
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

/** Whether the element's text is all the text of the link or button it is in, so that the words are the site's own: a
 *  card's link has more text than any one of its parts. */
function isWholeControl(element: Element): boolean {
  // What a frame holds in the page is not shown.
  if (element.closest('iframe, object, embed')) return false;
  const words = fold(element.textContent);
  return (
    words !== '' &&
    fold(element.closest('a[href], button')?.textContent ?? null) === words
  );
}

/** The element a click is aimed at, the address of the link the click is on, what the site marks there, whether the
 *  click is on a text that the element holds itself, and whether that text is all of a link or button. An element with no
 *  other in it is all text. */
export function aimClick(
  target: Element,
  x: number,
  y: number,
): {
  element: Element;
  href?: string;
  mark?: string;
  onText: boolean;
  whole?: true;
} {
  const link = target.closest('a[href]');
  const element = link ? aimInLink(link, target, x, y) : target;
  // Read at each click, since a script may write it.
  const mark = element.closest('[data-cms]')?.getAttribute('data-cms');
  return {
    element,
    onText: !element.children.length || onOwnText(element, x, y),
    ...(link && { href: link.getAttribute('href') as string }),
    ...(mark != null && { mark }),
    ...(isWholeControl(element) && { whole: true as const }),
  };
}

/** What the site says is nothing. */
const NOTHING = '[data-cms="none"]';
/** The elements in a body's container that Markdown never renders as a block of it. */
const NO_BLOCK = 'a, button, form, header, nav, main, footer';

/** A body with the block that holds the mark of its end, when one does. */
type Start = Body & { end?: { block: Element; last: boolean } | undefined };

/** The block of a body that holds the mark of its end: its first block or a sibling after it. Undefined without a mark
 *  among them, as where the site puts the blocks in wrappers of its own. */
function endOf(
  first: Element,
  { ends }: Body,
  starts: ReadonlyMap<Element, Body>,
): Start['end'] {
  for (
    let block: Element | null = first;
    ends && block && (block === first || !starts.has(block));
    block = block.nextElementSibling
  ) {
    const mark = ends.find(({ element }) => block?.contains(element));
    if (mark) return { block, last: mark.last };
  }
  return undefined;
}

/** Whether `node`, at or after the first block of a body in its container, is a block of it. Up to the block with the
 *  mark of its end every element is the body's. After it, nothing is when the body shows no more; else, as for a body
 *  with no mark, all but an element that Markdown never renders as a block. */
function isBlockOf({ end }: Start, node: Element): boolean {
  if (node.matches(NOTHING)) return false;
  const isAfter =
    end &&
    end.block.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING;
  if (end && !isAfter) return true;
  return !(end?.last || node.matches(NO_BLOCK));
}

/** The body that `node` is a block of: the nearest one that starts at it or before it in the same container. What
 *  comes before the first block is the site's own (a title, a date). */
function bodyOfBlock(
  node: Element,
  starts: ReadonlyMap<Element, Start>,
): Start | undefined {
  let first: Element | null = node;
  while (first && !starts.has(first)) first = first.previousElementSibling;
  const body = first ? starts.get(first) : undefined;
  return body && isBlockOf(body, node) ? body : undefined;
}

/** Each body by the top element of its first block, with where it ends: found once, however many blocks it has. */
function startsOf(bodies: readonly Body[]): Map<Element, Start> {
  const starts = new Map<Element, Start>(
    bodies.map((one) => [firstBlock(one.element, one.list, one.quote), one]),
  );
  for (const [first, body] of starts)
    starts.set(first, { ...body, end: endOf(first, body, starts) });
  return starts;
}

/** A body as it stands on the page: where each body starts, the first block of this one, and all its blocks. */
export interface BodyOnPage {
  starts: ReadonlyMap<Element, Body>;
  first: Element;
  blocks: Element[];
  /** The element the body stops before, when its end is known. */
  stop?: Element | undefined;
}

/** The blocks of the body that is a field, found at `box`: the ones that a click opens it from. Without positions for it
 *  (a change of the page has taken them), `held` says where it was. Undefined for a field that is no body. */
export function bodyBlocks(
  { bodies, at }: ClickPage,
  { document, path }: Pick<Clicked, 'document' | 'path'>,
  box: Element,
  held?: BodyOnPage,
): BodyOnPage | undefined {
  const found = startsOf(bodies);
  const here = [...found].find(
    ([first, one]) =>
      one.document === document &&
      String(one.path) === String(path) &&
      (first.contains(box) || box.contains(first)),
  );
  const first = here?.[0] ?? held?.first;
  const starts: ReadonlyMap<Element, Start> | undefined = here
    ? found
    : held?.starts;
  if (!first || !starts) return undefined;
  // A change of the page has taken the marks of the ends too: the walk stops where the body did.
  const stop = here ? undefined : held?.stop;
  const body = starts.get(first) as Start;
  const blocks = [first];
  // Another body ends this one where it starts.
  for (
    let node = first.nextElementSibling;
    node && node !== stop && !starts.has(node);
    node = node.nextElementSibling
  )
    // An element that stands for a field of its own is that field's.
    if (isBlockOf(body, node) && at(node)?.element !== node) blocks.push(node);
  if (!here) return { starts, first, blocks, stop };
  return {
    // Kept without the ends: they say where the bodies stop on this page, not after its next change.
    starts: new Map([...starts].map(([at, { end: _, ...one }]) => [at, one])),
    first,
    blocks,
    stop: (body.end?.last && body.end.block.nextElementSibling) || undefined,
  };
}

/** What a click on an element is for: the innermost of what the page map answers and the body whose block was clicked. */
export function resolveClick(
  { body, bodies, own, at }: ClickPage,
  element: Element,
  caret: Caret,
): Clicked | undefined {
  const starts = startsOf(bodies);
  const inBody = (
    { document, path }: Body,
    place: Element,
    isBlock = true,
  ): Clicked => ({
    document,
    path,
    at: place,
    ...(isBlock && blockText(place, caret)),
  });
  const hit = at(element);
  for (
    let node: Element | null = element;
    node && node !== body;
    node = node.parentElement
  ) {
    if (node.getAttribute('data-cms') === 'none') break;
    const start = bodies.find((one) => one.element === node);
    const isHit = hit?.element === node;
    // A field that stands here comes first, but for the body itself.
    if (
      isHit &&
      !hit.node.children.size &&
      !(start && String(hit.node.path) === 'body')
    )
      break;
    if (start)
      return inBody(
        start,
        blockOf(element, firstBlock(node, start.list, start.quote)),
      );
    const block = isHit ? undefined : bodyOfBlock(node, starts);
    if (block) return inBody(block, blockOf(element, node));
    if (node === element) {
      // The space between two blocks belongs to their container. The card of another document is no such container: a text of
      // the body stands there among its other fields.
      for (const [first, one] of starts)
        if (
          first.parentElement === node &&
          (one.document === own || one.document !== hit?.node.document)
        )
          return inBody(one, node, false);
      // What the element holds comes before what is around it.
      if (hit && node.contains(hit.element)) break;
    }
    if (isHit) break;
  }
  return (
    hit && {
      document: hit.node.document,
      path: hit.node.path,
      at: hit.element,
      behind: hit.behind,
    }
  );
}

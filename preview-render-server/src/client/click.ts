// What a click in the preview stands for: the field located at the clicked element or around it, and for a click in a
// Markdown body the block that was clicked. probe.ts loads it lazily, when edit-clicks turns on, as a chunk of its own,
// so the probe chunk stays within its size budget. It takes only types from other modules: a chunk with an import of its
// own makes the site's bundler add preload links to the page's <head>.
import type { FieldPath, ProbeToken } from 'preview-protocol';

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
  /** Forgets a position that no longer holds. */
  drop(token: string, locator: Locator): void;
}

/** What a click's answer says of the field: a click in a body also carries the clicked block's text. */
export interface ClickedField {
  document: string;
  path: FieldPath;
  text?: string;
  offset?: number;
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

/** The field a click's element maps to, if any. A locator whose element no longer shows the field's current value is
 *  dropped, and the click falls back to its text. */
export function resolveClick(
  page: ClickPage,
  element: Element,
  caret: Caret,
): ClickedField | undefined {
  const starts = bodyStarts(page);
  const field = (entry: ProbeToken, block?: Element): ClickedField => ({
    document: entry.document,
    path: entry.path,
    ...(block && blockText(block, caret)),
  });
  let node: Element | null = element;
  while (node && node !== page.body) {
    const candidates = page.at(node);
    if (candidates !== undefined) {
      // A link has a text and an address on one element: the text is what the user sees and clicks.
      for (const { token, locator } of [...candidates].sort(
        (a, b) => Number(!!a.locator.attribute) - Number(!!b.locator.attribute),
      )) {
        const entry = page.tokens[token];
        if (entry && page.trusted(node, locator, entry))
          return field(
            entry,
            isBody(entry) && locator.attribute === undefined
              ? blockOf(element, firstBlock(node, entry.list))
              : undefined,
          );
        page.drop(token, locator);
      }
      return undefined;
    }
    const entry = bodyOfBlock(node, starts);
    if (entry !== undefined) return field(entry, blockOf(element, node));
    // The space between two blocks belongs to their container.
    if (node === element)
      for (const [start, entry] of starts)
        if (start.parentElement === node) return field(entry);
    node = node.parentElement;
  }
  return undefined;
}
